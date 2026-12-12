import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Workspace, type Command } from "../src/connections/workspace.ts";
import { mutation, outbox } from "../src/connections/outbox.ts";
import { Challenge, Refusal, hash } from "../src/connections/wire.ts";
import type { Connection } from "../src/connections/session.ts";

function fixture(t: TestContext, leaseMs = 0, requesterOffset = 0) {
	const dir = mkdtempSync(join(process.cwd(), ".outbox-"));
	let now = 100000, epoch = 0;
	const open = (side: string) => new Workspace(join(dir, side), () => now + (side === "local" ? requesterOffset : 0));
	let host = open("host"), local = open("local");
	function close() { host.db.close(); local.db.close(); }
	t.after(() => { close(); rmSync(dir, { recursive: true }); });
	const { room, id: owner } = host.create("Test", "A");
	const ticket = host.join(room, host.invite(room, owner, []).id, "B");
	const anchor = randomUUID(), collection = "notes", operation = "edit-1";
	const link: Connection = { ...ticket, host: "unused.invalid", port: 1, anchor, name: "Test" };
	const client = {
		store: () => local,
		pin(c: Command) {
			assert.equal(c.anchor, link.anchor);
			assert.equal(c.room, room);
			const start = epoch;
			return { link, valid() { if (epoch !== start) throw Error("Epoch lost"); } };
		},
	};
	const admin = (c: Command) => host.access(room, owner, { collection, ...c });
	admin({ op: "define", leaseMs });
	function grant(right: string, credits: number) {
		admin({ op: "permit", member: ticket.id, right, days: 1, credits });
	}
	grant("read", 1);
	grant("write", 1);
	const sent: Command[] = [];
	const hooks = {
		before: (_c: Command) => {},
		verify: async (_phase: string) => {},
		after: (_c: Command, result: unknown): unknown => result,
	};
	function wire(c: Command) { return mutation(host, room, ticket.id, { op: "mutation", room, collection, ...c }, hooks.verify); }
	async function call(action: string, fields: Command = {}) {
		const command = { op: "outbox", action, room, anchor, ...(action === "prepare" ? { collection } : { operation }), ...fields };
		return await outbox(client, command, async (_l, c, _signal, valid) => {
			valid();
			assert.ok(!("anchor" in c));
			sent.push(c);
			hooks.before(c);
			return hooks.after(c, await wire(c));
		}) as Command;
	}
	async function draft(fields: Command = {}) {
		const { generation } = await call("prepare");
		return { collection, generation, change: "put", key: "note", version: 0, value: { text: "draft" }, ...fields };
	}
	const view = () => admin({ op: "get", key: "note" }) as { version: number; value?: unknown };
	return {
		call, wire, draft, admin, view, grant, sent, hooks, link, operation, room, ticket, owner,
		host: () => host, invalidate() { epoch++; }, advance(ms: number) { now += ms; },
		restartRequester() { local.db.close(); local = open("local"); },
		restart() { close(); host = open("host"); local = open("local"); },
	};
}

test("queue offline, reopen both stores, lose last-credit reply, recover by ID without resending the value", async t => {
	const f = fixture(t), edit = await f.draft();
	f.restart();
	assert.equal((await f.call("queue", edit)).status, "queued");
	await f.call("queue", edit);
	await assert.rejects(f.call("queue", { ...edit, value: null }), /Operation changed/);
	assert.equal(f.sent.length, 1);
	f.restart();
	assert.deepEqual((await f.call("list")).value, edit.value);
	f.hooks.after = (c, r) => { if (c.action === "apply") throw Error("Lost ack"); return r; };
	await assert.rejects(f.call("flush"), /Lost ack/);
	assert.equal(f.view().version, 1);
	f.restart();
	assert.equal((await f.call("list")).status, "unconfirmed");
	assert.equal((await f.call("flush")).status, "complete");
	assert.equal((await f.call("flush")).resultVersion, 1);
	assert.deepEqual(f.sent.map(x => x.action), ["prepare", "check", "apply", "check"]);
	const apply = f.sent[2];
	assert.equal((await f.wire(apply)).status, "complete");
	await assert.rejects(f.wire({ ...apply, value: 42 }), /Operation changed/);
	await assert.rejects(f.call("prepare"), /credit/);
	assert.deepEqual(f.view().value, edit.value);
	assert.doesNotMatch(JSON.stringify(f.host().snapshot(f.room, f.ticket.id)), /draft/);
});

test("conflict is terminal even after a lost reply and later matching version; a fresh remove consumes one credit", async t => {
	const f = fixture(t);
	const edit = await f.draft({ version: 1 });
	await f.call("queue", edit);
	f.hooks.after = (c, r) => { if (c.action === "apply") throw Error("Lost ack"); return r; };
	await assert.rejects(f.call("flush"), /Lost ack/);
	f.admin({ op: "put", key: "note", value: "new", version: 0 });
	f.restart();
	assert.equal((await f.call("flush")).status, "conflict");
	assert.deepEqual((await f.call("list")).value, edit.value);
	assert.equal(f.view().value, "new");
	f.hooks.after = (_c, r) => r;
	await f.call("queue", { ...edit, operation: "delete", change: "remove", value: undefined });
	assert.equal((await f.call("flush", { operation: "delete" })).status, "complete");
	assert.deepEqual(f.view(), { key: "note", version: 2, value: undefined });
});

for (const loss of ["read", "write", "expiry", "membership"]) test(`${loss} loss blocks payload before dispatch`, async t => {
	const f = fixture(t), edit = await f.draft();
	await f.call("queue", edit);
	if (loss === "membership") f.host().apply(f.room, f.owner, { op: "revoke", member: f.ticket.id });
	else if (loss === "expiry") f.advance(86400000);
	else {
		f.grant(loss, 0);
		if (loss === "read") f.grant("read", 1);
		f.grant("write", 1);
		assert.notEqual((await f.call("prepare")).generation, edit.generation);
	}
	f.restart();
	await assert.rejects(f.call("flush"), /authority changed|unavailable|Access ended/);
	assert.ok(f.sent.every(x => !("value" in x)));
	assert.equal(f.view().version, 0);
});

test("reject missing authority, wrong anchor, rejoin and malformed inputs; allow local cancellation after forget", async t => {
	const f = fixture(t);
	await assert.rejects(f.call("prepare", { anchor: undefined }), /anchor/);
	const edit = await f.draft();
	await assert.rejects(f.call("queue", { ...edit, generation: "a".repeat(64) }), /Prepare/);
	await assert.rejects(f.call("queue", { ...edit, version: -1 }), /Invalid/);
	await assert.rejects(f.call("queue", { ...edit, value: { constructor: "x" } }), /Invalid/);
	await assert.rejects(f.call("queue", { ...edit, member: f.owner }), /Unexpected/);
	await f.call("queue", edit);
	f.link.id = randomUUID();
	await assert.rejects(f.call("flush"), /Membership changed/);
	f.link.anchor = randomUUID();
	await assert.rejects(f.call("flush", { anchor: f.link.anchor }), /Unknown operation/);
	assert.equal((await f.call("cancel")).status, "cancelled");
	f.restart();
	assert.equal((await f.call("list")).value, undefined);
	assert.equal(f.sent.length, 1);
});

test("cancel or lose the epoch during preflight, and refuse a forged receipt", async t => {
	const f = fixture(t), edit = await f.draft();
	await f.call("queue", edit);
	f.hooks.after = (_c, r) => { f.invalidate(); return r; };
	await assert.rejects(f.call("flush"), /Epoch lost/);
	f.hooks.after = () => ({ status: "complete", digest: "0".repeat(64), generation: edit.generation, version: 1 });
	await assert.rejects(f.call("flush"), /Invalid mutation receipt/);
	f.hooks.after = async (_c, r) => { await f.call("cancel"); return r; };
	await assert.rejects(f.call("flush"), /no longer pending/);
	assert.equal((await f.call("flush")).status, "cancelled");
	assert.equal(f.view().version, 0);
});

test("authority replacement during verification and failed receipt storage cannot commit", async t => {
	const f = fixture(t), edit = await f.draft();
	const command = { ...edit, action: "apply", operation: f.operation };
	await assert.rejects(f.wire({ ...command, member: f.owner }), /Unexpected/);
	const db = f.host(), save = db.save;
	db.save = () => { throw Error("Disk unavailable"); };
	await assert.rejects(f.wire(command), /Disk unavailable/);
	db.save = save;
	assert.equal(f.view().version, 0);
	f.hooks.verify = async phase => { if (phase === "commit") f.grant("write", 1); };
	await assert.rejects(f.wire(command), /authority changed/);
	assert.equal(f.view().version, 0);
});

test("leases are still enforced at commit; stopping an uncertain operation does not claim rollback", async t => {
	const f = fixture(t, 500);
	const lease = f.host().access(f.room, f.ticket.id, { op: "lock", collection: "notes", key: "note", version: 0 }) as Command;
	await f.call("queue", await f.draft({ token: lease.token }));
	f.advance(500);
	await assert.rejects(f.call("flush"), /Lease ended/);
	assert.equal((await f.call("cancel")).status, "stopped");
	assert.equal((await f.call("flush")).status, "stopped");
	assert.equal(f.view().version, 0);
});

test("a stale base never overwrites a newer edit; local summaries omit the payload", async t => {
	const f = fixture(t);
	await f.call("queue", await f.draft());
	f.admin({ op: "put", key: "note", version: 0, value: "newer" });
	assert.equal((await f.call("flush")).status, "conflict");
	const rows = await f.call("list", { operation: undefined });
	assert.ok(Array.isArray(rows));
	assert.equal(rows.length, 1);
	assert.equal(rows[0].resultVersion, 1);
	assert.ok(!("value" in rows[0]));
	assert.equal(f.view().value, "newer");
});

test("verifier denial blocks the write, and a replacement grant cannot recover a prior receipt", async t => {
	const f = fixture(t);
	const command = { ...await f.draft(), action: "apply", operation: f.operation };
	f.hooks.verify = async phase => { if (phase === "commit") throw Error("Denied"); };
	await assert.rejects(f.wire(command), /Denied/);
	assert.equal(f.view().version, 0);
	f.hooks.verify = async () => {};
	assert.equal((await f.wire(command)).status, "complete");
	f.grant("write", 1);
	await assert.rejects(f.wire(command), /authority changed/);
	const { generation } = await f.call("prepare");
	await assert.rejects(f.wire({ ...command, generation }), /Operation changed/);
	assert.equal(f.view().version, 1);
});

// Like conditions(), bind one pending reference to the exact serialized request, including proof.
// A successful request consumes it. Keep the synthetic verifier live across client restarts.
for (const offset of [0, 300000]) for (const loseReply of [false, true]) test(`resume CHECK and APPLY after restart; requester offset: +${offset}ms; lost receipt: ${loseReply}`, async t => {
	const f = fixture(t, 0, offset), challenges = new Map<string, Challenge>(), approved = new Set<string>();
	f.hooks.before = c => {
		assert.ok(typeof c.proof === "string" && /^[a-f0-9]{64}$/.test(c.proof));
		const digest = hash([f.room, f.ticket.id, "member", { ...c, room: f.room }]);
		const now = f.host().clock();
		const challenge = challenges.get(digest) ?? new Challenge(randomUUID(), "verify", now + 120000);
		assert.ok(now < challenge.until);
		challenges.set(digest, challenge);
		if (!approved.delete(challenge.ref)) throw challenge;
		challenges.delete(digest);
	};
	const approve = async (action: string, phase: string) => {
		const result = await f.call(action);
		assert.equal(result.status, "pending");
		assert.equal(f.sent.at(-1)?.action, phase);
		assert.deepEqual(Object.keys(result).sort(), ["ref", "status", "type", "until"]);
		assert.ok(typeof result.ref === "string");
		assert.equal(result.until, f.host().clock() + 120000);
		if (offset) f.restartRequester();
		else f.restart();
		f.advance(70000);
		approved.add(result.ref);
	};
	f.grant("write", 2);
	await approve("prepare", "prepare");
	const edit = await f.draft();
	await f.call("queue", edit);
	await approve("flush", "check");
	await approve("flush", "apply");
	assert.equal(f.view().version, 0);
	const listing = JSON.stringify([await f.call("list"), await f.call("list", { operation: undefined })]);
	assert.ok(f.sent.every(x => !listing.includes(String(x.proof))));
	if (loseReply) {
		f.hooks.after = (c, r) => { if (c.action === "apply") throw Error("Lost ack"); return r; };
		await assert.rejects(f.call("flush"), /Lost ack/);
		f.restart();
		await approve("flush", "check");
	}
	assert.equal((await f.call("flush")).status, "complete");
	f.restart();
	assert.equal((await f.call("flush")).resultVersion, 1);
	assert.deepEqual(f.sent.map(x => x.action), ["prepare", "prepare", "check", "check", "apply", "apply",
		...(loseReply ? ["check", "check"] : [])]);
	assert.deepEqual(f.sent[4], f.sent[5]);
	assert.equal(f.view().version, 1);
	const { permits } = f.admin({ op: "get" }) as { permits: Command[] };
	assert.equal(permits.find(p => p.member === f.ticket.id && p.right === "write")?.left, 1);
	const receipt = f.host().saved<Command>(`mutation:${f.room}:${f.ticket.id}:${f.operation}`);
	assert.equal(receipt?.status, "complete");
	assert.equal(receipt?.version, 1);
	assert.equal(new Set(f.sent.map(x => x.proof)).size, loseReply ? 4 : 3);
	assert.equal(challenges.size, 0);
});

test("proofs are scoped to one command, rotate on expiry and denial, and cannot be supplied", async t => {
	const f = fixture(t);
	f.hooks.before = () => { throw new Challenge(randomUUID(), "verify", 220000); };
	await assert.rejects(f.call("prepare", { proof: "a".repeat(64) }), /Unexpected/);
	for (const collection of ["notes", "other", "notes"]) await f.call("prepare", { collection });
	assert.ok(f.sent[0].proof !== f.sent[1].proof && f.sent[0].proof === f.sent[2].proof);
	f.advance(120000);
	f.hooks.before = () => { throw new Refusal("Verification denied"); };
	assert.deepEqual(await f.call("prepare"), { status: "denied" });
	f.restart();
	f.hooks.before = () => {};
	await f.draft();
	assert.equal(new Set(f.sent.map(x => x.proof)).size, 4);
});

test("a newly observed grant fences an older ready reply before payload handoff", async t => {
	const f = fixture(t), edit = await f.draft();
	await f.call("queue", edit);
	f.hooks.after = async (c, result) => {
		if (c.action === "check") {
			f.grant("write", 1);
			await f.call("prepare");
		}
		return result;
	};
	await assert.rejects(f.call("flush"), /authority changed/);
	assert.ok(f.sent.every(x => !("value" in x)));
	assert.equal(f.view().version, 0);
});

for (const observed of [false, true]) test(`pending apply rejects replacement grant; observed: ${observed}`, async t => {
	const f = fixture(t);
	await f.call("queue", await f.draft());
	f.hooks.before = c => { if (c.action === "apply") throw new Challenge(randomUUID(), "verify", 220000); };
	assert.equal((await f.call("flush")).status, "pending");
	f.grant("write", 1);
	if (observed) await f.call("prepare");
	f.restart();
	f.hooks.before = () => {};
	await assert.rejects(f.call("flush"), /authority changed/);
	const payloads = f.sent.filter(x => "value" in x);
	assert.deepEqual(payloads, observed ? [f.sent[2]] : [f.sent[2], f.sent[2]]);
	assert.equal(f.view().version, 0);
});

test("lost challenge replies retain the proof, overlapping requests cannot consume it twice", async t => {
	const f = fixture(t);
	f.hooks.before = () => { throw Error("Lost challenge"); };
	await assert.rejects(f.call("prepare"), /Lost challenge/);
	f.restart();
	f.hooks.before = () => {};
	const first = f.call("prepare");
	await assert.rejects(f.call("prepare"), /already in progress/);
	await first;
	assert.ok(f.sent.length === 2 && f.sent[0].proof === f.sent[1].proof);
	f.hooks.before = c => { throw Error(String(c.proof)); };
	await assert.rejects(f.call("prepare"), /Invalid verification response/);
	assert.ok(f.sent[2].proof !== f.sent[1].proof);
});

test("revoke at resumed APPLY commit; no write, no receipt, next flush checks without payload", async t => {
	const f = fixture(t);
	await f.call("queue", await f.draft());
	f.hooks.before = c => { if (c.action === "apply") throw new Challenge(randomUUID(), "verify", 220000); };
	assert.equal((await f.call("flush")).status, "pending");
	f.restart();
	f.hooks.before = () => {};
	f.hooks.verify = async phase => { if (phase === "commit") f.grant("write", 0); };
	await assert.rejects(f.call("flush"), /Write unavailable/);
	f.restart();
	await assert.rejects(f.call("flush"), /Write unavailable/);
	assert.deepEqual(f.sent.map(c => c.action), ["prepare", "check", "apply", "apply", "check"]);
	assert.equal(f.view().version, 0);
	assert.ok(!f.host().saved(`mutation:${f.room}:${f.ticket.id}:${f.operation}`));
});

test("expired local APPLY proof requires a value-free check before another disclosure", async t => {
	const f = fixture(t);
	await f.call("queue", await f.draft());
	f.hooks.before = c => { if (c.action === "apply") throw new Challenge(randomUUID(), "verify", 220000); };
	assert.equal((await f.call("flush")).status, "pending");
	f.advance(120000);
	f.grant("write", 0);
	f.restart();
	await assert.rejects(f.call("flush"), /Write unavailable/);
	assert.deepEqual(f.sent.map(c => c.action), ["prepare", "check", "apply", "check"]);
});

test("observed revocation fences a ready CHECK before APPLY handoff", async t => {
	const f = fixture(t);
	await f.call("queue", await f.draft());
	f.hooks.after = async (c, result) => {
		if (c.action === "check") {
			f.grant("write", 0);
			await assert.rejects(f.call("prepare"), /Write unavailable/);
		}
		return result;
	};
	await assert.rejects(f.call("flush"), /authority changed/);
	assert.ok(f.sent.every(c => !("value" in c)));
	assert.equal(f.view().version, 0);
});

test("observed revocation fences a pending APPLY across requester restart", async t => {
	const f = fixture(t, 0, 300000);
	await f.call("queue", await f.draft());
	f.hooks.before = c => {
		if (c.action === "apply") throw new Challenge(randomUUID(), "verify", f.host().clock() + 120000);
	};
	assert.equal((await f.call("flush")).status, "pending");
	f.grant("write", 0);
	await assert.rejects(f.call("prepare"), /Write unavailable/);
	f.restartRequester();
	f.advance(70000);
	f.hooks.before = () => {};
	await assert.rejects(f.call("flush"), /Write unavailable/);
	assert.deepEqual(f.sent.map(c => c.action), ["prepare", "check", "apply", "prepare", "check"]);
	assert.equal(f.sent.filter(c => "value" in c).length, 1);
	assert.equal(f.view().version, 0);
});
