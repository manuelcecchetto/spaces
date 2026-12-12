// A grant is a node, not a copy of the authority above it. The entire chain shares its ancestors' budgets.
import { createPublicKey, randomUUID } from "node:crypto";
import { reference, type Reference } from "./boundary.ts";
import { tag, type Snapshot, type Command } from "./protocol.ts";
import type { Workspace } from "./workspace.ts";

export function identifier(v: unknown) {
	if (typeof v !== "string" || !/^[a-f0-9-]{36}$/.test(v)) throw Error("Invalid identifier");
	return v;
}
export function member(s: Snapshot, id: unknown) {
	const m = s.room.members.find(m => m.id === identifier(id));
	if (!m || m.revoked || (m.until && m.until <= s.now)) throw Error("Member unavailable");
	return m;
}
export function subset(v: unknown, check: (x: unknown) => string, ceiling?: string[]) {
	if (!Array.isArray(v) || v.length > 32) throw Error("Expected a short list");
	const ids = v.map(check);
	if (new Set(ids).size !== ids.length || (ceiling && ids.some(id => !ceiling.includes(id)))) throw Error("Outside grant");
	return ids.sort();
}
export function limit(v: unknown, min: number, max: number) {
	if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) throw Error("Outside limit");
	return v;
}
// Node imports arbitrary 32-byte Ed25519 keys, even the identity. Validate the public
// point at issuance. RFC 7748 §4.1/§5: map y to Montgomery u=(1+y)/(1-y), check
// [prime order]P = infinity. This rejects torsion, mixed-order points and the twist.
// Public constants and public input only. Signature verification stays in node:crypto.
function validateSigner(value: unknown): asserts value is string {
	const invalid = () => Error("Invalid Ed25519 signer");
	if (typeof value !== "string" || value.length !== 43) throw invalid();
	const bytes = Buffer.from(value, "base64url");
	if (bytes.length !== 32 || bytes.toString("base64url") !== value) throw invalid();
	const p = (1n << 255n) - 19n;
	const y = BigInt("0x" + bytes.reverse().toString("hex")) & ((1n << 255n) - 1n);
	if (y === 1n || y >= p - 1n) throw invalid();
	const square = (x: bigint) => x * x % p;
	const order = (1n << 252n) + 27742317777372353535851937790883648493n;
	// Projective difference (u:w) avoids inversion. Keep adjacent multiples.
	const u = 1n + y, w = 1n - y;
	let x2 = 1n, z2 = 0n, x3 = u, z3 = w;
	for (const bit of order.toString(2)) {
		if (bit === "1") [x2, z2, x3, z3] = [x3, z3, x2, z2];
		const a = x2 + z2, b = x2 - z2, aa = square(a), bb = square(b), e = aa - bb;
		const da = (x3 - z3) * a % p, cb = (x3 + z3) * b % p;
		x3 = w * square(da + cb) % p;
		z3 = u * square(da - cb) % p;
		x2 = aa * bb % p;
		z2 = e * (aa + 121665n * e) % p;
		if (bit === "1") [x2, z2, x3, z3] = [x3, z3, x2, z2];
	}
	if (z2 !== 0n || x2 === 0n) throw invalid();
	createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "Ed25519", x: value } });
}
export type Grant = {
	id: string; room: string; member: string; parent?: string; issuer: string; until: number; left: number;
	adapter: string; tool: string; resource: string; verbs: string[]; delegates: string[]; depth: number;
	withdrawn?: boolean; slots: number; signer?: string; requires?: Reference; // Root only. Descendants resolve it through the live chain.
};
function key(s: Snapshot, id: unknown) { return `cap:${s.room.id}:${identifier(id)}`; }
function get(db: Workspace, s: Snapshot, id: unknown) {
	const slot = key(s,id);
	const g = db.saved<Grant>(slot) ?? db.saved<Grant>(`guarded:${slot}`);
	if (!g) throw Error("Grant unavailable");
	return g;
}
// Older hosts must see a missing ancestor, never a grant without its checks.
function saveGrant(db:Workspace,s:Snapshot,g:Grant) {
	db.save((g.signer || g.requires ? 'guarded:' : '') + key(s,g.id),g);
}
export function chain(db: Workspace, s: Snapshot, id: unknown, spending = true) {
	const grants: Grant[] = [];
	for (;;) {
		const g = get(db, s, id);
		if (g.withdrawn || g.until <= s.now || (spending && !g.left) || grants.length > 8) throw Error("Grant unavailable");
		member(s, g.member);
		grants.push(g);
		if (!g.parent) return grants;
		id = g.parent;
	}
}
// A parent assigns storage once. A child can never burn a sibling's proposal capacity. Executions,
// unlike proposals, must debit the entire live path inside the reservation transaction.
export function allocate(db: Workspace, s: Snapshot, grant: Grant, slots: number) {
	grant.slots = limit(grant.slots - slots, 0, 128);
	saveGrant(db,s,grant);
}
export function spend(db: Workspace, s: Snapshot, grants: Grant[]) {
	for (const g of grants) {
		if (!g.left) throw Error("Grant unavailable");
		g.left--;
		saveGrant(db,s,g);
	}
}
export function authorization(db: Workspace, s: Snapshot, c: Command, adapter?: string) {
	const owner = s.room.members[0].id;
	if (c.action === "withdraw" || c.action === "grant") {
		const g = get(db, s, c.grant);
		if (s.me !== owner && g.issuer !== s.me && g.member !== s.me) throw Error("Grant unavailable");
		if (c.action === "withdraw") {
			g.withdrawn = true;
			saveGrant(db,s,g);
			return { withdrawn: true, room: s.room.id, actor: s.me, grant: g.id };
		}
		const path = chain(db, s, g.id, false);
		const {requires,signer,...visible} = g;
		return { ...(s.me === owner ? g : visible), left: Math.min(...path.map(p => p.left)) };
	}
	const root = c.action === "issue";
	if (root ? s.me !== owner || !adapter : c.action !== "delegate") throw Error("Cannot issue grant");
	const path = root ? [] : chain(db, s, c.parent);
	const parent = path[0];
	const target = member(s, c.member);
	if (target.id === owner || path.some(g => g.member === target.id) ||
		(parent && (parent.member !== s.me || !parent.delegates.includes(target.id)))) throw Error("Outside grant");
	const verbs = subset(c.verbs, tag, parent?.verbs);
	const delegates = subset(c.delegates, x => member(s, x).id, parent?.delegates);
	const depth = limit(c.depth, 0, parent ? parent.depth - 1 : 8);
	if (!verbs.length || (!depth && delegates.length) || delegates.some(id => id === target.id || id === owner)) throw Error("Outside grant");
	const g: Grant = {
		id: randomUUID(), room: s.room.id, issuer: s.me, member: target.id, parent: parent?.id,
		adapter: parent?.adapter ?? adapter!, tool: root ? tag(c.tool) : parent.tool, resource: root ? tag(c.resource) : parent.resource,
		verbs, delegates, depth, slots: limit(c.slots ?? (root ? 128 : undefined), 1, 128),
		left: limit(c.credits, 1, Math.min(100, ...path.map(g => g.left))),
		until: limit(c.until, s.now + 1, Math.min(s.now + 365 * 86400000, target.until, parent?.until ?? Infinity)),
	};
	if (Object.hasOwn(c, "signer")) {
		if (!root) throw Error("Only the root can pin a signer");
		validateSigner(c.signer);
		g.signer = c.signer;
	}
	if (Object.hasOwn(c,'requires')) {
		if (!root) throw Error('Only the root can pin a condition');
		g.requires = reference(c.requires);
	}
	if (parent) allocate(db, s, parent, g.slots + 1);
	saveGrant(db,s,g);
	return g;
}
