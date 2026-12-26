// The person's phone: a window of this brain over the network, with no server in between.
//
// A phone is paired once (`remote.pair`): it is given a device id and a 32-byte key, which only the two of them hold,
// and the addresses this Mac answers on (its `.local` name, its addresses on the network, a Tailscale address when
// there is one). It connects over TCP and says which device it is with a fresh nonce; this side answers with its
// own. Each direction then has its own key, derived from the device's key and both nonces (HKDF-SHA256), and every
// message is one frame sealed with ChaCha20-Poly1305 and a counter as nonce. Nothing is read from a connection that
// is not sealed with a paired key, a recorded session cannot be played again (the nonces are new each time), and a
// phone knows it reached this Mac when the first answer opens. The messages inside are the same JSON requests the
// window sends (`rpc.ts`).
//
// The phone runs the published copy of the app itself, so it mirrors `live/` and `uploads/` with `remote.files`
// and `remote.file`.
//
// Settings › Phone pairs one: it shows the pairing as a link in a QR code (`qr.ts`), which the iPhone's Camera opens
// Spaces with (`spaces://pair#…`, read by `src/pair.rs`). A pairing whose phone never connected is replaced by the
// next one, so showing the code again leaves no stray key behind. The paired phones, whether each is connected now,
// are the topic `remote/devices`; forgetting one closes its connections at once.
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { join, matchesGlob, relative, resolve, sep } from "node:path";

import { HOME, LIVE } from "./home.ts";
import { qr } from "./qr.ts";
import { answer, caller, handle, type Json, readable } from "./rpc.ts";
import { publish, seed } from "./topics.ts";
import { windowGone } from "./ui.ts";

const STORE = join(HOME, "remote.json");
const UPLOADS = join(HOME, "uploads");
/** The port a phone connects to. A second brain on the same Mac (a test) names another with SPACES_REMOTE_PORT. */
const PORT = Number(process.env.SPACES_REMOTE_PORT ?? 47823);
/** Larger frames are refused: a message is a request or an answer, the largest a file of the app. */
const MAX_FRAME = 256 * 1024 * 1024;
const HELLO_LIMIT = 4096;

/**
 * `profile` is whatever the app keeps about a device (a photo, a colour, the person it belongs to): the brain stores
 * it and never reads it. Only `name` is the brain's, shown in Settings › Devices.
 */
type Profile = { [key: string]: Json };
type Device = { id: string; name: string; key: string; added: number; seen?: number; profile?: Profile };
/** `host` is this Mac itself, which has a name and a profile too, and no key. */
type Store = { devices: Device[]; host?: { id?: string; name?: string; profile?: Profile } };

function load(): Store {
	if (!existsSync(STORE)) return { devices: [] };
	try {
		const store = JSON.parse(readFileSync(STORE, "utf8")) as Store;
		return { devices: Array.isArray(store.devices) ? store.devices : [], ...(store.host ? { host: store.host } : {}) };
	} catch {
		return { devices: [] };
	}
}

/** Who is told when the paired devices change (`shown.ts`: a new device sees its spaces at once). */
const devicesChanged: (() => void)[] = [];
export const onDevices = (listener: () => void): void => void devicesChanged.push(listener);

function save(store: Store): void {
	writeFileSync(STORE, `${JSON.stringify(store, null, "\t")}\n`, { mode: 0o600 });
	chmodSync(STORE, 0o600);
	for (const listener of devicesChanged) listener();
	publish("remote/devices", devices(store));
	publish("remote/host", hostOf(store));
}

/** This Mac as a device: its name (the computer's, until renamed) and profile. */
const hostOf = (store = load()): Json => ({ id: "host", name: store.host?.name ?? computerName(), profile: store.host?.profile ?? {} });

/** The open connections of each paired phone, by its id. */
const connections = new Map<string, Map<Socket, () => void>>();
/** When each connection opened and where from, as `remote/devices` tells it. */
const opened = new WeakMap<Socket, { since: number; address: string | null }>();
/** When each device last asked something, in this run. */
const asked = new Map<string, number>();
/** `lastRequest` moves with every request: the topic is told of it at most once a minute, not at every request. */
const TOLD_EVERY = 60_000;
let toldAt = 0;

/**
 * The paired phones as Settings shows them, never with their keys. `connections` is each open one, with when it opened
 * and the address it came from; `lastRequest` when it last asked anything in this run (told at most once a minute).
 */
function devices(store = load()): Json[] {
	return store.devices.map(({ id, name, added, seen, profile }) => {
		const open = [...(connections.get(id)?.keys() ?? [])].map((one) => opened.get(one)).filter((one) => one !== undefined);
		return { id, name, added, seen: seen ?? null, connected: open.length > 0, connections: open, lastRequest: asked.get(id) ?? null, profile: profile ?? {} };
	});
}

/** A device asked something now. */
function touched(id: string): void {
	const now = Date.now();
	asked.set(id, now);
	if (now - toldAt < TOLD_EVERY) return;
	toldAt = now;
	publish("remote/devices", devices());
}

/**
 * The link that pairs a phone, which its Camera opens Spaces with: the port, the device id, the key (base64url) and
 * the addresses, in the fragment, so no part of it is a request to anywhere.
 */
export function pairLink(pairing: { port: number; hosts: string[]; id: string; key: string; name?: string; host?: string }): string {
	const key = Buffer.from(pairing.key, "base64").toString("base64url");
	const name = pairing.name ? `&n=${encodeURIComponent(pairing.name)}` : "";
	const host = pairing.host ? `&host=${encodeURIComponent(pairing.host)}` : "";
	return `spaces://pair#p=${pairing.port}&i=${encodeURIComponent(pairing.id)}&k=${key}&h=${pairing.hosts.map(encodeURIComponent).join(",")}${name}${host}`;
}

/** What this computer is called ("Anna's Mac"), for a computer connected to it to say where it is connected. */
let named: string | undefined;
/** Asked once: `scutil` blocks the brain. */
function computerName(): string {
	return (named ??= askName());
}

function askName(): string {
	try {
		const name = execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8" }).trim();
		if (name !== "") return name;
	} catch {
		// Not a Mac: the host's name.
	}
	return hostname().replace(/\.local$/, "");
}

/** The keys of one session, one per direction. */
export function sessionKeys(key: Buffer, client: Buffer, server: Buffer): { up: Buffer; down: Buffer } {
	const salt = Buffer.concat([client, server]);
	const derive = (info: string) => Buffer.from(hkdfSync("sha256", key, salt, info, 32));
	return { up: derive("spaces c2s"), down: derive("spaces s2c") };
}

const nonceOf = (counter: bigint): Buffer => {
	const nonce = Buffer.alloc(12);
	nonce.writeBigUInt64BE(counter, 4);
	return nonce;
};

/** One sealed frame: its length, then the ciphertext and its tag. */
export function seal(key: Buffer, counter: bigint, plain: Buffer): Buffer {
	const cipher = createCipheriv("chacha20-poly1305", key, nonceOf(counter), { authTagLength: 16 });
	const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
	const length = Buffer.alloc(4);
	length.writeUInt32BE(body.length);
	return Buffer.concat([length, body]);
}

/** Opens a frame's body; throws when it was not sealed with `key` and `counter`. */
export function open(key: Buffer, counter: bigint, body: Buffer): Buffer {
	if (body.length < 16) throw new Error("a frame too short to hold its tag");
	const decipher = createDecipheriv("chacha20-poly1305", key, nonceOf(counter), { authTagLength: 16 });
	decipher.setAuthTag(body.subarray(body.length - 16));
	return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]);
}

/**
 * Asks the system to probe a connection that has been quiet: after 20 s of silence, every 10 s, ending it after 4
 * unanswered, as the phone does on its side (`keep_alive` in `src/remote.rs`). A phone that slept or left the network
 * says nothing as it goes; without this its connection stayed open here for good, Settings › Devices kept saying
 * "Connected now" and `here/devices` kept its window, while each new connection of the phone added another.
 */
export function watchful(connection: Socket): Socket {
	// Node takes the interval and count since 24; an older one ignores them and keeps the system's.
	return connection.setKeepAlive(true, 20_000, 10_000, 4);
}

/** Keep a split frame in chunks until it is complete. A picture may span thousands
 * of reads; copying its whole prefix on every read would be quadratic. */
export class Frames {
	private header = Buffer.alloc(4);
	private used = 0;
	private parts: Buffer[] = [];
	private remaining = 0;

	*read(chunk: Buffer): Generator<Buffer> {
		while (chunk.length) {
			if (this.used < 4) {
				const n = chunk.copy(this.header, this.used);
				this.used += n;
				chunk = chunk.subarray(n);
				if (this.used < 4) return;
				this.remaining = this.header.readUInt32BE();
				if (this.remaining < 16 || this.remaining > MAX_FRAME) throw Error("Invalid frame size");
			}
			const n = Math.min(this.remaining, chunk.length);
			this.parts.push(chunk.subarray(0, n));
			chunk = chunk.subarray(n);
			this.remaining -= n;
			if (this.remaining) return;
			const body = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
			this.parts = [];
			this.used = 0;
			yield body;
		}
	}
}

/** Don't fetch a second large reply while the first is still queued on this link. */
const sockets = new WeakMap<AbortSignal, Socket>();
export async function drained(closed: AbortSignal): Promise<void> {
	const socket = sockets.get(closed);
	if (socket?.writableNeedDrain) await once(socket, "drain", { signal: closed });
}

/** Serves one connection: the hello in the clear, then sealed frames each holding one request or answer. */
function serveConnection(connection: Socket): void {
	connection.on("error", () => connection.destroy());
	connection.setNoDelay(true);
	watchful(connection);
	const closed = new AbortController();
	sockets.set(closed.signal, connection);
	connection.once("close", () => closed.abort());
	const frames = new Frames();
	let buffered = Buffer.alloc(0);
	let keys: { up: Buffer; down: Buffer } | undefined;
	let device: Device | undefined;
	let received = 0n;
	let sent = 0n;
	const send = (message: object) => {
		if (keys === undefined || connection.destroyed || connection.writableEnded) return;
		connection.write(seal(keys.down, sent++, Buffer.from(readable(JSON.stringify(message)))));
	};
	connection.on("data", (chunk: Buffer) => {
		if (connection.writableEnded || connection.destroyed) return;
		if (keys === undefined) {
			buffered = Buffer.concat([buffered, chunk]);
			const end = buffered.indexOf(0x0a);
			if (end < 0) {
				if (buffered.length > HELLO_LIMIT) connection.destroy();
				return;
			}
			const hello = parseHello(buffered.subarray(0, end));
			chunk = buffered.subarray(end + 1);
			buffered = Buffer.alloc(0);
			if (hello === undefined) {
				connection.destroy();
				return;
			}
			const store = load();
			device = store.devices.find((one) => one.id === hello.id);
			if (!device) {
				// An unreadable store is not evidence that this Mac forgot the phone.
				if (store.host?.id) connection.end(`${JSON.stringify({ refused: "unknown-device", host: store.host.id })}\n`, () => connection.destroy());
				else connection.destroy();
				return;
			}
			const mine = randomBytes(16);
			keys = sessionKeys(Buffer.from(device.key, "base64"), hello.nonce, mine);
			connection.write(`${JSON.stringify({ nonce: mine.toString("base64") })}\n`);
			const id = device.id;
			const open = connections.get(id) ?? new Map<Socket, () => void>();
			opened.set(connection, { since: Date.now(), address: connection.remoteAddress ?? null });
			open.set(connection, () => {
				send({ forgotten: true });
				connection.end(() => connection.destroy());
			});
			connections.set(id, open);
			connection.on("close", () => {
				open.delete(connection);
				// Its last window gone, it is no longer in front anywhere (`here/devices`).
				if (open.size === 0) windowGone(id);
				publish("remote/devices", devices());
			});
			markSeen(id);
			// Where this Mac is now, sealed, so a phone follows a new address (a restart gave Tailscale a new one, the
			// router another) instead of keeping the ones of the day it was paired. A message with no id: an older phone
			// reads past it.
			send({ hosts: hosts(), port: PORT });
		}
		try {
			for (const body of frames.read(chunk)) {
				const plain = open(keys.up, received++, body);
				touched(device!.id);
				void answer(plain.toString("utf8"), send, device!.id, closed.signal);
			}
		} catch {
			// Invalid length, wrong key or out of order: nothing more is read from it.
			connection.destroy();
		}
	});
}

function parseHello(line: Buffer): { id: string; nonce: Buffer } | undefined {
	try {
		const hello = JSON.parse(line.toString("utf8")) as { v?: number; id?: unknown; nonce?: unknown };
		if (hello.v !== 1 || typeof hello.id !== "string" || typeof hello.nonce !== "string") return undefined;
		const nonce = Buffer.from(hello.nonce, "base64");
		return nonce.length === 16 ? { id: hello.id, nonce } : undefined;
	} catch {
		return undefined;
	}
}

function markSeen(id: string): void {
	const store = load();
	const device = store.devices.find((one) => one.id === id);
	if (device === undefined) return;
	device.seen = Date.now();
	save(store);
}

/** A profile holds references, not files. */
const PROFILE_LIMIT = 16_000;

/**
 * Changes a device's name or profile. A device changes its own; this Mac changes any, as Settings › Devices does.
 * `id` "host" is this Mac.
 */
function edit(id: Json | undefined, change: (one: { name?: string; profile?: Profile }) => void): void {
	const by = caller();
	const which = typeof id === "string" && id !== "" ? id : by;
	if (by !== "host" && which !== by) throw new Error("a device changes only its own name and profile");
	const store = load();
	if (which === "host") {
		store.host ??= {};
		change(store.host);
	} else {
		const device = store.devices.find((one) => one.id === which);
		if (device === undefined) throw new Error("there is no such device");
		change(device);
	}
	save(store);
}

let server: Server | undefined;

/** Listens for paired phones, while there is one. */
function start(): void {
	if (server !== undefined || load().devices.length === 0) return;
	server = createServer(serveConnection);
	server.on("error", (error) => {
		console.error(`phones cannot reach this Mac on port ${PORT}: ${error.message}`);
		server = undefined;
	});
	server.listen(PORT);
}

function stop(): void {
	server?.close();
	server = undefined;
}

/** The Mac's Bonjour name, read once: asking `scutil` blocks the brain, and every connection is told it. */
const localHostName = (() => {
	try {
		const name = execFileSync("/usr/sbin/scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim();
		return name === "" ? undefined : name;
	} catch {
		// Not a Mac, or no name: the addresses still work.
		return undefined;
	}
})();

/** Where a phone on the same network, or on the person's Tailscale, finds this Mac. */
function hosts(): string[] {
	const found = localHostName === undefined ? [] : [`${localHostName}.local`];
	const addresses = Object.values(networkInterfaces())
		.flat()
		.filter((address) => address !== undefined && !address.internal && address.family === "IPv4")
		.map((address) => address!.address);
	return [...found, ...reachable(addresses)];
}

/**
 * Of this Mac's IPv4 addresses, the ones a phone can reach, its Tailscale address (100.64.0.0/10) last: not a
 * link-local one (169.254/16), which a Mac gives itself where no network answered.
 */
export function reachable(addresses: string[]): string[] {
	const range = (address: string) => address.split(".").map(Number);
	const tailscale = (address: string) => range(address)[0] === 100 && range(address)[1] >= 64 && range(address)[1] < 128;
	const local = addresses.filter((address) => !(range(address)[0] === 169 && range(address)[1] === 254));
	return [...local.filter((address) => !tailscale(address)), ...local.filter(tailscale)];
}

/** The files of `root` under the brain's home a phone mirrors. */
function rootOf(name: Json | undefined): string {
	if (name === "live") return LIVE;
	if (name === "uploads") return UPLOADS;
	throw new Error(`no files named ${String(name)}`);
}

type Mirrored = { skip: string[]; keep: string[] };
/**
 * Which files a phone copies, when the app says nothing (`mirror.json` at the root of the published app, which the
 * seed ships with these same lists): of the published app not the declarations written for the agent (`*.d.ts`,
 * `jsconfig.json`, 35 MB of a 44 MB app in 2026-11), not what is written for the agent to read (`*.md`), and not a
 * space's web page, which a phone does not show (`lib/page.js`); of the uploads only the pictures, which a phone shows
 * (a document there it only names, and opens on the Mac). The decision is the app's: its file can extend either list.
 */
export const MIRROR: Readonly<Record<"live" | "uploads", Mirrored>> = {
	live: { skip: ["**/*.d.ts", "**/jsconfig.json", "**/*.md", "spaces/*/web/**"], keep: [] },
	uploads: { skip: ["**"], keep: ["**/*.png", "**/*.jpg", "**/*.jpeg", "**/*.gif", "**/*.webp", "**/*.heic", "**/*.svg"] },
};

const globs = (value: unknown): string[] | undefined =>
	Array.isArray(value) ? value.filter((one): one is string => typeof one === "string").map((one) => one.toLowerCase()) : undefined;

/** The lists the published app gives in `mirror.json`, each falling back to `MIRROR` where it says nothing. */
export function mirrorRules(app = LIVE): Record<"live" | "uploads", Mirrored> {
	let told: Record<string, { skip?: unknown; keep?: unknown } | undefined> = {};
	try {
		const file = join(app, "mirror.json");
		if (existsSync(file)) told = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		console.error(`mirror.json is not valid JSON and is ignored: ${String(error)}`);
	}
	const rules = (what: "live" | "uploads"): Mirrored => ({
		skip: globs(told?.[what]?.skip) ?? MIRROR[what].skip,
		keep: globs(told?.[what]?.keep) ?? MIRROR[what].keep,
	});
	return { live: rules("live"), uploads: rules("uploads") };
}

/** Whether a phone copies `path` (from its root): it matches `keep`, else it does not match `skip`. */
export const mirrored = (path: string, rules: Mirrored): boolean => {
	const name = path.toLowerCase();
	return rules.keep.some((glob) => matchesGlob(name, glob)) || !rules.skip.some((glob) => matchesGlob(name, glob));
};

/**
 * The files of `root` a phone mirrors, with their size and a stamp that changes exactly when the file does. A
 * publish writes the published copy anew, so every file's time of change moves while most stay the same: the stamp
 * of the app's files is taken from what they hold. An upload is never written again under its name, so its stamp is
 * 0. What a phone does not use is left out (`mirrorRules`).
 */
export function listFiles(root: string, what: "live" | "uploads" = "live", rules: Mirrored = mirrorRules()[what]): [string, number, number][] {
	const files: [string, number, number][] = [];
	const walk = (directory: string) => {
		let entries: import("node:fs").Dirent[];
		try {
			entries = readdirSync(directory, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name === ".git" || entry.name === "node_modules" || entry.name === ".DS_Store") continue;
			const path = join(directory, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (entry.isFile()) {
				const name = relative(root, path).split(sep).join("/");
				if (!mirrored(name, rules)) continue;
				const size = statSync(path).size;
				// 48 bits of the content's hash: a number JSON carries exactly.
				const stamp = what === "live" ? createHash("sha1").update(readFileSync(path)).digest().readUIntBE(0, 6) : 0;
				files.push([name, size, stamp]);
			}
		}
	};
	walk(root);
	return files.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** A file of `root` by its path in it; nothing outside it. */
export function readWithin(root: string, path: string): Buffer {
	const full = resolve(root, path);
	if (full !== root && !full.startsWith(root + sep)) throw new Error(`${path} is not in the app`);
	try {
		return readFileSync(full);
	} catch {
		// Not the system's words: they name where this computer keeps it.
		throw new Error(`there is no ${path}`);
	}
}

export function startRemote(): void {
	const stored = load();
	// Older pairings already listening need the same host id even before the next pairing is made.
	if (stored.devices.length > 0 && !stored.host?.id) {
		(stored.host ??= {}).id = randomUUID();
		save(stored);
	}
	seed("remote/devices", devices(stored));
	handle(
		"remote.pair",
		(params) => {
			const store = load();
			const name = typeof params.name === "string" && params.name !== "" ? params.name : "iPhone";
			// A pairing of the same kind shown before and never used goes: the code on the screen, or the link copied
			// last, is the only one of its kind that works. Another kind's stays (Settings › Devices pairs an "iPhone"
			// by a code and a "Computer" by a link): pairing a phone used to break a computer's link copied just before.
			store.devices = store.devices.filter((one) => one.seen !== undefined || one.name !== name);
			const device: Device = {
				id: randomUUID(),
				name,
				key: randomBytes(32).toString("base64"),
				added: Date.now(),
			};
			store.devices.push(device);
			const host = (store.host ??= {}).id ??= randomUUID();
			save(store);
			start();
			const pairing = { host, port: PORT, hosts: hosts(), id: device.id, key: device.key, name: computerName() };
			const link = pairLink(pairing);
			return { v: 1, ...pairing, link, qr: qr(link) };
		},
		"Pairs a phone: its device id, key and the addresses of this Mac, which only that phone may hold, and the same as the link its Camera opens Spaces with and that link's QR code (rows of 1 for dark, 0 for light). Only this computer may pair.",
		{ hostOnly: true },
	);
	handle("remote.devices", () => devices(), "The paired devices, whether each is connected now, with their names and profiles (also the topic remote/devices).");
	seed("remote/host", hostOf());
	handle(
		"remote.me",
		() => {
			const by = caller();
			if (by === "host") return hostOf();
			return (devices() as { id: string }[]).find((one) => one.id === by) ?? null;
		},
		"Which device is asking: { id, name, profile }; id is \"host\" for this Mac itself.",
	);
	handle(
		"remote.name",
		(params) => {
			const name = typeof params.name === "string" ? params.name.trim() : "";
			if (name === "" || name.length > 80) throw new Error("a device's name is 1 to 80 characters");
			edit(params.id, (one) => (one.name = name));
			return null;
		},
		"Renames a device: { id?, name }. Without an id the device asking; this Mac is \"host\".",
	);
	handle(
		"remote.profile",
		(params) => {
			const profile = params.profile;
			if (profile === null || typeof profile !== "object" || Array.isArray(profile)) throw new Error("a profile is an object, such as { photo }");
			if (JSON.stringify(profile).length > PROFILE_LIMIT) throw new Error(`a profile is at most ${PROFILE_LIMIT} characters of JSON: keep a photo as an upload's src, not its bytes`);
			edit(params.id, (one) => (one.profile = profile as Profile));
			return null;
		},
		"Replaces a device's profile, anything the app keeps about it (a photo's src, a colour): { id?, profile }. Without an id the device asking; this Mac is \"host\".",
	);
	handle(
		"remote.unpair",
		(params) => {
			const store = load();
			store.devices = store.devices.filter((one) => one.id !== params.id);
			// Forgotten, it is cut off now, not at its next connection.
			for (const forget of connections.get(String(params.id))?.values() ?? []) forget();
			connections.delete(String(params.id));
			save(store);
			if (store.devices.length === 0) stop();
			return null;
		},
		"Forgets a paired phone: it can no longer connect. Only this computer may forget one.",
		{ hostOnly: true },
	);
	handle(
		"remote.files",
		(params) => ({ files: listFiles(rootOf(params.root), params.root === "uploads" ? "uploads" : "live") as unknown as Json }),
		"The files a phone mirrors, live or uploads: their path, size and a stamp that changes when the file does.",
	);
	handle(
		"remote.file",
		(params) => {
			if (typeof params.path !== "string") throw new Error("which file?");
			return readWithin(rootOf(params.root), params.path).toString("base64");
		},
		"One file a phone mirrors, in base64.",
	);
	start();
}
