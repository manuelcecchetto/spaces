// A project is a sealed selection of files, never a container mount. Only
// source-side setup reads a host path. Subsequent names live in a private copy.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { Json } from "./rpc.ts";

type Fields = Record<string, Json>;
export type Item = { path: string; data: string; executable: boolean };
export type Project = { mode: "read" | "edit"; commit: string | null; revision: number; files: Item[] };
const max = 16 * 1024 * 1024;
const single = 1024 * 1024;
const exec = promisify(execFile);

export function object(value: Json | undefined): Fields {
	if (!value || Array.isArray(value) || typeof value !== "object") throw Error("Expected settings.");
	return value;
}

function safe(name: Json) {
	if (
		typeof name !== "string" ||
		!name.isWellFormed() ||
		name !== name.normalize("NFC") ||
		Buffer.byteLength(name) > 512 ||
		/[\x00-\x1f\x7f\\:]/.test(name) ||
		name.split("/").some((part) => !part || part === "." || part === ".." || /^(\.git|\.ssh|\.aws|\.npmrc|\.netrc|\.env(\..*)?)$/i.test(part))
	)
		throw Error("Choose ordinary relative project paths without private configuration.");
	return name;
}

export function paths(input: Json | undefined, limit: number) {
	if (!Array.isArray(input) || !input.length || input.length > limit) throw Error("Invalid file selection.");
	const names = input.map(safe);
	if (new Set(names).size !== names.length) throw Error("Duplicate file.");
	return names;
}

function checked(files: Item[]) {
	if (files.length > 5000) throw Error("Too many files.");
	const names = new Set(files.map((item) => item.path));
	if (names.size !== files.length) throw Error("Duplicate file.");
	let bytes = 0;
	for (const item of files) {
		const parts = safe(item.path).split("/");
		while (parts.length > 1) {
			parts.pop();
			if (names.has(parts.join("/"))) throw Error("Conflicting paths.");
		}
		const size = Buffer.byteLength(item.data, "base64");
		bytes += size;
		if (size > single || bytes > max) throw Error("Project limit: 1 MiB per file, 16 MiB total.");
	}
	return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// A full commit ID and literal pathspecs. No hooks, external filters, working
// tree changes, submodules, links, history, .git metadata or lazy network pulls.
async function tracked(cwd: string, commit: string, selection: string[]) {
	if (!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw Error("Pin a full Git commit.");
	const git = (...args: string[]) =>
		exec("git", ["--literal-pathspecs", "--no-replace-objects", ...args], {
			cwd,
			timeout: 10000,
			maxBuffer: max * 2,
			encoding: "buffer",
			env: {
				PATH: process.env.PATH,
				GIT_NO_LAZY_FETCH: "1",
				GIT_TERMINAL_PROMPT: "0",
				GIT_CONFIG_NOSYSTEM: "1",
			},
		});
	if ((await git("rev-parse", "--show-toplevel")).stdout.toString().trimEnd() !== cwd)
		throw Error("Use the checkout root and paths relative to it.");
	const tree = (await git("ls-tree", "-r", "-z", "--full-tree", commit + "^{commit}", "--", ...selection)).stdout;
	const rows = new TextDecoder("utf-8", { fatal: true })
		.decode(tree)
		.split("\0")
		.filter(Boolean)
		.map((row) => {
			const m = /^(100644|100755) blob ([a-f0-9]+)\t(.+)$/.exec(row);
			if (!m) throw Error("Select regular tracked files, not links or submodules.");
			return { executable: m[1] === "100755", id: m[2], path: safe(m[3]) };
		});
	if (rows.length > 5000 || !selection.every((p) => rows.some((r) => r.path === p || r.path.startsWith(p + "/"))))
		throw Error("Check each selected path and the 5000 file limit.");
	const batch = git("cat-file", "--batch");
	batch.child.stdin?.on("error", () => {}).end(rows.map((r) => r.id + "\n").join(""));
	const { stdout } = await batch;
	let offset = 0;
	return checked(
		rows.map(({ id, path, executable }) => {
			const end = stdout.indexOf(10, offset);
			const [oid, type, length] = stdout.toString("ascii", offset, end).split(" ");
			const size = Number(length);
			offset = end + 1;
			if (end < 0 || oid !== id || type !== "blob" || !Number.isSafeInteger(size) || size < 0 || size > single || stdout[offset + size] !== 10)
				throw Error("Invalid or oversized project file.");
			const data = stdout.toString("base64", offset, offset + size);
			offset += size + 1;
			return { path, data, executable };
		}),
	);
}

async function individual(root: string, selection: string[]) {
	const files: Item[] = [];
	let total = 0;
	for (const path of selection) {
		const name = join(root, path);
		if ((await realpath(name)) !== name || !(await lstat(name)).isFile()) throw Error("Select regular files directly.");
		const file = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const stat = await file.stat();
			if (!stat.isFile() || stat.nlink !== 1 || stat.size > single || (total += stat.size) > max || (await realpath(name)) !== name)
				throw Error("Unsupported or oversized file.");
			const data = Buffer.alloc(stat.size + 1);
			if ((await file.read(data)).bytesRead !== stat.size) throw Error("File changed during selection.");
			files.push({ path, executable: !!(stat.mode & 0o111), data: data.subarray(0, stat.size).toString("base64") });
		} finally {
			await file.close();
		}
	}
	return checked(files);
}

export async function selectProject(value: Json | undefined) {
	const { root, commit = null, mode, paths: names } = object(value);
	if (
		typeof root !== "string" ||
		!isAbsolute(root) ||
		resolve(root) !== (await realpath(root)) ||
		(mode !== "read" && mode !== "edit") ||
		(commit !== null && typeof commit !== "string")
	)
		throw Error("Choose a canonical absolute project root and read or edit access.");
	const selection = paths(names, 512);
	const files = commit === null ? await individual(root, selection) : await tracked(root, commit, selection);
	const project: Project = { mode, commit, revision: 0, files };
	const manifest = files.map(({ path, executable, data }) => ({
		path,
		executable,
		bytes: Buffer.byteLength(data, "base64"),
		hash: createHash("sha256").update(data, "base64").digest("hex"),
	}));
	const digest = createHash("sha256")
		.update(JSON.stringify([root, mode, commit, manifest]))
		.digest("hex");
	return { project, preview: { mode, commit, digest, manifest } };
}

// Treat everything from the job as data. It can replace only the requested
// copy entries, never write back a host path or supply host configuration.
export function mergeFiles(project: Project, save: string[], returned: unknown) {
	if (project.mode !== "edit" || !Array.isArray(returned) || returned.length !== save.length) throw Error("Invalid workspace response.");
	const next = new Map(project.files.map((file) => [file.path, file]));
	for (const [i, path] of save.entries()) {
		const file = returned[i];
		if (file === null && next.has(path)) next.delete(path);
		else if (
			file &&
			typeof file.data === "string" &&
			typeof file.executable === "boolean" &&
			file.data.length <= 2 * single &&
			Buffer.from(file.data, "base64").toString("base64") === file.data
		)
			next.set(path, { path, data: file.data, executable: file.executable });
		else throw Error("Save only ordinary files or remove existing files.");
	}
	return { ...project, revision: project.revision + 1, files: checked([...next.values()]) };
}

export function changes(initial: Item[], current: Item[]) {
	const before = new Map(initial.map((f) => [f.path, f]));
	const now = new Map(current.map((f) => [f.path, f]));
	return [...new Set([...before.keys(), ...now.keys()])].flatMap((path) => {
		const a = before.get(path),
			b = now.get(path);
		return a?.data === b?.data && a?.executable === b?.executable ? [] : [{ path, change: !a ? "added" : !b ? "removed" : "modified" }];
	});
}
