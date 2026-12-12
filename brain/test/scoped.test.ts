import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "../src/connections/client.ts";
import { request } from "../src/connections/wire.ts";
import { archive } from "../src/connections/recovery.ts";
import { toolFixture } from "../../scripts/tool-fixture.mjs";

async function homes(t: TestContext) {
	const home = mkdtempSync("/tmp/space-actions-");
	const source = await toolFixture(home, "east");
	const old = process.env.SPACES_TOOL_CONFIG;
	process.env.SPACES_TOOL_CONFIG = source.config;
	const clients: Client[] = [];
	function make(name: string) {
		const client = new Client(join(home, name), async () => assert.fail("No personal fallback"), () => {});
		clients.push(client);
		return client;
	}
	t.after(async () => {
		for (const client of clients) { client.stop(); client.db?.db.close(); }
		await source.close();
		if (old === undefined) delete process.env.SPACES_TOOL_CONFIG;
		else process.env.SPACES_TOOL_CONFIG = old;
		rmSync(home, { recursive: true });
	});
	let host = make("host");
	const room = await host.act({ op: "new", title: "Counter", name: "Authority" }) as string;
	await host.act({ op: "listen", room, host: "127.0.0.1" });
	function api(client: Client) {
		const link = client.state.links[0];
		const act = (op: string, extra = {}) => client.act({ op, room, ...extra }) as Promise<any>;
		const cmd = (op: string) => (action: string, extra = {}) => act(op, { anchor: link.anchor, action, ...extra });
		return { client, id: link.id, link, act, cap: cmd("capability"), record: cmd("record") };
	}
	const owner = api(host);
	async function add(name: string) {
		const client = make(name);
		await client.act({ op: "join", name, invite: await owner.act("invite", { role: "reader" }) });
		const actor = api(client);
		source.allowed.add(room + ":" + actor.id);
		return actor;
	}
	const a = await add("A"), b = await add("B"), c = await add("C");
	const until = Date.now() + 120000;
	const scope = { member: a.id, verbs: ["increment", "read"], depth: 2, delegates: [b.id, c.id], until, credits: 3 };
	const issue = (extra = {}) => owner.cap("issue", { ...scope, tool: "counter", resource: "paper", ...extra });
	const grant = (await issue()).id;
	const proposal = { operation: "count", grant, input: " +1 ", revision: "v0", verb: "increment", readers: [b.id] };
	async function approved(who = a, extra = {}) {
		const { operation, ...params } = { ...proposal, ...extra };
		const intent = await who.cap("propose", { operation, ...params });
		const exact = { operation, digest: intent.digest };
		const review = { ...exact, member: who.id };
		await owner.cap("approve", review);
		return { exact, review, intent };
	}
	const restart = async () => {
		host.stop();
		host.db!.db.close();
		clients.splice(clients.indexOf(host), 1);
		host = make("host");
		await host.start();
		assert.equal(host.server?.listening, true);
		Object.assign(owner, api(host));
	};
	return { owner, a, b, c, room, source, grant, scope, issue, proposal, approved, restart };
}

test("exact approval, no retry after completion and no copy of private records in a room", async t => {
	const { owner, a, b, c, room, source, proposal, grant } = await homes(t);
	const before = (await c.act("read")).room;
	const intent = await a.cap("propose", proposal);
	const target = { operation: proposal.operation, member: a.id };
	assert.deepEqual(await owner.cap("inspect", target), intent);
	assert.equal(intent.input, " +1 ");
	assert.equal(intent.route.actor, a.id);
	assert.equal(intent.route.room, room);
	const exact = { operation: proposal.operation, digest: intent.digest };
	await assert.rejects(a.cap("execute", exact));
	await assert.rejects(a.cap("approve", exact));
	await assert.rejects(owner.cap("approve", { ...target, digest: "other" }));
	for (const change of [{ input: "+1" }, { readers: [c.id] }, { revision: "v1" }, { verb: "read" }])
		await assert.rejects(a.cap("propose", { ...proposal, ...change }));
	await owner.cap("approve", { ...target, digest: intent.digest });
	await assert.rejects(a.cap("execute", { ...exact, input: " +1" }));
	await assert.rejects(b.cap("execute", exact));
	assert.equal(source.inquiries.length, 0);
	assert.deepEqual(await a.cap("execute", exact), { digest: intent.digest, output: "east:1" });
	await assert.rejects(a.cap("execute", exact));
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "count" }), "complete");
	assert.equal((await a.cap("grant", { grant })).left, 2);
	assert.equal(source.calls.length, 1);
	const [entry] = await b.record("list");
	assert.deepEqual(entry.events.map((e: any) => e.phase), ["approved", "unconfirmed", "complete"]);
	assert.deepEqual(Object.keys(entry).sort(), ["at", "events", "id", "kind"]);
	assert.deepEqual(await c.record("list"), []);
	assert.deepEqual((await c.act("read")).room, before);
	assert.deepEqual(archive((await owner.act("read")).room), archive(before));
});

test("two generations narrow actions, recipients, route and deadlines; replacing a root never revives a descendant", async t => {
	const { a, b, c, owner, grant, scope, proposal, issue, approved, source } = await homes(t);
	const child = { parent: grant, member: b.id, delegates: [c.id], depth: 1, credits: 2, slots: 8, until: scope.until - 1, verbs: ["read"] };
	for (const extra of [{ credits: 4 }, { until: scope.until + 1 }, { resource: "ink" }, { verbs: ["edit"] }, { member: owner.id },
		{ depth: 2 }, { slots: 128 }, { delegates: [a.id] }]) await assert.rejects(a.cap("delegate", { ...child, ...extra }));
	await assert.rejects(request(b.link, { op: "capability", action: "issue", ...scope }));
	await assert.rejects(request(c.link, { op: "capability", action: "delegate", ...child }));
	const second = await a.cap("delegate", child);
	const leaf = { ...child, parent: second.id, member: c.id, delegates: [], depth: 0, credits: 1, slots: 3 };
	const last = await b.cap("delegate", leaf);
	await assert.rejects(c.cap("delegate", { ...leaf, parent: last.id, member: a.id }));
	await assert.rejects(c.cap("propose", { ...proposal, grant: second.id, verb: "read" }));
	await assert.rejects(c.cap("propose", { ...proposal, grant: last.id }));
	const { exact, intent } = await approved(c, { grant: last.id, verb: "read", input: "" });
	assert.deepEqual(intent.route.lineage, [last.id, second.id, grant]);
	await owner.cap("withdraw", { grant });
	assert.notEqual((await issue()).id, grant);
	await assert.rejects(c.cap("execute", exact));
	assert.equal(source.inquiries.length, 0);
});

test("sibling storage is reserved separately; concurrent siblings can only spend the last shared execution once", async t => {
	const { a, b, c, scope, issue, approved, source } = await homes(t);
	const parent = (await issue({ credits: 1, slots: 9 })).id;
	const child = { ...scope, parent, delegates: [], credits: 1, depth: 0, slots: 3 };
	const first = (await a.cap("delegate", { ...child, member: b.id, delegates: [c.id], depth: 1 })).id;
	const other = (await a.cap("delegate", { ...child, member: c.id })).id;
	const sub = (await b.cap("delegate", { ...child, parent: first, slots: 1, member: c.id })).id;
	await b.cap("withdraw", { grant: sub });
	const x = await approved(b, { grant: first, verb: "read", input: "" });
	await assert.rejects(b.cap("delegate", { ...child, parent: first, slots: 1, member: c.id }));
	await assert.rejects(approved(b, { grant: first, operation: "excess" }));
	const y = await approved(c, { grant: other, verb: "read", input: "" });
	await approved(a, { grant: parent });
	const outcomes = await Promise.allSettled([b.cap("execute", x.exact), c.cap("execute", y.exact)]);
	assert.equal(outcomes.filter(o => o.status === "fulfilled").length, 1);
	assert.equal(source.calls.length, 1);
	for (const [actor, grant] of [[a, parent], [b, first], [c, other]] as const) assert.equal((await actor.cap("grant", { grant })).left, 0);
});

test("different entries have different readers; no hidden cursor, membership rejoin or forged lifecycle event", async t => {
	const { owner, a, b, c, room, restart } = await homes(t);
	const before = (await b.act("read")).room;
	const item = await owner.record("create", { readers: [a.id], text: "A only" });
	const next = await owner.record("create", { readers: [b.id], text: "B only" });
	const hidden = { record: item.id };
	assert.equal((await a.record("read", hidden)).text, "A only");
	await assert.rejects(b.record("read", hidden), /Record unavailable/);
	await assert.rejects(b.record("read", { record: randomUUID() }), /Record unavailable/);
	await assert.rejects(b.record("list", { after: item.id }), /Record unavailable/);
	await assert.rejects(a.record("read", { record: next.id }));
	await assert.rejects(owner.record("restrict", { ...hidden, readers: [b.id] }));
	await assert.rejects(request(b.link, { op: "record", action: "create", text: "complete", readers: [c.id] }));
	await assert.rejects(owner.record("create", { readers: [a.id], text: "complete", kind: "progress" }));
	const long = '"'.repeat(8000);
	for (let i = 0; i < 21; i++) await owner.record("create", { readers: [b.id], text: long });
	const page = await b.record("list");
	const more = await b.record("list", { after: page.at(-1).id });
	assert.deepEqual([page.length, more.length], [20, 2]);
	assert.equal(new Set([...page, ...more].map(r => r.id)).size, 22);
	assert.equal(more[1].text, long);
	assert.deepEqual((await b.act("read")).room, before);
	await owner.record("restrict", { ...hidden, readers: [] });
	await restart();
	assert.deepEqual(await a.record("list"), []);
	await assert.rejects(owner.record("restrict", { ...hidden, readers: [a.id] }));
	await owner.act("revoke", { member: b.id });
	await assert.rejects(b.record("list"));
	await b.act("forget");
	await b.act("join", { invite: await owner.act("invite", { role: "reader" }), name: "B" });
	const rejoined = b.client.state.links.find(link => link.room === room)!;
	assert.notEqual(rejoined.id, b.id);
	assert.deepEqual(await b.act("record", { action: "list", anchor: rejoined.anchor }), []);
});

test("authorization, membership, expiry and cancellation are rechecked after provider selection", async t => {
	const { owner, a, source, grant, approved } = await homes(t);
	const first = await approved();
	source.beforeReady = async () => { await owner.cap("cancel", first.review); };
	await assert.rejects(a.cap("execute", first.exact));
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "count" }), "cancelled");
	const next = await approved(a, { operation: "second" });
	const db = owner.client.store();
	source.beforeReady = async () => { db.clock = () => Date.now() + 180000; };
	await assert.rejects(a.cap("execute", next.exact));
	db.clock = Date.now;
	assert.equal((await a.cap("grant", { grant })).left, 3);
	source.beforeReady = async () => { await owner.act("revoke", { member: a.id }); };
	await assert.rejects(a.cap("execute", next.exact));
	assert.equal(source.calls.length, 0);
	assert.equal(source.inquiries.length, 3);
});

test("removing one reader mid-flight survives completion and restart; cancelling after handoff withholds output not confirmation", async t => {
	const { owner, a, b, c, source, approved, restart } = await homes(t);
	const { exact, review, intent } = await approved(a, { readers: [b.id, c.id] });
	const record = intent.record;
	let removed = false;
	source.beforeReply = async () => {
		const item = await b.record("read", { record });
		assert.equal(item.events.at(-1).phase, "unconfirmed");
		await owner.record("restrict", { record, readers: [c.id] });
		await owner.cap("cancel", review);
		removed = true;
	};
	await assert.rejects(a.cap("execute", exact));
	assert.equal(removed, true);
	await restart();
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "count" }), "complete");
	assert.deepEqual(await b.record("list"), []);
	assert.equal((await c.record("read", { record })).events.at(-1).phase, "complete");
	await assert.rejects(a.cap("execute", exact));
	assert.equal(source.read().count, 1);
});

test("provider's independent decision and configuration cannot be supplied or overridden by a workspace member", async t => {
	const { a, source, approved, grant, issue } = await homes(t);
	const { exact } = await approved();
	const original = readFileSync(source.config, "utf8");
	writeFileSync(source.config, JSON.stringify({ ...JSON.parse(original), key: randomBytes(32).toString("hex") }));
	await assert.rejects(a.cap("execute", exact));
	const bad = (await issue()).id;
	const wrong = await approved(a, { grant: bad, operation: "wrong-peer" });
	await assert.rejects(a.cap("execute", wrong.exact));
	assert.equal(source.inquiries.length, 0);
	writeFileSync(source.config, original);
	source.deny = true;
	await assert.rejects(a.cap("execute", exact));
	assert.equal((await a.cap("grant", { grant })).left, 3);
	assert.equal(source.inquiries.length, 1);
	source.deny = false;
	const extra = (await issue({ resource: "other" })).id;
	const other = await approved(a, { operation: "other", grant: extra });
	await assert.rejects(a.cap("execute", other.exact));
	assert.equal(source.calls.length, 0);
	assert.equal((await a.cap("execute", exact)).output, "east:1");
});

for (const failure of ["lose", "mismatch"] as const) test(`provider ${failure}: retain an uncertain receipt after restart, never repeat the write`, async t => {
	const { a, approved, restart, source, grant } = await homes(t);
	const { exact } = await approved();
	source[failure] = true;
	await assert.rejects(a.cap("execute", exact));
	await restart();
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "count" }), "unconfirmed");
	assert.equal((await a.cap("grant", { grant })).left, 2);
	await assert.rejects(a.cap("execute", exact));
	assert.equal(source.read().count, 1);
	assert.equal(source.inquiries.length, 1);
});

import { connect, TLSSocket } from "node:tls";
import { options } from "../src/connections/wire.ts";
import { scoped } from "../src/connections/actions.ts";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

test("disconnect after execution does not discard the provider receipt or permit a second send", { timeout: 5000 }, async t => {
	const { a, approved, source, room } = await homes(t);
	const { exact } = await approved();
	const { host, port, id, key } = a.link;
	const sock = connect({ ...options, host, port, rejectUnauthorized: false, pskCallback: () => ({ identity: id, psk: Buffer.from(key, "hex") }) });
	let dropped = false;
	source.beforeReply = async () => {
		const closed = once(sock, "close");
		sock.destroy();
		await closed;
		dropped = true;
	};
	await once(sock, "secureConnect");
	sock.write(JSON.stringify({ room, op: "capability", action: "execute", ...exact }) + "\n");
	await once(sock, "close");
	const end = Date.now() + 2000;
	while (Date.now() < end && await a.act("receipt", { anchor: a.link.anchor, operation: "count" }) !== "complete") await delay(15);
	assert.equal(dropped, true);
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "count" }), "complete");
	await assert.rejects(a.cap("execute", exact));
	assert.equal(source.read().count, 1);
});

test("output validation and late revocation cannot erase confirmation or disclose an unauthorized answer", async t => {
	const { owner, a, source, approved, grant } = await homes(t);
	const first = await approved();
	source.oversized = true;
	await assert.rejects(a.cap("execute", first.exact));
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "count" }), "complete");
	const next = await approved(a, { operation: "next", revision: "v1" });
	source.oversized = false;
	source.beforeReply = async () => { await owner.cap("withdraw", { grant }); };
	await assert.rejects(a.cap("execute", next.exact));
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: "next" }), "complete");
	assert.equal(source.read().count, 2);
});

for (const report of [false, true]) test(`a delayed list loses to a later denied ${report ? "report" : "read"}; unrelated fields stay local`, { timeout: 5000 }, async t => {
	const { a, owner } = await homes(t);
	const { id: record } = await owner.record("create", { readers: [a.id], writer: a.id, until: Date.now() + 60000, credits: 1, text: "Deferred answer" });
	const held = Promise.withResolvers<void>();
	let release = () => {};
	const original = TLSSocket.prototype.end;
	// Hold the authenticated reply, not the database transaction or the following request.
	t.mock.method(TLSSocket.prototype, "end", function(this: TLSSocket, ...args: unknown[]) {
		if (typeof args[0] === "string" && args[0].includes("Deferred answer") && args[0].includes('"value":[')) {
			release = () => { Reflect.apply(original, this, args); };
			held.resolve();
			return this;
		}
		return Reflect.apply(original, this, args);
	});
	const stale = a.record("list");
	await held.promise;
	await owner.record("restrict", { record, readers: [] });
	await assert.rejects(report ? a.record("report", { record, text: "Hello", sequence: 1 }) : a.record("read", { record }));
	release();
	await assert.rejects(stale, /Superseded/);
	await owner.act("stop");
	await assert.rejects(a.record("list", { input: "private" }), /Unexpected field/);
	await assert.rejects(a.cap("inspect", { operation: "count", text: "private" }), /Unexpected field/);
	await assert.rejects(a.cap("inspect", { operation: { text: "private" } }), /Expected operation/);
});

test("a stalled verification cannot dispatch after its deadline", { timeout: 16000 }, async t => {
	const { room, a, owner, source, approved, grant } = await homes(t);
	const hold = Promise.withResolvers<void>();
	const stalled = new Set<string>();
	await Promise.all(["authorize", "dispatch"].map(async phase => {
		const { exact } = await approved(a, { operation: phase });
		await assert.rejects(scoped(owner.client.store(), room, a.id, { op: "capability", action: "execute", ...exact }, async now => {
			if (now === phase) {
				stalled.add(phase);
				await hold.promise;
			}
		}), /did not confirm/);
	}));
	hold.resolve();
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(stalled.size, 2);
	assert.equal(source.calls.length, 0);
	assert.equal((await a.cap("grant", { grant })).left, 3);
});

test("independent writer assertions are sequenced, scoped and distinct from execution evidence", async t => {
	const { owner, a, b, c, restart } = await homes(t);
	const before = (await c.act("read")).room;
	const until = Date.now() + 120000;
	const options = { readers: [a.id, b.id], writer: a.id, until, credits: 2, text: "Observations" };
	const { id: record } = await owner.record("create", options);
	const first = { record, text: "Started", sequence: 1 };
	await assert.rejects(owner.record("create", { ...options, writer: c.id }));
	await assert.rejects(b.record("report", first));
	await assert.rejects(a.record("report", { ...first, sequence: 2 }));
	await assert.rejects(a.record("report", { ...first, readers: [c.id] }));
	assert.deepEqual(await a.record("report", first), { accepted: 1 });
	await restart();
	assert.deepEqual(await a.record("report", first), { accepted: 1 });
	await assert.rejects(a.record("report", { ...first, text: "Changed" }));
	await a.record("report", { record, sequence: 2, text: "Complete" });
	await assert.rejects(a.record("report", { ...first, sequence: 3 }));
	const item = await b.record("read", { record });
	assert.equal(item.kind, "entry");
	assert.equal(item.reports.writer, a.id);
	assert.deepEqual(item.reports.entries.map((e: any) => e.text), ["Started", "Complete"]);
	assert.equal(item.events, undefined);
	assert.deepEqual(await c.record("list"), []);
	const next = await owner.record("create", options);
	owner.client.store().clock = () => until;
	await assert.rejects(a.record("report", { ...first, record: next.id }));
	owner.client.store().clock = Date.now;
	await owner.record("restrict", { record: next.id, readers: [b.id] });
	await assert.rejects(a.record("report", { ...first, record: next.id }));
	assert.deepEqual((await c.act("read")).room, before);
});

test("private responses must match the requested destination, grant, actor and operation", async t => {
	const { a, b, grant, approved } = await homes(t);
	const { exact } = await approved();
	const original = TLSSocket.prototype.end;
	let extra: object = {};
	t.mock.method(TLSSocket.prototype, "end", function(this: TLSSocket, ...args: unknown[]) {
		if (typeof args[0] === "string" && args[0].startsWith('{"value":{')) {
			const { value } = JSON.parse(args[0]);
			args[0] = JSON.stringify({ value: { ...value, ...extra } }) + "\n";
		}
		return Reflect.apply(original, this, args);
	});
	for (extra of [{ room: randomUUID() }, { id: randomUUID() }, { member: b.id }])
		await assert.rejects(a.cap("grant", { grant }), /Invalid workspace/);
	extra = { hidden: "not requested" };
	assert.equal((await a.cap("grant", { grant })).hidden, undefined);
	assert.equal((await a.cap("inspect", { operation: exact.operation })).hidden, undefined);
	await assert.rejects(a.cap("execute", { operation: exact.operation }), /digest/);
	extra = { actor: b.id };
	await assert.rejects(a.cap("execute", exact), /Invalid workspace/);
	assert.equal(await a.act("receipt", { anchor: a.link.anchor, operation: exact.operation }), "complete");
	extra = { grant: randomUUID() };
	await assert.rejects(a.cap("withdraw", { grant }), /Invalid workspace/);
});

test("receipt status, denial and challenge are fenced across disconnection, both direct and attempted", { timeout: 5000 }, async t => {
	const { a, room } = await homes(t);
	const original = TLSSocket.prototype.end;
	let held = Promise.withResolvers<void>();
	let release = () => {};
	let response: object = {};
	t.mock.method(TLSSocket.prototype, "end", function(this: TLSSocket, ...args: unknown[]) {
		if (typeof args[0] === "string" && args[0].startsWith('{"value":"absent"')) {
			release = () => { Reflect.apply(original, this, [JSON.stringify(response) + "\n"]); };
			held.resolve();
			return this;
		}
		return Reflect.apply(original, this, args);
	});
	for (const attempt of [false, true]) {
		const lookup = (args: object) => attempt ? a.act("attempt", { action: { room, op: "receipt", ...args } }) : a.act("receipt", args);
		const anchor = a.link.anchor;
		await assert.rejects(lookup({ operation: "any" }), /explicit/);
		await assert.rejects(lookup({ anchor, operation: {} }), /operation id/);
		await assert.rejects(lookup({ anchor, operation: "not valid" }), /operation id/);
		for (response of [{ value: "absent" }, { denied: true }, { challenge: { ref: randomUUID(), type: "other", until: Date.now() + 5000 } }]) {
			held = Promise.withResolvers<void>();
			const pending = lookup({ operation: "any", anchor });
			await held.promise;
			await a.act("pause");
			await a.act("resume");
			release();
			await assert.rejects(pending, /Disconnected/);
		}
	}
});

test('withdrawing an upstream condition during local dispatch verification costs no execution credit',async t=>{
	const {owner,a,room,source,scope,approved,issue} = await homes(t);
	const client = owner.client;
	const parent = await a.client.act({op:'new',title:'Upstream',name:'Owner'}) as string;
	const anchor = a.client.state.links.find(l=>l.room===parent)!.anchor;
	const at = (op:string,fields={})=>a.client.act({op,room:parent,anchor,...fields}) as Promise<any>;
	await at('listen',{host:'127.0.0.1'});
	await client.act({op:'join',name:'Dependent',invite:await at('invite',{access:'scoped'})});
	const holder = client.state.links.find(l=>l.room===parent)!;
	const {condition} = await at('condition',{action:'issue',holder:holder.id,subject:holder.id,until:scope.until});
	const {id:grant} = await issue({requires:{room:parent,anchor:holder.anchor,condition}});
	const {exact} = await approved(a,{grant});
	const {scoped} = await import('../src/connections/actions.ts');
	const before = await a.cap('grant',{grant});
	await assert.rejects(scoped(client.store(),room,a.id,{op:'capability',action:'execute',room,...exact},async phase=>{
		if(phase === 'dispatch') await at('condition',{action:'withdraw',condition});
	},client));
	assert.equal(source.inquiries.length,1);
	assert.equal(source.calls.length,0);
	assert.equal((await a.cap('grant',{grant})).left,before.left);
});

test('forward recovery never confirms an older proposal for a different audience',async t=>{
	const {a,b,room,grant,proposal,approved} = await homes(t);
	await approved(); // Same operation, different nonempty readers.
	const origin = await b.client.act({op:'new',name:'Source',title:'Studio'}) as string;
	const anchor = b.client.state.links.find(l=>l.room===origin)!.anchor;
	const act = (op:string,fields={})=>b.client.act({op,room:origin,anchor,...fields}) as Promise<any>;
	await act('listen',{host:'127.0.0.1'});
	await a.client.act({op:'join',name:'Recipient',invite:await act('invite',{access:'scoped'})});
	const source = a.client.state.links.find(l=>l.room===origin)!;
	const {input,operation,revision,verb} = proposal;
	const target = {kind:'proposal',room,actor:a.id,grant,operation,revision,verb};
	const {condition} = await act('condition',{action:'issue',subject:source.id,holder:source.id,until:Date.now()+60000,target,text:input,discloseToHolder:true});
	const cmd = {op:'forward',room:origin,anchor:source.anchor,condition,destination:a.link.anchor,target};
	await assert.rejects(a.client.act({...cmd,action:'send'}));
	await a.client.act({op:'forget',room:origin});
	a.client.stop(); a.client.store().db.close(); a.client.db=undefined;
	const again = new Client(a.client.dir,async()=>assert.fail(),()=>{});
	try { assert.deepEqual(await again.act({...cmd,action:'status'}),{status:'unconfirmed'}); }
	finally { again.stop(); again.db?.db.close(); }
});
