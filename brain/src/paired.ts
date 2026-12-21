// The computers this one is paired to as a client: their brains, reached by this brain over the same sealed link a
// window uses (`remote.ts` serves it, `src/remote.rs` dials it for the window).
//
// A desktop keeps each pairing in a home of its own beside this one (`<home> Client`, `<home> Client 2`, written by
// `src/sides.rs`), holding `pairing.json`: the port, the addresses, the device id and its key. This file reads those
// and opens a session when one is needed, so this computer's own agent can work in the spaces another computer shares
// with it: the person's own AI, with their own model and account, on someone else's spaces. What it may reach is the
// other computer's to decide: every request is checked there (`gate` in that brain's `shown.ts`), so nothing here is
// a permission. A space id from another computer is never one of this computer's own: it is named with its computer.
import { createHash, createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { basename, dirname, join } from "node:path";
import { HOME } from "./home.ts";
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
			if (typeof pairing.port !== "number" || !Array.isArray(pairing.hosts) || typeof pairing.id !== "string" || typeof pairing.key !== "string") continue;
			found.push({ side: basename(dir), name: pairing.name ?? "Another computer", pairing });
		} catch {
			// A pairing being written, or a damaged one: not this computer's to repair.
		}
	}
	return found;
}

const nonceOf = (counter: bigint): Buffer => {
	const nonce = Buffer.alloc(12);
	nonce.writeBigUInt64BE(counter, 4);
	return nonce;
};
const seal = (key: Buffer, counter: bigint, plain: Buffer): Buffer => {
	const cipher = createCipheriv("chacha20-poly1305", key, nonceOf(counter), { authTagLength: 16 });
	const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
	const length = Buffer.alloc(4);
	length.writeUInt32BE(body.length);
	return Buffer.concat([length, body]);
};
const unseal = (key: Buffer, counter: bigint, body: Buffer): Buffer => {
	const decipher = createDecipheriv("chacha20-poly1305", key, nonceOf(counter), { authTagLength: 16 });
	decipher.setAuthTag(body.subarray(body.length - 16));
	return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]);
};

/** The largest answer read from another computer: a space's data, not its uploads. */
const MOST_BYTES = 32 * 1024 * 1024;
/** How long one request waits for its answer. */
const ANSWER_MS = 20_000;

/** An open session with one paired computer: requests by id, answered in any order. */
class Session {
	private next = 1;
	private up = 0n;
	private down = 0n;
	private buffered = Buffer.alloc(0);
	private readonly pending = new Map<number, (answer: { result?: Json; error?: string }) => void>();
	closed = false;
	readonly socket: Socket;
	private readonly keys: { up: Buffer; down: Buffer };
	constructor(socket: Socket, keys: { up: Buffer; down: Buffer }) {
		this.socket = socket;
		this.keys = keys;
		socket.on("data", (chunk: Buffer) => this.read(chunk));
		const end = () => {
			this.closed = true;
			for (const answer of this.pending.values()) answer({ error: "the connection to that computer closed" });
			this.pending.clear();
		};
		socket.on("close", end);
		socket.on("error", end);
	}

	private read(chunk: Buffer): void {
		this.buffered = Buffer.concat([this.buffered, chunk]);
		while (this.buffered.length >= 4) {
			const length = this.buffered.readUInt32BE(0);
			if (length > MOST_BYTES) return void this.socket.destroy();
			if (this.buffered.length < 4 + length) return;
			const body = this.buffered.subarray(4, 4 + length);
			this.buffered = this.buffered.subarray(4 + length);
			let message: { id?: number; result?: Json; error?: string };
			try {
				message = JSON.parse(unseal(this.keys.down, this.down++, body).toString("utf8"));
			} catch {
				return void this.socket.destroy();
			}
			if (typeof message.id !== "number") continue;
			this.pending.get(message.id)?.(message);
			this.pending.delete(message.id);
		}
	}

	call(method: string, params: Record<string, Json>): Promise<Json> {
		if (this.closed) return Promise.reject(new Error("the connection to that computer closed"));
		const id = this.next++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error("that computer did not answer in time"));
			}, ANSWER_MS);
			this.pending.set(id, (answer) => {
				clearTimeout(timer);
				if (answer.error !== undefined) reject(new Error(answer.error));
				else resolve(answer.result ?? null);
			});
			this.socket.write(seal(this.keys.up, this.up++, Buffer.from(JSON.stringify({ id, method, params }))));
		});
	}
}

/** Dials one address and completes the handshake: the hello in the clear, then the computer's nonce. */
function handshake(pairing: Pairing, host: string): Promise<Session> {
	return new Promise((resolve, reject) => {
		const socket = connect({ port: pairing.port, host, timeout: 4_000 });
		const mine = randomBytes(16);
		let hello = Buffer.alloc(0);
		const fail = (why: string) => (socket.destroy(), reject(new Error(why)));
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
			if (answer.refused !== undefined) return fail("that computer no longer knows this one: pair it again");
			const theirs = Buffer.from(answer.nonce ?? "", "base64");
			if (theirs.length !== 16) return fail("not a Spaces computer");
			const key = Buffer.from(pairing.key, "base64");
			const salt = Buffer.concat([mine, theirs]);
			const derive = (info: string) => Buffer.from(hkdfSync("sha256", key, salt, info, 32));
			const session = new Session(socket, { up: derive("spaces c2s"), down: derive("spaces s2c") });
			const rest = hello.subarray(end + 1);
			if (rest.length > 0) socket.emit("data", rest);
			resolve(session);
		};
		socket.on("data", onData);
	});
}

/** A local routing stamp, not a credential. Never send inputs to a replacement in the same slot. */
export const destination = (p: Pairing) => createHash("sha256").update(JSON.stringify([p.id, p.key])).digest("hex");
const sessions = new Map<string, { stamp: string; opening: Promise<Session> }>();

/** A session with the paired computer `side`, opened on its first address that answers, kept while it lasts. */
async function sessionWith(side: string, expected?: string): Promise<Session> {
	const computer = pairedComputers().find((one) => one.side === side);
	if (computer === undefined) throw new Error(`this computer is not paired to "${side}"`);
	const stamp = destination(computer.pairing);
	if (expected !== undefined && stamp !== expected) throw Error("Pairing changed; check the destination.");
	const kept = sessions.get(side);
	if (kept !== undefined) {
		const session = await kept.opening.catch(() => undefined);
		if (kept.stamp === stamp && session && !session.closed) return session;
		session?.socket.destroy();
		if (sessions.get(side) === kept) sessions.delete(side);
		return sessionWith(side, expected);
	}
	const opening = Promise.any(computer.pairing.hosts.map((host) => handshake(computer.pairing, host))).catch(() => {
		throw new Error(`${computer.name} cannot be reached now: Spaces needs to be running there, on the same network or Tailscale`);
	});
	sessions.set(side, { stamp, opening });
	opening.catch(() => { if (sessions.get(side)?.opening === opening) sessions.delete(side); });
	return opening;
}

/** Asks the paired computer `side` one method, as this computer's device there; that computer decides what it gives. */
export async function askPaired(side: string, method: string, params: Record<string, Json> = {}, expected?: string): Promise<Json> {
	const session = await sessionWith(side, expected);
	if (expected !== undefined && !pairedComputers().some(c => c.side === side && destination(c.pairing) === expected))
		throw Error("Pairing changed; check the destination.");
	return session.call(method, params);
}

/** Ends every session, for a test or a brain that stops. */
export function closePaired(): void {
	for (const { opening } of sessions.values()) void opening.then((session) => session.socket.destroy(), () => undefined);
	sessions.clear();
}
