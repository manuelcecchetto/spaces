// A source-provisioned disposable compute environment. Nothing here resolves a
// caller's filenames, shell, image tag, daemon or environment on the source.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { mergeFiles, object, type Project } from "./projects.ts";
import type { Json } from "./rpc.ts";

const defaults = { memory: 256, scratch: 64, cpus: 1, seconds: 5, runs: 32 };
const builtins: Record<string, string[]> = {
	bash: ["/bin/bash", "--noprofile", "--norc", "-c"],
	python: ["/usr/local/bin/python3", "-I", "-c"],
};
export type Container = {
	image: string;
	socket: string;
	input: string;
	limits?: typeof defaults;
	runners?: Record<string, string[]>;
};
export type Program = { language: string; code: string };
type Work = { project: Project; save: string[] };
type Result = { status: string; exit?: number; stdout?: string; stderr?: string; next?: Project };

export function configure(limits?: Json, runners?: Json) {
	const settings = { ...defaults };
	const bounds = { memory: [128, 2048], scratch: [16, 512], cpus: [1, 4], seconds: [1, 120], runs: [1, 256] };
	for (const [key, value] of Object.entries(object(limits === undefined ? {} : limits))) {
		const k = key as keyof typeof defaults;
		if (!Object.hasOwn(bounds, k) || typeof value !== "number" || !Number.isInteger(value) || value < bounds[k][0] || value > bounds[k][1])
			throw Error("Invalid resource limit: " + key);
		settings[k] = value;
	}
	const commands = { ...builtins };
	for (const [alias, args] of Object.entries(object(runners === undefined ? {} : runners))) {
		if (
			!/^[a-z][a-z0-9-]{0,31}$/.test(alias) ||
			alias in commands ||
			!Array.isArray(args) ||
			!args.length ||
			args.length > 12 ||
			!args.every((a) => typeof a === "string" && a.length < 256 && !a.includes("\0")) ||
			!(args[0] as string).startsWith("/")
		)
			throw Error("Invalid image runner.");
		commands[alias] = args as string[];
	}
	if (Object.keys(commands).length > 18) throw Error("Too many runners.");
	return { limits: settings, runners: commands };
}

export function resources(env: Container) {
	return { limits: env.limits ?? defaults, tools: Object.keys(env.runners ?? builtins) };
}

// Runs entirely inside the disposable image. No host files, tar extraction
// or persistent process. Only explicit save paths come back to the source.
const prepare = String.raw`
import base64, json, os, stat, subprocess, sys
payload = json.load(sys.stdin)
os.mkdir("project")
os.chdir("project")
for f in payload["files"]:
    path = f["path"]
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path,"xb") as out:
        out.write(base64.b64decode(f["data"]))
    if f["executable"]: os.chmod(path,0o700)

def collect(path):
    try:
        if os.path.realpath(path) != os.path.abspath(path):
            raise ValueError()
        info = os.lstat(path)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_size > 1048576:
        raise ValueError()
    with open(path,"rb") as src:
        data = src.read(1048577)
    return dict(data=base64.b64encode(data).decode(), executable=bool(info.st_mode & 0o111))

with open("/tmp/job-out","w+b") as out, open("/tmp/job-err","w+b") as err:
    cmd = subprocess.run(payload["argv"], input=payload["input"].encode(), stdout=out, stderr=err)
    def text(stream):
        stream.seek(0)
        data = stream.read(65537)
        if len(data)>65536: raise ValueError()
        return data.decode(errors="replace")
    print(json.dumps(dict(exit=cmd.returncode,stdout=text(out),stderr=text(err),
        saved=[collect(p) for p in payload["save"]])))
`;

function unpack(work: Work, output: string): Result {
	const r = object(JSON.parse(output));
	if (
		typeof r.exit !== "number" ||
		!Number.isInteger(r.exit) ||
		r.exit < 0 ||
		r.exit > 255 ||
		typeof r.stdout !== "string" ||
		typeof r.stderr !== "string" ||
		Buffer.byteLength(r.stdout) > 65536 ||
		Buffer.byteLength(r.stderr) > 65536
	)
		throw Error("Invalid result.");
	const next = work.save.length ? mergeFiles(work.project, work.save, r.saved) : undefined;
	return { status: "finished", exit: r.exit, stdout: r.stdout, stderr: r.stderr, next };
}
const run = promisify(execFile);

export async function isolated(env: Container, program: Program, signal: AbortSignal, work?: Work): Promise<Result> {
	const limits = env.limits ?? defaults;
	const commands = env.runners ?? builtins;
	if (!Object.hasOwn(commands, program.language)) throw Error("Runner not offered.");
	const argv = [...commands[program.language], program.code];
	const name = "spaces-" + randomUUID();
	// Docker normally injects the owner's proxy settings into new containers.
	// Use a clean CLI configuration and only the selected local daemon.
	const config = mkdtempSync(join(tmpdir(), "spaces-docker-"));
	const daemon = ["--config", config, "--host", "unix://" + env.socket];
	const options = {
		timeout: 3000,
		maxBuffer: 64 * 1024,
		killSignal: "SIGKILL" as const,
		env: { PATH: process.env.PATH, HOME: config },
	};
	const control = (...args: string[]) => run("docker", [...daemon, ...args], options);
	const command = work ? ["/usr/local/bin/python3", "-I", "-c", prepare] : argv;
	// Budget even when a client disconnects. The inner deadline also works
	// when the brain quits. Never attach a volume declared by the image.
	try {
		signal.throwIfAborted();
		await control(
			"create",
			"--pull=never",
			"--name",
			name,
			"--interactive",
			"--rm",
			"--network=none",
			"--read-only",
			"--cap-drop=ALL",
			"--security-opt=no-new-privileges",
			"--user=65534:65534",
			"--pids-limit=64",
			"--memory=" + limits.memory + "m",
			"--memory-swap=" + limits.memory + "m",
			"--cpus=" + limits.cpus,
			"--ulimit",
			"nofile=256:256",
			"--log-driver=none",
			"--no-healthcheck",
			"--tmpfs=/tmp:rw,nosuid,nodev," + (work ? "exec," : "") + "size=" + limits.scratch + "m,mode=1777",
			"--workdir=/tmp",
			"--entrypoint=/usr/bin/timeout",
			env.image,
			"-k",
			"1",
			String(limits.seconds),
			...command,
		);
		const mounts = await control("container", "inspect", "--format", "{{json .Mounts}}", name);
		if (JSON.parse(mounts.stdout)?.length !== 0) throw Error("Image must have no mounts");
		signal.throwIfAborted();
		const attached = run("docker", [...daemon, "start", "-ai", name], {
			...options,
			signal,
			timeout: limits.seconds * 1000 + 3500,
			maxBuffer: work ? 24 * 1024 * 1024 : options.maxBuffer,
		});
		attached.child.stdin
			?.on("error", () => {})
			.end(work ? JSON.stringify({ argv, input: env.input, files: work.project.files, save: work.save }) : env.input);
		try {
			const { stdout, stderr } = await attached;
			return work ? unpack(work, stdout) : { status: "finished", exit: 0, stdout, stderr };
		} catch (error) {
			const e = error as { code?: number; stdout?: string; stderr?: string };
			if (e.code === 124 || e.code === 137) return { status: "stopped" };
			if (work || typeof e.code !== "number" || e.code >= 125 || signal.aborted) throw error;
			return { status: "finished", exit: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
		}
	} finally {
		// Usually already gone (--rm). Do not leak Docker diagnostics to the peer.
		await control("rm", "-fv", name).catch(() => undefined);
		rmSync(config, { force: true, recursive: true });
	}
}
