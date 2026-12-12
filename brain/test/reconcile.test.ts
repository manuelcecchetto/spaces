import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { Client } from "../src/connections/client.ts";
import { scoped, type Route } from "../src/connections/actions.ts";
import { adapter, dispatch, reserveEffect } from "../src/connections/adapter.ts";
import { reconcile } from "../src/connections/reconcile.ts";
import { toolFixture } from "../../scripts/tool-fixture.mjs";

async function setup(t: TestContext) {
	const home = mkdtempSync(join(process.cwd(), ".probe-"));
	const old = process.env.SPACES_TOOL_CONFIG;
	let source = await toolFixture(home, "a");
	process.env.SPACES_TOOL_CONFIG = source.config;
	const config = JSON.parse(readFileSync(source.config, "utf8"));
	const configure = (extra = {}) => writeFileSync(source.config, JSON.stringify({ ...config, ...extra }));
	const make = () => new Client(join(home, "db"), async () => assert.fail("No inference"), () => {});
	let client = make();
	function stop() { client.stop(); client.db?.db.close(); }
	t.after(async () => {
		stop();
		await source.close();
		if (old === undefined) delete process.env.SPACES_TOOL_CONFIG;
		else process.env.SPACES_TOOL_CONFIG = old;
		rmSync(home, { recursive: true });
	});
	const room = await client.act({ op: "new", title: "Counter", name: "Owner" }) as string;
	const { id, anchor } = client.state.links[0];
	const db = () => client.store();
	const member = db().join(room, db().invite(room, id, []).id, "Caller").id;
	const actor = room + ":" + member;
	source.allowed.add(actor);
	const until = Date.now() + 120000;
	const cap = (who: string, action: string, extra = {}) => scoped(db(), room, who,
		{ op: "capability", action, ...extra }, async () => {}) as Promise<any>;
	const grant = (await cap(id, "issue", { member, tool: "counter", resource: "paper", verbs: ["increment"],
		delegates: [], depth: 0, credits: 1, until })).id;
	const operation = "first";
	const { digest, record, route } = await cap(member, "propose", { operation, grant, revision: "v0", verb: "increment",
		input: " +1 ", readers: [member] }) as { digest: string; record: string; route: Route };
	const target = { member, operation, digest };
	await cap(id, "approve", target);
	const execute = () => cap(member, "execute", { operation, digest });
	const receipt = () => db().receipt(room, member, operation);
	const verify = (extra = {}) => reconcile(client, { op: "reconcile", room, anchor, ...target, ...extra });
	async function lose() {
		source.lose = true;
		await assert.rejects(execute());
		assert.equal(receipt(), "unconfirmed");
		assert.equal(source.read().count, 1);
	}
	async function restart() {
		stop();
		await source.close();
		source = await toolFixture(home, "a");
		client = make();
	}
	const entry = (who: string, action = "read", extra = {}) => scoped(db(), room, who,
		{ op: "record", action, record, ...extra }, async () => {}) as Promise<any>;
	return { db, configure, get source() { return source; }, actor, member, id, grant, cap, target, route, until,
		execute, verify, receipt, lose, restart, entry };
}

test("lost reply: fresh read after both restarts, exhausted grant, original receipt and narrowed record only", async t => {
	const h = await setup(t);
	await h.lose();
	await h.entry(h.id, "restrict", { readers: [] });
	await h.restart();
	assert.equal(await h.verify(), "unconfirmed"); // no verification authority yet
	h.source.verifiable.add(h.actor);
	assert.equal(await h.verify(), "complete");
	assert.equal(h.receipt(), "complete");
	assert.equal((await h.cap(h.id, "grant", { grant: h.grant })).left, 0);
	assert.equal(h.source.probes.length, 2);
	const [a, b] = h.source.probes;
	assert.notEqual(a.nonce, b.nonce);
	assert.deepEqual(b, { version: 1, phase: "verify", nonce: b.nonce, digest: h.target.digest });
	await assert.rejects(h.entry(h.member));
	assert.deepEqual((await h.entry(h.id)).events.map((e: any) => e.phase), ["approved", "unconfirmed", "complete"]);
	await assert.rejects(h.verify());
	await assert.rejects(h.execute());
	assert.equal(h.source.calls.length + h.source.inquiries.length, 0);
	await h.restart();
	assert.equal(h.receipt(), "complete");
	assert.equal(h.source.read().count, 1);
});

test("binding, legacy adapter, denied and malformed replies cannot confirm or resubmit", async t => {
	const h = await setup(t);
	await assert.rejects(h.verify());
	h.configure({ verify: undefined });
	await h.lose(); // original v1 execution still works
	await assert.rejects(h.verify());
	h.configure({ key: randomBytes(32).toString("hex") });
	await assert.rejects(h.verify());
	h.configure();
	for (const extra of [{ anchor: randomUUID() }, { room: randomUUID() }, { member: randomUUID() },
		{ operation: "other" }, { digest: "0".repeat(64) }, { input: " +1 " }, { op: "execute" }]) await assert.rejects(h.verify(extra));
	assert.equal(h.source.probes.length, 0);
	h.source.verifiable.add(h.actor);
	for (const flag of ["deny", "mismatch", "stale", "oversized"] as const) {
		h.source[flag] = true;
		assert.equal(await h.verify(), "unconfirmed");
		h.source[flag] = false;
		assert.equal(h.receipt(), "unconfirmed");
		await assert.rejects(h.execute());
	}
	assert.equal(h.source.calls.length, 1);
	assert.equal(h.source.inquiries.length, 1);
	assert.equal((await h.entry(h.id)).events.length, 2);
});

test("revoking membership fences confirmation and requester receipt access", async t => {
	const h = await setup(t);
	await h.lose();
	h.source.verifiable.add(h.actor);
	h.source.beforeVerify = async () => {
		h.db().apply(h.route.room, h.id, { op: "revoke", member: h.member });
	};
	await assert.rejects(h.verify());
	assert.throws(h.receipt);
	assert.equal((await h.cap(h.id, "inspect", { member: h.member, operation: h.target.operation })).status, "unconfirmed");
	assert.equal(h.source.probes.length, 1);
});

test("racing confirmations append only one event", async t => {
	const h = await setup(t);
	await h.lose();
	h.source.verifiable.add(h.actor);
	const answers = await Promise.allSettled([h.verify(), h.verify()]);
	assert.equal(answers.filter(x => x.status === "fulfilled").length, 1);
	assert.equal(h.receipt(), "complete");
	assert.equal((await h.entry(h.id)).events.length, 3);
	assert.equal(h.source.calls.length, 1);
});

for (const loss of ["withdraw", "cancel", "expiry", "provider"] as const) {
	test(`authority change during verification: ${loss}`, async t => {
		const h = await setup(t);
		await h.lose();
		h.source.verifiable.add(h.actor);
		h.source.beforeVerify = async () => {
			if (loss === "withdraw") await h.cap(h.id, "withdraw", { grant: h.grant });
			if (loss === "cancel") await h.cap(h.id, "cancel", h.target);
			if (loss === "expiry") h.db().clock = () => h.until;
			if (loss === "provider") h.configure({ verify: false });
		};
		await assert.rejects(h.verify());
		await assert.rejects(h.verify());
		assert.equal(h.source.probes.length, 1);
		assert.equal(h.receipt(), "unconfirmed");
		assert.equal(h.source.calls.length, 1);
	});
}

test("opt-in reservation survives restart and key rotation; rollback leaves no claim", async t => {
	const h = await setup(t);
	h.configure({ effectNamespace: "source" });
	const first = { ...h.route, adapter: adapter().id };
	const reserve = (route: Route) => h.db().transaction(() => reserveEffect(h.db(), route));
	assert.throws(() => reserveEffect(h.db(), first));
	assert.throws(() => h.db().transaction(() => { reserveEffect(h.db(), first); throw Error("rollback"); }), /rollback/);
	reserve(first);
	await h.restart();
	h.configure({ effectNamespace: "source", key: randomBytes(32).toString("hex") });
	const other = { ...first, adapter: adapter().id, actor: randomUUID(), operation: "other", revision: "v1" };
	assert.throws(() => reserve(other), /Effect unavailable/);
	reserve({ ...other, resource: "different" });
});

test("different actor, ID and current revision cannot resubmit a reserved effect after a lost reply", async t => {
	const h = await setup(t);
	h.configure({ effectNamespace: "source" });
	const first = { ...h.route, adapter: adapter().id };
	const run = (route: Route) => dispatch(route, " +1 ", async spend => () => {
		if (spend) h.db().transaction(() => reserveEffect(h.db(), route));
	});
	h.source.lose = true;
	await assert.rejects(run(first));
	assert.equal(h.source.read().count, 1);
	await h.restart();
	const other = { ...first, actor: randomUUID(), operation: "second", revision: "v1" };
	h.source.allowed.add(other.room + ":" + other.actor);
	await assert.rejects(run(other), /Effect unavailable/);
	assert.equal(h.source.inquiries.length, 1);
	assert.equal(h.source.calls.length, 0);
	assert.equal(h.source.read().count, 1);
});
