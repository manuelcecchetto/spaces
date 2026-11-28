// Commands a space's buttons run: `pnpm test`, `git pull`, a deploy, `code .`. No model is involved.
//
// A space declares them in `spaces/<id>/commands.json`, each under a name, and a button runs one by its name
// (`commands.run`). A view never hands over a command line of its own, so nothing a view shows (a todo's title, a
// page's text, data an updater fetched) can become a command. The space's web pages cannot run them at all.
//
// A command can take inputs, values the view passes (what was typed in a field, a choice): each reaches the command
// as an environment variable, `message` as `$INPUT_MESSAGE`, and is never put into the command line, so what was
// typed stays text whatever it holds. A command quotes them (`git commit -m "$INPUT_MESSAGE"`). An input with
// `options` takes only one of them.
//
// A command runs in the space's folder (its `SPACE.md`, as agent work from the space does), in the person's login
// shell, with their environment. What it prints goes to `~/Library/Logs/Spaces/<space>-<name>.log`, and where
// it stands goes to the data key `<space>/commands/<name>` as it runs: `{ status, exit, startedAt, endedAt, tail }`,
// which the button follows. One run of a command at a time; Stop ends it and everything it started.
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";
import { setData } from "./data.ts";
import { LIVE } from "./home.ts";
import { LOGS_DIR, shellFor, WINDOWS } from "./system.ts";
import { as, type Json } from "./rpc.ts";

export const COMMANDS = "commands.json";
export const LOGS = LOGS_DIR;
const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** The lines of output the state carries, the last ones. */
const TAIL = 40;
/** How often the state is written while output comes, at most. */
const EVERY = 300;

export type Input = { options?: string[]; optional?: boolean };
export type Command = { run: string; timeout?: number; inputs?: Record<string, Input> };
/** The longest value an input takes. */
const VALUE = 10_000;
/** The variable an input reaches a command as: `release-notes` as `INPUT_RELEASE_NOTES`. */
export const variable = (input: string) => `INPUT_${input.toUpperCase().replaceAll("-", "_")}`;
export type CommandState = {
	status: "running" | "ok" | "failed" | "stopped";
	exit: number | null;
	startedAt: number;
	endedAt: number | null;
	tail: string[];
	log: string;
};

/** The commands a `commands.json` declares, or a sentence saying what is wrong with it. */
export function parseCommands(text: string): Record<string, Command> {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		throw new Error(`it is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (value === null || typeof value !== "object" || Array.isArray(value))
		throw new Error(`it is an object of commands by name, such as { "test": { "run": "pnpm test" } }`);
	const commands: Record<string, Command> = {};
	for (const [name, spec] of Object.entries(value)) {
		if (!NAME.test(name)) throw new Error(`"${name}" is not a command name: lowercase letters, digits and dashes`);
		const command = typeof spec === "string" ? { run: spec } : spec;
		if (command === null || typeof command !== "object" || typeof (command as Command).run !== "string" || (command as Command).run.trim() === "")
			throw new Error(`"${name}" needs "run", the command line, such as "pnpm test"`);
		const { run, timeout } = command as Command;
		if (timeout !== undefined && (typeof timeout !== "number" || !(timeout > 0)))
			throw new Error(`the "timeout" of "${name}" is in minutes, a number above 0`);
		const given: unknown = (command as { inputs?: unknown }).inputs;
		const inputs: Record<string, Input> = {};
		const list = Array.isArray(given) ? Object.fromEntries(given.map((input) => [input, {}])) : given;
		if (list !== undefined) {
			if (list === null || typeof list !== "object") throw new Error(`the "inputs" of "${name}" are a list of names, or an object of names`);
			for (const [input, spec] of Object.entries(list as Record<string, unknown>)) {
				if (!NAME.test(input)) throw new Error(`"${input}", an input of "${name}", is not a name: lowercase letters, digits and dashes`);
				const one = (spec ?? {}) as Input;
				if (typeof one !== "object") throw new Error(`the input "${input}" of "${name}" is described by an object`);
				if (one.options !== undefined && (!Array.isArray(one.options) || one.options.length === 0 || !one.options.every((option) => typeof option === "string")))
					throw new Error(`the "options" of the input "${input}" of "${name}" are a list of strings`);
				inputs[input] = { ...(one.options === undefined ? {} : { options: [...one.options] }), ...(one.optional === true ? { optional: true } : {}) };
			}
		}
		commands[name] = { run, ...(timeout === undefined ? {} : { timeout }), ...(Object.keys(inputs).length === 0 ? {} : { inputs }) };
	}
	return commands;
}

/** What is wrong with the commands of an app copy, for the publish gate: one sentence each. */
export function commandProblems(root: string, spaces: readonly string[]): string[] {
	const problems: string[] = [];
	for (const space of spaces) {
		const file = join(root, "spaces", space, COMMANDS);
		if (!existsSync(file)) continue;
		try {
			parseCommands(readFileSync(file, "utf8"));
		} catch (error) {
			problems.push(`spaces/${space}/${COMMANDS}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return problems;
}

export type CommandsHost = {
	readonly harness: () => Harness;
	readonly context: Context;
	/** Where work from the space runs, if it says. */
	readonly folder: (space: string) => string | undefined;
	/** Whether the space exists in the published copy. */
	readonly exists: (space: string) => boolean;
};

const running = new Map<string, { child: ChildProcess; stopped: boolean }>();

/** The environment the inputs of a command make, or a sentence saying what is wrong with the values given. */
function inputsOf(name: string, command: Command, values: Record<string, unknown>): Record<string, string> {
	const declared = command.inputs ?? {};
	const env: Record<string, string> = {};
	for (const given of Object.keys(values)) if (!(given in declared)) throw new Error(`"${name}" takes no input "${given}"`);
	for (const [input, spec] of Object.entries(declared)) {
		const raw = values[input];
		const value = raw === undefined || raw === null ? "" : typeof raw === "string" ? raw : typeof raw === "number" || typeof raw === "boolean" ? String(raw) : undefined;
		if (value === undefined) throw new Error(`the input "${input}" of "${name}" is text, a number or true/false`);
		if (value.length > VALUE || value.includes("\0")) throw new Error(`the input "${input}" of "${name}" is too long or holds a NUL`);
		if (value.trim() === "" && spec.optional !== true) throw new Error(`"${name}" needs "${input}"`);
		if (spec.options !== undefined && value !== "" && !spec.options.includes(value))
			throw new Error(`the input "${input}" of "${name}" is one of ${spec.options.map((option) => `"${option}"`).join(", ")}`);
		env[variable(input)] = value;
	}
	return env;
}

/** Starts a command a space declares, with the values of its inputs; resolves once it has started, with its state. */
export async function runCommand(host: CommandsHost, space: string, name: string, values: Record<string, unknown> = {}): Promise<CommandState> {
	if (!host.exists(space)) throw new Error(`there is no space "${space}"`);
	const file = join(LIVE, "spaces", space, COMMANDS);
	if (!existsSync(file)) throw new Error(`the space "${space}" declares no commands (spaces/${space}/${COMMANDS})`);
	const command = parseCommands(readFileSync(file, "utf8"))[name];
	if (command === undefined) throw new Error(`the space "${space}" declares no command "${name}"`);
	const id = `${space}/${name}`;
	if (running.has(id)) throw new Error(`"${name}" is already running`);
	const inputs = inputsOf(name, command, values);
	// A missing folder would fail as "spawn /bin/zsh ENOENT", which blames the shell.
	const cwd = host.folder(space) ?? homedir();
	if (!existsSync(cwd)) throw new Error(`The folder ${cwd} of this space is gone. Move it back, or change the space's folder.`);

	mkdirSync(LOGS, { recursive: true });
	const log = join(LOGS, `${space}-${name}.log`);
	const out = createWriteStream(log, { flags: "w" });
	const key = `${space}/commands/${name}`;
	const state: CommandState = { status: "running", exit: null, startedAt: Date.now(), endedAt: null, tail: [], log };
	let partial = "";
	let written = 0;
	let pending: NodeJS.Timeout | undefined;
	const save = () => as(`command:${space}/${name}`, () => setData(host.harness(), key, JSON.parse(JSON.stringify(state)) as Json, host.context)).catch(() => undefined);
	const soon = () => {
		if (pending !== undefined) return;
		pending = setTimeout(() => ((pending = undefined), (written = Date.now()), void save()), Math.max(0, EVERY - (Date.now() - written)));
	};
	const take = (chunk: Buffer) => {
		out.write(chunk);
		// Carriage returns redraw a line in place (progress bars): only the last drawing of a line is kept.
		const lines = (partial + chunk.toString("utf8")).split("\n").map((line) => line.split("\r").filter((part) => part !== "").pop() ?? "");
		partial = lines.pop() ?? "";
		state.tail = [...state.tail, ...lines.map((line) => line.slice(0, 400))].slice(-TAIL);
		soon();
	};

	const { shell, args } = shellFor(command.run);
	const child = spawn(shell, args, {
		cwd,
		env: { ...process.env, SPACE_ID: space, ...inputs },
		// Its own process group, so Stop ends what it started too.
		detached: true,
		stdio: ["ignore", "pipe", "pipe"],
	});
	const entry = { child, stopped: false };
	running.set(id, entry);
	child.stdout?.on("data", take);
	child.stderr?.on("data", take);
	const timer = command.timeout === undefined ? undefined : setTimeout(() => stop(entry), command.timeout * 60_000);
	const finish = (exit: number | null, error?: Error) => {
		if (!running.has(id) || running.get(id) !== entry) return;
		running.delete(id);
		if (timer !== undefined) clearTimeout(timer);
		if (pending !== undefined) clearTimeout(pending);
		if (partial !== "") state.tail = [...state.tail, partial].slice(-TAIL);
		if (error !== undefined) state.tail = [...state.tail, `could not start: ${error.message}`].slice(-TAIL);
		state.exit = exit;
		state.endedAt = Date.now();
		state.status = entry.stopped ? "stopped" : exit === 0 ? "ok" : "failed";
		out.end();
		void save();
	};
	child.on("error", (error) => finish(null, error));
	child.on("close", (code) => finish(code));
	await save();
	return state;
}

function stop(entry: { child: ChildProcess; stopped: boolean }): void {
	entry.stopped = true;
	const pid = entry.child.pid;
	if (pid === undefined) return;
	// Windows has no process groups to signal (a negative pid is refused): taskkill ends the tree.
	if (WINDOWS) {
		spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => entry.child.kill());
		return;
	}
	try {
		process.kill(-pid, "SIGTERM");
	} catch {
		// Already gone.
	}
	setTimeout(() => {
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			// Gone.
		}
	}, 3000).unref();
}

/** Stops a running command and everything it started. */
export function stopCommand(space: string, name: string): boolean {
	const entry = running.get(`${space}/${name}`);
	if (entry === undefined) return false;
	stop(entry);
	return true;
}

/**
 * After a restart, runs the last brain was in the middle of are over: their states say "stopped" instead of
 * "running" for ever.
 */
export async function settleCommands(host: CommandsHost, spaces: readonly string[], read: (key: string) => Promise<Json>): Promise<void> {
	for (const space of spaces) {
		const file = join(LIVE, "spaces", space, COMMANDS);
		if (!existsSync(file)) continue;
		let names: string[];
		try {
			names = Object.keys(parseCommands(readFileSync(file, "utf8")));
		} catch {
			continue;
		}
		for (const name of names) {
			const key = `${space}/commands/${name}`;
			const state = (await read(key).catch(() => null)) as CommandState | null;
			if (state?.status === "running" && !running.has(`${space}/${name}`))
				await setData(host.harness(), key, { ...state, status: "stopped", endedAt: Date.now() } as unknown as Json, host.context);
		}
	}
}

/** Stops every command, as the brain exits. */
export function stopAll(): void {
	for (const entry of running.values()) stop(entry);
}
