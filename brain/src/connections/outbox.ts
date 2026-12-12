// Local to one home. Never put queued values, lease tokens or receipts in the connection projection.
import { randomBytes } from "node:crypto";
import type { Client } from "./client.ts";
import type { Connection } from "./session.ts";
import { collectionName, generation, intent } from "./collections.ts";
import { operationID, type Command } from "./protocol.ts";
import { Challenge, Refusal, hash, request } from "./wire.ts";
export { mutation } from "./collections.ts";

type Local = Pick<Client, "store"> & { pin(c: Command): { link: Connection; valid: () => void } };
type Send = (link: Connection, command: Command, signal: undefined, valid: () => void) => Promise<unknown>;
type Entry = {
	member: string; digest: string; edit?: ReturnType<typeof intent>;
	status: "queued" | "unconfirmed" | "cancelled" | "stopped" | "complete" | "conflict";
	operation: string; collection: string; key: string; change: string; version: number; resultVersion?: number;
};
function summary({ operation, collection, key, change, version, status, resultVersion }: Entry) {
	return { operation, collection, key, change, version, status, resultVersion };
}
function address(value: unknown) {
	if (typeof value !== "string" || !/^[a-f0-9-]{36}$/.test(value)) throw Error("Choose room and anchor explicitly");
	return value;
}
function reply(raw: unknown, expected?: string) {
	const r = raw as Command;
	const epoch = generation(r?.generation);
	if (expected !== undefined && epoch !== expected) throw Error("Invalid mutation reply");
	return { status: r.status, version: r.version, digest: r.digest, generation: epoch };
}

type Store = ReturnType<Local["store"]>;
type Attempt = { digest: string; proof: string; until: number; resumeEpoch?: string };
const proofLifetime = 120000; // Local retention only; the source independently expires its challenge.
const active = new WeakMap<Store, Set<string>>();

// A verifier consumes its reference on allowance. Don't race two consumers or let an older
// prepare reply overwrite a newer generation. Local listing and cancellation never wait.
async function exclusive(db: Store, id: string, run: () => Promise<unknown>) {
	const busy = active.get(db) ?? new Set<string>();
	if (busy.has(id)) throw Error("Outbox request already in progress");
	active.set(db, busy);
	busy.add(id);
	try {
		return await run();
	} catch (e) {
		if (e instanceof Challenge) return { status: "pending", ref: e.ref, type: e.type, until: e.until };
		if (e instanceof Refusal) return { status: "denied" };
		throw e;
	} finally {
		busy.delete(id);
	}
}

export async function outbox(client: Local, c: Command, send: Send = request) {
	const room = address(c.room), anchor = address(c.anchor), { action } = c;
	if (c.op !== "outbox" || typeof action !== "string" || !["prepare", "queue", "list", "cancel", "flush"].includes(action))
		throw Error("Unsupported outbox action");
	const fields = ["op", "room", "anchor", "action"];
	if (action === "prepare" || action === "queue") fields.push("collection");
	if (action !== "prepare") fields.push("operation");
	if (action === "queue") fields.push("generation", "change", "key", "version", "value", "token");
	if (action === "list") fields.push("after");
	if (Object.keys(c).some(k => !fields.includes(k))) throw Error("Unexpected outbox field");
	const db = client.store(), prefix = `outbox:${room}:${anchor}:`;
	// Listing and discarding local drafts remain possible after forgetting the original link.
	if (action === "list" && c.operation === undefined) {
		const after = c.after === undefined ? "" : operationID(c.after);
		return db.db.prepare("SELECT body FROM local WHERE id>? AND id<? ORDER BY id LIMIT 50")
			.all(prefix + after, prefix + "~").map(row => summary(JSON.parse(String(row.body))));
	}
	const operation = action === "prepare" ? "" : operationID(c.operation);
	const key = prefix + operation;
	const saved = () => db.saved<Entry>(key);
	const clear = (id: string) => db.db.prepare("DELETE FROM local WHERE id=?").run(id);
	const forgetFlush = () => {
		clear(`verification:check:${key}`);
		clear(`verification:apply:${key}`);
	};
	const old = saved();
	if (action === "list" || action === "cancel") {
		if (!old) throw Error("Unknown operation");
		if (action === "list") return { ...summary(old), value: old.edit?.value, generation: old.edit?.generation };
		if (old.status === "unconfirmed") old.status = "stopped";
		if (old.status === "queued") old.status = "cancelled";
		delete old.edit;
		forgetFlush();
		db.save(key, old);
		return summary(old);
	}
	const { link, valid } = client.pin({ room, anchor });
	const member = link.id;
	function current() {
		valid();
		if (!link.key || link.room !== room || link.anchor !== anchor || link.id !== member || link.paused)
			throw Error("Disconnected");
	}
	current();
	const permit = (name: string) => `write-generation:${room}:${anchor}:${member}:${name}`;
	// Save before first transport, including before a lost challenge reply. Never include
	// the holder in the draft, a projection, a receipt or a caller-provided command.
	const needsCheck = Symbol();
	// The wire does not distinguish lost access from transport failure. Invalidate
	// direct retries on this membership without losing receipt lookup or drafts.
	const epochKey = `outbox-epoch:${room}:${anchor}:${member}`;
	const epoch = () => db.saved<string>(epochKey) ?? "";
	const started = epoch();
	async function transmit(scope: string, command: Command, fence: () => void, resumeApply = false) {
		fence();
		const id = `verification:${command.action}:${scope}`;
		const digest = hash([room, anchor, member, command]);
		const now = db.clock();
		let attempt = db.saved<Attempt>(id);
		if (!attempt || attempt.digest !== digest || attempt.until <= now || attempt.until > now + proofLifetime) {
			if (resumeApply) return needsCheck;
			attempt = { digest, proof: randomBytes(32).toString("hex"), until: now + proofLifetime };
			db.save(id, attempt);
		}
		// Only a confirmed challenge means the source hasn't applied this request. Consume
		// that fact before handoff: a crash or lost response must go through receipt lookup.
		const resume = attempt.resumeEpoch;
		if (resume !== undefined) {
			delete attempt.resumeEpoch;
			db.save(id, attempt);
		}
		if (resumeApply && resume !== started) return needsCheck;
		const deadline = attempt.until;
		const dispatch = () => {
			fence();
			if (command.action === "apply" && epoch() !== started) throw Error("Write authority changed");
			if (db.clock() >= deadline) throw Error("Local proof expired");
		};
		dispatch();
		try {
			const result = await send(link, { ...command, proof: attempt.proof }, undefined, dispatch);
			clear(id);
			return result;
		} catch (e) {
			if (e instanceof Refusal) {
				if (scope === key) forgetFlush();
				else clear(id);
			}
			if (!(e instanceof Challenge)) db.save(epochKey, randomBytes(16).toString("hex"));
			fence();
			// Transport errors and challenge types can contain remote text.
			if ((e instanceof Error && e.message.includes(attempt.proof)) ||
				(e instanceof Challenge && e.type.includes(attempt.proof))) throw Error("Invalid verification response");
			if (command.action === "apply" && e instanceof Challenge) {
				// Only the source can interpret its absolute challenge deadline.
				db.save(id, { ...attempt, resumeEpoch: started });
			}
			throw e;
		}
	}
	if (action === "prepare") {
		const collection = collectionName(c.collection), scope = permit(collection);
		return exclusive(db, scope, async () => {
			const raw = await transmit(scope, { op: "mutation", action, collection }, current);
			current();
			const r = reply(raw);
			if (r.status !== "ready") throw Error("Write unavailable");
			db.save(scope, r.generation);
			return { collection, generation: r.generation };
		});
	}
	if (old && old.member !== member) throw Error("Membership changed");
	if (action === "queue") {
		const edit = intent(c), digest = hash(edit);
		if (old) {
			if (old.digest !== digest) throw Error("Operation changed");
			return summary(old);
		}
		if (db.saved(permit(edit.collection)) !== edit.generation) throw Error("Prepare write authority first");
		const { collection, key: record, change, version } = edit;
		const entry: Entry = { operation, collection, key: record, change, version, member, edit, digest, status: "queued" };
		db.save(key, entry);
		return summary(entry);
	}
	if (!old) throw Error("Unknown operation");
	if (old.status !== "queued" && old.status !== "unconfirmed") return summary(old);
	const { edit, digest } = old;
	if (!edit || hash(edit) !== digest) throw Error("Invalid saved mutation");
	const pending = () => {
		current();
		if (db.saved(permit(edit.collection)) !== edit.generation) throw Error("Write authority changed");
		const row = saved();
		if (row?.digest !== digest || (row.status !== "queued" && row.status !== "unconfirmed"))
			throw Error("Operation no longer pending");
	};
	return exclusive(db, key, async () => {
		const apply = { op: "mutation", action: "apply", ...edit };
		let raw = old.status === "unconfirmed" ? await transmit(key, apply, pending, true) : needsCheck;
		if (raw === needsCheck) {
			const check = { op: "mutation", action: "check", collection: edit.collection, generation: edit.generation, operation };
			raw = await transmit(key, check, pending);
			pending();
			if (reply(raw, edit.generation).status === "ready") {
				// Fence cancellation durably before transport can hand off the payload.
				old.status = "unconfirmed";
				db.save(key, old);
				raw = await transmit(key, apply, pending);
			}
		}
		pending();
		const { status, version, digest: received } = reply(raw, edit.generation);
		if (received !== digest || typeof version !== "number" || !Number.isSafeInteger(version) || version < 0 ||
			(status !== "complete" && status !== "conflict") ||
			(status === "complete" ? version !== edit.version + 1 : version === edit.version))
			throw Error("Invalid mutation receipt");
		forgetFlush();
		old.status = status;
		old.resultVersion = version;
		if (status === "complete") delete old.edit;
		db.save(key, old);
		return summary(old);
	});
}
