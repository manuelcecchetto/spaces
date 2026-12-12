import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { scoped, type Route } from "../src/connections/actions.ts";
import { endorsed, endorsement } from "../src/connections/endorsement.ts";
import { authorization, chain, spend, type Grant } from "../src/connections/limits.ts";
import { privateFields, type Command } from "../src/connections/protocol.ts";
import { hash } from "../src/connections/wire.ts";
import { Workspace } from "../src/connections/workspace.ts";

async function fixture(t: TestContext) {
	const dir = mkdtempSync(join(process.cwd(), ".endorsement-"));
	let now = 1000000;
	let db = new Workspace(dir, () => now);
	t.after(() => { db.db.close(); rmSync(dir, { recursive: true }); });
	const owner = db.create("Room", "Issuer"), { room } = owner;
	const joinRoom = (name: string) => db.join(room, db.invite(room, owner.id, []).id, name).id;
	const parent = joinRoom("First"), member = joinRoom("Second");
	const link = { ...owner, anchor: randomUUID(), host: "", port: 0, name: "Room" };
	const host = { store: () => db, pin: () => ({ link, valid() {} }) };
	const snapshot = (id = owner.id) => db.snapshot(room, id);
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	const signer = publicKey.export({ format: "jwk" }).x!;
	const issue = { op: "capability", action: "issue", member: parent, tool: "write", resource: "sample",
		verbs: ["send"], delegates: [member], depth: 1, credits: 1, until: now + 600000, signer };
	privateFields(issue, true);
	const root = authorization(db, snapshot(), issue, hash("adapter")) as Grant;
	const delegate = { op: "capability", action: "delegate", parent: root.id, member, verbs: issue.verbs,
		delegates: [], depth: 0, slots: 4, credits: 1, until: issue.until };
	const child = authorization(db, snapshot(parent), delegate) as Grant;
	const operation = "example";
	const { route, digest } = await scoped(db, room, member, { op: "capability", action: "propose", grant: child.id,
		operation, verb: "send", input: "exact input", revision: "v1", readers: [] }, async () => {}) as { route: Route; digest: string };
	const base = { op: "endorsement", room, anchor: link.anchor, member, operation, digest };
	const challenge = (extra: Command = {}) => {
		const answer = endorsement(host, { ...base, action: "challenge", until: 1100000, ...extra });
		assert.ok(answer.message);
		const signature = sign(null, Buffer.from(answer.message), privateKey).toString("base64url");
		const submit = (override: Command = {}) => endorsement(host, { ...base, action: "submit", id: answer.id, signature, ...override });
		return { ...answer, signature, submit };
	};
	const fence = (delivery = false) => {
		const s = snapshot(delivery ? member : owner.id), path = chain(db, s, child.id, !delivery);
		endorsed(db, s, path, route, digest);
		return path;
	};
	return { owner, issue, delegate, root, child, member, parent, base, host, link, route, digest, snapshot, challenge, fence,
		advance: (ms: number) => { now += ms; }, restart() { db.db.close(); db = new Workspace(dir, () => now); } };
}

test("root pins a canonical prime-order public key; the child cannot replace or remove it", async t => {
	const f = await fixture(t), db = f.host.store();
	const raw = (y: bigint) => Buffer.from(y.toString(16).padStart(64, "0"), "hex").reverse().toString("base64url");
	const p = (1n << 255n) - 19n;
	const mixed = p - 4n * ((p + 1n) / 5n); // Base point plus order-two torsion (negated y).
	for (const signer of [null, "", f.issue.signer + "=", raw(0n), raw(1n), raw(2n), raw(p-1n), raw(p),
		raw(mixed), raw(1n << 255n)]) {
		assert.throws(() => authorization(db, f.snapshot(), { ...f.issue, signer }, hash("adapter")), /signer/);
	}
	const inspect = { action: "grant", grant: f.root.id };
	assert.equal((authorization(db, f.snapshot(), inspect) as Grant).signer, f.issue.signer);
	assert.ok(!Object.hasOwn(authorization(db, f.snapshot(f.parent), inspect), "signer"));
	const override = { ...f.delegate, signer: f.issue.signer };
	assert.throws(() => privateFields(override, false));
	assert.throws(() => authorization(db, f.snapshot(f.parent), override), /root/);
	assert.throws(() => f.fence(), /Missing/);
	const { signer, ...legacy } = f.issue;
	const grant = authorization(db, f.snapshot(), legacy, hash("adapter")) as Grant;
	const unsigned = { ...f.route, lineage: [grant.id], actor: grant.member };
	endorsed(db, f.snapshot(), [grant], unsigned, hash(unsigned));
	assert.throws(() => endorsed(db, f.snapshot(), [grant], f.route, f.digest));
	assert.ok(!JSON.stringify(f.snapshot()).includes(signer));
});

test("only the pinned local authority accepts the exact signed envelope", async t => {
	const f = await fixture(t);
	assert.throws(() => f.challenge({ digest: hash("other") }));
	assert.throws(() => f.challenge({ anchor: randomUUID() }));
	assert.throws(() => f.challenge({ until: 1300001 }));
	assert.throws(() => f.challenge({ signer: f.issue.signer }));
	f.link.key = "remote";
	assert.throws(() => f.challenge());
	f.link.key = "";
	f.link.id = f.member;
	assert.throws(() => f.challenge(), /Local authority/);
	f.link.id = f.owner.id;
	const a = f.challenge();
	assert.equal(hash(JSON.parse(a.message!)), a.id);
	assert.equal(JSON.parse(a.message!).issuer, f.owner.id);
	assert.deepEqual(JSON.parse(a.message!).route, f.route);
	assert.throws(() => f.challenge({ until: 1100001 }));
	assert.throws(() => a.submit({ id: hash("wrong") }));
	assert.throws(() => a.submit({ signature: a.signature + "=" }));
	const wrong = generateKeyPairSync("ed25519").privateKey;
	assert.throws(() => a.submit({ signature: sign(null, Buffer.from(a.message!), wrong).toString("base64url") }));
	assert.throws(() => f.fence());
	a.submit();
	const path = f.fence();
	for (const edit of [{ verb: "read" }, { revision: "v2" }, { inputHash: hash("changed") }, { audienceHash: hash([]) },
		{ lineage: [f.child.id] }, { adapter: hash("other") }, { room: randomUUID() }, { operation: "other" }]) {
		const route = { ...f.route, ...edit };
		assert.throws(() => endorsed(f.host.store(), f.snapshot(), path, route, hash(route)));
	}
	assert.throws(() => endorsed(f.host.store(), f.snapshot(), path.slice(0,1), f.route, f.digest));
});

test("restart, last credit, permanent withdrawal and replay", async t => {
	const f = await fixture(t), a = f.challenge();
	f.restart();
	assert.equal(f.challenge().id, a.id);
	a.submit();
	f.restart();
	const db = f.host.store();
	db.transaction(() => spend(db, f.snapshot(), f.fence()));
	assert.throws(() => f.fence());
	f.fence(true);
	endorsement(f.host, { ...f.base, action: "withdraw", id: a.id });
	f.restart();
	assert.throws(() => f.fence(true), /unavailable/);
	assert.throws(() => a.submit());
});

for (const reason of ["expire", "withdraw", "revoke", "withdraw endorsement"]) {
	test(`live chain blocks ${reason} after signature`, async t => {
		const f = await fixture(t), a = f.challenge(), db = f.host.store();
		a.submit();
		f.fence();
		if (reason === "expire") f.advance(100000);
		if (reason === "withdraw") authorization(db, f.snapshot(), { action: "withdraw", grant: f.root.id });
		if (reason === "revoke") db.apply(f.owner.room, f.owner.id, { op: "revoke", member: f.parent });
		if (reason === "withdraw endorsement") endorsement(f.host, { ...f.base, action: "withdraw", id: a.id });
		f.restart();
		assert.throws(() => f.fence());
		assert.throws(() => a.submit());
		assert.throws(() => f.challenge());
	});
}

test("source publication invalidates approval and dispatch without changing the route", async t => {
	const f = await fixture(t), db = f.host.store(), { room, id } = f.owner;
	const page = db.apply(room, id, { op: "newSpace", title: "Source" }).room.spaces![0];
	const space = page.id;
	assert.throws(() => f.challenge({ space, version: 1 }));
	assert.throws(() => f.challenge({ space }));
	const a = f.challenge({ space, version: 0 });
	assert.throws(() => f.challenge());
	a.submit();
	for (const right of ["propose", "publish"]) db.apply(room, id, { op: "spaceGrant", space, right, member: f.member, days: 1, credits: 1 });
	const draft = db.apply(room, f.member, { op: "propose", space, base: 0, document: { title: "Next", sections: [] } }).room.spaces![0].drafts[0].id;
	f.fence();
	db.apply(room, f.member, { op: "publish", space, draft, base: 0 });
	assert.throws(() => f.fence(), /Source changed/);
	assert.throws(() => f.fence(true), /Source changed/);
	assert.throws(() => a.submit(), /Source changed/);
});
