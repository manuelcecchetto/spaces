// Crash reports, sent only with the person's yes. The window's program writes a log when it panics and when its brain
// ends without being asked (`src/crash.rs`); the brain writes one for an error that ends it (`brainCrashed`) and for a
// view that fails to render (`renderFailed`). Those logs stay on the computer as they are, paths and all.
//
// Each log is made into a report with nothing of the person in it (`scrub`): no path under their home folder, no
// name of theirs or of their computer, no address, email or token, no id of their spaces or keys of their data, and
// no quoted text from a message (what a panic quotes may be theirs). The report is written beside the logs, in
// `reports/<log>.json`, where the person can read exactly what would leave the computer.
//
// Whether reports are sent is config.json's `crashReports`: absent until the person is asked, which the window does
// once, the first time a report waits (`crash-reports` topic); false or true from then on, and Settings › General
// changes it. Off unless they said yes. Sending is a stub for now (`send`): each report is a line of
// `reports/outbox.jsonl`, where an upload to a real endpoint will go.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { join } from "node:path";
import { APP, HOME, readConfig } from "./home.ts";
import { listSpaces } from "./app.ts";
import { LOGS_DIR } from "./system.ts";
import { publish, seed } from "./topics.ts";

/** Where the crash logs are: the window names it (a scratch home's own `logs`), else the installed app's logs. */
export const CRASH_DIR = process.env.SPACES_CRASH_DIR ?? LOGS_DIR;
/** The reports made of them, and what was sent. */
export const REPORTS_DIR = join(CRASH_DIR, "reports");
/** The stub's upload: one JSON line per report sent. */
export const OUTBOX = join(REPORTS_DIR, "outbox.jsonl");
/** Which logs are done with (sent, or made while reports were off), so none is reported twice. */
const STATE = join(HOME, "crash-reports.json");
/** Logs older than this are not reported: they are from before the person could be asked. */
const MAX_AGE = 30 * 24 * 3_600_000;
/** A report is cut to this many characters. */
const LIMIT = 16_000;

type Report = { id: string; kind: "panic" | "brain" | "render"; version: string | null; platform: string; arch: string; at: number; text: string };

/** The words of the person's own that a report must not carry, longest first. */
function personal(): { paths: [string, string][]; words: string[]; spaces: string[] } {
	const home = homedir();
	const paths: [string, string][] = [
		[CRASH_DIR, "<logs>"],
		[HOME, "<spaces-home>"],
		[home, "~"],
	];
	const user = (() => {
		try {
			return userInfo().username;
		} catch {
			return "";
		}
	})();
	const host = hostname();
	const words = [user, host, host.split(".")[0] ?? ""].filter((word) => word.length >= 3);
	const spaces = new Set(listSpaces());
	try {
		for (const id of readdirSync(join(APP, "spaces"))) spaces.add(id);
	} catch {
		// No app yet.
	}
	return { paths: paths.sort((a, b) => b[0].length - a[0].length), words, spaces: [...spaces].filter((id) => /^[a-z0-9][a-z0-9-]*$/.test(id)) };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A log as a report may carry it. Lines of a backtrace (`  12: …`, `at …`) keep their code; every other line loses
 * what it quotes. Exported for the tests (`brain/test/crash-reports.test.ts`).
 */
export function scrub(text: string, own = personal()): string {
	let out = text;
	for (const [path, as] of own.paths) if (path.length > 1) out = out.split(path).join(as);
	out = out
		// Any other home folder, on a Mac, Linux or Windows, and the system's temporary folders.
		.replace(/\/(Users|home)\/[^/\s:"'`)]+/g, "~")
		.replace(/[A-Za-z]:\\Users\\[^\\\s:"'`)]+/gi, "~")
		.replace(/\/(private\/)?var\/folders\/[^\s:"'`)]+/g, "<temp>")
		.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "<email>")
		.replace(/\b(sk-(ant-|proj-)?[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|xox[abposr]-[0-9A-Za-z-]{10,}|AKIA[0-9A-Z]{16})\b/g, "<token>")
		.replace(/Bearer [A-Za-z0-9._~+/-]{16,}/g, "Bearer <token>")
		.replace(/\b(?!127\.)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, "<address>")
		.replace(/\b[a-z0-9-]+\.ts\.net\b/gi, "<address>");
	// Where the build was made is the builder's, not the person's: a frame says only the crate and the file.
	out = out
		.replace(/~\/\.cargo\/registry\/src\/[^/\s]+\//g, "<crates>/")
		.replace(/(~|<spaces-home>)\/\S*?\/(vendor|src)\//g, "./$2/")
		.replace(/\/\S*?\/rustlib\/src\/rust\//g, "<rust>/");
	for (const word of own.words) out = out.replace(new RegExp(`\\b${escape(word)}\\b`, "gi"), "<name>");
	// A space's id names what the person keeps: in a path of the app (`spaces/<id>`) and as the owner of a data key
	// (`<id>/<name>`). Elsewhere the same word ("run", "design") is code's.
	if (own.spaces.length > 0) {
		const ids = own.spaces.sort((a, b) => b.length - a.length).map(escape).join("|");
		out = out.replace(new RegExp(`(spaces[/\\\\])(${ids})\\b`, "g"), "$1<space>").replace(new RegExp(`(^|[\\s"'\`(=])(${ids})/[a-z0-9][a-z0-9-]*`, "gm"), "$1<space>/<key>");
	}
	const frame = /^\s*(\d+:\s|at\s)/;
	out = out
		.split("\n")
		.map((line) => (frame.test(line) ? line : line.replace(/"[^"\n]*"/g, '"…"').replace(/'[^'\n]*'/g, "'…'").replace(/`[^`\n]*`/g, "`…`")))
		.join("\n");
	return out.length > LIMIT ? `${out.slice(0, LIMIT)}\n… cut` : out;
}

type State = { done: string[] };
const readState = (): State => {
	try {
		const value = JSON.parse(readFileSync(STATE, "utf8")) as Partial<State>;
		return { done: Array.isArray(value.done) ? value.done.filter((name) => typeof name === "string") : [] };
	} catch {
		return { done: [] };
	}
};
const writeState = (state: State) => writeFileSync(STATE, `${JSON.stringify(state)}\n`);

/** The crash logs not yet done with, oldest first. */
function waiting(): string[] {
	if (!existsSync(CRASH_DIR)) return [];
	const done = new Set(readState().done);
	const now = Date.now();
	return readdirSync(CRASH_DIR)
		.filter((name) => /^crash-\d+(-[a-z]+)?\.log$/.test(name) && !done.has(name))
		.filter((name) => {
			try {
				return now - statSync(join(CRASH_DIR, name)).mtimeMs < MAX_AGE;
			} catch {
				return false;
			}
		})
		.sort();
}

/** The report of one log, written to `reports/` for the person to read. */
function report(name: string): Report {
	const raw = readFileSync(join(CRASH_DIR, name), "utf8");
	const kind = name.endsWith("-brain.log") ? "brain" : name.endsWith("-render.log") ? "render" : "panic";
	const at = Number(/^crash-(\d+)/.exec(name)?.[1] ?? 0);
	const made: Report = {
		id: createHash("sha256").update(name + raw).digest("hex").slice(0, 16),
		kind,
		version: /^Spaces (\S+)/.exec(raw)?.[1] ?? process.env.SPACES_VERSION ?? null,
		platform: process.platform,
		arch: process.arch,
		at,
		text: scrub(raw),
	};
	mkdirSync(REPORTS_DIR, { recursive: true });
	writeFileSync(join(REPORTS_DIR, name.replace(/\.log$/, ".json")), `${JSON.stringify(made, null, 2)}\n`);
	return made;
}

/**
 * Sends a report. A stub until there is an endpoint: it appends the report to `reports/outbox.jsonl`. The real one
 * POSTs the same JSON, with nothing in the request that names the person (no account, no id of this computer).
 */
function send(made: Report): void {
	appendFileSync(OUTBOX, `${JSON.stringify(made)}\n`);
}

let sent = 0;
/**
 * Makes a report of each log that waits; with the person's yes sends them, with their no marks them done unsent, and
 * before they were asked leaves them waiting. Then says on the `crash-reports` topic what waits.
 */
export function settleCrashReports(): void {
	const consent = readConfig().crashReports;
	const names = waiting();
	const done = readState().done;
	for (const name of names) {
		try {
			const made = report(name);
			if (consent === true) {
				send(made);
				sent += 1;
			}
		} catch (error) {
			console.error(`the crash log ${name} could not be reported: ${String(error)}`);
		}
		if (consent !== undefined) done.push(name);
	}
	if (consent !== undefined && names.length > 0) writeState({ done: done.slice(-500) });
	publish("crash-reports", { consent: consent ?? null, waiting: consent === undefined ? names.length : 0, sent, reports: REPORTS_DIR });
}

seed("crash-reports", { consent: readConfig().crashReports ?? null, waiting: 0, sent: 0, reports: REPORTS_DIR });

/** A log of an error that is about to end the brain, so the window's own log of its end (`crash.rs`) is not needed. */
export function brainCrashed(error: unknown): void {
	try {
		const at = Math.floor(Date.now() / 1000);
		const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
		mkdirSync(CRASH_DIR, { recursive: true });
		writeFileSync(join(CRASH_DIR, `crash-${at}-brain.log`), `Spaces ${process.env.SPACES_VERSION ?? "?"} brain failed at ${at} (unix)\n${text}\n`);
	} catch {
		// Ending anyway.
	}
}

/** Render failures already logged in this run, by their first line, and how many today. */
const rendered = new Set<string>();
let renderDay = "";
let renderCount = 0;
/**
 * A view that failed to render (`render failed: …`, logged by the window's runtime): logged once per message per run,
 * ten a day at most, since a space the agent is building may fail many times.
 */
export function renderFailed(line: string): void {
	const first = line.split("\n")[0] ?? line;
	if (rendered.has(first)) return;
	const day = new Date().toISOString().slice(0, 10);
	if (day !== renderDay) {
		renderDay = day;
		renderCount = 0;
	}
	if (renderCount >= 10) return;
	rendered.add(first);
	renderCount += 1;
	try {
		const at = Math.floor(Date.now() / 1000);
		mkdirSync(CRASH_DIR, { recursive: true });
		writeFileSync(join(CRASH_DIR, `crash-${at}-render.log`), `Spaces ${process.env.SPACES_VERSION ?? "?"} view failed to render at ${at} (unix)\n${line}\n`);
		settleCrashReports();
	} catch (error) {
		console.error(`a render failure could not be kept: ${String(error)}`);
	}
}
