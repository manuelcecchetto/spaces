import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "../src/connections/client.ts";
import type { Snapshot, Command } from "../src/connections/protocol.ts";
async function homes(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "connections-live-"));
	const make = (key: string) =>
		new Client(
			join(dir, key),
			async () => assert.fail(),
			() => {},
		);
	const a = make("a"),
		b = make("b");
	t.after(() => {
		for (const c of [a, b]) {
			c.stop();
			c.db?.db.close();
		}
		rmSync(dir, { recursive: true });
	});
	const room = (await a.act({ op: "new", name: "A", title: "Team" })) as string;
	const act =
		(c: Client) =>
		(op: string, args: Command = {}) =>
			c.act({ room, op, ...args }) as Promise<Snapshot>;
	const host = act(a),
		guest = act(b);
	await host("listen", { host: "127.0.0.1" });
	await guest("join", { invite: await host("invite", { role: "worker" }), name: "B" });
	return { a, b, room, host, guest, owner: a.state.links[0].id, member: b.state.links[0].id };
}
test("isolated jobs need both grants, see no other memory, and cannot finish after withdrawal", async (t) => {
	const { a, b, host, guest, owner, member } = await homes(t);
	const task = (await guest("create", { title: "Question" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	const base = { task, version: 1 };
	await host("note", { text: "Other memory" });
	await host("configure", { leaseMs: 180000, contextLimit: 1 });
	await guest("append", { ...base, kind: "custom", text: "Excluded" });
	await guest("append", { ...base, kind: "finding", text: "Evidence", input: true });
	const req = { ...base, member: owner, kind: "job", job: `input=>JSON.stringify([input,typeof process,typeof fetch])` };
	await assert.rejects(guest("delegate", req), /allowance/);
	await host("grant", { member, scope: "request-job", credits: 3, days: 1 });
	await guest("delegate", req);
	const auto = async () => a.automate(a.state.links[0], await host("read"));
	await auto();
	assert.ok((await guest("read")).room.tasks[0].request);
	await host("offerJobs", { member, credits: 1 });
	await auto();
	const result = (await guest("read")).room.tasks[0];
	assert.equal(result.request, undefined);
	assert.deepEqual(JSON.parse(result.events.at(-1)!.text), [
		{ question: "Question", evidence: [{ kind: "finding", text: "Evidence" }] },
		"undefined",
		"undefined",
	]);
	const request = (await guest("delegate", req)).room.tasks[0].request!.id;
	await auto();
	assert.ok(!(await guest("read")).room.tasks[0].request!.started);
	const l = a.state.links[0];
	await a.send(l, { op: "beginJob", ...base, request });
	await host("grant", { member, scope: "request-job", credits: 0, days: 1 });
	await assert.rejects(a.send(l, { op: "reply", ...base, request, text: "Late" }), /matching/);
});
import { unpack, request } from "../src/connections/wire.ts";
test("write-only feed opens a single investigation and never returns team data", async (t) => {
	const { a, host, guest } = await homes(t);
	a.recipes = recipes(join(import.meta.dirname, "../../seed"));
	await host("workflow", { name: "starter" });
	const token = unpack(
		(await host("feed", {
			title: "Uploads",
			arity: 4,
			transform: true,
			automatic: true,
			credits: 3,
			days: 7,
		})) as unknown as string,
	);
	await assert.rejects(request(token, { op: "read" }));
	const cmd = { op: "report", sequence: 1, values: [90, 100, 75, 100], raw: "DO_NOT_STORE" };
	await assert.rejects(request(token, { ...cmd, values: [8, 2, 4, 5] }));
	assert.deepEqual(await request(token, cmd), { accepted: 1 });
	await assert.rejects(request(token, cmd));
	const { room } = await guest("read");
	assert.equal(room.tasks.length, 1);
	assert.match(room.tasks[0].title, /Uploads/);
	assert.ok(!JSON.stringify(room).includes("DO_NOT_STORE"));
	assert.doesNotMatch(JSON.stringify(room), /Math.round|percentage points.*=>|Number.isSafeInteger/);
	await assert.rejects(guest("resolve", { title: "Duplicate", signal: room.signals![0].id }));
	await host("unplug", { feed: token.id });
	await assert.rejects(request(token, { ...cmd, sequence: 2 }));
});
import { createServer, connect } from "node:net";
import { once } from "node:events";
test("opaque TCP forwarding to a private listener, unchanged authenticated protocol", async (t) => {
	const { host, a } = await homes(t);
	const proxy = createServer((peer) => {
		const upstream = connect(a.state.address!);
		peer.pipe(upstream).pipe(peer);
		peer.on("error", () => upstream.destroy());
		upstream.on("error", () => peer.destroy());
	});
	t.after(() => {
		proxy.close();
	});
	proxy.listen(0, "127.0.0.1");
	await once(proxy, "listening");
	const dest = proxy.address();
	assert.ok(dest && typeof dest === "object");
	await host("route", { host: "localhost", port: dest.port });
	const ticket = unpack((await host("invite", { role: "worker" })) as unknown as string);
	assert.equal(ticket.host, "localhost");
	assert.equal(ticket.port, dest.port);
	const member = await request<{ id: string; key: string }>(ticket, { op: "join", name: "C" });
	const s = await request<Snapshot>({ ...ticket, ...member }, { op: "create", title: "Forwarded" });
	assert.equal(s.room.tasks[0].title, "Forwarded");
});
test("replica survives host loss and restart, creates only a new private authority", async (t) => {
	const { b, host, guest, member, room } = await homes(t);
	await assert.rejects(guest("copy"));
	await host("backup", { member, days: 7 });
	await guest("copy");
	await host("newSpace", { title: "Shared page" });
	await host("model", { model: "test-only" });
	const task = (await guest("create", { title: "Resume" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await guest("append", { kind: "finding", task, version: 1, text: "Preserved" });
	const revision = b.state.links[0].replica;
	await host("backup", { member, days: 0 });
	await guest("read");
	assert.equal(b.state.links[0].replica, revision);
	await host("revoke", { member });
	await host("stop");
	b.db!.db.close();
	b.db = undefined;
	const c = new Client(
		b.dir,
		async () => assert.fail(),
		() => {},
	);
	t.after(() => c.db?.db.close());
	const id = await c.act({ op: "recover", room, name: "C", title: "Restored", revision });
	assert.notEqual(room, id);
	const s = (await c.act({ room: id, op: "read" })) as Snapshot;
	assert.equal(s.room.model, "");
	assert.equal(s.room.spaces![0].document.title, "Shared page");
	assert.equal(s.room.tasks[0].holder, "");
	assert.equal(s.room.tasks[0].events.at(-1)?.text, "Preserved");
	assert.deepEqual(
		s.room.members.filter((m) => !m.revoked).map((m) => m.name),
		["C"],
	);
	assert.throws(() => c.store().snapshot(s.room.id, member));
	assert.equal(c.store().key(member), undefined);
	await c.act({ op: "forget", room });
	assert.equal(c.store().saved("copy:" + room), null);
});
import { recipes } from "../src/connections/recipes.ts";
test("no recipe: isolated collections, independent grants, projected inference and fenced leases", async (t) => {
	const { a, b, room, member, host, guest } = await homes(t);
	assert.equal(a.recipes.size, 0);
	await host("rights", { member, rights: [] });
	await assert.rejects(guest("create", { title: "No" }));
	await host("backup", { member, days: 1 });
	await guest("copy");
	const op = (c: Client, action: string, extra: Command = {}) =>
		c.act({ room, anchor:c.state.links.find(l=>l.room===room)!.anchor, op: "collection", collection: "inventory", action, ...extra }) as Promise<any>;
	for (const name of ["inventory", "payroll", "calendar"])
		await op(a, "define", { collection: name, leaseMs: name === "inventory" ? 1000 : 0 });
	await op(a, "put", { collection: "payroll", key: "staff", version: 0, value: "PRIVATE" });
	await op(a, "put", { collection: "calendar", key: "monday", version: 0, value: { starts: 12 } });
	assert.deepEqual(await op(b, "list"), []);
	await assert.rejects(op(b, "get", { collection: "payroll" }));
	const allow = (right: string, credits = 1) => op(a, "permit", { right, credits, days: 7, member });
	await allow("read");
	assert.deepEqual(await op(b, "list"), ["inventory"]);
	const base = { key: "books", version: 0 };
	await assert.rejects(op(b, "lock", base));
	await allow("write", 3);
	const lock = await op(b, "lock", base);
	const other = await op(a, "lock", { key: "lamps", version: 0 });
	assert.notEqual(lock.token, other.token);
	await assert.rejects(op(a, "lock", base));
	const now = Date.now();
	a.store().clock = () => now + 2000;
	await assert.rejects(op(b, "put", { ...base, token: lock.token, value: 1 }), /Lease/);
	const fresh = await op(b, "lock", base);
	await op(b, "put", { ...base, token: fresh.token, value: { title: "Libro" } });
	await assert.rejects(op(b, "put", { ...base, token: fresh.token, value: 2 }), /changed/);
	await host("model", { model: "test" });
	await host("budget", { member, credits: 3 });
	const projection = { key: "books", version: 1, model: "test" };
	await assert.rejects(op(b, "project", projection));
	await allow("infer", 2);
	const result = await a.store().project(room, member, { ...projection, collection: "inventory" }, async (_, input) => {
		assert.equal(input, '{"title":"Libro"}');
		return "Book";
	});
	assert.equal(result, "Book");
	await assert.rejects(
		a.store().project(room, member, { ...projection, collection: "inventory" }, async () => {
			await allow("read", 0);
			await allow("read");
			return "stale";
		}),
		/ended/,
	);
	const s = await guest("read");
	assert.equal(s.room.tasks.length, 0);
	assert.doesNotMatch(JSON.stringify(s), /PRIVATE|payroll|Libro/);
	assert.doesNotMatch(JSON.stringify(b.store().saved("copy:" + room)), /PRIVATE|payroll|Libro/);
	await assert.rejects(op(b, "lock", { key: "books", version: 1 }));
});
test("no recipe: generic numeric event has no trigger and accepts unrelated dimensions", async (t) => {
	const { host, guest } = await homes(t);
	const token = unpack((await host("feed", { title: "Temperature", arity: 2, credits: 1, days: 1 })) as unknown as string);
	await request(token, { op: "report", sequence: 1, values: [-2.5, 9] });
	const { room } = await guest("read");
	assert.equal(room.tasks.length, 0);
	assert.equal(room.signals![0].suggest, false);
	assert.equal(room.signals![0].text, "Temperature: [-2.5,9]");
});
test("dependent collection authority ends at read expiry, even on renewal", async (t) => {
	const { a, b, member, host, guest } = await homes(t);
	const collection = "calendar",
		access = (right: string, days: number) =>
			host("collection", { anchor:a.state.links[0].anchor, action: "permit", collection, right, credits: 1, days, member });
	let now = Date.now();
	a.store().clock = () => now;
	await host("collection", { anchor:a.state.links[0].anchor, action: "define", collection });
	await assert.rejects(access("write", 2), /read/);
	await assert.rejects(access("infer", 2), /read/);
	await access("read", 1);
	await access("write", 2);
	await access("infer", 2);
	now += 86400001;
	await access("read", 1);
	await assert.rejects(guest("collection", { anchor:b.state.links[0].anchor, action: "put", collection, key: "new", version: 0, value: 1 }), /write/);
	const data = (await host("collection", { anchor:a.state.links[0].anchor, collection, action: "get" })) as unknown as { permits: { right: string }[] };
	assert.deepEqual(
		data.permits.map((x) => x.right),
		["read"],
	);
});
test("an expired request cannot dispatch a provider even when the work lease was renewed", async (t) => {
	const { a, b, host, guest, member } = await homes(t);
	let now = Date.now(),
		calls = 0;
	a.store().clock = () => now;
	b.infer = async () => {
		calls++;
		return "not reached";
	};
	const task = (await host("create", { title: "Shared" })).room.tasks[0].id;
	await host("claim", { task, version: 0 });
	const base = { task, version: 1 };
	const q = (await host("delegate", { ...base, member, kind: "review" })).room.tasks[0].request!;
	now += 90000;
	await host("renew", base);
	now += 31000;
	await assert.rejects(guest("accept", { ...base, kind: "review", model: "test", request: q.id }), /Request expired/);
	assert.equal(calls, 0);
});
import { mkdirSync, writeFileSync } from "node:fs";
test("two unrelated local workflows coexist without the starter; request IDs never grant writes", async (t) => {
	const { a, host, guest, member, room } = await homes(t);
	const dir = join(a.dir, "spaces/shared/workflows");
	mkdirSync(dir, { recursive: true });
	for (const name of ["calendar", "inventory"])
		writeFileSync(
			join(dir, name + ".json"),
			JSON.stringify({
				title: name,
				attention: name,
				events: [],
				checks: [{ id: "memory", label: name, hint: "Text", source: `x=>'${name}'` }],
			}),
		);
	a.recipes = recipes(a.dir);
	const second = await a.act({ op: "new", name: "A", title: "Second" });
	for (const [key, name] of [
		[room, "calendar"],
		[second, "inventory"],
	] as const) {
		const run = (op: string, fields: Command = {}) => a.act({ op, room: key, ...fields }) as Promise<Snapshot>;
		await run("workflow", { name });
		const task = (await run("create", { title: name })).room.tasks[0].id;
		await run("claim", { task, version: 0 });
		const base = { task, version: 1 };
		const output = await run("check", { ...base, kind: "memory", fixture: "local only" });
		assert.equal(output.room.tasks[0].events.at(-1)?.text, name);
		await run("append", { ...base, kind: "calendar", text: "Notice" });
	}
	const views = JSON.parse(a.previous);
	assert.deepEqual(
		views.map((v: any) => v.workflow.title),
		["calendar", "inventory"],
	);
	assert.deepEqual(
		views.map((v: any) => v.pulse.length),
		[1, 0],
	);
	await host("grant", { member, scope: "request-memory", credits: 1, days: 1 });
	await assert.rejects(guest("note", { text: "No" }), /allowance/);
	await host("workflow", { name: "" });
	assert.deepEqual(JSON.parse(a.previous)[0].workflow.checks, []);
});
test("provider dispatch subtracts transit time even if server snapshot was fresh when sent", async (t) => {
	const { a, b, host, guest, member } = await homes(t);
	let now = Date.now(),
		calls = 0;
	a.store().clock = () => now;
	b.infer = async () => {
		calls++;
		return "not reached";
	};
	const task = (await host("create", { title: "Shared" })).room.tasks[0].id;
	await host("claim", { task, version: 0 });
	const base = { task, version: 1 };
	const q = (await host("delegate", { ...base, member, kind: "review" })).room.tasks[0].request!;
	now = q.until! - 10;
	await host("renew", base);
	const refresh = b.refresh.bind(b);
	b.refresh = async (l) => {
		const s = await refresh(l);
		await new Promise((resolve) => setTimeout(resolve, 30));
		return s;
	};
	await assert.rejects(guest("accept", { ...base, kind: "review", model: "test", request: q.id }), /Request expired/);
	assert.equal(calls, 0);
});
test("legacy inline transformations are neither shared nor run after restart", async (t) => {
	const { a, room, owner, member, host } = await homes(t);
	const ticket = unpack((await host("feed", { title: "Old", arity: 1, credits: 3, days: 2 })) as unknown as string);
	const old = a.store().snapshot(room, owner).room;
	Object.assign(old.feeds![0], { transform: '()=>"PRIVATE_OLD_RULE"' });
	a.store().db.prepare("UPDATE rooms SET body=? WHERE id=?").run(JSON.stringify(old), room);
	for (let i = 0; i < 2; i++) {
		for (const id of [owner, member]) assert.doesNotMatch(JSON.stringify(a.store().snapshot(room, id)), /PRIVATE_OLD_RULE/);
		await assert.rejects(a.store().ingest(room, ticket.id, { op: "report", sequence: 1, values: [1] }));
		a.db!.db.close();
		a.db = undefined;
	}
});
test("provider adapter checks authority after async model selection", async (t) => {
	const { a, host, guest, member, room } = await homes(t);
	const task = (await guest("create", { title: "Item" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 1 });
	await host("contextGrant", { task, version: 1, model: "test", member, allow: true, revision: (await host("read")).room.revision });
	let sent = false;
	await assert.rejects(
		a.store().infer(room, member, { model: "test", task, version: 1 }, async (_, __, check) => {
			await host("budget", { member, credits: 0 });
			check!();
			sent = true;
			return "no";
		}),
	);
	assert.equal(sent, false);
});
test("delegated authorization can end while the local adapter selects a model", async (t) => {
	const { a, b, host, guest, member } = await homes(t);
	let now = Date.now(),
		sent = 0,
		selected = 0;
	a.store().clock = () => now;
	b.infer = async (_, __, check) => {
		selected++;
		await new Promise((resolve) => setTimeout(resolve, 300));
		await check!();
		sent++;
		return "not reached";
	};
	const task = (await host("create", { title: "Shared" })).room.tasks[0].id;
	await host("claim", { task, version: 0 });
	const base = { task, version: 1 };
	const q = (await host("delegate", { ...base, member, kind: "review" })).room.tasks[0].request!;
	now = q.until! - 250;
	await host("renew", base);
	await assert.rejects(guest("accept", { ...base, kind: "review", model: "test", request: q.id }));
	assert.equal(selected, 1);
	assert.equal(sent, 0);
});

test("placement belongs to one local membership, not a room or name", async (t) => {
	const { b, host, guest, room } = await homes(t);
	const { placement } = await import("../src/connections/placement.ts");
	const { pack, unpack } = await import("../src/connections/wire.ts");
	const space = (await host("newSpace", { title: "Shared" })).room.spaces![0].id;
	const link = b.state.links[0];
	const anchor = link.anchor!;
	const args = { name: "Local", anchor, space, room };
	assert.equal((await b.place(args)).anchor, anchor);
	const local = placement(anchor, space, "Local");
	assert.equal(local.id, placement(anchor, space, "Renamed").id);
	assert.ok(!local.files["main.js"].includes(link.key));
	(link as any).pins = Array.from({ length: 50 }, (_, order) => ({ space, name: "x".repeat(60), order }));
	assert.equal(unpack(pack(link)).id, link.id);
	await guest("pause");
	let topic: any;
	const restarted = new Client(
		b.dir,
		async () => assert.fail(),
		(v) => (topic = v),
	);
	await restarted.start();
	restarted.stop();
	restarted.db?.db.close();
	assert.equal(topic[0].paused, true);
	assert.equal(topic[0].room, null);
	assert.equal(topic[0].pins, undefined); // Generic sessions do not project navigation preferences.
	await guest("forget");
	await guest("join", { invite: await host("invite", { role: "worker" }), name: "New" });
	await assert.rejects(b.place(args), /changed/);
	await assert.rejects(guest("press", { anchor, space }), /changed/);
	assert.notEqual(placement(b.state.links[0].anchor!, space, "Local").id, local.id);
});

test("external sign-in checks admission only, without receiving credentials or bypassing grants", async (t) => {
	const { createServer } = await import("node:net");
	const { a, room, member, host, guest } = await homes(t);
	const path = join(a.dir, "auth.sock");
	let answer = "allow\n";
	let last = "";
	const service = createServer((s) =>
		s.once("data", (chunk) => {
			last = String(chunk);
			s.end(answer);
		}),
	);
	await new Promise<void>((ok) => service.listen(path, ok));
	const before = process.env.SPACES_ADMISSION_SOCKET;
	t.after(() => {
		service.close();
		if (before === undefined) delete process.env.SPACES_ADMISSION_SOCKET;
		else process.env.SPACES_ADMISSION_SOCKET = before;
	});
	await host("stop");
	process.env.SPACES_ADMISSION_SOCKET = path;
	await host("listen", { host: "127.0.0.1" });
	await guest("read");
	assert.deepEqual(JSON.parse(last), { version: 1, room, id: member, kind: "member" });
	await assert.rejects(guest("append", { text: "private" }));
	assert(!last.includes("private"));
	answer = "allow\nextra";
	await assert.rejects(guest("read"));
	answer = "deny\n";
	await assert.rejects(guest("read"));
	await new Promise<void>((ok) => service.close(() => ok()));
	await assert.rejects(guest("read"));
	await host("stop");
	delete process.env.SPACES_ADMISSION_SOCKET;
	await assert.rejects(host("listen", { host: "127.0.0.1" }), /Required identity/);
});

test("pause fences pending job acknowledgements and recovery traffic; outdated read failures cannot hide a new snapshot", async (t) => {
	const { b, guest } = await homes(t);
	const link = b.state.links[0];
	const send = b.send.bind(b);
	const pending = Promise.withResolvers<Snapshot>();
	b.send = () => pending.promise;
	const old = guest("read");
	b.send = send;
	const current = await guest("read");
	pending.reject(Error("offline"));
	await assert.rejects(old);
	assert.equal(b.views.get(link.room), current);
	const ack = Promise.withResolvers<Snapshot>();
	let calls = 0;
	b.send = () => {
		calls++;
		return ack.promise;
	};
	const job = b.job(link, "task", 1, "request");
	await guest("pause");
	await assert.rejects(guest("copy"), /Disconnected/);
	assert.equal(calls, 1);
	b.send = send;
	await guest("resume");
	ack.resolve(current);
	await assert.rejects(job, /Disconnected/);
	const forgotten = Promise.withResolvers<Snapshot>();
	b.send = () => forgotten.promise;
	const late = b.job(link, "task", 1, "request");
	await guest("forget");
	forgotten.resolve(current);
	await assert.rejects(late, /Disconnected/);
});
test("a slow collection projection gets the model deadline and spends one credit", async (t) => {
	const { a, b, host, guest, member } = await homes(t);
	await host("stop");
	a.infer = async () => {
		await new Promise((ok) => setTimeout(ok, 10000));
		return "Book";
	};
	await host("listen", { host: "127.0.0.1" });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 2 });
	const collection = "inventory";
	await host("collection", { anchor:a.state.links[0].anchor, collection, action: "define" });
	for (const right of ["read", "infer"])
		await host("collection", { anchor:a.state.links[0].anchor, collection, action: "permit", member, right, days: 1, credits: 1 });
	await host("collection", { anchor:a.state.links[0].anchor, collection, action: "put", key: "books", version: 0, value: "Libro" });
	assert.equal(await guest("collection", { anchor:b.state.links[0].anchor, collection, action: "project", model: "test", key: "books", version: 1 }), "Book");
	assert.equal((await host("read")).room.members.find((m) => m.id === member)?.credits, 1);
});

test("optional verifier: lost redemption, restart, exact holder, external evidence, independent grants", async (t) => {
	const { a, room, host, b } = await homes(t);
	const { createServer } = await import("node:net");
	const { request, unpack } = await import("../src/connections/wire.ts");
	const path = join(a.dir, "v.sock");
	const approved = new Set<string>();
	let subject = "alpha",
		bad = false,
		refuse = false,
		sessionLive = false;
	const service = createServer((socket) => {
		let buf = "";
		socket.on("data", (chunk) => {
			buf += chunk;
			if (!buf.includes("\n")) return;
			const v = JSON.parse(buf);
			assert.equal(v.version, 2);
			assert.ok(!v.key && !v.seed && !v.proof && !v.name);
			if (v.kind === "member") assert.equal(v.binding.subject, "alpha");
			socket.end(
				JSON.stringify({
					version: bad ? 1 : 2,
					ref: v.ref,
					digest: v.digest,
					decision: refuse ? "deny" : sessionLive || approved.has(v.ref) ? "allow" : "pending",
					type: "opaque",
					issuer: "issuer",
					subject,
					session: "one",
				}),
			);
		});
	});
	await new Promise<void>((ok) => service.listen(path, ok));
	const prev = process.env.SPACES_VERIFIER_SOCKET;
	await host("stop");
	process.env.SPACES_VERIFIER_SOCKET = path;
	t.after(() => {
		service.close();
		if (prev === undefined) delete process.env.SPACES_VERIFIER_SOCKET;
		else process.env.SPACES_VERIFIER_SOCKET = prev;
	});
	await host("listen", { host: "127.0.0.1" });
	const invite = (await host("invite", { role: "reader" })) as unknown as string;
	const dir = join(a.dir, "reader");
	const make = () =>
		new Client(
			dir,
			async () => assert.fail(),
			() => {},
		);
	let reader = make();
	t.after(() => reader.db?.db.close());
	const attempt = (action: Command) => reader.act({ op: "attempt", action }) as Promise<any>;
	const joinAction = { op: "join", invite, name: "C" };
	const conflict = { ...joinAction, name: "A" };
	approved.add((await attempt(conflict)).ref);
	await assert.rejects(attempt(conflict), /another name/);
	const first = await attempt(joinAction);
	assert.equal(first.status, "pending");
	assert.equal(first.value, undefined);
	const changed = await attempt({ ...joinAction, name: "D" });
	assert.notEqual(first.ref, changed.ref);
	approved.add(first.ref);
	const second = await attempt(joinAction);
	assert.equal(second.status, "pending");
	assert.notEqual(first.ref, second.ref);
	assert.equal(reader.views.size, 0);
	assert.equal(reader.state.links.length, 0);
	assert.equal((await host("read")).room.members.length, 3);
	await assert.rejects(request(unpack(invite), { op: "join", name: "Other", seed: "0".repeat(64) }));
	reader.db!.db.close();
	reader = make();
	approved.add(second.ref);
	assert.equal((await attempt({ ...joinAction, invite: invite + "=" })).value, room);
	const l = reader.state.links[0];
	const read = { op: "read", room };
	refuse = true;
	assert.equal((await attempt(read)).status, "denied");
	refuse = false;
	const fresh = await attempt(read);
	approved.add(fresh.ref);
	let ref = "";
	for (let i = 0; i < 50; i++)
		await assert.rejects(reader.refresh(l), (e: any) => {
			ref ||= e.ref;
			return !!ref && ref === e.ref;
		});
	assert.equal((await attempt(read)).status, "complete");
	assert.ok(reader.views.has(room));
	// The verifier may grant a session, or only one read. No pending state authorizes cached content.
	sessionLive = true;
	for (let i = 0; i < 3; i++) {
		await reader.refresh(l);
		assert.ok(reader.views.has(room));
	}
	sessionLive = false;
	await assert.rejects(reader.refresh(l), /pending/);
	assert.equal(reader.views.has(room), false);
	assert.equal(reader.errors.get(room), "Verification pending");
	refuse = true;
	await assert.rejects(reader.refresh(l), /denied/);
	assert.equal(reader.errors.get(room), "Verification denied");
	assert.equal(reader.views.has(room), false);
	refuse = false;
	const cmd = { op: "create", title: "denied", proof: "a".repeat(64) };
	await assert.rejects(request(l, cmd), (e: any) => {
		approved.add(e.ref);
		return !!e.ref;
	});
	await assert.rejects(request(l, cmd), (e) => !String(e).includes("pending"));
	const challenge = await attempt(read);
	approved.add(challenge.ref);
	subject = "not-alpha";
	await assert.rejects(attempt(read), /Identity changed/);
	bad = true;
	await assert.rejects(attempt(read), /Verification refused/);
	bad = false;
	await assert.rejects(request({ ...b.state.links[0], port: l.port }, { op: "read" }), /Verified membership required/);
	subject = "alpha";
	sessionLive = true;
	await reader.refresh(l);
	assert.ok(reader.views.has(room));
	await host("revoke", { member: l.id });
	await assert.rejects(reader.refresh(l), /offline or access ended/);
	assert.equal(reader.views.has(room), false);
	await assert.rejects(request(l, { op: "read" }));
});
test("shared review retry after a lost response: one charge, one publication and a durable receipt", async (t) => {
	const { a, host, guest, member } = await homes(t);
	let calls = 0;
	a.infer = async () => {
		calls++;
		return "only once";
	};
	await host("stop");
	const port = a.state.address?.port;
	await host("listen", { host: "127.0.0.1", port });
	const task = (await guest("create", { title: "Question" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 3 });
	await host("contextGrant", { task, version: 1, model: "test", member, allow: true, revision: (await host("read")).room.revision });
	const params = { task, model: "test", shared: true, version: 1, operation: "attempt-1" };
	const before = (await guest("run", params)).room;
	await host("stop");
	a.db!.db.close();
	a.db = undefined;
	await host("listen", { host: "127.0.0.1", port });
	await assert.rejects(guest("run", params));
	assert.equal(await guest("receipt", params), "complete");
	assert.equal(calls, 1);
	const after = (await host("read")).room;
	assert.deepEqual(after.tasks, before.tasks);
	assert.equal(after.members.find((m) => m.id === member)!.credits, 2);
});
test("stale cancellation cannot withdraw another request; concurrent approval invokes one model", async (t) => {
	const { host, guest, member, b } = await homes(t);
	let calls = 0;
	b.infer = async (_, __, check) => {
		await check?.();
		calls++;
		return "answer";
	};
	const task = (await host("create", { title: "Q" })).room.tasks[0].id;
	await host("claim", { task, version: 0 });
	const params = { task, version: 1, kind: "review", member };
	const delegate = async () => (await host("delegate", params)).room.tasks[0].request!.id;
	const first = await delegate();
	await host("cancel", { ...params, request: first });
	const request = await delegate();
	await assert.rejects(host("cancel", { ...params, request: first }));
	const accept = () => guest("accept", { ...params, request, model: "test" });
	await Promise.allSettled([accept(), accept()]);
	assert.equal(calls, 1);
});
test("pause and resume during personal model selection invalidates the approval", async (t) => {
	const { b, guest } = await homes(t);
	let calls = 0;
	b.infer = async (_, __, check) => {
		await guest("pause");
		await guest("resume");
		await check?.();
		calls++;
		return "stale";
	};
	const task = (await guest("create", { title: "Q" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await assert.rejects(guest("run", { task, version: 1, model: "test" }));
	assert.equal(calls, 0);
});

test("disconnect after dispatch still commits a host review and its receipt together", async (t) => {
	const { a, b, member, host, guest } = await homes(t);
	const { connect } = await import("node:tls");
	const { options } = await import("../src/connections/wire.ts");
	const l = b.state.links[0];
	const started = Promise.withResolvers<void>(),
		result = Promise.withResolvers<string>();
	a.infer = async (_, __, check) => {
		await check?.();
		started.resolve();
		return result.promise;
	};
	await host("stop");
	await host("listen", { host: "127.0.0.1", port: l.port });
	const task = (await guest("create", { title: "Question" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 1 });
	await host("contextGrant", { task, version: 1, model: "test", member, allow: true, revision: (await host("read")).room.revision });
	const op = { room: l.room, op: "hostReview", task, operation: "lost", model: "test", version: 1 };
	const s = connect(
		{
			...options,
			host: l.host,
			port: l.port,
			rejectUnauthorized: false,
			pskCallback: () => ({ identity: l.id, psk: Buffer.from(l.key, "hex") }),
		},
		() => s.write(JSON.stringify(op) + "\n"),
	);
	await started.promise;
	await new Promise<void>((ok) => {
		s.on("close", () => ok());
		s.destroy();
	});
	await new Promise((r) => setTimeout(r, 25));
	result.resolve("published");
	for (let n = 0; n < 40 && a.store().receipt(l.room, l.id, "lost") !== "complete"; n++)
		await new Promise((r) => setTimeout(r, 10));
	assert.equal(a.store().receipt(l.room, l.id, "lost"), "complete");
	assert.match((await host("read")).room.tasks[0].events.at(-1)!.text, /published/);
});
test("changing the evidence limit during selection prevents dispatch", async (t) => {
	const { a, room, member, host, guest } = await homes(t);
	const task = (await guest("create", { title: "Q" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	const base = { leaseMs: 120000 };
	await host("configure", { ...base, contextLimit: 1 });
	await guest("append", { task, version: 1, kind: "entry", input: true, text: "old" });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 2 });
	await host("contextGrant", { task, version: 1, model: "test", member, allow: true, revision: (await host("read")).room.revision });
	let sent = false;
	await assert.rejects(
		a.store().infer(room, member, { model: "test", version: 1, task }, async (_, __, check) => {
			await host("configure", { ...base, contextLimit: 0 });
			await check?.();
			sent = true;
			return "no";
		}),
	);
	assert.equal(sent, false);
});

test("placed publishing binds a reviewed draft to one link, not the name or mutable files", async (t) => {
	const { mkdirSync, writeFileSync, unlinkSync } = await import("node:fs");
	const { placement } = await import("../src/connections/placement.ts");
	const { publishPlaced, readOrPropose } = await import("../src/connections/publish.ts");
	const { a, b, host, guest, member } = await homes(t);
	const space = (await host("newSpace", { title: "Orders" })).room.spaces![0].id;
	await guest("read");
	const anchor = b.state.links[0].anchor!;
	const local = placement(anchor, space, "My orders");
	const root = mkdtempSync(join(tmpdir(), "local-placement-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const path = join(root, "spaces", local.id, "main.js");
	mkdirSync(join(root, "spaces", local.id), { recursive: true });
	writeFileSync(path, local.files["main.js"]);
	const allow = (right: string) => host("spaceGrant", { space, member, right, days: 1, credits: 5 });
	await allow("propose");
	const propose = async (title: string, base = 0) => {
		const answer = await readOrPropose(b, root, { space: local.id, base, document: { title, layout: "compact", sections: [] } });
		return JSON.parse(answer.slice(answer.indexOf("{"))).proposed as string;
	};
	// Hold the first refresh until the second has won. The first call may not
	// disclose a superseded snapshot but must still identify its own draft.
	const send = b.send.bind(b);
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let block = true;
	b.send = async (link, command) => {
		const response = await send(link, command);
		if (block && command.op === "read") {
			block = false;
			held.resolve();
			await release.promise;
		}
		return response;
	};
	const first = propose("Monday").catch((e: Error) => e.message);
	await held.promise;
	const two = await propose("Tuesday");
	release.resolve();
	const receipt = await first;
	assert.match(receipt, /^Draft [a-f0-9-]{36} created.*do not propose again/);
	const one = receipt.split(" ")[1];
	b.send = send;
	const drafts = (await host("read")).room.spaces![0].drafts;
	assert.equal(drafts.find((d) => d.id === one)?.document.title, "Monday");
	assert.equal(drafts.find((d) => d.id === two)?.document.title, "Tuesday");
	const target = { space: local.id, draft: one, base: 0 };
	const publish = (draft = one, base = 0) => publishPlaced(b, root, { ...target, draft, base });
	await assert.rejects(publish(), /permission/);
	const grant = { space, member, right: "publishDraft", base: 0, draft: one, days: 1, credits: 1 };
	await host("publicationRule", { space, exact: true });
	await host("spaceGrant", grant);
	const readRights = async () => {
		const read = await readOrPropose(b, root, { space: local.id });
		return JSON.parse(read.slice(read.indexOf("{")));
	};
	assert.equal((await readRights()).approvals[0].draft, one);
	await host("spaceGrant", { ...grant, credits: 0 });
	assert.deepEqual((await readRights()).approvals, []);
	await host("spaceGrant", grant);
	unlinkSync(path);
	await assert.rejects(publish(), /missing/);
	writeFileSync(path, placement(a.state.links[0].anchor!, space, "My orders").files["main.js"]);
	await assert.rejects(publish(), /customized/);
	writeFileSync(path, placement(anchor, space, "Renamed").files["main.js"].replaceAll("\n", "\r\n"));
	b.send = async (link, command) => {
		const result = await send(link, command);
		if (command.op === "publish") throw Error("Dropped confirmation");
		return result;
	};
	await assert.rejects(publish(), /not confirmed/);
	b.send = send;
	await assert.rejects(publish(two), /Space changed/);
	await host("publicationRule", { space, exact: false });
	await allow("publish");
	const later = await propose("Later revision", 1);
	assert.match(await publish(later, 1), /revision 2/);
	const read = await readOrPropose(b, root, { space: local.id });
	assert.deepEqual(JSON.parse(read.slice(read.indexOf("{"))).publications[1], { draft: one, version: 1, publisher: member });
	const expired = await propose("Wednesday", 2);
	const now = Date.now() + 86400001;
	a.store().clock = () => now;
	await allow("propose");
	assert.equal((await host("read")).room.spaces![0].drafts.length, 0);
	await guest("forget");
	await guest("join", { invite: await host("invite", { role: "reader" }), name: "Different member" });
	await assert.rejects(publish(expired, 2), /unavailable/);
	assert.equal((await host("read")).room.spaces![0].version, 2);
});

test("a later read with an older source revision cannot escape or clear a newer snapshot", async (t) => {
	const { b, host, guest, room } = await homes(t);
	const old = await guest("read");
	await host("newSpace", { title: "Updated" });
	const send = b.send.bind(b);
	const release = Promise.withResolvers<void>();
	let first = true;
	b.send = async (link, command) => {
		if (first) {
			first = false;
			return send(link, command);
		}
		await release.promise;
		return old;
	};
	const updated = guest("read"), delayed = guest("read");
	const current = await updated;
	assert(current.room.revision > old.room.revision);
	release.resolve();
	await assert.rejects(delayed, /Superseded/);
	assert.equal(b.views.get(room)?.room.revision, current.room.revision);
});

test("exact publication grants bind one draft, member, revision and space without the editor", async (t) => {
	const { a, b, host, guest, member, owner, room } = await homes(t);
	const { request } = await import("../src/connections/wire.ts");
	const space = (await host("newSpace", { title: "One" })).room.spaces![0].id;
	const other = (await host("newSpace", { title: "Two" })).room.spaces![1].id;
	const grant = { space, member, days: 1, credits: 3 };
	await host("spaceGrant", { ...grant, days: 2, right: "propose" });
	await host("spaceGrant", { ...grant, right: "publish" });
	const propose = async (title: string) => (await guest("propose", { space, base: 0, document: { title, sections: [] } })).room.spaces![0].drafts.at(-1)!.id;
	const draft = await propose("A"), second = await propose("B");
	const rule = { space, exact: true };
	const publish = { op: "publish", space, draft, base: 0 };
	const approve = { ...grant, right: "publishDraft", credits: 1, draft, base: 0 };
	const direct = (fields: Command) => request(b.state.links[0], fields);
	await assert.rejects(direct({ op: "publicationRule", ...rule }), /Owner/);
	await host("publicationRule", rule);
	await assert.rejects(direct(publish), /permission/);
	await host("publicationRule", { ...rule, exact: false });
	await assert.rejects(direct(publish), /permission/);
	await host("publicationRule", rule);
	await assert.rejects(host("spaceGrant", { ...grant, right: "publish" }), /draft/);
	await assert.rejects(direct({ op: "spaceGrant", ...approve }), /Owner/);
	for (const bad of [{ base: 1 }, { space: other }, { draft: "" }, { credits: 2 }])
		await assert.rejects(host("spaceGrant", { ...approve, ...bad }));
	await host("spaceGrant", approve);
	await assert.rejects(direct({ ...publish, draft: second }), /permission/);
	await assert.rejects(direct({ ...publish, space: other }));
	await assert.rejects(direct({ ...publish, base: 1 }), /changed/);
	await assert.rejects(host("publish", { space, draft, base: 0 }), /permission/);
	await host("spaceGrant", { ...grant, credits: 0, right: "publish" });
	await assert.rejects(direct(publish), /permission/);
	await host("spaceGrant", approve);
	const clock = a.store().clock;
	a.store().clock = () => clock() + 86400000;
	await assert.rejects(direct(publish), /permission/);
	a.store().clock = clock;
	await host("stop");
	a.db!.db.close();
	a.db = undefined;
	assert.equal(a.store().snapshot(room, owner).room.spaces![0].exact, true);
	await host("listen", { host: "127.0.0.1", port: b.state.links[0].port });
	assert.equal((await guest("publish", { space, draft, base: 0 })).room.spaces![0].document.title, "A");
	await assert.rejects(direct(publish));
	await assert.rejects(direct({ ...publish, draft: second }));
	assert.ok((await host("read")).room.audit.some(e => e.by === owner && e.text.includes(draft) && e.text.includes(member)));
});

test("a call allowance does not disclose a task; exact input and late withdrawal are checked on both sides of dispatch", async (t) => {
	const { host, guest, member, room, a } = await homes(t);
	const task = (await guest("create", { title: "Question" })).room.tasks[0].id;
	const base = { task, version: 1, model: "test" };
	await guest("claim", { task, version: 0 });
	await host("configure", { leaseMs: 120000, contextLimit: 2 });
	await host("model", { model: base.model });
	await host("budget", { member, credits: 8 });
	await guest("append", { ...base, kind: "finding", text: "NOT_SELECTED" });
	await guest("append", { ...base, kind: "finding", text: "Allowed", input: true });
	const issue = async (allow = true) => host("contextGrant", { ...base, member, allow, revision: (await host("read")).room.revision });
	let calls = 0;
	const call = (operation: string) => a.store().infer(room, member, { ...base, operation }, async (_, text, check) => {
		await check!();
		calls++;
		assert.deepEqual(JSON.parse(text), { question: "Question", evidence: [{ kind: "finding", text: "Allowed" }] });
		return "ok";
	});
	await assert.rejects(call("first"), /disclosure/);
	assert.equal(a.store().receipt(room, member, "first"), "absent");
	assert.equal(calls, 0);
	await assert.rejects(guest("contextGrant", { ...base, member, allow: true }), /Owner/);
	await assert.rejects(host("contextGrant", { ...base, member, allow: true, revision: 1 }));
	await issue();
	assert.equal(await call("first"), "ok");
	for (const early of [true, false]) {
		let reached = false;
		await assert.rejects(a.store().infer(room, member, { ...base, hostReview: true, operation: `race-${early}` }, async (_, __, check) => {
			if (!early) await check!();
			await issue(false);
			await issue();
			if (early) await check!();
			reached = true;
			return "WITHDRAWN";
		}));
		assert.equal(reached, !early);
		assert.doesNotMatch(JSON.stringify((await host("read")).room), /WITHDRAWN/);
	}
	await guest("append", { ...base, kind: "finding", text: "CHANGED", input: true });
	await assert.rejects(call("changed"), /disclosure/);
	assert.equal(calls, 1);
});

test("no starter: the production dispatch adapter rechecks the exact input after selection, before sending and at delivery", async (t) => {
	const { a, b, host, guest, member, room } = await homes(t);
	const { connectionInference } = await import("../src/connections/provider.ts");
	const { request } = await import("../src/connections/wire.ts");
	await host("stop");
	const task = (await host("create", { title: "Question" })).room.tasks[0].id;
	const base = { task, version: 1, model: "local/test" };
	const issue = async (allow = true) => host("contextGrant", { ...base, member, allow, revision: (await host("read")).room.revision });
	let interrupt = "", sent = 0, selected = 0;
	const suspend = async (phase: string) => {
		if (interrupt === phase) {
			await issue(false);
			await issue();
		}
	};
	a.infer = connectionInference({
		async getAvailable() {
			selected++;
			await suspend("select");
			return [{ provider: "local", id: "test" }];
		},
		async completeSimple(_: unknown, body: unknown, options: { maxRetries: number; onPayload: () => Promise<void> }) {
			assert.equal(options.maxRetries, 0);
			assert.doesNotMatch(JSON.stringify(body), /CANARY/);
			await suspend("payload");
			await options.onPayload();
			sent++;
			await suspend("result");
			return { stopReason: "stop", content: [{ type: "text", text: "CONTROLLED" }] };
		},
	} as unknown as Parameters<typeof connectionInference>[0]);
	await host("listen", { host: "127.0.0.1" });
	await guest("claim", { task, version: 0 });
	await guest("append", { ...base, kind: "finding", text: "CANARY" });
	await host("model", { model: base.model });
	await host("budget", { member, credits: 10 });
	const l = b.state.links[0];
	await assert.rejects(request(l, { ...base, op: "hostReview", operation: "legacy" }));
	assert.equal(selected, 0);
	await issue();
	for (const op of ["infer", "hostReview", "reviewInput"]) {
		for (interrupt of ["select", "payload", "result"]) {
			const before = sent;
			const operation = `${op}-${interrupt}`;
			const disclosure = (await host("read")).room.tasks[0].disclosure!.id;
			await assert.rejects(request(l, { ...base, op, operation, disclosure }));
			assert.equal(sent - before, interrupt === "result" ? 1 : 0);
			assert.equal(a.store().receipt(room, member, operation), "unconfirmed");
		}
	}
	assert.equal(selected, 9);
	assert.doesNotMatch(JSON.stringify((await host("read")).room), /CONTROLLED/);
	interrupt = "";
	await guest("hostReview", base);
	assert.equal(sent, 4);
	const id = l.reviews![task];
	assert.equal(await guest("receipt", { operation: id }), "complete");
	assert.equal((await guest("read")).room.members.find(m => m.id === member)!.credits, 0);
});

test("the default operation is stable across a lost response and client restart even with credits remaining", async t => {
	const { a, b, host, guest, member, room } = await homes(t);
	let count = 0;
	a.infer = async (_, __, check) => { await check(); count++; return "Once"; };
	await host("stop");
	await host("listen", { host: "127.0.0.1" });
	const task = (await guest("create", { title: "One" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 3 });
	const base = { task, version: 1, model: "test" };
	await host("contextGrant", { ...base, member, allow: true, revision: (await host("read")).room.revision });
	const refresh = b.refresh.bind(b);
	let reads = 0;
	b.refresh = async (l) => { if (++reads === 2) throw Error("Lost confirmation"); return refresh(l); };
	await assert.rejects(guest("hostReview", base), /Lost confirmation/);
	b.db!.db.close();
	b.db = undefined;
	const resumed = new Client(b.dir, async () => assert.fail(), () => {});
	t.after(() => { resumed.stop(); resumed.db?.db.close(); });
	const operation = resumed.state.links[0].reviews![task];
	assert.equal(await resumed.act({ room, op: "receipt", operation }), "complete");
	await assert.rejects(resumed.act({ room, op: "hostReview", ...base }));
	const r = (await host("read")).room;
	assert.equal(count, 1);
	assert.equal(r.members.find(m => m.id === member)!.credits, 2);
	assert.equal(r.tasks[0].events.filter(e => e.kind === "output").length, 1);
});

test("renewal does not extend an existing disclosure; enforce expiry inside the publication transaction", async t => {
	const { a, b, host, guest, member, room } = await homes(t);
	let now = Date.now();
	const db = a.store();
	db.clock = () => now;
	const task = (await guest("create", { title: "Check" })).room.tasks[0].id;
	const base = { task, version: 1, model: "test" };
	await guest("claim", { task, version: 0 });
	await host("model", { model: base.model });
	await host("budget", { member, credits: 2 });
	const grant = (await host("contextGrant", { ...base, member, allow: true, revision: (await host("read")).room.revision })).room.tasks[0].disclosure!;
	now += 500;
	const transaction = db.transaction.bind(db);
	let visible = false;
	b.changed = v => { visible = !!(v as Snapshot[])[0].room.tasks[0].disclosure; };
	await guest("renew", base);
	await guest("read");
	assert.equal(visible, true);
	await assert.rejects(db.infer(room, member, { ...base, operation: "late", hostReview: true }, async (_, __, check) => {
		await check();
		db.transaction = fn => { now = grant.until; return transaction(fn); };
		return "Expired answer";
	}), /disclosure/);
	assert.equal(db.receipt(room, member, "late"), "unconfirmed");
	const read = await guest("read");
	assert.equal(visible, false);
	assert.ok(read.room.tasks[0].expires > now);
	assert.doesNotMatch(JSON.stringify(read), /Expired answer/);
});

test("portable approvals follow the draft's original authorization even after early renewal", async t => {
	const { host, guest, member, a, b } = await homes(t);
	let now = Date.now();
	a.store().clock = () => now;
	const program = { owner: "books", files: { "main.js": "export default class Books {}" } };
	const space = (await host("newSpace", { title: "Books", program, data: { revision: 0, values: {} } })).room.spaces![0].id;
	await host("publicationRule", { space, exact: true });
	const allow = (days: number) => host("spaceGrant", { space, member, right: "propose", days, credits: 4 });
	await allow(1);
	const propose = async (title: string) => (await guest("propose", { space, document: { title, sections: [] }, base: 0 })).room.spaces![0].drafts.at(-1)!.id;
	const first = await propose("A");
	const approve = (draft: string) => host("spaceGrant", { space, draft, base: 0, member, right: "publishDraft", days: 7, credits: 1 });
	await approve(first);
	await allow(3);
	let active = 0;
	b.changed = v => { active = (v as Snapshot[])[0].room.spaces![0].approvals!.length; };
	await guest("read");
	assert.equal(active, 1);
	now += 86400001;
	await guest("read");
	assert.equal(active, 0);
	await assert.rejects(guest("publish", { space, draft: first, base: 0 }), /ended/);
	await assert.rejects(approve(first));
	const second = await propose("B"), other = await propose("C");
	await approve(second);
	await assert.rejects(guest("publish", { space, draft: other, base: 0 }), /permission/);
	b.changed = () => {};
	const result = await guest("publish", { space, draft: second, base: 0 });
	assert.deepEqual(result.room.spaces![0].program, program);
});

test("legacy proposal with an unknowable deadline stays readable but never inherits a renewal", async t => {
	const { host, guest, member, room, a } = await homes(t);
	const space = (await host("newSpace", { title: "Prior record" })).room.spaces![0].id;
	const grant = { space, member, credits: 1, days: 7 };
	await host("spaceGrant", { ...grant, right: "propose", days: 1 });
	const document = { title: "Preserve me", sections: [] };
	await guest("propose", { space, base: 0, document });
	await host("spaceGrant", { ...grant, right: "propose" });
	const prior = (await host("spaceGrant", { ...grant, right: "publish" })).room;
	const old = prior.spaces![0].drafts[0];
	delete old.until;
	a.store().db.prepare("UPDATE rooms SET body=? WHERE id=?").run(JSON.stringify(prior), room);
	a.store().clock = () => old.at + 86400001;
	const exact = { draft: old.id, base: 0, space };
	await assert.rejects(host("spaceGrant", { ...grant, ...exact, right: "publishDraft" }), /current draft/);
	await assert.rejects(guest("publish", exact), /ended/);
	assert.equal((await guest("read")).room.spaces![0].drafts[0].document.title, document.title);
});

test("an interrupted reservation survives authority restart and a replacement disclosure cannot silently retry it", async t => {
	const { a, host, guest, member, b } = await homes(t);
	let calls = 0;
	a.infer = async (_, __, check) => { await check(); calls++; throw Error("No confirmation"); };
	await host("stop");
	await host("listen", { host: "127.0.0.1" });
	const task = (await guest("create", { title: "Review" })).room.tasks[0].id;
	await guest("claim", { task, version: 0 });
	await host("model", { model: "test" });
	await host("budget", { member, credits: 2 });
	const base = { task, model: "test", version: 1 };
	const allow = async () => host("contextGrant", { ...base, member, allow: true, revision: (await host("read")).room.revision });
	const disclosure = (await allow()).room.tasks[0].disclosure!.id;
	await assert.rejects(guest("hostReview", { ...base, disclosure }));
	const operation = b.state.links[0].reviews![task];
	await host("stop");
	a.db!.db.close();
	a.db = undefined;
	await host("listen", { host: "127.0.0.1" });
	assert.equal(await guest("receipt", { operation }), "unconfirmed");
	await assert.rejects(guest("hostReview", { ...base, disclosure }));
	await allow();
	await assert.rejects(guest("hostReview", { ...base, disclosure }), /authorization/);
	await assert.rejects(guest("hostReview", { ...base, operation }));
	assert.equal(calls, 1);
	assert.equal((await host("read")).room.members.find(m => m.id === member)!.credits, 1);
});

test('stop while resuming a listener cannot resurrect polling or a scheduler',async t => {
	const {a} = await homes(t);
	a.stop();
	const resume = Promise.withResolvers<void>();
	a.open = () => resume.promise;
	let polls = 0;
	a.poll = () => { polls++; };
	const start = a.start();
	a.stop();
	resume.resolve();
	await start;
	assert.equal(polls,0);
	assert.equal(a.server,undefined);
	assert.equal(a['schedule'],undefined);
	await a.start();
	assert.equal(polls,1);
	assert.ok(a['schedule']);
});

test('newer denials supersede delayed collection and program reads; stale or missing destination cannot send',async t => {
	const {a,b,room,member,host,guest} = await homes(t);
	const source = a.state.links[0].anchor, anchor = b.state.links[0].anchor;
	const collection = 'items';
	const own = (action:string,extra={}) => host('collection',{anchor:source,collection,action,...extra});
	await own('define');
	const grant = {right:'read',member,days:1};
	await own('permit',{...grant,credits:1});
	const get = (name:string) => guest('collection',{anchor,action:'get',collection:name});
	const send = b['boundRequest'].bind(b);
	function hold() {
		const got = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
		b['boundRequest'] = async (...args) => {
			b['boundRequest'] = send;
			const reply = await send(...args);
			got.resolve();
			await release.promise;
			return reply;
		};
		return {got:got.promise,release:release.resolve};
	}
	await own('permit',{...grant,right:'write',credits:1});
	await assert.rejects(guest('collection',{anchor,action:'put',collection,key:' books ',value:1,version:0}),/exact key/);
	await guest('collection',{anchor,action:'put',collection,key:'books',value:1,version:0});
	const first = hold();
	const stale = get(collection);
	await Promise.race([first.got,stale]);
	await own('permit',{...grant,credits:0});
	await assert.rejects(get(' items '));
	first.release();
	await assert.rejects(stale,/Superseded/);
	const options = {member,name:'plain',until:Date.now()+60000};
	const setup = (action:string,extra={}) => host('setup',{anchor:source,action,...extra}) as unknown as Promise<Command>;
	const offer = await setup('offer',{...options,model:'',turns:0,depth:0,children:0,slots:1,knowledge:'rule',source:`()=>({kind:'finish',text:'done'})`});
	const share = await setup('share',{...options,revision:offer.revision,grant:offer.grant});
	const second = hold();
	const late = b.act({room,anchor,op:'adoption',action:'receive',...share});
	await Promise.race([second.got,late]);
	await setup('withdraw',{name:options.name,member,grant:offer.grant});
	await assert.rejects(guest('setup',{anchor,action:'status',operation:'absent',digest:'0'.repeat(64),name:options.name,grant:offer.grant}));
	second.release();
	await assert.rejects(late,/Superseded/);
	await own('permit',{...grant,credits:1});
	const locked = 'locked';
	await own('define',{collection:locked,leaseMs:60000});
	for (const right of ['read','write']) await own('permit',{...grant,collection:locked,credits:1,right});
	const key = 'item';
	const lock = (action:string,version:number,extra={})=>b.act({op:'collection',room,anchor,collection:locked,action,key,version,...extra}) as Promise<Command>;
	const ownLock = await own('lock',{collection:locked,key,version:0}) as unknown as Command;
	await own('put',{collection:locked,key,version:0,value:'secret',token:ownLock.token});
	const {token} = await lock('lock',1);
	const delayed = hold(), unlocked = lock('unlock',1,{token});
	await Promise.race([delayed.got,unlocked]);
	await own('permit',{...grant,collection:locked,credits:0});
	await assert.rejects(get(locked));
	delayed.release();
	await assert.rejects(unlocked,/Superseded/);
	const entry = await a.act({op:'record',room,anchor:source,action:'create',text:'private',readers:[member]}) as Command;
	const original = b.send.bind(b);
	const previous = hold();
	const visible = guest('record',{anchor,action:'read',record:entry.id});
	await Promise.race([previous.got,visible]);
	const authorized = await guest('read'), success = Promise.withResolvers<Snapshot>();
	b.send = () => success.promise;
	const older = guest('read');
	b.send = original;
	const newer = await guest('read');
	success.resolve(authorized);
	await assert.rejects(older);
	assert.equal(b.views.get(room),newer);
	previous.release();
	assert.equal((await visible as unknown as Command).text,'private');
	const third = hold();
	const hidden = guest('record',{anchor,action:'read',record:entry.id});
	await Promise.race([third.got,hidden]);
	const delayedRead = Promise.withResolvers<void>();
	b.send = async (...args) => { await delayedRead.promise; return original(...args); };
	const prior = guest('read');
	b.send = original;
	await guest('read');
	await host('revoke',{member});
	delayedRead.resolve();
	await assert.rejects(prior);
	third.release();
	await assert.rejects(hidden,/Superseded/);
	await guest('forget');
	await guest('join',{invite:await host('invite',{role:'worker'}),name:'New'});
	let sent = false;
	b['boundRequest'] = async () => { sent=true; throw Error('unreachable'); };
	await assert.rejects(get(collection),/Connection changed/);
	await assert.rejects(guest('collection',{action:'get',collection}),/explicitly/);
	assert.equal(sent,false);
});

test('live admission must still hold after verification and immediately before a feed commit',async t => {
	const {a,room,member,host,guest} = await homes(t);
	const {createServer} = await import('node:net');
	const adm = join(a.dir,'a.sock'), verify = join(a.dir,'v.sock');
	const old = [process.env.SPACES_ADMISSION_SOCKET,process.env.SPACES_VERIFIER_SOCKET];
	let allowed = true, revokeAt = 'request';
	const admission = createServer(s=>s.once('data',()=>s.end(allowed?'allow\n':'deny\n')));
	const verifier = createServer(s=>s.once('data',chunk=>{
		const {ref,digest,phase} = JSON.parse(String(chunk));
		if (phase === revokeAt) allowed=false;
		s.end(JSON.stringify({version:2,ref,digest,decision:'allow',issuer:'local',subject:'one',session:'session'}));
	}));
	t.after(()=>{
		admission.close(); verifier.close();
		for (const [i,k] of ['SPACES_ADMISSION_SOCKET','SPACES_VERIFIER_SOCKET'].entries()) {
			if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i];
		}
	});
	await new Promise<void>(ok=>admission.listen(adm,ok));
	await new Promise<void>(ok=>verifier.listen(verify,ok));
	await host('stop');
	a.store().save('identity:'+member,{issuer:'local',subject:'one'});
	process.env.SPACES_ADMISSION_SOCKET = adm;
	process.env.SPACES_VERIFIER_SOCKET = verify;
	await host('listen',{host:'127.0.0.1'});
	await assert.rejects(guest('read'));
	assert.equal(allowed,false);
	allowed = true;
	await assert.rejects(guest('create',{title:'must not commit'}));
	assert.equal((await host('read')).room.tasks.length,0);
	allowed=true; revokeAt='commit';
	const feed = unpack((await host('feed',{title:'Numeric',arity:1,credits:1,days:1})) as unknown as string);
	const report = {op:'report',room,sequence:1,values:[1]};
	await assert.rejects(request(feed,report));
	assert.equal(allowed,false);
	const unchanged = (await host('read')).room.feeds![0];
	assert.deepEqual([unchanged.left,unchanged.sequence],[1,0]);
	allowed=true; revokeAt='never';
	assert.deepEqual(await request(feed,report),{accepted:1});
	assert.equal((await guest('read')).me,member);
});
