// One updater: what it says about itself, and one run of it in a process of its own (update-run.ts).
import { fork } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Json } from "./rpc.ts";

const RUNNER = join(import.meta.dirname, "update-run.ts");
const FENCE = join(import.meta.dirname, "fence.ts");
/** The file of a space that keeps its data up to date. */
export const UPDATER = "update.js";

const MINUTE = 60_000;
const UNITS: Record<string, number> = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE };
/** What a run gets when it says nothing: today's values (`updates.ts` used to fix them). */
export const RETRIES = [1, 2, 4, 8, 15].map((minutes) => minutes * MINUTE);
export const LIMIT = 5 * MINUTE;
/** The names of the weekdays as `days` takes them, Sunday first as `Date.getDay()` counts. */
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** What the environment of a fenced run holds besides what it declares: nothing that is a secret. */
const PLAIN_ENV = ["PATH", "HOME", "TMPDIR", "TZ", "LANG", "LC_ALL"];

/** When an updater runs, and what it needs. */
export type Plan = {
	/** Milliseconds between runs. */
	readonly every?: number;
	/** Times of day it runs at, as "HH:MM". */
	readonly at?: readonly string[];
	/** Files it runs on a change to, by their full paths: the log of a long command, an export another program writes. */
	readonly follows?: readonly string[];
	/** The names of the secrets it reads. */
	readonly secrets: readonly string[];
	/** The weekdays it runs on (0 is Sunday), when it says; every day otherwise. */
	readonly days?: readonly number[];
	/** The waits before a failed run is tried again, in milliseconds. */
	readonly retries: readonly number[];
	/** The longest one run may take, in milliseconds. */
	readonly timeout: number;
	/** What it may reach beyond its own folder and the network, as it declared (`reads`, `writes`, `runs`, `env`). */
	readonly needs: Needs;
	/** The cadence in words: "every 15m", "at 08:00". */
	readonly label: string;
};

/** What an updater declares it needs beyond its folder, `fetch`, its data and its secrets. */
export type Needs = {
	/** Files and folders it reads, by their full paths. */
	readonly reads: readonly string[];
	/** Files and folders it writes. */
	readonly writes: readonly string[];
	/** It starts other programs (`export const runs = true`): what they do is not fenced. */
	readonly runs: boolean;
	/** Names of environment variables it is handed. */
	readonly env: readonly string[];
};
/** How a run is fenced: `fenced` false for one that runs other programs, or from before the fence (`legacy`). */
export type Fence = { readonly fenced: boolean; readonly legacy?: boolean };

type Described = {
	every: unknown;
	at: unknown;
	follows: unknown;
	secrets: unknown;
	reads: unknown;
	writes: unknown;
	runs: unknown;
	env: unknown;
	days: unknown;
	retries: unknown;
	timeout: unknown;
	update: boolean;
};
type Message =
	| { described: Described }
	| { call: number; method: string; params: Record<string, Json> }
	| { done: true }
	| { failed: string };

export type Run = {
	/** Why it failed, when it did. */
	readonly error?: string;
	/** What it printed, the last lines. */
	readonly log: string;
};

type Options = {
	readonly secrets?: Record<string, string>;
	/** The files it follows, handed to it as `files`. */
	readonly files?: readonly string[];
	/** Why it runs, which space it is of and how its last run went, handed to it as they are. */
	readonly context?: Record<string, Json>;
	readonly onCall?: (method: string, params: Record<string, Json>) => Promise<Json>;
	readonly timeout: number;
	/** What it may reach; without it (or with `fenced` false) it runs with the brain's rights, as before the fence. */
	readonly needs?: Needs;
	readonly fence?: Fence;
};

/** A path from / or ~/ as a full path. */
const full = (path: string) => (path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

/**
 * How the process of a run is started. Fenced (Node's permission model and `fence.ts`): it reads the runner, its own
 * folder, the files it follows and what it declares; writes only what it declares; starts no program or worker; and
 * gets an environment of `PLAIN_ENV` and what it declares, so no secret of the brain's environment, no
 * `SPACES_HOME`. Describing (`network` false) reads only its folder and never connects: it runs at a publish's check,
 * before anything is committed.
 */
export function forkOptions(file: string, needs: Needs | undefined, fence: Fence | undefined, network: boolean, follows: readonly string[] = []): { execArgv: string[]; env: NodeJS.ProcessEnv } {
	// One that starts other programs is not fenced at all: what it starts has every right, and needs the person's
	// environment (a `gh` signed in by its token, a cloud CLI).
	if (needs === undefined || needs.runs || fence?.fenced === false) return { execArgv: [], env: process.env };
	const reads = [RUNNER, FENCE, `${dirname(file)}/`, ...follows, ...needs.reads.map(full)];
	const execArgv = [
		"--permission",
		"--disable-warning=SecurityWarning",
		...reads.map((path) => `--allow-fs-read=${path}`),
		...needs.writes.map((path) => `--allow-fs-write=${full(path)}`),
	];
	const env: NodeJS.ProcessEnv = { SPACES_FENCE_NETWORK: network ? "1" : "0" };
	for (const name of [...PLAIN_ENV, ...needs.env]) if (process.env[name] !== undefined) env[name] = process.env[name];
	return { execArgv, env };
}

/** What a run is given while it is only described: its own folder, nothing more. */
const DESCRIBING: Needs = { reads: [], writes: [], runs: false, env: [] };

/** Runs the file in its process. Resolves with what it described when asked to, and with how the run went. */
function start(mode: "describe" | "run", given: string, options: Options): Promise<Run & { described?: Described }> {
	// Its real path: the fence allows paths as they are, and a folder reached through a link (/var is /private/var)
	// would be refused while Node resolves the import.
	let file = given;
	try {
		file = realpathSync(given);
	} catch {
		// Not there: the run says so.
	}
	return new Promise((resolve) => {
		const fenced = forkOptions(file, options.needs, options.fence, mode === "run", options.files);
		const child = fork(RUNNER, [mode, file], { cwd: dirname(file), silent: true, serialization: "json", ...fenced });
		const lines: string[] = [];
		const print = (chunk: Buffer) => {
			lines.push(...chunk.toString("utf8").split("\n").filter((line) => line.trim() !== ""));
			lines.splice(0, Math.max(0, lines.length - 40));
		};
		child.stdout?.on("data", print);
		child.stderr?.on("data", print);
		let described: Described | undefined;
		let error: string | undefined;
		let finished = false;
		const timer = setTimeout(() => {
			error = `it was stopped after ${Math.round(options.timeout / 1000)} seconds without finishing`;
			child.kill("SIGKILL");
		}, options.timeout);
		child.on("message", (message: Message) => {
			if ("described" in message) described = message.described;
			else if ("done" in message) finished = true;
			else if ("failed" in message) error = message.failed;
			else if ("call" in message && options.onCall !== undefined)
				options.onCall(message.method, message.params).then(
					(value) => child.connected && child.send({ reply: message.call, value }),
					(failure) =>
						child.connected &&
						child.send({ reply: message.call, error: failure instanceof Error ? failure.message : String(failure) }),
				);
		});
		child.on("error", (failure) => (error ??= String(failure)));
		child.on("close", (code) => {
			clearTimeout(timer);
			if (error === undefined && !finished && described === undefined) error = `its process ended with code ${code}`;
			// Paths of the copy it ran from mean nothing to the reader.
			const tidy = (text: string) =>
				[dirname(file), dirname(given)].reduce((cut, folder) => cut.replaceAll(`file://${folder}/`, "").replaceAll(`${folder}/`, ""), text);
			resolve({ error: error === undefined ? undefined : tidy(error), log: tidy(lines.join("\n")), described });
		});
		if (mode === "run")
			child.send({ start: { secrets: options.secrets ?? {}, files: options.files ?? [], context: options.context ?? {}, needs: options.needs ?? null } });
	});
}

/** A number of milliseconds as the cadence it was written as: "15m", "2h". */
function length(ms: number): string {
	for (const unit of ["d", "h", "m"]) if (ms % UNITS[unit] === 0) return `${ms / UNITS[unit]}${unit}`;
	return `${Math.round(ms / MINUTE)}m`;
}

/**
 * Loads an updater and reads what it exports: `every` ("15m", "2h", "1d"), `at` ("08:00", or several) or `follows`
 * (a file, or several), on which `days` ("mon"…"sun"), the `secrets` it reads, what it reaches beyond its folder
 * (`reads`, `writes`, `runs`, `env`), how a failed run is tried again (`retries`) and how long one may take
 * (`timeout`), and the function that does the update. Throws with what is wrong, in words for its author.
 */
export async function describe(file: string, fence?: Fence): Promise<Plan> {
	// Loading it runs its top level: fenced to its own folder with no network, as a publish checks it before anything
	// is committed. One from before the fence (`fenced` false) is loaded as it was.
	const { described, error, log } = await start("describe", file, { timeout: 20_000, needs: DESCRIBING, fence });
	if (described === undefined) throw new Error(`it could not be loaded: ${error ?? "no reason given"}${log === "" ? "" : `\n${log}`}`);
	if (!described.update) throw new Error("it must `export default async function update({ data, fetch, secret, notify }) { ... }`");

	let every: number | undefined;
	if (described.every !== null) {
		const match = typeof described.every === "string" ? /^(\d+)\s*(m|h|d)$/.exec(described.every.trim()) : null;
		if (match === null) throw new Error(`\`every\` is a number and m, h or d, such as "15m", "2h" or "1d"; got ${JSON.stringify(described.every)}`);
		every = Number(match[1]) * UNITS[match[2]];
		if (every < MINUTE) throw new Error('the shortest `every` is "1m"');
	}
	let at: string[] | undefined;
	if (described.at !== null) {
		const times = Array.isArray(described.at) ? described.at : [described.at];
		for (const time of times)
			if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
				throw new Error(`\`at\` is a time of day as "HH:MM", such as "08:00", or a list of them; got ${JSON.stringify(time)}`);
		if (times.length === 0) throw new Error("`at` lists no time");
		at = [...(times as string[])].sort();
	}
	let follows: string[] | undefined;
	if (described.follows !== null) {
		const files = Array.isArray(described.follows) ? described.follows : [described.follows];
		follows = files.map((path) => {
			const full = typeof path === "string" && path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
			if (typeof full !== "string" || !isAbsolute(full))
				throw new Error(`\`follows\` is the full path of a file, from / or ~/, or a list of them; got ${JSON.stringify(path)}`);
			return full;
		});
		if (follows.length === 0) throw new Error("`follows` lists no file");
	}
	if (every === undefined && at === undefined && follows === undefined)
		throw new Error(
			'it must say when it runs: `export const every = "15m"`, `export const at = "08:00"` or `export const follows = "~/path/to/run.log"`',
		);
	const secrets = described.secrets ?? [];
	if (!Array.isArray(secrets) || secrets.some((name) => typeof name !== "string"))
		throw new Error('`secrets` is a list of names, such as `export const secrets = ["openweather"]`');
	const paths = (name: "reads" | "writes"): string[] => {
		const given = described[name] ?? [];
		const list = Array.isArray(given) ? given : [given];
		for (const path of list)
			if (typeof path !== "string" || !isAbsolute(full(path)))
				throw new Error(`\`${name}\` is the full path of a file or folder, from / or ~/, or a list of them; got ${JSON.stringify(path)}`);
		return list as string[];
	};
	const reads = paths("reads");
	const writes = paths("writes");
	if (described.runs !== null && typeof described.runs !== "boolean") throw new Error("`runs` is true for an updater that starts other programs, such as `gh`");
	const env = described.env ?? [];
	if (!Array.isArray(env) || env.some((name) => typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))
		throw new Error('`env` is a list of names of environment variables, such as `export const env = ["XDG_CONFIG_HOME"]`');
	let days: number[] | undefined;
	if (described.days !== null) {
		const given = Array.isArray(described.days) ? described.days : [described.days];
		days = given.map((day) => {
			const at = typeof day === "string" ? DAYS.indexOf(day.trim().toLowerCase().slice(0, 3)) : -1;
			if (at < 0) throw new Error(`\`days\` names weekdays, such as ["mon", "tue", "wed", "thu", "fri"]; got ${JSON.stringify(day)}`);
			return at;
		});
		if (days.length === 0) throw new Error("`days` lists no day");
		days = [...new Set(days)].sort();
	}
	const span = (value: unknown, name: string): number => {
		const match = typeof value === "string" ? /^(\d+)\s*(s|m|h)$/.exec(value.trim()) : null;
		if (match === null) throw new Error(`\`${name}\` is a number and s, m or h, such as "30s", "15m" or "1h"; got ${JSON.stringify(value)}`);
		return Number(match[1]) * (match[2] === "s" ? 1000 : match[2] === "m" ? MINUTE : 60 * MINUTE);
	};
	const retries = described.retries === null ? RETRIES : (Array.isArray(described.retries) ? described.retries : [described.retries]).map((wait) => span(wait, "retries"));
	if (retries.some((wait) => wait < MINUTE)) throw new Error('the shortest wait in `retries` is "1m"');
	const timeout = described.timeout === null ? LIMIT : span(described.timeout, "timeout");
	if (timeout < 1000 || timeout > 24 * 60 * MINUTE) throw new Error('`timeout` is between "1s" and "24h"');
	const label = [
		every === undefined ? [] : [`every ${length(every)}`],
		at === undefined ? [] : [`at ${at.join(", ")}`],
		days === undefined ? [] : [`on ${days.map((day) => DAYS[day]).join(", ")}`],
		follows === undefined ? [] : [`when ${follows.map((path) => basename(path)).join(" or ")} changes`],
	]
		.flat()
		.join(" and ");
	return {
		every,
		at,
		follows,
		secrets: secrets as string[],
		days,
		retries,
		timeout,
		needs: { reads, writes, runs: described.runs === true, env: env as string[] },
		label,
	};
}

/** Runs an updater once. `onCall` answers what it asks of the brain. */
export const runUpdater = (file: string, options: Omit<Required<Options>, "fence"> & { fence?: Fence }): Promise<Run> => start("run", file, options);
