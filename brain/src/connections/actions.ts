// One approved envelope. No client-supplied override at execution, no provider output in storage.
import { randomUUID } from "node:crypto";
import { privateFields, tag, type Snapshot, type Command } from "./protocol.ts";
import type { Workspace } from "./workspace.ts";
import type { Client } from "./client.ts";
import { endorsed } from "./endorsement.ts";
import { dependency } from "./boundary.ts";
import { adapter, dispatch, reserveEffect } from "./adapter.ts";
import { hash } from "./wire.ts";
import { authorization, chain, allocate, spend, identifier, member, subset } from "./limits.ts";
import { progress, record } from "./audience.ts";

export type Route = {
	version: 1; room: string; actor: string; operation: string; lineage: string[]; adapter: string; until: number;
	tool: string; resource: string; verb: string; revision: string; inputHash: string; audienceHash: string;
};
type Intent = {
	route: Route; digest: string; input: string; readers: string[]; record: string;
	status: "pending" | "approved" | "cancelled" | "unconfirmed" | "complete"; stopped?: boolean;
};
function audience(s: Snapshot, readers: unknown) {
	return subset(readers, id => member(s, id).id);
}
function propose(db: Workspace, s: Snapshot, c: Command, key: string, previous?: Intent) {
	const path = chain(db, s, c.grant);
	const g = path[0], verb = tag(c.verb);
	if (g.member !== s.me || !g.verbs.includes(verb)) throw Error("Outside grant");
	const input = c.input;
	if (typeof input !== "string" || !input.isWellFormed() || input.length > 8000) throw Error("Invalid input");
	const readers = audience(s, c.readers);
	const record = previous?.record ?? randomUUID();
	const route: Route = {
		version: 1, room: s.room.id, actor: s.me, operation: c.operation as string, lineage: path.map(g => g.id),
		adapter: g.adapter, until: g.until, tool: g.tool, resource: g.resource, verb, revision: tag(c.revision),
		inputHash: hash(input), audienceHash: hash([record, readers]),
	};
	const digest = hash(route);
	if (previous) {
		if (previous.digest !== digest) throw Error("Operation changed");
		return previous;
	}
	const intent: Intent = { route, digest, input, readers, record, status: "pending" };
	allocate(db, s, g, 1);
	db.save(key, intent);
	return intent;
}
function lookup(db: Workspace, s: Snapshot, c: Command) {
	const actor = s.room.members[0].id === s.me ? identifier(c.member) : s.me;
	const key = db.receiptKey(s.room.id, actor, c.operation);
	const intent = db.saved<Intent>(key);
	if (!intent?.route || (c.action !== "inspect" && intent.digest !== c.digest)) throw Error("No matching action");
	return { intent, key };
}
function current(db: Workspace, s: Snapshot, intent: Intent) {
	const path = chain(db, s, intent.route.lineage[0], intent.status !== "complete");
	if (intent.stopped || intent.digest !== hash(intent.route) || adapter().id !== intent.route.adapter) throw Error("Authority changed");
	endorsed(db,s,path,intent.route,intent.digest);
	return path;
}
function change(db: Workspace, s: Snapshot, c: Command) {
	if (c.op === "record") return record(db, s, c);
	if (c.action === "propose") {
		const key = db.receiptKey(s.room.id, s.me, c.operation);
		return propose(db, s, c, key, db.saved<Intent>(key));
	}
	if (!["inspect", "approve", "cancel"].includes(String(c.action)))
		return authorization(db, s, c, c.action === "issue" && s.me === s.room.members[0].id ? adapter().id : undefined);
	const owner = s.me === s.room.members[0].id;
	const { key, intent } = lookup(db, s, c);
	if (c.action === "inspect") return intent;
	if (c.action === "approve" && owner && intent.status === "pending") {
		current(db, s, intent);
		intent.status = "approved";
		progress(db, s, intent.record, "approved", audience(s, intent.readers));
	} else if (c.action === "cancel" && intent.status !== "complete") {
		if (intent.status === "approved") progress(db, s, intent.record, "cancelled");
		// Handoff may already have occurred. Withhold the answer; do not claim the effect was cancelled.
		if (intent.status === "unconfirmed") intent.stopped = true;
		else intent.status = "cancelled";
	} else throw Error("Action unavailable");
	db.save(key, intent);
	return intent;
}
export async function scoped(db: Workspace, room: string, actor: string, c: Command, verify: (phase: string) => Promise<void>, client?:Client, connected?:()=>void) {
	const snapshot = () => db.snapshot(room, actor);
	const owner = snapshot().room.members[0].id;
	privateFields(c, actor === owner);
	if (c.op !== "capability" || c.action !== "execute") return db.transaction(() => change(db, snapshot(), c));
	const key = db.receiptKey(room, actor, c.operation);
	function transition(reserve = false) {
		return db.transaction(() => {
			const s = snapshot();
			const { intent } = lookup(db, s, c);
			if (intent.route.actor !== actor || intent.status !== "approved") throw Error("Action not approved or already reserved");
			const path = current(db, s, intent);
			if (reserve) {
				reserveEffect(db, intent.route);
				spend(db, s, path);
				intent.status = "unconfirmed";
				progress(db, s, intent.record, "unconfirmed");
				db.save(key, intent);
			}
			return intent;
		});
	}
	const { route, input, digest } = transition();
	const required = dependency(client,chain(db,snapshot(),route.lineage[0]));
	const output = await dispatch(route, input, async reserve => {
		await verify(reserve ? "dispatch" : "authorize");
		const live = await required?.();
		return () => { connected?.(); live?.check(); transition(reserve); };
	});
	// The provider confirmed the effect. Do not lose that fact when the caller has gone away,
	// nor treat it as permission to disclose the answer. No remote text goes into this transaction.
	db.transaction(() => {
		const intent = db.saved<Intent>(key);
		if (intent?.status !== "unconfirmed" || intent.digest !== digest) throw Error("Receipt changed");
		intent.status = "complete";
		progress(db, db.snapshot(room, owner), intent.record, "complete");
		db.save(key, intent);
	});
	if (typeof output !== "string" || !output.isWellFormed() || output.length > 8000) throw Error("No usable output");
	await verify("disclose");
	const live = await required?.();
	connected?.();
	live?.check();
	const s = snapshot();
	current(db, s, lookup(db, s, c).intent);
	return { room, actor, operation: route.operation, digest, output };
}
