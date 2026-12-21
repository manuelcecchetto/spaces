import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveRows } from "../../seed/lib/live-rows.js";
import { humanRead } from "../../seed/lib/source-pins.js";
import { Client } from "../src/connections/client.ts";
import { Sources, type Projection } from "../src/connections/sources.ts";
import { catalogue } from "../src/connections/catalogue.ts";
import { request, holder, type Link } from "../src/connections/wire.ts";
import type { Command } from "../src/connections/protocol.ts";
import type { Json } from "../src/rpc.ts";
import type { Run } from "../src/runs.ts";

function fixture(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "source-read-"));
	const spaces = ["studio", "studio-private", "linked-" + "a".repeat(24), "shared", "window"];
	const data: Record<string, Json> = {
		"studio/brief": "Load at bay 7",
		"studio-private/brief": "Restricted garden",
		"studio/apiKey": "never key",
		"window/source-pins": "never pin",
		"shared/record": "never share",
		"studio/data": [{ name: "Arrival", secret: "never secret" }, { note: "spaces-source:never code" }],
	};
	const entries = [
		{ id: 1, kind: "app.said", data: { text: "Kit is driving" }, model: [{ content: "never injected" }] },
		{ id: 2, kind: "pi.tool-result", model: [{ content: "never log" }] },
		{
			id: 3,
			kind: "pi.assistant",
			model: [
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "never reasoning" },
						{ type: "text", text: "Meet Kit" },
					],
				},
			],
		},
	];
	const projection = catalogue({
		spaces: () => spaces,
		title: (id) => id,
		keys: async () => Object.keys(data),
		get: async (k) => data[k],
		conversations: () => [{ id: 8, title: "Driver" }],
		runs: () => [{ chat: 18, title: "never prompt", name: "Later", status: "done", text: "Ramp south" } as Run],
		history: {
			entries: async () => ({ items: entries.slice().reverse(), next: null }) as Json,
			search: async () => [{ chat: 8, passages: [{ entry: 1 }, { entry: 2 }] }],
		},
	});
	const clients = new Set<Client>();
	const make = (key: string, reader: Projection = projection) => {
		const c = new Client(
			join(dir, key),
			async () => assert.fail(),
			() => {},
		);
		c.sources = new Sources(c, reader);
		clients.add(c);
		return c;
	};
	const stop = (c: Client) => {
		c.stop();
		c.db?.db.close();
		clients.delete(c);
	};
	t.after(() => {
		for (const c of clients) stop(c);
		rmSync(dir, { recursive: true });
	});
	const host = make("a"),
		reader = make("b");
	const act = (client: Client, op: string, c: Command = {}) => client.sources!.act({ ...c, op }) as Promise<any>;
	const offer = (changes: Command = {}) => act(host, "offer", { host: "127.0.0.1", kind: "brain", label: "Desk", model: true, ...changes });
	const accept = (invite: string, model = true) => act(reader, "connect", { invite, name: "Desk", model });
	return { data, spaces, make, stop, host, reader, act, offer, accept };
}

test("one original is live, not a prefix grant, a chat grant or an executable view", async (t) => {
	const { host, reader, spaces, data, act, offer, accept } = fixture(t);
	const invite = await offer({ kind: "space", space: "studio", model: false });
	assert.equal((await act(reader, "inspect", { invite })).space, "studio");
	assert.equal((await act(host, "manage")).grants[0].pending, true);
	await assert.rejects(accept(invite));
	const { anchor } = await accept(invite, false);
	const browse = await act(reader, "browse", { anchor });
	assert.deepEqual(
		browse.items.map((i: any) => i.id),
		["s:studio"],
	);
	const args = { anchor, id: "s:studio" };
	const read = () => act(reader, "read", args);
	assert.match(JSON.stringify(await read()), /bay 7/);
	assert.doesNotMatch(JSON.stringify(await read()), /never|Restricted/);
	data["studio/brief"] = "Load at bay 9";
	assert.match(JSON.stringify(await read()), /bay 9/);
	for (const id of ["s:studio-private", "c:8", "a:18"]) await assert.rejects(act(reader, "read", { anchor, id }));
	await assert.rejects(act(reader, "read", { ...args, purpose: "model" }));
	await assert.rejects(act(reader, "search", { anchor, query: "garden" }));
	assert.equal((await act(host, "manage")).grants[0].pending, false);
	assert.deepEqual(host.state.links, []);
	assert.deepEqual(reader.state.links, []);
	spaces.shift();
	host.sources!.maintain();
	spaces.push("studio");
	await assert.rejects(read());
	assert.equal(host.server, undefined);
});

test("brain discovers additions, active chats and agent results; both ends can narrow disclosure", async (t) => {
	const { host, reader, act, offer, accept, data, spaces } = fixture(t);
	const { anchor } = await accept(await offer());
	const search = (query: string) => act(reader, "search", { anchor, query, purpose: "model" });
	assert.match(JSON.stringify(await search("Kit")), /Kit is driving/);
	assert.match(JSON.stringify(await search("south")), /Ramp south/);
	assert.match(JSON.stringify(await search("garden")), /Restricted garden/);
	spaces.push("later");
	data["later/note"] = "Updated arrival 14:26";
	const live = await act(reader, "browse", { anchor });
	assert.equal(live.items.length, 5);
	assert.match(JSON.stringify(await search("arrival")), /14:26/);
	const all = await Promise.all(live.items.map(({ id }: any) => act(reader, "read", { anchor, id })));
	assert.match(JSON.stringify(all), /Meet Kit/);
	assert.doesNotMatch(JSON.stringify(all), /never/);
	const other = await accept(await offer(), false);
	await assert.rejects(act(reader, "search", { anchor: other.anchor, query: "Kit", purpose: "model" }));
	await act(reader, "forget", { anchor });
	await assert.rejects(search("Kit"));
	assert.equal((await act(reader, "list")).length, 1);
	assert.equal((await act(host, "manage")).grants.length, 2);
});

test("PSK separation, one-use redemption, sender confirmation, expiry, durable access and revocation", async (t) => {
	const { host, reader, make, stop, act, offer, accept } = fixture(t);
	const invite = await offer();
	const raw = JSON.parse(Buffer.from(invite.split(":")[1], "base64url").toString());
	assert.equal(host.store().key(raw.id), undefined);
	await assert.rejects(request(raw, { op: "read" }));
	const wrong = "spaces-source:" + Buffer.from(JSON.stringify({ ...raw, model: false })).toString("base64url");
	await assert.rejects(accept(wrong, false));
	const { anchor } = await accept(invite);
	await assert.rejects(accept(invite));
	assert.doesNotMatch(JSON.stringify(await act(reader, "list")), /key|port|host|invite/);
	const link = reader.store().saved<{ link: Link }[]>("source:received")![0].link;
	for (const op of ["read", "new", "invite", "execute", "join"]) await assert.rejects(request(link, { op }));
	await assert.rejects(request(link, { op: "source", action: "offer" }));
	const second = await offer();
	const ticket = JSON.parse(Buffer.from(second.split(":")[1], "base64url").toString());
	const seed = "1".repeat(64);
	await request(ticket, { op: "source", action: "accept", kind: "brain", model: true, seed });
	const session = holder(ticket, seed);
	assert.deepEqual(await request(session, { op: "source", action: "receipt" }), { kind: "brain", model: true });
	const expired = await offer();
	host.store().clock = () => Date.now() + 601000;
	await assert.rejects(accept(expired));
	const id = (await act(host, "manage")).grants[0].id;
	stop(host);
	await assert.rejects(act(reader, "browse", { anchor }));
	stop(reader);
	const a = make("a"),
		b = make("b");
	await a.start();
	await b.start();
	assert.ok((await act(b, "browse", { anchor })).items.length > 0);
	await act(a, "revoke", { id });
	await assert.rejects(act(b, "browse", { anchor }));
	assert.deepEqual(await request(session, { op: "source", action: "receipt" }), { kind: "brain", model: true });
});

test("withdrawal and local forget fence outstanding responses, including on an existing listener", async (t) => {
	const { host, reader, act, offer, accept } = fixture(t);
	const room = await host.act({ op: "new", title: "Desk", name: "Host" });
	await host.act({ op: "listen", host: "127.0.0.1", room });
	for (const op of ["revoke", "forget"]) {
		const entered = Promise.withResolvers<void>(),
			ready = Promise.withResolvers<void>();
		const { anchor } = await accept(await offer());
		host.sources!.projection.fetch = async () => {
			entered.resolve();
			await ready.promise;
			return { items: [], more: false };
		};
		const wait = act(reader, "browse", { anchor });
		await entered.promise;
		if (op === "forget") await act(reader, "forget", { anchor });
		else await act(host, "revoke", { id: (await act(host, "manage")).grants[0].id });
		ready.resolve();
		await assert.rejects(wait);
		assert.ok(host.server?.listening);
	}
});

test("reject reserved owners and do not bypass pinned identity checks", async (t) => {
	const { host, offer } = fixture(t);
	await assert.rejects(offer({ kind: "space", space: "shared" }));
	await assert.rejects(offer({ kind: "space", space: "../studio" }));
	await assert.rejects(offer({ host: "0.0.0.0" }));
	host.store().save("verifier-socket", "verified");
	await assert.rejects(offer());
	assert.equal(host.server, undefined);
});

test("original keys are paged at the source, with exact ownership and filtering", async (t) => {
	const { act, reader, offer, accept, data } = fixture(t);
	const { anchor } = await accept(await offer({ kind: "space", space: "studio" }));
	data["studio/records"] = [{ name: "One" }, { name: "Two", secret: "never" }];
	const result = await act(reader, "keys", { anchor });
	assert.deepEqual(result.keys, ["studio/brief", "studio/data", "studio/records"]);
	assert.equal(result.rules.data, "deny");
	const get = (id: string, options: Command = {}) => act(reader, "get", { anchor, id, options });
	assert.equal((await get("studio/records", { path: "-1.name" })).text, '"Two"');
	const last = await get("studio/records", { offset: -1, limit: 1 });
	assert.match(last.text, /Two/);
	assert.doesNotMatch(last.text, /One|never/);
	assert.equal(last.more, true);
	for (const key of ["studio-private/brief", "studio/apiKey", "shared/record", "studio/commands/test"]) await assert.rejects(get(key));
	await assert.rejects(get("studio/records", { path: "1.secret" }));
});

test("sending and acting are separate; an exact review cannot survive new contents or a changed rule", async (t) => {
	const { host, reader, offer, accept, act } = fixture(t);
	const { anchor } = await accept(await offer());
	let version = "one",
		count = 0;
	host.sources!.projection.originals = {
		check: async () => version,
		apply: async (_, valid) => {
			valid();
			count++;
		},
	};
	const input = { tool: "data_set", key: "studio/brief", value: "New" };
	const stage = () => act(reader, "stage", { anchor, input, purpose: "model" });
	const manage = () => act(host, "manage");
	const id = (await manage()).grants[0].id;
	const rule = (rule: string) => act(host, "rule", { id, part: "data", rule });
	const review = async ({ id }: { id: string }) => ({ id, decision: (await manage()).work.find((w: any) => w.id === id).decision });
	const first = await stage();
	assert.equal(first.status, "review");
	assert.deepEqual((await manage()).work, []);
	assert.equal(await act(reader, "send", { id: first.id }), "declined");
	assert.equal(count, 0);
	await rule("review");
	await act(reader, "direct", { anchor, allow: true });
	const second = await stage();
	assert.equal(second.status, "pending");
	await assert.rejects(act(host, "approve", { id: second.id }));
	const approval = await review(second);
	version = "two";
	assert.equal(await act(host, "approve", approval), "changed");
	const third = await stage();
	const old = await review(third);
	await rule("deny");
	await rule("review");
	await assert.rejects(act(host, "approve", old));
	assert.equal(await act(reader, "status", { id: third.id }), "declined");
	assert.equal(count, 0);
	const fourth = await stage();
	const valid = await review(fourth);
	assert.equal(await act(host, "approve", valid), "applied");
	await assert.rejects(act(host, "approve", valid));
	assert.equal(await act(reader, "status", { id: fourth.id }), "applied");
	assert.equal(count, 1);
	await rule("allow");
	assert.equal((await stage()).status, "applied");
	assert.equal(count, 2);
	const other = await accept(await offer({ kind: "space", space: "studio", model: false }), false);
	await assert.rejects(act(reader, "stage", { anchor: other.anchor, purpose: "model", input }));
	const one = (await manage()).grants.find((g: any) => g.kind === "space");
	await assert.rejects(act(host, "rule", { id: one.id, part: "chats", rule: "allow" }));
	assert.equal((await act(reader, "stage", { anchor, input })).status, "review", "the manual editor still offers a final review");
});

test("a lost reply, replay or restart never resubmits; status and action are tied to the same holder", async (t) => {
	const { host, make, stop, reader, offer, accept, act } = fixture(t);
	await accept(await offer());
	await accept(await offer());
	const {
		grants: [grant],
	} = await act(host, "manage");
	await act(host, "rule", { id: grant.id, part: "tools", rule: "allow" });
	const [{ link }, { link: other }] = reader.store().saved<{ link: Link }[]>("source:received")!;
	const cmd = {
		op: "source",
		action: "submit",
		id: "a".repeat(36),
		input: { tool: "command", space: "studio", name: "refresh", inputs: {} },
	};
	let calls = 0;
	const adapter = {
		check: async () => "v1",
		apply: async () => {
			calls++;
		},
	};
	host.sources!.projection.originals = adapter;
	assert.equal(await request(link, cmd), "submitted");
	assert.equal(calls, 1);
	await assert.rejects(request(other, cmd));
	await assert.rejects(request(link, { ...cmd, input: { tool: "run_update", space: "studio" } }));
	stop(host);
	const again = make("a");
	again.sources!.projection.originals = adapter;
	await again.start();
	assert.equal(await request(link, { op: "source", action: "status", id: cmd.id }), "submitted");
	assert.equal(await request(link, cmd), "submitted");
	assert.equal(calls, 1);
});

test("a revocation fences a pending approval at the protected write", async (t) => {
	const { host, reader, offer, accept, act } = fixture(t);
	const { anchor } = await accept(await offer());
	const {
		grants: [grant],
	} = await act(host, "manage");
	const hold = Promise.withResolvers<void>(),
		ready = Promise.withResolvers<void>();
	let changed = false;
	host.sources!.projection.originals = {
		check: async () => "v1",
		apply: async (_, valid) => {
			ready.resolve();
			await hold.promise;
			valid();
			changed = true;
		},
	};
	await act(host, "rule", { id: grant.id, part: "data", rule: "review" });
	const { id } = await act(reader, "stage", {
		anchor,
		input: { tool: "data_edit", key: "studio/list", value: [{ id: "one", remove: true }] },
	});
	assert.equal(await act(reader, "send", { id }), "pending");
	const {
		work: [{ decision }],
	} = await act(host, "manage");
	const applying = act(host, "approve", { id, decision });
	await ready.promise;
	await act(host, "revoke", { id: grant.id });
	hold.resolve();
	assert.equal(await applying, "failed");
	assert.equal(changed, false);
});


test("paired and desktop rows distinguish identical IDs, read fresh records, and disappear after revocation", async t => {
 const { host, reader, act, offer, accept, data, spaces } = fixture(t);
 const a = await accept(await offer({ model: false }), false);
 const b = await act(reader, "connect", { invite: await offer({ model: false }), name: "Second", model: false });
 const pins = [a,b].map(({anchor},i) => ({ anchor, kind: "brain", name: "Desk", id: String(i) }));
 const tasks: Promise<void>[] = [];
 let tick: any, link: any;
 const cx = { notify() {}, spawn(fn: any) { tasks.push(fn(cx)); }, timer: { every(_: number, fn: any) { tick = fn; } } };
 const send = (cmd: any) => act(reader,cmd.op,cmd);
 const list = liveRows(cx, send, () => true, (_: any, _event: string, fn: any) => { link = fn; });
 list.reset(pins,cx);
 await Promise.all(tasks);
 const rows = () => list.rows(pins).filter((r: any) => r.item);
 assert.equal(rows().length,4);
 assert.equal(new Set(rows().map((r: any) => r.rowKey)).size,4);
 assert.ok(rows().every((r: any) => r.item.startsWith("s:")));
 const target = rows()[0];
 assert.match(JSON.stringify(await humanRead(send,target)),/bay 7/);
 data["studio/brief"] = "bay 8";
 assert.match(JSON.stringify(await humanRead(send,target)),/bay 8/);
 spaces.push("later");
 tick(cx); await Promise.all(tasks);
 assert.equal(rows().length,6);
 for (const { id } of (await act(host,"manage")).grants) await act(host,"revoke",{id});
 tick(cx); await Promise.all(tasks);
 assert.equal(rows().length,0);
 await assert.rejects(humanRead(send,target));
 link({up:false},cx);
 assert.equal(rows().length,0);
});
