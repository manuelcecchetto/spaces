// Local administration only. Confirm an existing debit, never make a new one or fetch its output.
import type { Client } from "./client.ts";
import type { Route } from "./actions.ts";
import { adapter, probe } from "./adapter.ts";
import { dependency } from './boundary.ts';
import { endorsed } from './endorsement.ts';
import { progress } from "./audience.ts";
import { chain, identifier } from "./limits.ts";
import { operationID, type Command } from "./protocol.ts";
import { hash } from "./wire.ts";

type Receipt = { route: Route; digest: string; record: string; status: string; stopped?: boolean };

export async function reconcile(client: Client, c: Command) {
	const { anchor, digest } = c;
	if (c.op !== "reconcile" || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) ||
		Object.keys(c).some(k => !["op", "room", "anchor", "member", "operation", "digest"].includes(k)))
		throw Error("Invalid reconciliation");
	const room = identifier(c.room), actor = identifier(c.member), operation = operationID(c.operation);
	const link = client.state.links.find(l => l.room === room);
	if (!link || link.key !== "" || !anchor || link.anchor !== anchor) throw Error("Local authority required");
	const owner = link.id, db = client.store(), key = db.receiptKey(room, actor, operation);
	const current = () => {
		const s = db.snapshot(room, owner);
		if (client.db !== db || !client.state.links.includes(link) || link.paused || link.key !== "" ||
			link.anchor !== anchor || link.room !== room || link.id !== owner || s.room.members[0].id !== owner)
			throw Error("Local authority required");
		const item = db.saved<Receipt>(key);
		const route = item?.route;
		if (!route || item.stopped || item.status !== "unconfirmed" || item.digest !== digest || hash(route) !== digest ||
			route.room !== room || route.actor !== actor || route.operation !== operation || route.until <= s.now)
			throw Error("No matching unconfirmed effect");
		// Check live lineage without requiring another unspent call.
		const path = chain(db, s, route.lineage[0], false), grant = path[0], provider = adapter();
		if (!provider.verify || provider.id !== route.adapter || grant.member !== actor || grant.adapter !== route.adapter ||
			grant.tool !== route.tool || grant.resource !== route.resource || !grant.verbs.includes(route.verb) ||
			grant.until !== route.until || path.length !== route.lineage.length || path.some((g, i) => g.id !== route.lineage[i]))
			throw Error("Authority changed");
		endorsed(db,s,path,route,digest);
		return { s, item, path };
	};
	const { item, path } = current();
	const check = dependency(client,path);
	const gate = await check?.();
	try {
		await probe(item.route, () => { gate?.check(); current(); });
	} catch {
		// Transport errors, refusals and malformed frames carry no publishable evidence.
		current();
		return "unconfirmed";
	}
	const fresh = await check?.();
	return db.transaction(() => {
		fresh?.check();
		const { s, item } = current();
		item.status = "complete";
		progress(db, s, item.record, "complete");
		db.save(key, item);
		return "complete";
	});
}
