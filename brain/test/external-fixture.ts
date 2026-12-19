import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { McpClient, StdioTransport } from "@earendil-works/pi-mcp";

const root = resolve(import.meta.dirname, "../..");
const launcher = join(root, "brain/bin/space-tools.ts");
export function home(dir: string) {
	const env = { PATH: "/usr/bin:/bin", HOME: dir, TMPDIR: dir, SPACES_HOME: dir, SPACES_HEADLESS: "1", SPACES_REMOTE_PORT: "0",
		SPACES_DEV_MODEL: "1", PI_CODING_AGENT_DIR: join(dir, "pi") };
	const app = join(dir, "app");
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], { cwd: app, env });
	mkdirSync(env.PI_CODING_AGENT_DIR, { recursive: true });
	writeFileSync(join(dir, "config.json"), JSON.stringify({ onboarded: true, webSearch: false, computerUse: false }));
	cpSync(join(root, "seed"), app, { recursive: true });
	git("init", "-q"); git("add", "."); git("commit", "-qm", "Seed");
	for (const name of ["harbor", "orchard"]) {
		const folder = join(app, "spaces", name);
		mkdirSync(folder);
		writeFileSync(join(folder, "external.json"), JSON.stringify({ boats: "name", ports: "label", tokens: "name", hidden: "password" }));
		writeFileSync(join(folder, "main.js"), `// ${name}/boats: [{ id, name }]
import { View } from "gpui-kit";
import { data } from "../../lib/brain.js";
import { page, settingsGroup, setting } from "../../ui.js";
export const name = "${name[0].toUpperCase()+name.slice(1)}";
export const icon = "list";
export default class Project extends View {
  init(_, cx) {
    this.rows = [];
    data.follow(cx, "${name}/boats", rows => { this.rows = rows ?? []; });
  }
  render(cx) {
    return page(name, null, cx).child(settingsGroup("Boats", this.rows.map(r => setting({
      title: r.name,
    }, cx)), cx));
  }
}
`);
	}
	git("add", "."); git("commit", "-qm", "Two local projects");
	let brain: ChildProcess | undefined;
	const run = (file: string, ...args: string[]) => execFileSync(process.execPath, [file, ...args],
		{ env, encoding: "utf8", timeout: 10000, stdio: "pipe" });
	const rpc = (method: string, params = {}) => JSON.parse(run(join(root, "brain/bin/call.ts"), method, JSON.stringify(params)));
	const manage = (params: object) => rpc("external.manage", params);
	return {
		env, rpc, manage,
		async start() {
			brain = spawn(process.execPath, [join(root, "brain/src/main.ts")], { env, stdio: ["ignore", "ignore", "pipe"] });
			let log = "";
			brain.stderr!.on("data", chunk => log += chunk);
			const deadline = Date.now() + 20000;
			while (brain.exitCode === null && Date.now() < deadline) {
				try { manage({ op: "inspect" }); return; } catch { await delay(200); }
			}
			throw Error("Home failed to start: " + log.slice(-900));
		},
		async stop(signal: NodeJS.Signals = "SIGTERM") {
			if (!brain || brain.exitCode !== null || brain.signalCode) return;
			const closed = once(brain, "exit", { signal: AbortSignal.timeout(10000) });
			brain.kill(signal);
			await closed;
		},
		async decide(id: string) {
			const proc = spawn(process.execPath, [join(root, "brain/bin/call.ts"), "external.manage", JSON.stringify({ op: "approve", id })],
				{ env, stdio: "ignore", timeout: 10000 });
			return (await once(proc, "exit"))[0];
		},
		register(label: string) {
			return run(launcher, join(dir, label), "--register", label).trim().split(" ").at(-1)!;
		},
		async connect(file: string) {
			const client = new McpClient({ name: "independent-test", version: "1" });
			await client.connect(new StdioTransport({ command: process.execPath, args: [launcher, file], inheritEnv: false, env }));
			return client;
		},
	};
}
