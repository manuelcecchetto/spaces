// How clients talk to this process: JSON lines, a request with an id answered by one response with the same id.
// The host is on stdio (stdout carries nothing else; logs go to stderr). Anything else that runs as the same person,
// such as a script or a test, connects to a socket in the app's home and speaks the same lines.
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, chmodSync, rmSync } from "node:fs";
import { device, fromDevice } from "./device.ts";
import { WINDOWS } from "./system.ts";
import { createServer } from "node:net";
import { StringDecoder } from "node:string_decoder";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Handler = (params: Record<string, Json>) => Promise<Json | undefined> | Json | undefined;

/** A file that gets a line per answered request, for measuring what a window asks (SPACES_RPC_LOG; off otherwise). */
const RPC_LOG = process.env.SPACES_RPC_LOG;

function logRequest(request: { method: string; params?: Record<string, Json> | null }, sent: number, result: Json | undefined, ms: number): void {
	const params = request.params ?? {};
	const entry = { t: Date.now(), m: request.method, topic: params.topic ?? params.chat ?? params.name ?? null, rev: params.rev ?? null, req: sent, res: JSON.stringify(result ?? null).length, ms: Number(ms.toFixed(2)) };
	appendFileSync(RPC_LOG as string, `${JSON.stringify(entry)}\n`);
}

const handlers = new Map<string, Handler>();
/** What a method is for, in a line, for `brain.describe`. */
const abouts = new Map<string, string>();
/**
 * The methods only this computer may call (`{ hostOnly: true }` on `handle`): pairing and forgetting devices, the
 * secrets, starting over, playing input into the window, signing out of a provider. A paired device's request for one
 * is refused here, in one place (`refused`), whatever path it takes: its own request, an addition's `brain.call` it set
 * off, a page it shows. No roles: a device may call everything else, as this computer's window does.
 */
const hostOnly = new Set<string>();

export function handle(method: string, handler: Handler, about?: string, options?: { hostOnly?: boolean }): void {
	handlers.set(method, handler);
	if (about !== undefined) abouts.set(method, about);
	else abouts.delete(method);
	if (options?.hostOnly === true) hostOnly.add(method);
	else hostOnly.delete(method);
}

/** Whether only this computer may call `method`. */
export const isHostOnly = (method: string): boolean => hostOnly.has(method);

/**
 * What a paired device may ask, beyond `hostOnly`: set by `shown.ts`, which knows what is shared with each device.
 * It throws to refuse, may rewrite the params (a topic not shared becomes one that stays empty), and may give a
 * function that trims the answer (the files of spaces not shared). One that `decides` may still refuse, once it has
 * read what the answer depends on.
 */
type Trim = ((result: Json) => Json | Promise<Json>) & { decides?: boolean };
type Gate = (method: string, params: Record<string, Json>) => Trim | undefined;
let gate: Gate | undefined;
export const setGate = (next: Gate | undefined): void => void (gate = next);

/** Throws when a paired device's work asks for a method only this computer may call. */
function refused(method: string): void {
	if (hostOnly.has(method) && device() !== null)
		throw new Error(`${method} is for the computer Spaces runs on, and this was asked from another device: do it there.`);
}

/** Takes a method away: what the app added to the brain, before it is loaded anew (`additions.ts`). */
export function unhandle(method: string): void {
	handlers.delete(method);
	abouts.delete(method);
	hostOnly.delete(method);
}

export const isHandled = (method: string): boolean => handlers.has(method);

// The brain answers before all of it is loaded (`main.ts`). Until it is, a method nobody handles yet is one that is
// still to come: its request waits instead of failing.
let settle: () => void = () => undefined;
let loading = true;
const loaded = new Promise<void>((resolve) => (settle = resolve));

/** Every method is registered: the requests that waited for theirs are answered. */
export function settled(): void {
	loading = false;
	settle();
}

/** Resolves once every method is registered. */
export const whenSettled = (): Promise<void> => loaded;

/** Every method a client can call, with what it is for when that was said. */
export const methods = (): { name: string; about: string | null; hostOnly: boolean }[] =>
	[...handlers.keys()].sort().map((name) => ({ name, about: abouts.get(name) ?? null, hostOnly: hostOnly.has(name) }));

/** Runs a method as a client's request would, for the pages of the spaces (`pages.ts`), which reach a few of them. */
export async function invoke(method: string, params: Record<string, Json>): Promise<Json> {
	const handler = handlers.get(method);
	if (handler === undefined) throw new Error(`unknown method ${method}`);
	refused(method);
	// A device's page reaches methods through here (`pages.ts`): it is refused what is not shared, as its window is.
	const trim = gate?.(method, params);
	const result = (await handler(params)) ?? null;
	return trim === undefined ? result : await trim(result);
}

/** Whether a paired device may ask `method` with no params, for paths that are not a method (a page's `here`). */
export const allowed = (method: string, params: Record<string, Json> = {}): boolean => {
	try {
		return gate?.(method, { ...params })?.decides !== true;
	} catch {
		return false;
	}
};

/** The same, waiting for a gate that has to read something first (whether a shared space holds an upload). */
export const allowedOnceRead = async (method: string, params: Record<string, Json> = {}): Promise<boolean> => {
	try {
		const trim = gate?.(method, { ...params });
		if (trim?.decides === true) await trim(null);
		return true;
	} catch {
		return false;
	}
};

/**
 * Who a request comes from: "host" for this Mac (its window, its scripts, the socket only this person can open), a
 * paired device's id for a request over its sealed connection (`remote.ts`), and for the brain's own work what does it
 * (`agent:<chat>`, `update:<space>`, `command:<space>/<name>`, `addition:<file>`). It goes with the request through
 * every await, so a handler asks `caller()` instead of being handed it. The brain only passes it on: what it means
 * (a person, a name, a face) is for the app.
 */
const callers = new AsyncLocalStorage<string>();
export const caller = (): string => callers.getStore() ?? "host";
/** Runs `work` as `by`: what it writes is stamped with that. */
export const as = <T>(by: string, work: () => T): T => callers.run(by, work);

/**
 * Answers one request line with `reply`: for the window, local clients and paired devices (`remote.ts`) alike. A
 * device's request is marked as such for everything it sets off (`device.ts`): it may not act on this computer.
 */
export const answer = (line: string, reply: (message: object) => void, by = "host", closed?: AbortSignal): Promise<void> =>
	by === "host" ? callers.run(by, () => dispatch(line, reply)) : fromDevice(by, () => callers.run(by, () => dispatch(line, reply, closed)));

/** Remote watches and forwarded waits belong to their socket. Accepted writes and agent work outlive it. */
const watchConnection = new AsyncLocalStorage<AbortSignal>();
export const watchSignal = (): AbortSignal | undefined => watchConnection.getStore();

async function dispatch(line: string, reply: (message: object) => void, closed?: AbortSignal): Promise<void> {
	let id: number | undefined;
	try {
		const request = JSON.parse(line) as { id: number; method: string; params?: Record<string, Json> | null };
		id = request.id;
		if (loading && !handlers.has(request.method)) await loaded;
		const handler = handlers.get(request.method);
		if (handler === undefined) throw new Error(`unknown method ${request.method}`);
		refused(request.method);
		const params = request.params ?? {};
		const trim = gate?.(request.method, params);
		const started = performance.now();
		const watch = request.method === "watch" || request.method === "chat.watch" || request.method === "through.call";
		const run = () => handler(params);
		const answered = await (watch && closed ? watchConnection.run(closed, run) : run());
		const result = trim === undefined ? answered : await trim(answered ?? null);
		if (RPC_LOG !== undefined) logRequest(request, line.length, result, performance.now() - started);
		reply({ id, result: result ?? null });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (id === undefined) console.error(`dropped a malformed request: ${message}`);
		else reply({ id, error: message });
	}
}

/**
 * JSON the window can read: half of a split emoji, which JavaScript writes as an escape of its own (`\ud83d`), makes
 * the kernel refuse the whole answer, so whoever waited for it (the list of chats, at start) waited for good.
 */
export const readable = (json: string): string =>
	/\\ud[89a-f]/.test(json) ? json.replace(/\\(?:\\|ud[89a-f][0-9a-f]{2})/g, (one) => (one === "\\\\" ? one : "\\ufffd")) : json;

/** One message per line. JSON leaves U+2028 and U+2029 unescaped, so they are escaped here: a reader that also ends
 * lines at them, as Node's readline does, still reads one message. */
export const line = (message: object): string =>
	`${readable(JSON.stringify(message)).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")}\n`;

/** Calls `each` with every line `input` sends, ended by "\n" alone. Node's readline is not used: it also ends a line at
 * U+2028, which a request's JSON may hold unescaped (pasted text does), and it passes the stream's errors on to an
 * interface nobody listens to, so a client gone while it was answered (EPIPE) would stop the whole process. */
export function readLines(input: NodeJS.ReadableStream, each: (line: string) => void, limit = Infinity): void {
	const decoder = new StringDecoder("utf8");
	let rest = "";
	let overflow = false;
	// Untrusted transports can bound an unfinished line. Discard its entire tail, never parse it as a new request.
	function deliver(one: string) {
		if (overflow || one.length > limit) each("");
		else if (one.trim() !== "") each(one);
		overflow = false;
	}
	input.on("data", (chunk: Buffer | string) => {
		rest += typeof chunk === "string" ? chunk : decoder.write(chunk);
		let end = rest.indexOf("\n");
		while (end >= 0) {
			const one = rest.slice(0, end);
			rest = rest.slice(end + 1);
			deliver(one);
			end = rest.indexOf("\n");
		}
		if (rest.length > limit) {
			overflow = true;
			rest = "";
		}
	});
	input.on("end", () => {
		rest += decoder.end();
		deliver(rest);
		rest = "";
	});
}

/** Serves the host on stdio. Resolves when it closes stdin, which is how it asks this process to stop. */
export function serve(): Promise<void> {
	const reply = (message: object) => process.stdout.write(line(message));
	// A host that went away takes no more answers. Its closing of stdin is what ends this process, in order.
	process.stdout.on("error", () => undefined);
	process.stdin.on("error", () => undefined);
	readLines(process.stdin, (request) => void dispatch(request, reply));
	return new Promise((resolve) => {
		process.stdin.once("end", resolve);
		process.stdin.once("close", resolve);
	});
}

/** Serves other local clients on a socket only this person can open. Returns how to stop. */
export function listen(path: string): () => void {
	if (!WINDOWS) rmSync(path, { force: true });
	const server = createServer((connection) => {
		const reply = (message: object) => {
			if (!connection.destroyed) connection.write(line(message));
		};
		// A client that goes away while it is answered (EPIPE) is only that client gone.
		connection.on("error", () => connection.destroy());
		readLines(connection, (request) => void dispatch(request, reply));
	});
	server.on("error", (error) => console.error(`the socket ${path} is unavailable: ${error.message}`));
	// A named pipe on Windows is this person's by default; a socket file is made theirs alone.
	server.listen(path, () => WINDOWS || chmodSync(path, 0o600));
	return () => {
		server.close();
		if (!WINDOWS) rmSync(path, { force: true });
	};
}
