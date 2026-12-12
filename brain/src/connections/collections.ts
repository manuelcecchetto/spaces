// Collections have their own audience. They never enter the common snapshot, audit, copies or model context.
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { Workspace } from "./workspace.ts";
import { hash } from "./wire.ts";
import { operationID, words, type Command, type Snapshot, type Member } from "./protocol.ts";
import { records } from "./portable.ts";

type Right = "read" | "write" | "infer";
type Permit = { member: string; right: Right; until: number; left: number; epoch: string };
type Item = { key: string; version: number; value?: unknown; lease?: { by: string; until: number; token: string } };
type Collection = {
	name: string;
	leaseMs: number;
	permits: Permit[];
	items: Item[];
	audit: { at: number; by: string; action: string; key: string }[];
};
function integer(x: unknown, max: number, min = 0) {
	if (typeof x !== "number" || !Number.isSafeInteger(x) || x < min || x > max) throw Error("Invalid limit");
	return x;
}
function identifier(x: unknown) {
	const v = words(x, 100);
	if (!/^[a-z0-9][a-z0-9._-]*$/i.test(v)) throw Error("Invalid identifier");
	return v;
}
function permission(coll: Collection, m: Member, at: number, right: Right) {
	return coll.permits.find((p) => p.member === m.id && p.until > at && p.right === right && p.left > 0);
}
// Caller holds the workspace transaction and authenticated the principal. Never trust a client-supplied actor or time.
export function collection(db: DatabaseSync, s: Snapshot, c: Command) {
	const { room: r, me: by, now: at } = s,
		m = r.members.find((u) => u.id === by)!,
		owner = r.members[0].id === by;
	const action = String(c.op);
	if (action === "list")
		return db
			.prepare("SELECT body FROM collections WHERE room=?")
			.all(r.id)
			.flatMap((row) => {
				const coll = JSON.parse(String(row.body)) as Collection;
				return owner || permission(coll, m, at, "read") ? [coll.name] : [];
			});
	const name = identifier(c.collection);
	const row = db.prepare("SELECT body FROM collections WHERE room=? AND name=?").get(r.id, name);
	const coll: Collection = row ? JSON.parse(String(row.body)) : { name, leaseMs: 0, permits: [], items: [], audit: [] };
	function save(key: string) {
		coll.audit.push({ at, by, action, key });
		coll.audit = coll.audit.slice(-500);
		const body = JSON.stringify(coll);
		if (
			Buffer.byteLength(body) > 1000000 &&
			!(action === "permit" && c.credits === 0) &&
			action !== "remove" &&
			action !== "unlock"
		)
			throw Error("Collection full");
		db.prepare("INSERT OR REPLACE INTO collections VALUES(?,?,?)").run(r.id, name, body);
	}
	if (action === "define" && owner) {
		if (row) throw Error("Already defined");
		coll.leaseMs = integer(c.leaseMs ?? 0, 86400000);
		save(name);
		return { name };
	}
	if (!row || (!owner && !permission(coll, m, at, "read"))) throw Error("Collection unavailable");
	if (action === "permit" && owner) {
		const target = r.members.find((u) => u.id === c.member && u.id !== by && !u.revoked && u.until > at);
		const right = c.right as Right;
		if (!target || !["read", "write", "infer"].includes(right)) throw Error("Choose a member and action");
		const days = integer(c.days, 365, 1),
			left = right === "read" ? (integer(c.credits, 1) ? 1 : 0) : integer(c.credits, 10000);
		const read = permission(coll, target, at, "read");
		if (right !== "read" && left && !read) throw Error("Grant read permission first");
		// Replacing a read grant invalidates every dependent grant, including pending projections.
		coll.permits = coll.permits.filter((p) => p.member !== target.id || (right !== "read" && p.right !== right));
		if (left)
			coll.permits.push({
				member: target.id,
				right,
				left,
				until: Math.min(target.until, at + days * 86400000, right === "read" ? Infinity : (read?.until ?? at)),
				epoch: randomUUID(),
			});
		if (right === "write" || right === "read") for (const i of coll.items) if (i.lease?.by === target.id) delete i.lease;
		save(`${target.id}:${right}:${left}:${days}`);
		return { name };
	}
	if (action === "get" && !c.key)
		return {
			name,
			leaseMs: coll.leaseMs,
			writable: owner || !!permission(coll, m, at, "write"),
			items: coll.items.map((i) => ({ key: i.key, version: i.version, value: i.value })),
			...(owner ? { audit: coll.audit, permits: coll.permits } : {}),
		};
	const key = identifier(c.key),
		item = coll.items.find((x) => x.key === key) ?? ({ key, version: 0 } as Item);
	const view = () => ({ key, version: item.version, value: item.value });
	if (action === "get") return view();
	if (item.version !== c.version) throw Error("Record changed");
	if (action === "project") {
		const grant = permission(coll, m, at, "infer");
		if (!grant || item.value === undefined) throw Error("No projection permission");
		const text = words(JSON.stringify(item.value), 16000);
		grant.left--;
		save(key);
		return { text, epoch: grant.epoch };
	}
	const write = permission(coll, m, at, "write");
	if (!owner && !write) throw Error("No write permission");
	if (!coll.items.includes(item)) coll.items.push(item);
	if (action === "lock") {
		if (!coll.leaseMs || (item.lease && item.lease.until > at)) throw Error("Lease unavailable");
		item.lease = {
			by,
			until: Math.min(
				at + coll.leaseMs,
				m.until || Infinity,
				write?.until ?? Infinity,
				permission(coll, m, at, "read")?.until ?? Infinity,
			),
			token: randomUUID(),
		};
		save(key);
		return item.lease;
	}
	if (coll.leaseMs && (!item.lease || item.lease.until <= at || item.lease.by !== by || item.lease.token !== c.token))
		throw Error("Lease ended");
	delete item.lease;
	if (action === "unlock" && coll.leaseMs) {
		save(key);
		return {key,version:item.version};
	}
	if (action === "remove") delete item.value;
	else if (action === "put" && c.value !== undefined)
		item.value = records("record", { revision: 0, values: { "record/value": c.value } }).values["record/value"];
	else throw Error("Unsupported collection action");
	if (write) write.left--;
	item.version++;
	save(key);
	return view();
}
export function projected(db: DatabaseSync, s: Snapshot, c: Command, epoch: string) {
	const row = db.prepare("SELECT body FROM collections WHERE room=? AND name=?").get(s.room.id, identifier(c.collection));
	if (!row) return false;
	const coll = JSON.parse(String(row.body)) as Collection;
	return (
		coll.permits.some((p) => p.member === s.me && p.right === "infer" && p.until > s.now && p.epoch === epoch) &&
		coll.permits.some((p) => p.member === s.me && p.right === "read" && p.until > s.now && p.left) &&
		coll.items.some((i) => i.key === identifier(c.key) && i.version === c.version)
	);
}

// Offline writes use the same record validation, leases, audit and credit debit as live edits.
export function collectionName(value: unknown) {
	const name = identifier(value);
	if (name !== value) throw Error("Expected exact identifier");
	return name;
}
export function generation(value: unknown) {
	if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw Error("Invalid write generation");
	return value;
}
export function intent(c: Command) {
	const { change, token, value } = c;
	if (change !== "put" && change !== "remove") throw Error("Choose put or remove");
	if ((change === "put") !== (value !== undefined)) throw Error("Only put requires a value");
	if (change === "put") records("record", { revision: 0, values: { "record/value": value } });
	return {
		collection: collectionName(c.collection), generation: generation(c.generation), operation: operationID(c.operation),
		change, key: collectionName(c.key), version: integer(c.version, Number.MAX_SAFE_INTEGER - 1),
		...(token !== undefined ? { token: collectionName(token) } : {}),
		...(change === "put" ? { value } : {}),
	};
}

type Receipt = { generation: string; digest: string; status: "complete" | "conflict"; version: number };
// Only the authenticated member route calls this. No caller-supplied actor or write time.
export async function mutation(db: Workspace, room: string, id: string, c: Command, verify: (phase: string) => Promise<void>) {
	const { action } = c;
	if (c.op !== "mutation" || c.room !== room || typeof action !== "string" || !["prepare", "check", "apply"].includes(action))
		throw Error("Invalid mutation");
	const fields = ["op", "room", "proof", "action", "collection"];
	if (action !== "prepare") fields.push("operation", "generation");
	if (action === "apply") fields.push("change", "key", "version", "value", "token");
	if (Object.keys(c).some(k => !fields.includes(k))) throw Error("Unexpected mutation field");
	const name = collectionName(c.collection);
	await verify("disclose");
	if (action === "apply") await verify("commit");
	return db.transaction(() => {
		const s = db.snapshot(room, id), m = s.room.members.find(x => x.id === id)!;
		const row = db.db.prepare("SELECT body FROM collections WHERE room=? AND name=?").get(room, name);
		const coll: Collection | undefined = row && JSON.parse(String(row.body));
		const read = coll && permission(coll, m, s.now, "read");
		// An exhausted but otherwise current write permit may recover its own final receipt only.
		const write = coll?.permits.find(p => p.member === id && p.right === "write" && p.until > s.now);
		if (!coll || !read?.epoch || !write?.epoch) throw Error("Write unavailable");
		const epoch = hash([room, id, name, read.epoch, write.epoch]);
		if (action === "prepare") {
			if (write.left <= 0) throw Error("No write credit");
			return { status: "ready", generation: epoch };
		}
		if (c.generation !== epoch) throw Error("Write authority changed");
		const key = `mutation:${room}:${id}:${operationID(c.operation)}`;
		const old = db.saved<Receipt>(key);
		const edit = action === "apply" ? intent(c) : undefined;
		if (old) {
			if (old.generation !== epoch || (edit && old.digest !== hash(edit))) throw Error("Operation changed");
			return old;
		}
		if (write.left <= 0) throw Error("No write credit");
		if (!edit) return { status: "ready", generation: epoch };
		const version = coll.items.find(x => x.key === edit.key)?.version ?? 0;
		const digest = hash(edit);
		const receipt: Receipt = { status: "conflict", generation: epoch, digest, version };
		if (version === edit.version) {
			collection(db.db, s, { ...edit, op: edit.change });
			receipt.status = "complete";
			receipt.version++;
		} else {
			// A lost conflict must not turn into a write when a future version arrives.
			// Unlike writes, conflicts cost no credit, so bound their storage separately.
			const counter = `conflicts:${epoch}`;
			const count = db.saved<number>(counter) ?? 0;
			if (count >= 10000) throw Error("Conflict receipt limit reached");
			db.save(counter, count + 1);
		}
		db.save(key, receipt);
		return receipt;
	});
}
