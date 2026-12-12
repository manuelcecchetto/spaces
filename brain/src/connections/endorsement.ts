// A second key can constrain a grant. Its signature never replaces the host approval or reservation.
import { createPublicKey, verify } from "node:crypto";
import type { Route } from "./actions.ts";
import type { Client } from "./client.ts";
import { chain, identifier, limit, type Grant } from "./limits.ts";
import type { Command, Snapshot } from "./protocol.ts";
import type { Connection } from "./session.ts";
import { hash } from "./wire.ts";
import type { Workspace } from "./workspace.ts";

type Source = { space: string; version: number; digest: string };
type Decision = { id: string; issued: number; until: number; source?: Source; signature?: string; withdrawn?: boolean };
type Proposal = { route: Route; digest: string; status: string; input: string; readers: string[]; record: string };
type Host = Pick<Client, "store"> & { pin(c: Command): { link: Connection; valid: () => void } };

function sourceAt(s: Snapshot, space: unknown, version: unknown): Source {
	const page = s.room.spaces?.find(p => p.id === space);
	if (!page || page.version !== version) throw Error("Source changed");
	// Data can change without a new publication. Don't bind unrelated drafts or permissions.
	return { space: page.id, version: page.version, digest: hash([page.document, page.program, page.data]) };
}
function rootOf(path: Grant[], route: Route) {
	const root = path.at(-1);
	if (!root || root.parent || path.length !== route.lineage.length || path.some((g,i) => g.id !== route.lineage[i]))
		throw Error("Incomplete grant chain");
	return root;
}
function statement(s: Snapshot, path: Grant[], route: Route, digest: string, d: Omit<Decision, "id">) {
	const root = rootOf(path, route), leaf = path[0];
	if (!root.signer || root.issuer !== s.room.members[0].id || route.room !== s.room.id ||
		route.actor !== leaf.member || route.adapter !== leaf.adapter || route.tool !== leaf.tool ||
		route.resource !== leaf.resource || !leaf.verbs.includes(route.verb) || route.until !== leaf.until ||
		digest !== hash(route) || path.some((g,i) =>
			g.room !== route.room || g.parent !== path[i+1]?.id ||
			(g.parent && g.issuer !== path[i+1].member) || g.withdrawn || g.until <= s.now))
		throw Error("Endorsement authority changed");
	if (d.withdrawn || s.now < d.issued || s.now >= d.until || d.until > Math.min(d.issued + 300_000, route.until))
		throw Error("Endorsement unavailable");
	const source = d.source && sourceAt(s, d.source.space, d.source.version);
	if (source?.digest !== d.source?.digest) throw Error("Source changed");
	// Lineage IDs are immutable and never reissued. Exclude moving slot and credit counters.
	return { domain: "spaces.action.endorsement.v1", issuer: root.issuer, signer: root.signer,
		route, digest, issued: d.issued, until: d.until, source };
}
function check(s: Snapshot, path: Grant[], route: Route, digest: string, d: Decision) {
	const body = statement(s, path, route, digest, d);
	if (hash(body) !== d.id || typeof d.signature !== "string" || d.signature.length !== 86)
		throw Error("Missing or invalid endorsement");
	const signature = Buffer.from(d.signature, "base64url");
	const key = createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "Ed25519", x: body.signer } });
	if (signature.length !== 64 || signature.toString("base64url") !== d.signature ||
		!verify(null, Buffer.from(JSON.stringify(body)), key, signature)) throw Error("Invalid endorsement signature");
}

// Called with the live chain in each action fence, including delivery after the last credit.
export function endorsed(db: Workspace, s: Snapshot, path: Grant[], route: Route, digest: string): void {
	const root = rootOf(path, route);
	if (root.signer === undefined) return;
	const d = db.saved<Decision>("endorsement:" + db.receiptKey(route.room, route.actor, route.operation));
	if (!d) throw Error("Missing endorsement");
	check(s, path, route, digest, d);
}

// One immutable challenge per operation. Withdrawal is terminal, even across a restart.
export function endorsement(client: Host, c: Command) {
	const { link, valid } = client.pin(c);
	const fields = ["op", "action", "room", "anchor", "member", "operation", "digest"];
	if (c.action === "challenge") fields.push("until", "space", "version");
	else if (c.action === "submit") fields.push("id", "signature");
	else if (c.action === "withdraw") fields.push("id");
	else throw Error("Unknown endorsement action");
	if (c.op !== "endorsement" || link.key !== "" || link.paused || link.room !== c.room || !link.anchor ||
		link.anchor !== c.anchor || Object.keys(c).some(k => !fields.includes(k))) throw Error("Expected a local endorsement");
	const db = client.store();
	return db.transaction(() => {
		valid();
		const s = db.snapshot(link.room, link.id);
		if (s.me !== s.room.members[0].id) throw Error("Local authority only");
		const receipt = db.receiptKey(link.room, identifier(c.member), c.operation);
		const intent = db.saved<Proposal>(receipt);
		if (!intent?.route || intent.digest !== c.digest || intent.route.actor !== c.member || intent.route.operation !== c.operation ||
			intent.route.inputHash !== hash(intent.input) || intent.route.audienceHash !== hash([intent.record, intent.readers]))
			throw Error("No matching action");
		const { route, digest } = intent;
		const key = "endorsement:" + receipt;
		const old = db.saved<Decision>(key);
		if (c.action === "withdraw") {
			if (!old || old.id !== c.id) throw Error("No matching endorsement");
			db.save(key, { ...old, withdrawn: true });
			return { id: old.id, withdrawn: true };
		}
		if (intent.status !== "pending") throw Error("Expected a pending action");
		const path = chain(db, s, route.lineage[0]);
		if (c.action === "challenge") {
			const issued = old?.issued ?? s.now;
			const until = limit(c.until, s.now + 1, Math.min(issued + 300_000, route.until));
			const source = c.space === undefined && c.version === undefined ? undefined : sourceAt(s, c.space, c.version);
			const body = statement(s, path, route, digest, { issued, until, source, withdrawn: old?.withdrawn });
			const id = hash(body);
			if (old && old.id !== id) throw Error("Challenge changed");
			if (!old) db.save(key, { id, issued, until, source });
			return { id, message: JSON.stringify(body) };
		}
		if (!old || old.id !== c.id || typeof c.signature !== "string" || (old.signature && old.signature !== c.signature))
			throw Error("No matching endorsement");
		const decision = { ...old, signature: c.signature };
		check(s, path, route, digest, decision);
		db.save(key, decision);
		return { id: old.id, endorsed: true };
	});
}
