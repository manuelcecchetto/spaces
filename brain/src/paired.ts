// The computers this one is paired to as a client: their brains, reached by this brain over the same sealed link a
// window uses (`remote.ts` serves it, `src/remote.rs` dials it for the window).
//
// A desktop keeps each pairing in a home of its own beside this one (`<home> Client`, `<home> Client 2`, written by
// `src/sides.rs`), holding `pairing.json`: the port, the addresses, the device id and its key. This file reads those
// and opens a session when one is needed, so this computer's own agent can work in the spaces another computer shares
// with it: the person's own AI, with their own model and account, on someone else's spaces. What it may reach is the
// other computer's to decide: every request is checked there (`gate` in that brain's `shown.ts`), so nothing here is
// a permission. A space id from another computer is never one of this computer's own: it is named with its computer.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { basename, dirname, join } from "node:path";
import { HOME } from "./home.ts";
import { Frames, open, seal, sessionKeys, watchful } from "./remote.ts";
import type { Json } from "./rpc.ts";

/** A pairing as `src/remote.rs` keeps it. */
export type Pairing = { port: number; hosts: string[]; id: string; key: string; name?: string; host?: string };

/** One paired computer: its id here (the folder of its home, as `src/sides.rs` names a side), name and pairing. */
export type Paired = { readonly side: string; readonly name: string; readonly pairing: Pairing };

/** The most computers a desktop is paired with (`MOST` in src/sides.rs). */
const MOST = 32;

/** The homes a desktop keeps its pairings in, beside its own: `<home> Client`, then `<home> Client 2`… */
function pairedHomes(home = HOME): string[] {
	const base = `${basename(home)} Client`;
	return Array.from({ length: MOST }, (_, n) => join(dirname(home), n === 0 ? base : `${base} ${n + 1}`));
}

/** Every computer this one is paired to, read from disk each time: a pairing made or forgotten is seen at once. */
export function pairedComputers(home = HOME): Paired[] {
	const found: Paired[] = [];
	for (const dir of pairedHomes(home)) {
		const file = join(dir, "pairing.json");
		if (!existsSync(file)) continue;
		try {
			const pairing = JSON.parse(readFileSync(file, "utf8")) as Pairing;
			if (pairing.host != null && typeof pairing.host !== "string") continue;
			if (typeof pairing.port !== "number" || !Array.isArray(pairing.hosts) || typeof pairing.id !== "string" || typeof pairing.key !== "string") continue;
			found.push({ side: basename(dir), name: pairing.name ?? "Another computer", pairing });
		} catch {
			// A pairing being written, or a damaged one: not this computer's to repair.
		}
	}
	return found;
}

/** A computer, not its reusable pairing slot. Same identity as data_home in src/sides.rs. */
export const computerId = (p: Pairing) => createHash("sha256").update(p.host ?? p.id).digest("hex");

/** A watch, unlike a request, may be quiet indefinitely. */
const ANSWER_MS = 20_000;

type Answer = { result?: Json; error?: string };
type Waiter = (answer: Answer | Error) => void;

/** An open session with one paired computer: requests by id, answered in any order. */
class Session {
	private next = 1;
	private up = 0n;
	private down = 0n;
	private readonly frames = new Frames();
	private readonly pending = new Map<number, Waiter>();
	private readonly watches = new Map<string, Set<Waiter>>();
	private lastRead = -Infinity;
	closed = false;
	readonly socket: Socket;
	private readonly keys: { up: Buffer; down: Buffer };
	constructor(socket: Socket, keys: { up: Buffer; down: Buffer }) {
		this.socket = watchful(socket);
		this.keys = keys;
		socket.on("data", (chunk: Buffer) => this.read(chunk));
		const end = () => {
			this.closed = true;
			for (const answer of this.pending.values()) answer(Error("the connection to that computer closed"));
			this.pending.clear();
		};
		socket.on("close", end);
		socket.on("error", end);
	}

	private read(chunk: Buffer): void {
		this.lastRead = performance.now();
		try {
			for (const body of this.frames.read(chunk)) {
				const message = JSON.parse(open(this.keys.down, this.down++, body).toString("utf8"));
				if (typeof message.id === "number") this.pending.get(message.id)?.(message);
			}
		} catch {
			this.socket.destroy();
		}
	}

	// A sealed error is an answer too. Only transport failures reject the probe.
	call(method: string, params: Record<string, Json>, signal?: AbortSignal): Promise<Answer> {
		signal?.throwIfAborted();
		if (this.closed || this.socket.destroyed) throw Error("the connection to that computer closed");
		const cursor = method === "watch" ? JSON.stringify([params.topic, params.rev ?? 0, params.epoch]) : undefined;
		const shared = cursor ? this.watches.get(cursor) : undefined;
		const waiting = shared ?? new Set<Waiter>();
		const reply = new Promise<Answer>((resolve, reject) => {
			const finish = (answer: Answer | Error) => {
				signal?.removeEventListener("abort", cancel);
				if (answer instanceof Error) reject(answer);
				else resolve(answer);
			};
			// Detach this caller, not the source watch. No promise callbacks accumulate on a quiet topic.
			const cancel = () => { waiting.delete(finish); reject(signal!.reason); };
			waiting.add(finish);
			signal?.addEventListener("abort", cancel, { once: true });
		});
		if (shared) return reply;
		if (cursor) this.watches.set(cursor, waiting);
		const id = this.next++;
		let timer: NodeJS.Timeout | undefined;
		const finish = (answer: Answer | Error) => {
			this.pending.delete(id);
			if (cursor) this.watches.delete(cursor);
			clearTimeout(timer);
			for (const tell of waiting) tell(answer);
		};
		const idle = () => {
			const left = this.lastRead + ANSWER_MS - performance.now();
			if (left > 0) timer = setTimeout(idle, left);
			else finish(Error("that computer did not answer in time"));
		};
		if (!cursor && !(method === "through.call" && params.method === "watch")) timer = setTimeout(idle, ANSWER_MS);
		this.pending.set(id, finish);
		this.socket.write(seal(this.keys.up, this.up++, Buffer.from(JSON.stringify({ id, method, params }))));
		return reply;
	}
}

/** Dials one address and completes the handshake: the hello in the clear, then the computer's nonce. */
function handshake(pairing: Pairing, host: string, dialing: Set<Socket>): Promise<Session> {
	return new Promise((resolve, reject) => {
		const socket = connect({ port: pairing.port, host, timeout: 4_000 });
		dialing.add(socket);
		const mine = randomBytes(16);
		let hello = Buffer.alloc(0);
		const fail = (why: string) => (socket.destroy(), reject(new Error(why)));
		socket.once("close", () => fail("connection closed during pairing"));
		socket.once("timeout", () => fail("no answer"));
		socket.once("error", (error) => fail(error.message));
		socket.once("connect", () => socket.write(`${JSON.stringify({ v: 1, id: pairing.id, nonce: mine.toString("base64") })}\n`));
		const onData = (chunk: Buffer) => {
			hello = Buffer.concat([hello, chunk]);
			const end = hello.indexOf(0x0a);
			if (end < 0) return void (hello.length > 4096 && fail("an answer too long for a hello"));
			socket.off("data", onData);
			socket.setTimeout(0);
			let answer: { nonce?: string; refused?: string };
			try {
				answer = JSON.parse(hello.subarray(0, end).toString("utf8"));
			} catch {
				return fail("not a Spaces computer");
			}
			if (answer?.refused !== undefined) return fail("that computer no longer knows this one: pair it again");
			if (typeof answer?.nonce !== "string") return fail("not a Spaces computer");
			const theirs = Buffer.from(answer.nonce, "base64");
			if (theirs.length !== 16) return fail("not a Spaces computer");
			const key = Buffer.from(pairing.key, "base64");
			const session = new Session(socket, sessionKeys(key, mine, theirs));
			const rest = hello.subarray(end + 1);
			if (rest.length > 0) socket.emit("data", rest);
			if (socket.destroyed) return fail("no sealed answer");
			// Only an authenticated response wins the address race.
			void session.call("remote.me", {}).then(() => resolve(session), () => fail("no sealed answer"));
		};
		socket.on("data", onData);
	});
}

/** A local routing stamp, not a credential. Never send inputs to a replacement in the same slot. */
export const destination = (p: Pairing) => createHash("sha256").update(JSON.stringify([p.id, p.key])).digest("hex");
type Target = { stamp: string; computer: string };
const sessions = new Map<string, Target & { opening: Promise<Session>; sockets: Set<Socket> }>();

// A forwarded call names both the pairing credentials and the original computer.
function matches(p: Pairing, expected: string | Target): boolean {
	return typeof expected === "string" ? destination(p) === expected : destination(p) === expected.stamp && computerId(p) === expected.computer;
}

/** The kernel can forget a pairing while a watch is parked. Retire only the old session, even mid-dial. */
export function reconcilePaired(peers = pairedComputers()): Paired[] {
	for (const [side, kept] of sessions) {
		const peer = peers.find(one => one.side === side);
		if (peer && matches(peer.pairing, kept)) continue;
		sessions.delete(side);
		for (const socket of kept.sockets) socket.destroy();
	}
	return peers;
}

/** A session with the paired computer `side`, opened on its first address that answers, kept while it lasts. */
async function sessionWith(side: string, expected?: string | Target): Promise<Session> {
	const computer = reconcilePaired().find((one) => one.side === side);
	if (computer === undefined) throw new Error(`this computer is not paired to "${side}"`);
	if (expected !== undefined && !matches(computer.pairing, expected)) throw Error("Pairing changed; check the destination.");
	const kept = sessions.get(side);
	if (kept !== undefined) {
		const session = await kept.opening;
		if (!session.closed && !session.socket.destroyed) return session;
		if (sessions.get(side) === kept) sessions.delete(side);
		return sessionWith(side, expected);
	}
	const dialing = new Set<Socket>();
	const opening = Promise.any([...new Set(computer.pairing.hosts)].map(host => handshake(computer.pairing, host, dialing))).then(session => {
		for (const socket of dialing) if (socket !== session.socket) { socket.destroy(); dialing.delete(socket); }
		return session;
	}, () => {
		throw new Error(`${computer.name} cannot be reached now: Spaces needs to be running there, on the same network or Tailscale`);
	});
	sessions.set(side, { stamp: destination(computer.pairing), computer: computerId(computer.pairing), opening, sockets: dialing });
	opening.catch(() => { if (sessions.get(side)?.opening === opening) sessions.delete(side); });
	return opening;
}

/** Asks the paired computer `side` one method, as this computer's device there; that computer decides what it gives. */
export async function askPaired(side: string, method: string, params: Record<string, Json> = {}, expected?: string | Target, signal?: AbortSignal, sent?: () => void): Promise<Json> {
	const session = await sessionWith(side, expected);
	if (expected !== undefined && !reconcilePaired().some(c => c.side === side && matches(c.pairing, expected)))
		throw Error("Pairing changed; check the destination.");
	const pending = session.call(method, params, signal);
	sent?.();
	const answer = await pending;
	if (answer.error !== undefined) throw Error(answer.error);
	return answer.result ?? null;
}

/** Ends every session, for a test or a brain that stops. */
export function closePaired(): void {
	reconcilePaired([]);
}
