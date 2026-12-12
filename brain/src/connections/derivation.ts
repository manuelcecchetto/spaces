// Only the authority sees provenance. A release is not a collection, a model grant or a common record.
import { randomBytes, randomUUID } from "node:crypto";
import type { Client } from "./client.ts";
import { collection } from "./collections.ts";
import { identifier, limit, member, subset } from "./limits.ts";
import { words, type Command, type Snapshot } from "./protocol.ts";
import type { Connection } from "./session.ts";
import { Challenge, hash, request } from "./wire.ts";
import type { Workspace } from "./workspace.ts";

type Source = { collection: string; key: string; version: number };
type Review = {
	room: string; owner: string; release: string; sources: Source[]; text: string;
	mode: "readers" | "declassify"; readers: string[]; until: number;
};
type Release = {
	review: Review; epochs: Record<string, string[]>; readers: string[];
	approved?: number; prepared?: Record<string, string>; delivered: Record<string, { at: number; receipt: string }>;
};
function requireRelease(ok: unknown): asserts ok {
	if (!ok) throw Error("Release unavailable");
}
function fields(c: Command, names: string) {
	const allowed = names.split(" ");
	requireRelease(Object.keys(c).every(k => allowed.includes(k)));
}
function text(v: unknown) {
	words(v, 8000);
	return v as string; // Do not trim the reviewed bytes.
}
function name(v: unknown) {
	requireRelease(typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(v));
	return v;
}
function sources(v: unknown): Source[] {
	requireRelease(Array.isArray(v) && v.length && v.length <= 8);
	return v.map(x => {
		fields(x, "collection key version");
		return { collection: name(x.collection), key: name(x.key), version: limit(x.version, 1, Number.MAX_SAFE_INTEGER) };
	});
}
// Inside a workspace transaction. Inspect only the owner's collection view, never hand it to the caller.
function bindings(db: Workspace, s: Snapshot, review: Review, readers: string[]) {
	requireRelease(review.room === s.room.id && review.owner === s.room.members[0].id && review.until > s.now);
	const epochs: Release["epochs"] = {};
	for (const id of readers) {
		requireRelease(member(s, id).until >= review.until);
		epochs[id] = [];
	}
	for (const source of review.sources) {
		const view = collection(db.db, { ...s, me: review.owner }, { op: "get", collection: source.collection });
		requireRelease("items" in view && view.permits && view.items.some(item =>
			item.key === source.key && item.version === source.version && item.value !== undefined));
		if (review.mode === "declassify") continue;
		requireRelease(review.mode === "readers");
		for (const id of readers) {
			const grant = view.permits.find(p => p.member === id && p.right === "read");
			requireRelease(grant && grant.left > 0 && grant.until >= review.until);
			epochs[id].push(identifier(grant.epoch));
		}
	}
	return epochs;
}
function key(room: string, release: string) { return `derivation:${room}:${release}`; }
function digest(r: Release) { return hash([r.review, r.epochs]); }
const local = "op room anchor action release";
function owner(db: Workspace, room: string, id: string, c: Command) {
	return db.transaction(() => {
		const s = db.snapshot(room, id), release = identifier(c.release), k = key(room, release);
		requireRelease(s.room.members[0].id === id);
		const prior = db.saved<Release>(k);
		if (c.action === "review") {
			fields(c, local + " sources text mode readers until");
			requireRelease(!prior && (c.mode === "readers" || c.mode === "declassify"));
			const readers = subset(c.readers, identifier);
			requireRelease(readers.length && !readers.includes(id));
			const review: Review = { room, owner: id, release, sources: sources(c.sources), text: text(c.text),
				mode: c.mode, readers, until: limit(c.until, s.now + 1, s.now + 365 * 86400000) };
			const row: Release = { review, epochs: bindings(db, s, review, readers), readers, delivered: {} };
			db.save(k, row);
			return { ...review, digest: digest(row) };
		}
		requireRelease(prior);
		if (c.action === "approve") {
			fields(c, local + " digest mode");
			requireRelease(prior.approved === undefined && prior.readers.length && c.mode === prior.review.mode && c.digest === digest(prior));
			const current = bindings(db, s, prior.review, prior.readers);
			requireRelease(hash(current) === hash(prior.epochs));
			prior.approved = s.now;
		} else if (c.action === "restrict") {
			fields(c, local + " readers");
			requireRelease(prior.approved !== undefined);
			prior.readers = subset(c.readers, identifier, prior.readers);
		} else {
			fields(c, local);
			requireRelease(c.action === "revoke");
			prior.readers = [];
		}
		db.save(k, prior);
		return { release, readers: prior.readers };
	});
}

// Authenticated member only. No owner operation or requester-supplied identity on this route.
export async function derived(db: Workspace, room: string, id: string, c: Command, verify: (phase: string) => Promise<void>) {
	const release = identifier(c.release), k = key(room, release), read = c.action === "read";
	requireRelease(c.op === "derived" && c.room === room && (read || c.action === "confirm"));
	fields(c, "op room action release proof" + (read ? " delivery" : " receipt"));
	if (read) requireRelease(c.delivery === undefined || c.delivery === "confirm");
	const presented = read ? undefined : identifier(c.receipt);
	function pending() {
		const row = db.saved<Release>(k);
		requireRelease(row && row.approved !== undefined && row.readers.includes(id) && row.review.release === release);
		requireRelease(!Object.hasOwn(row.delivered, id) && (read || row.prepared?.[id] === presented));
		return row;
	}
	pending(); // A request made before approval cannot wait for the owner to release it.
	await verify("disclose");
	return db.transaction(() => {
		const s = db.snapshot(room, id), row = pending();
		const current = bindings(db, s, row.review, [id]);
		requireRelease(hash(current[id]) === hash(row.epochs[id]) && db.clock() < row.review.until);
		// A retry can recover the same opaque receipt, never text or a digest of it.
		const address = { room, release, member: id };
		if (read) {
			const prepared = row.prepared ??= {};
			if (!prepared[id]) {
				prepared[id] = randomUUID();
				db.save(k, row);
			}
			return { ...address, receipt: prepared[id] };
		}
		const receipt = identifier(presented);
		delete row.prepared?.[id];
		row.delivered[id] = { at: s.now, receipt };
		db.save(k, row);
		return { ...address, receipt, text: row.review.text };
	});
}

// The composition root supplies the epoch fence; a client without it cannot participate.
function pinned(client: Client): client is Client & { pin(c: Command): { link: Connection; valid: () => void } } {
	return "pin" in client && typeof client.pin === "function";
}
type Attempt = { proof: string; receipt?: string };
type Send = (link: Connection, command: Command, signal: undefined, valid: () => void) => Promise<unknown>;
const active = new WeakMap<Workspace, Set<string>>();

export async function derivation(client: Client, c: Command, send: Send = request) {
	requireRelease(c.op === "derivation" && pinned(client));
	const room = identifier(c.room), anchor = identifier(c.anchor), { link, valid } = client.pin(c);
	valid();
	requireRelease(link.room === room && link.anchor === anchor && !link.paused);
	if (link.key === "") return owner(client.store(), room, link.id, c);
	fields(c, local + " proof");
	requireRelease(link.key && c.action === "read");
	const release = identifier(c.release), id = link.id, proof = c.proof;
	requireRelease(proof === undefined || (typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof)));
	const db = client.store(), scope = `verification:derived:${room}:${anchor}:${id}:${release}`;
	const busy = active.get(db) ?? new Set<string>();
	requireRelease(!busy.has(scope));
	const attempt: Attempt = db.saved<Attempt>(scope) ?? { proof: proof ?? randomBytes(32).toString("hex") };
	requireRelease(proof === undefined || proof === attempt.proof);
	async function exchange() {
		valid();
		// Older authorities reject the extra field rather than spending on the first leg.
		const step = attempt.receipt ? { action: "confirm", receipt: attempt.receipt } : { action: "read", delivery: "confirm" };
		const result = await send(link, { op: "derived", ...step, release, proof: attempt.proof }, undefined, valid) as Command;
		valid();
		requireRelease(result && result.room === room && result.member === id && result.release === release);
		return result;
	}
	active.set(db, busy);
	busy.add(scope);
	let pending = false;
	try {
		// Only private continuation metadata survives a pending challenge or restart.
		db.save(scope, attempt);
		if (!attempt.receipt) {
			const reply = await exchange();
			valid();
			requireRelease(!Object.hasOwn(reply, "text"));
			attempt.receipt = identifier(reply.receipt);
			if (proof === undefined) attempt.proof = randomBytes(32).toString("hex");
			db.save(scope, attempt);
		}
		const confirmed = await exchange();
		valid();
		requireRelease(confirmed.receipt === attempt.receipt);
		return { release, text: text(confirmed.text) };
	} catch (e) {
		valid();
		if (e instanceof Challenge && !e.type.includes(attempt.proof)) {
			pending = true;
			return { status: "pending", ref: e.ref, type: e.type, until: e.until };
		}
		throw Error("Release unavailable");
	} finally {
		busy.delete(scope);
		if (!pending) db.db.prepare("DELETE FROM local WHERE id=?").run(scope);
	}
}
