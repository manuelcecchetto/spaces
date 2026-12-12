import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { Challenge, Refusal } from "../src/connections/wire.ts";
import type { Client } from "../src/connections/client.ts";
import { derivation, derived } from "../src/connections/derivation.ts";
import { Workspace, type Command } from "../src/connections/workspace.ts";

function fixture(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "derived-"));
	let now = 1000, db = new Workspace(dir, () => now);
	t.after(() => { db.db.close(); rmSync(dir, { recursive: true, force: true }); });
	const host = db.create("Sample", "Source"), { room, id } = host;
	const joinMember = (name: string) => db.join(room, db.invite(room, id, []).id, name);
	const a = joinMember("A"), b = joinMember("B"), other = joinMember("C");
	const anchor = randomUUID(), release = randomUUID();
	let active = true;
	const client = {
		store: () => db,
		pin: () => ({ link: { ...host, anchor }, valid: () => { if (!active) throw Error("Disconnected"); } }),
	} as unknown as Client;
	const owner = (action: string, extra: Command = {}) => derivation(client, { op: "derivation", room, anchor, action, release, ...extra });
	const collection = "private", key = "sample";
	const access = (c: Command) => db.access(room, id, { collection, ...c });
	access({ op: "define" });
	access({ op: "put", key, version: 0, value: [22, 33] });
	const permit = (member: string, credits: number) => access({ op: "permit", member, right: "read", days: 1, credits });
	const draft = { sources: [{ collection, key, version: 1 }], mode: "readers", readers: [a.id], until: 4000, text: " 55\n" };
	async function review(extra: Command = {}) {
		const result = await owner("review", { ...draft, ...extra });
		assert.ok("digest" in result);
		assert.ok("mode" in result);
		return { digest: result.digest, mode: result.mode };
	}
	const approve = async (extra: Command = {}) => owner("approve", await review(extra));
	const wire = { op: "derived", room, action: "read", release };
	const read = (who = a.id, extra: Command = {}, verify: (phase: string) => Promise<void> = async () => {}) =>
		derived(db, room, who, { ...wire, ...extra }, verify);
	return { host, a, b, other, release, room, anchor, draft, owner, client, access, permit, review, approve, read,
		store: () => db, expire: () => { now = draft.until; }, pause: () => { active = false; },
		restart: () => { db.db.close(); db = new Workspace(dir, () => now); } };
}

test("declassification is explicit, exact and independent of source access; delivery cannot be replayed", async t => {
	const f = fixture(t);
	const before = f.store().snapshot(f.room, f.a.id);
	await assert.rejects(f.review());
	const approval = await f.review({ mode: "declassify", readers: [f.a.id, f.b.id] });
	await assert.rejects(f.read());
	await assert.rejects(f.owner("approve", { ...approval, mode: "readers" }));
	await assert.rejects(f.owner("approve", { ...approval, digest: "0".repeat(64) }));
	for (const change of [{ text: "55" }, { readers: [f.other.id] }, { until: 5000 }, { sources: [] }])
		await assert.rejects(f.owner("approve", { ...approval, ...change }));
	f.restart();
	await f.owner("approve", approval);
	await assert.rejects(f.owner("approve", approval));
	await assert.rejects(f.read(f.other.id));
	assert.throws(() => f.store().access(f.room, f.a.id, { op: "get", collection: "private" }));
	const ready = await f.read();
	assert.deepEqual(ready, { room: f.room, member: f.a.id, release: f.release, receipt: ready.receipt });
	assert.deepEqual(await f.read(), ready);
	const confirm = () => f.read(f.a.id, { action: "confirm", receipt: ready.receipt });
	await assert.rejects(f.read(f.b.id, { action: "confirm", receipt: ready.receipt }));
	const results = await Promise.allSettled([confirm(), confirm()]);
	assert.equal(results.filter(r => r.status === "rejected").length, 1);
	const reply = results.find(r => r.status === "fulfilled")?.value;
	assert.ok(reply?.receipt);
	assert.deepEqual(reply, { release: f.release, room: f.room, member: f.a.id, text: f.draft.text, receipt: reply.receipt });
	f.restart();
	await assert.rejects(f.read());
	await assert.rejects(confirm());
	assert.deepEqual(f.store().snapshot(f.room, f.a.id), before);
	await f.owner("revoke");
	f.restart();
	await assert.rejects(f.read(f.b.id));
	await assert.rejects(f.read(f.a.id, { action: "confirm", receipt: reply.receipt }));
	await assert.rejects(f.owner("approve", approval));
	await assert.rejects(f.review({ mode: "declassify" }));
});

test("only a pinned local owner can review or change the audience; no forwarding", async t => {
	const f = fixture(t);
	for (const change of [{ room: randomUUID() }, { anchor: undefined }, { anchor: randomUUID() },
		{ sources: [] }, { sources: [{ collection: "private", key: "sample", version: 0 }] },
		{ until: 1000 }, { readers: [f.a.id, f.a.id] }, { reshare: true }])
		await assert.rejects(f.review({ mode: "declassify", ...change }));
	const fake = { store: f.store, pin: () => ({ link: { ...f.a, key: "", anchor: f.anchor }, valid() {} }) } as unknown as Client;
	const command = { op: "derivation", action: "review", room: f.room, anchor: f.anchor, release: f.release, ...f.draft, mode: "declassify" };
	await assert.rejects(derivation(fake, command));
	await f.approve({ mode: "declassify" });
	for (const extra of [{ action: "approve" }, { action: "review" }, { action: "restrict" }, { member: f.a.id },
		{ readers: [f.other.id] }, { room: randomUUID() }, { action: "confirm" }]) await assert.rejects(f.read(f.a.id, extra));
	f.pause();
	await assert.rejects(f.owner("revoke"), /Disconnected/);
	await f.read();
});

test("all source revisions must remain live even for a declassified result", async t => {
	const f = fixture(t);
	f.access({ op: "put", key: "second", value: 10, version: 0 });
	const approval = await f.review({ mode: "declassify", sources: [...f.draft.sources, { collection: "private", key: "second", version: 1 }] });
	await f.owner("approve", approval);
	await assert.rejects(f.read(f.a.id, {}, async phase => {
		assert.equal(phase, "disclose");
		f.access({ op: "remove", key: "second", version: 1 });
	}));
	f.access({ op: "put", key: "second", value: 10, version: 2 });
	await assert.rejects(f.read());
});

test("source access is an intersection, not a union, and approval cannot move between releases", async t => {
	const f = fixture(t);
	const collection = "separate", key = "sample";
	f.access({ op: "define", collection });
	f.access({ op: "put", collection, key, version: 0, value: true });
	const sources = [...f.draft.sources, { collection, key, version: 1 }];
	f.permit(f.a.id, 1);
	await assert.rejects(f.review({ sources }));
	f.access({ op: "permit", collection, member: f.a.id, right: "read", days: 1, credits: 1 });
	await assert.rejects(f.review({ sources, until: 86402000 }));
	const approval = await f.review({ sources });
	const release = randomUUID();
	const second = await f.review({ sources, release });
	await assert.rejects(f.owner("approve", { ...approval, release }));
	await f.owner("approve", { ...second, release });
	await f.owner("approve", approval);
	await f.read(f.a.id, { release });
	f.access({ op: "permit", collection, member: f.a.id, right: "read", days: 1, credits: 0 });
	await assert.rejects(f.read());
});

test("reader epoch replacement invalidates pending review even with unchanged rows", async t => {
	const f = fixture(t);
	f.permit(f.a.id, 1);
	const approval = await f.review();
	f.permit(f.a.id, 1);
	await assert.rejects(f.owner("approve", approval));
	await assert.rejects(f.read());
});

test("narrowing is monotone and independent for each reader; delayed replies require live access", async t => {
	const f = fixture(t);
	const readers = [f.a.id, f.b.id, f.other.id];
	for (const id of readers) f.permit(id, 1);
	await f.approve({ readers });
	await assert.rejects(f.read(f.b.id, {}, async () => { await f.owner("restrict", { readers: [f.a.id, f.other.id] }); }));
	await assert.rejects(f.owner("restrict", { readers }));
	await assert.rejects(f.read(f.b.id));
	await assert.rejects(f.read(f.a.id, {}, async () => { f.permit(f.a.id, 0); f.permit(f.a.id, 1); }));
	const { receipt } = await f.read(f.other.id);
	const check = { action: "confirm", receipt };
	await assert.rejects(f.read(f.other.id, { ...check, receipt: randomUUID() }));
	f.permit(f.other.id, 0);
	f.permit(f.other.id, 1);
	await assert.rejects(f.read(f.other.id, check));
});

for (const loss of ["expire", "revoke", "membership"] as const) test(`pending delivery checks ${loss} after verification`, async t => {
	const f = fixture(t);
	await f.approve({ mode: "declassify" });
	await assert.rejects(f.read(f.a.id, {}, async () => { throw Error("denied"); }), /denied/);
	await assert.rejects(f.read(f.a.id, {}, async () => {
		if (loss === "expire") f.expire();
		else if (loss === "revoke") await f.owner("revoke");
		else f.store().apply(f.room, f.host.id, { op: "revoke", member: f.a.id });
	}));
	await assert.rejects(f.read());
});

test("revocation while confirmation is being verified wins over a valid receipt", async t => {
	const f = fixture(t);
	await f.approve({ mode: "declassify" });
	const { receipt } = await f.read();
	const confirm = { action: "confirm", receipt };
	await assert.rejects(f.read(f.a.id, confirm, async () => { await f.owner("revoke"); }));
	f.restart();
	await assert.rejects(f.read(f.a.id, confirm));
});

// Simulate the verifier's request phase before dispatch. It keys a pending challenge
// by the complete serialized command, including the holder nonce and receipt.
function requester(t: TestContext, f: ReturnType<typeof fixture>, challenges: string[]) {
	const dir = mkdtempSync(join(tmpdir(), "derived-reader-"));
	let db = new Workspace(dir), client = open();
	function open() {
		return { store: () => db, pin: () => ({ link: { ...f.a, anchor: f.anchor }, valid() {} }) } as unknown as Client;
	}
	t.after(() => { db.db.close(); rmSync(dir, { recursive: true, force: true }); });
	const command = { op: "derivation", room: f.room, anchor: f.anchor, action: "read", release: f.release };
	const steps: unknown[] = [];
	let waiting: string | undefined, deny = false;
	const challenge = new Challenge(randomUUID(), "check", 8000);
	const run = () => derivation(client, command, async (link, c) => {
		steps.push(c.action);
		assert.match(String(c.proof), /^[a-f0-9]{64}$/);
		const wire = { ...c, room: link.room };
		if (waiting) assert.equal(JSON.stringify(wire), waiting);
		if (challenges[0] === c.action) {
			challenges.shift();
			waiting = JSON.stringify(wire);
			throw challenge;
		}
		waiting = undefined;
		if (deny) throw new Refusal();
		return f.read(link.id, wire);
	});
	return { run, steps, deny: () => { deny = true; },
		pending: async () => {
			assert.deepEqual(await run(), { status: "pending", ref: challenge.ref, type: challenge.type, until: challenge.until });
			const rows = db.db.prepare("SELECT body FROM local").all();
			assert.equal(rows.length, 1);
			const keys = Object.keys(JSON.parse(String(rows[0].body))).sort();
			assert.deepEqual(keys, steps.at(-1) === "read" ? ["proof"] : ["proof", "receipt"]);
			db.db.close();
			db = new Workspace(dir);
			client = open();
		},
		empty: () => assert.deepEqual(db.db.prepare("SELECT body FROM local").all(), []),
	};
}

for (const phases of [["read"], ["confirm"], ["read", "confirm", "confirm"]])
	test(`resume ${phases.join(" then ")} after requester restart; disclose once`, async t => {
		const f = fixture(t), reader = requester(t, f, [...phases]);
		await f.approve({ mode: "declassify" });
		for (const _ of phases) await reader.pending();
		assert.deepEqual(await reader.run(), { release: f.release, text: f.draft.text });
		assert.deepEqual(reader.steps, [...phases.filter(p => p === "read"), "read", ...phases.filter(p => p === "confirm"), "confirm"]);
		reader.empty();
		f.restart();
		await assert.rejects(reader.run());
		reader.empty();
	});

for (const loss of ["revoke", "expire", "deny"])
	test(`pending confirmation cannot disclose after ${loss}`, async t => {
		const f = fixture(t), reader = requester(t, f, ["confirm"]);
		await f.approve({ mode: "declassify" });
		await reader.pending();
		if (loss === "revoke") await f.owner("revoke");
		else if (loss === "expire") f.expire();
		else reader.deny();
		f.restart();
		await assert.rejects(reader.run(), /Release unavailable/);
		assert.deepEqual(reader.steps, ["read", "confirm", "confirm"]);
		reader.empty();
	});
