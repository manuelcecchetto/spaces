import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Workspace } from "../src/connections/workspace.ts";
import { listen, request, pack, unpack } from "../src/connections/link.ts";

test("direct workspace: sealed invitations, scoped reads, one completion across restart", async (tc) => {
	const dir = mkdtempSync(join(tmpdir(), "two-homes-"));
	let now = 1000;
	let db = new Workspace(dir, () => now, 50);
	const a = db.create("Files", "A"),
		room = a.room;
	const server = await listen(db, "127.0.0.1", 0, async () => {
		throw Error("not enabled");
	});
	tc.after(() => {
		server.close();
		db.db.close();
		rmSync(dir, { recursive: true });
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const link = { host: "127.0.0.1", port: address.port };
	const invite = unpack(pack({ ...link, ...db.invite(room, a.id, "worker") }));
	await assert.rejects(request({ ...invite, key: "a".repeat(64) }, { name: "bad" }));
	const b = { ...link, ...(await request<typeof a>(invite, { name: "B" })) };
	await assert.rejects(request(invite, { name: "C" }));
	const reader = db.join(room, db.invite(room, a.id, "reader").id, "Viewer");
	assert.throws(() => db.apply(room, reader.id, { op: "create", title: "x" }), /Read only/);
	await assert.rejects(request(b, { op: "revoke", member: a.id }), /Owner only/);
	const task = db.apply(room, a.id, { op: "create", title: "Investigate" }).room.tasks[0].id;
	db.apply(room, a.id, { op: "claim", task, version: 0 });
	db.apply(room, a.id, { op: "append", kind: "finding", task, version: 1, text: "Reproduced", by: "forged", log: "CANARY" });
	const claim = { op: "claim", task, version: 1 };
	await assert.rejects(request(b, claim), /claimed/);
	now += 50;
	const s = await request<ReturnType<Workspace["snapshot"]>>(b, claim);
	assert.equal(s.room.tasks[0].events[2].by, a.id);
	assert.doesNotMatch(JSON.stringify(s), /CANARY|forged|"key"/);
	assert.throws(() => db.apply(room, a.id, { op: "finish", task, version: 1, text: "late" }), /expired/);
	const finish = { op: "finish", task, version: 2, text: "Fixed" };
	const race = await Promise.allSettled([request(b, finish), request(b, finish)]);
	assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
	db.db.close();
	db = new Workspace(dir, () => now, 50);
	assert.equal(db.snapshot(room, a.id).room.tasks[0].events.filter((e) => e.kind === "completed").length, 1);
	db.apply(room, a.id, { op: "revoke", member: b.id });
	await assert.rejects(request(b, { op: "read" }));
});
test("inference: reserve one call before dispatch, redact unrelated context and fence late results", async (tc) => {
	const dir = mkdtempSync(join(tmpdir(), "model-home-"));
	const db = new Workspace(dir);
	tc.after(() => {
		db.db.close();
		rmSync(dir, { recursive: true });
	});
	const { room, id } = db.create("CANARY", "A");
	const b = db.join(room, db.invite(room, id, "worker").id, "B").id;
	db.apply(room, id, { op: "note", text: "CANARY" });
	db.apply(room, id, { op: "model", model: "test" });
	const task = db.apply(room, b, { op: "create", title: "Review" }).room.tasks[0].id;
	db.apply(room, b, { op: "claim", task, version: 0 });
	const c = { task, version: 1, model: "test", instructions: "CANARY" };
	await assert.rejects(
		db.infer(room, b, c, async () => ""),
		/allowance/,
	);
	db.apply(room, id, { op: "budget", member: b, credits: 1 });
	db.apply(room, id, { ...c, op: "contextGrant", member: b, revision: db.snapshot(room, id).room.revision, allow: true });
	await assert.rejects(
		db.infer(room, b, c, async (_, context) => {
			assert.doesNotMatch(context, /CANARY/);
			await assert.rejects(
				db.infer(room, b, c, async () => ""),
				/allowance/,
			);
			db.apply(room, id, { op: "revoke", member: b });
			return "late";
		}),
		/ended/,
	);
});

import { Client } from "../src/connections/client.ts";
import type { Snapshot } from "../src/connections/workspace.ts";
test("two client sessions: consent to a bounded job, switch inference homes, pause and recover", async (tc) => {
	const dir = mkdtempSync(join(tmpdir(), "two-sessions-"));
	let calls = 0;
	const a = new Client(
		join(dir, "a"),
		async (_, context) => {
			calls++;
			assert.doesNotMatch(context, /PRIVATE/);
			return "Shared review";
		},
		() => {},
	);
	const make = () =>
		new Client(
			join(dir, "b"),
			async () => "Personal review",
			() => {},
			join(import.meta.dirname, "../../seed"),
		);
	let b = make();
	tc.after(() => {
		for (const c of [a, b]) {
			c.stop();
			c.db?.db.close();
		}
		rmSync(dir, { recursive: true });
	});
	const room = (await a.act({ op: "new", title: "Work", name: "A" })) as string;
	await a.act({ op: "listen", host: "127.0.0.1", room });
	const invite = await a.act({ op: "invite", room, role: "worker" });
	await b.act({ op: "join", invite, name: "B" });
	const member = b.state.links[0].id;
	const s = (await a.act({ room, op: "create", title: "Investigate upload" })) as Snapshot;
	const task = s.room.tasks[0].id;
	const claim = { task, room, version: 1 };
	await a.act({ ...claim, op: "claim", version: 0 });
	await b.act({ room, op: "workflow", name: "starter" });
	const delegated = (await a.act({ ...claim, op: "delegate", kind: "tap", member })) as Snapshot;
	assert.equal(calls, 0);
	const accept = {
		...claim,
		op: "accept",
		kind: "tap",
		request: delegated.room.tasks[0].request!.id,
		fixture: "not ok 1 - PRIVATE",
	};
	await assert.rejects(b.act({ ...accept, kind: "review", model: "test" }));
	const result = (await b.act(accept)) as Snapshot;
	assert.match(JSON.stringify(result), /1 test,/);
	assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
	await assert.rejects(b.act(accept));
	await a.act({ ...claim, op: "release" });
	await b.act({ ...claim, version: 2, op: "claim" });
	await a.act({ room, op: "model", model: "test" });
	await a.act({ room, op: "budget", member, credits: 1 });
	const run = { ...claim, version: 3, op: "run", model: "test" };
	await b.act(run);
	assert.equal(calls, 0);
	await a.act({ ...run, op: "contextGrant", member, revision: a.store().snapshot(room, s.me).room.revision, allow: true });
	await b.act({ ...run, shared: true });
	assert.equal(calls, 1);
	await b.act({ op: "pause", room });
	await assert.rejects(b.act(run));
	b.db!.db.close();
	b = make();
	await assert.rejects(b.act(run));
	const recovered = await b.act({ op: "resume", room });
	assert.equal(recovered, null);
	const view = JSON.stringify(b.views.get(room));
	assert.match(view, /Personal review/);
	assert.match(view, /Shared review/);
	assert.doesNotMatch(view, /PRIVATE/);
});

test("workspace policy: bounded writes, independent scopes, expiry and one investigation per signal", (tc) => {
	const dir = mkdtempSync(join(tmpdir(), "grants-"));
	let now = 100;
	const db = new Workspace(dir, () => now);
	tc.after(() => {
		db.db.close();
		rmSync(dir, { recursive: true });
	});
	const { room, id } = db.create("Review", "Owner"),
		member = db.join(room, db.invite(room, id, "worker").id, "Worker").id;
	const allow = (scope: string, credits = 1) => db.apply(room, id, { op: "grant", scope, credits, days: 1, member });
	const write = (op: string, more = {}) => db.apply(room, member, { op, text: "Evidence", ...more });
	assert.throws(() => write("grant", { member, scope: "storage", credits: 10, days: 1 }), /Owner/);
	assert.throws(() => write("artifact"), /allowance/);
	allow("storage");
	write("artifact");
	assert.throws(() => write("artifact"), /allowance/);
	assert.throws(() => write("note"), /allowance/);
	allow("memory");
	allow("events");
	assert.throws(() => write("emit", { text: "" }));
	const signal = write("emit", { text: "Restock", suggest: true }).room.signals![0];
	assert.ok(signal.suggest);
	const resolve = { signal: signal.id, title: "Order stock" };
	assert.equal(write("resolve", resolve).room.tasks.length, 1);
	assert.throws(() => write("resolve", resolve), /handled/);
	now += 86400000;
	assert.throws(() => write("note"), /allowance/);
});

test("host review posts once without a client callback; withdrawing even a reissued allowance fences results", async (tc) => {
	const dir = mkdtempSync(join(tmpdir(), "host-review-"));
	const db = new Workspace(dir);
	tc.after(() => {
		db.db.close();
		rmSync(dir, { recursive: true });
	});
	const { room, id } = db.create("Lab", "A");
	const member = db.join(room, db.invite(room, id, "worker").id, "B").id;
	db.apply(room, id, { op: "model", model: "test" });
	const budget = (credits: number) => db.apply(room, id, { op: "budget", member, credits });
	budget(2);
	const task = db.apply(room, member, { op: "create", title: "Review" }).room.tasks[0].id;
	db.apply(room, member, { op: "claim", task, version: 0 });
	const job = { task, model: "test", version: 1, hostReview: true };
	db.apply(room, id, { ...job, op: "contextGrant", member, revision: db.snapshot(room, id).room.revision, allow: true });
	await db.infer(room, member, job, async () => "First review");
	await assert.rejects(
		db.infer(room, member, job, async () => {
			budget(0);
			budget(2);
			return "STALE";
		}),
		/withdrawn/,
	);
	const t = db.snapshot(room, id).room.tasks[0];
	assert.equal(t.events.filter((e) => e.kind === "output").length, 1);
	assert.doesNotMatch(JSON.stringify(t), /STALE/);
});

test("dashboard: no ambient rights, two authors, one revision, revocation and no executable sections", async (tc) => {
	const dir = mkdtempSync(join(tmpdir(), "dashboard-"));
	const db = new Workspace(dir);
	tc.after(() => {
		db.db.close();
		rmSync(dir, { recursive: true });
	});
	const { room, id } = db.create("Lab", "A");
	const b = db.join(room, db.invite(room, id, "worker").id, "B").id;
	const space = db.apply(room, id, { op: "newSpace", title: "Review" }).room.spaces![0].id;
	const action = (who: string, op: string, fields = {}) => db.apply(room, who, { op, space, ...fields }).room.spaces![0];
	const grant = (member: string, right: string, credits = 3) => action(id, "spaceGrant", { member, right, days: 1, credits });
	const proposal = { base: 0, document: { layout: "reading", title: "Team", sections: [{ title: "Rates", kind: "signals" }] } };
	assert.throws(() => action(id, "propose", proposal), /permission/);
	assert.throws(() => action(b, "spaceGrant", { member: b, right: "publish", credits: 2, days: 2 }), /Owner/);
	for (const who of [id, b]) grant(who, "propose");
	assert.throws(
		() =>
			action(b, "propose", {
				base: 0,
				document: { title: "X", sections: [{ kind: "script", title: "X", source: "unapproved" }] },
			}),
		/only/,
	);
	const aDraft = action(id, "propose", proposal).drafts[0].id;
	const bDraft = action(b, "propose", proposal).drafts[1].id;
	assert.throws(() => action(id, "publish", { draft: aDraft, base: 0 }), /permission/);
	grant(id, "publish");
	grant(b, "publish");
	assert.equal(action(id, "publish", { draft: aDraft, base: 0 }).version, 1);
	assert.throws(() => action(b, "publish", { draft: bDraft, base: 0 }), /changed/);
	const updated = action(b, "propose", { ...proposal, base: 1 });
	const draft = updated.drafts.at(-1)!.id;
	grant(b, "publish", 0);
	assert.throws(() => action(b, "publish", { base: 1, draft }), /permission/);
	grant(b, "propose", 0);
	assert.throws(() => action(id, "publish", { base: 1, draft }), /Unknown draft/);
});

test("selection requires its own approval even with a blanket publisher", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "selection-"));
	const db = new Workspace(dir);
	t.after(() => { db.db.close(); rmSync(dir, { recursive: true }); });
	const { room, id } = db.create("Studio", "Editor");
	const act = (op: string, args: Record<string, unknown>) => db.apply(room, id, { op, ...args }).room.spaces![0];
	const space = act("newSpace", { title: "Work" }).id;
	const grant = (right: string, draft?: string) =>
		act("spaceGrant", { space, base: 0, right, days: 1, credits: right === "propose" ? 2 : 1, member: id, draft });
	grant("propose");
	grant("publish");
	const original = act("propose", { space, base: 0, document: { title: "Plan", sections: [] } }).drafts[0];
	const selection = { space, base: 0, draft: original.id, document: { title: "Notes", sections: [] }, takeProgram: false };
	assert.throws(() => act("recompose", { ...selection, draft: id }), /current draft/);
	assert.throws(() => act("recompose", { ...selection, program: {} }), /complete view/);
	const d = act("recompose", selection).drafts[1];
	assert.equal(d.derivedFrom, original.id);
	const publish = () => act("publish", { space, base: 0, draft: d.id });
	assert.throws(publish, /permission/);
	grant("publishDraft", original.id);
	assert.throws(publish, /permission/);
	grant("publishDraft", d.id);
	assert.equal(publish().document.title, "Notes");
	assert.throws(() => act("recompose", selection), /Space changed/);
});
