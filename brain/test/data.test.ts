// What keeps the store from growing with every write (`data.ts`): a key holds its newest value and no history, and a
// write that changes nothing is not stored. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { aboutData, addData, commitCollaboration, commitData, insertData, deliverData, deleteData, describeKeys, editData, getData, listKeys, recover, setData } from "../src/data.ts";
import { as, type Json } from "../src/rpc.ts";
import { current } from "../src/topics.ts";

/** A store in a folder of its own. No model is ever asked, so the models are a stand-in. */
async function store(): Promise<{ harness: Harness; path: string; done: () => Promise<void> }> {
	const dir = mkdtempSync(join(tmpdir(), "data-"));
	const path = join(dir, "brain.sqlite");
	const harness = await Harness.open(await openNodeSqliteStorage(path), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
	return { harness, path, done: async () => (await harness.close(context), rmSync(dir, { recursive: true, force: true })) };
}

function revisions(path: string, kind: string): string[] {
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		const rows = db
			.prepare("SELECT r.kind AS kind FROM document_revisions r JOIN documents d ON d.id = r.document_id WHERE d.kind = ? ORDER BY r.seq")
			.all(JSON.stringify(kind)) as { kind: string }[];
		return rows.map((row) => row.kind);
	} finally {
		db.close();
	}
}

test("a record sent twice because its answer was lost is kept once; another with the same id is not dropped", async () => {
	const { harness, done } = await store();
	try {
		const set = { id: "s1", reps: 8, at: 5 };
		assert.equal(await addData(harness, "gym/sets", [set], context), 1);
		assert.equal(await addData(harness, "gym/sets", [{ at: 5, reps: 8, id: "s1" }, { id: "s2", reps: 6 }], context), 2);
		assert.deepEqual(await getData(harness, "gym/sets", context), [set, { id: "s2", reps: 6 }]);
		assert.equal(await addData(harness, "gym/sets", [{ id: "s1", reps: 9 }], context), 3);
		assert.equal(await addData(harness, "gym/sets", [set, { id: "s4", reps: 1 }, { id: "s4", reps: 1 }], context), 4, "an older one of that id, and twice in one call");
		assert.equal(await addData(harness, "gym/plain", ["a", "a", { reps: 1 }, { reps: 1 }], context), 4);
	} finally {
		await done();
	}
});

test("a key keeps its newest value, not every value it ever held", async () => {
	const { harness, path, done } = await store();
	try {
		for (let n = 0; n < 50; n++) await setData(harness, "test/list", Array.from({ length: 200 }, (_, i) => i + n), context);
		for (let n = 0; n < 20; n++) await addData(harness, "test/list", [n], context);
		assert.deepEqual(revisions(path, "app.value"), ["base"]);
		const value = (await getData(harness, "test/list", context)) as number[];
		assert.equal(value.length, 220);
		assert.equal(value[0], 49);
		assert.equal(value.at(-1), 19);
	} finally {
		await done();
	}
});

test("a value read, changed and written back is stored (data.get hands out a copy)", async () => {
	const { harness, path } = await store();
	try {
		await setData(harness, "test/doc", { name: "before", nodes: { a: { x: 1 } } }, context);
		const doc = (await getData(harness, "test/doc", context)) as { name: string; nodes: Record<string, { x: number }> };
		doc.name = "after";
		doc.nodes.a.x = 2;
		assert.equal(((await getData(harness, "test/doc", context)) as { name: string }).name, "before");
		await setData(harness, "test/doc", doc as unknown as Json, context);
		await harness.close(context);
		const again = await Harness.open(await openNodeSqliteStorage(path), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
		try {
			assert.deepEqual(await getData(again, "test/doc", context), { name: "after", nodes: { a: { x: 2 } } });
		} finally {
			await again.close(context);
		}
	} finally {
		rmSync(join(path, ".."), { recursive: true, force: true });
	}
});

test("a write of the same value stores nothing and tells nobody", async () => {
	const { harness, path, done } = await store();
	try {
		const value = { at: 1, rows: [{ id: "a", n: 1 }] };
		await setData(harness, "test/same", value, context);
		await setData(harness, "test/list", [1], context);
		const told = current("data/test/same").rev;
		const before = new DatabaseSync(path, { readOnly: true });
		const seq = () => (before.prepare("SELECT max(seq) AS seq FROM document_revisions").get() as { seq: number }).seq;
		const first = seq();
		await setData(harness, "test/same", JSON.parse(JSON.stringify(value)), context);
		await addData(harness, "test/list", [], context);
		assert.equal(seq(), first);
		assert.equal(current("data/test/same").rev, told);
		await setData(harness, "test/same", { ...value, at: 2 }, context);
		assert.ok(seq() > first);
		before.close();
		assert.deepEqual(await getData(harness, "test/same", context), { ...value, at: 2 });
	} finally {
		await done();
	}
});

test("the list of keys is copied whole now and then, so reading it replays a bounded number of changes", async () => {
	const { harness, path, done } = await store();
	try {
		for (let n = 0; n < 200; n++) await setData(harness, `test/key-${n}`, n, context);
		assert.equal((await listKeys(harness, context)).length, 200);
		const kept = revisions(path, "app.keys");
		assert.equal(kept[0], "base");
		assert.ok(kept.length <= 65, `${kept.length} revisions kept`);
	} finally {
		await done();
	}
});

test("a value says who changed it last, with no history, and every change is told as it happens", async () => {
	const { harness, path, done } = await store();
	try {
		assert.equal(await aboutData(harness, "test/who", context), null);
		const before = (current("changes").value as { n: number }).n;
		await setData(harness, "test/who", 1, context);
		assert.equal((await aboutData(harness, "test/who", context))?.by, "host");
		await as("device-1", () => setData(harness, "test/who", 2, context));
		await as("agent:7", () => addData(harness, "test/list-who", [1], context));
		// The same value again is no change: it keeps its writer.
		await as("device-2", () => setData(harness, "test/who", 2, context));
		assert.equal((await aboutData(harness, "test/who", context))?.by, "device-1");
		assert.equal((await aboutData(harness, "test/list-who", context))?.by, "agent:7");
		assert.equal(await getData(harness, "test/who", context), 2, "the value is as it was written");
		const told = current("changes").value as { n: number; recent: { key: string; by: string }[] };
		assert.equal(told.n - before, 3);
		assert.deepEqual(told.recent.slice(-3).map(({ key, by }) => [key, by]), [["test/who", "host"], ["test/who", "device-1"], ["test/list-who", "agent:7"]]);
		assert.ok(revisions(path, "app.value").every((kind) => kind === "base"), "still no history");
	} finally {
		await done();
	}
});

test("the store's history is dropped by pi-durable itself, not by a patch of ours that an upgrade could lose", async () => {
	// `#clear` in pi-durable's storage/sqlite/commit.js drops a document's older revisions when it stores a full copy;
	// it is the same in 1.5.2 and 1.7.0. The native checkpoint patch may touch only the harness, not storage.
	const patches = readdirSync(new URL("../patches/", import.meta.url));
	const other = patches.filter((file) => !file.startsWith("@earendil-works+pi-claude-code+"));
	assert.deepEqual(other, ["@earendil-works+pi-durable+1.7.0.patch"]);
	const diff = readFileSync(new URL(`../patches/${other[0]}`, import.meta.url), "utf8");
	for (const line of diff.split("\n").filter(line => /^(---|\+\+\+) /.test(line)))
		assert.match(line, /\/pi-durable\/dist\/harness\/(compaction.js|generation.js|types.d.ts)$/);
	const { harness, path, done } = await store();
	try {
		for (let n = 0; n < 5; n++) await setData(harness, "test/kept", { n }, context);
		assert.deepEqual(revisions(path, "app.value"), ["base"], "five full copies leave one");
	} finally {
		await done();
	}
});

test("data.keys lists what holds a value with its size, and a delete or a null takes a key out of the list", async () => {
	const { harness, path, done } = await store();
	try {
		await setData(harness, "old/a", { n: 1 }, context);
		await as("device-1", () => setData(harness, "old/b", "hello", context));
		await addData(harness, "keep/list", [1, 2], context);
		const listed = await describeKeys(harness, context);
		assert.deepEqual(listed.map(({ key, size, by }) => [key, size, by]), [["keep/list", 5, "host"], ["old/a", 7, "host"], ["old/b", 7, "device-1"]]);
		assert.deepEqual((await describeKeys(harness, context, "old/")).map(({ key }) => key), ["old/a", "old/b"]);
		const before = current("data/old/a").rev;
		await deleteData(harness, "old/a", context);
		await setData(harness, "old/b", null, context);
		assert.deepEqual(await listKeys(harness, context), ["keep/list"]);
		assert.equal(await getData(harness, "old/a", context), null);
		assert.ok(current("data/old/a").rev > before, "a view following it is told");
		assert.equal(current("data/old/a").value, null);
		// A key written again comes back into the list; one deleted twice is no change.
		await deleteData(harness, "old/a", context);
		await setData(harness, "old/a", 3, context);
		assert.deepEqual(await listKeys(harness, context), ["keep/list", "old/a"]);
		assert.ok(revisions(path, "app.value").every((kind) => kind === "base"), "a delete keeps no history either");
	} finally {
		await done();
	}
});

test("edits made at once to a list both stay, which a get then a set loses", async () => {
	const { harness, done } = await store();
	try {
		const items: Json[] = [{ id: "a", done: false }, { id: "b", done: false }, { id: "c", done: false, note: "x" }];
		await setData(harness, "test/items", items, context);
		// Two taps a millisecond apart, as a phone sends them.
		const counts = await Promise.all([
			editData(harness, "test/items", [{ id: "a", set: { done: true } }], context),
			editData(harness, "test/items", [{ id: "b", set: { done: true } }], context),
			editData(harness, "test/items", [{ id: "c", set: { note: null } }, { id: "gone", remove: true }], context),
		]);
		assert.deepEqual(counts, [1, 1, 1]);
		assert.deepEqual(await getData(harness, "test/items", context), [{ id: "a", done: true }, { id: "b", done: true }, { id: "c", done: false }]);
		assert.equal(await editData(harness, "test/items", [{ id: "a", remove: true }], context), 1);
		assert.equal(await editData(harness, "test/items", [{ id: "b", set: { done: true } }], context), 0);
		assert.deepEqual((await getData(harness, "test/items", context) as { id: string }[]).map((one) => one.id), ["b", "c"]);
		await setData(harness, "test/one", { id: "a" }, context);
		await assert.rejects(editData(harness, "test/one", [{ id: "a", remove: true }], context), /does not hold a list/);
	} finally {
		await done();
	}
});

test("the same race with a get then a set loses a tick (why data.edit exists)", async () => {
	const { harness, done } = await store();
	try {
		await setData(harness, "test/items", [{ id: "a", done: false }, { id: "b", done: false }], context);
		const tick = async (id: string) => {
			const now = (await getData(harness, "test/items", context)) as { id: string; done: boolean }[];
			await setData(harness, "test/items", now.map((one) => (one.id === id ? { ...one, done: true } : one)), context);
		};
		await Promise.all([tick("a"), tick("b")]);
		const after = (await getData(harness, "test/items", context)) as { done: boolean }[];
		assert.equal(after.filter((one) => one.done).length, 1);
	} finally {
		await done();
	}
});

test("local recovery after restart preserves another edit, previews fields and fences conflicts", async () => {
	const first = await store();
	const key = "test/books";
	let h = first.harness;
	const run = (action: string, args: Record<string, Json> = {}) => recover(h, context, { action, ...args }, ["test"]) as Promise<any>;
	const book = { id: "1", name: "Dune", rating: null };
	try {
		await setData(h, key, [book, { id: "2", name: "Sea", status: "new" }], context);
		await run("enable", { key, days: 7, bytes: 4096 });
		await as("agent:42", () => editData(h, key, [{ id: "1", remove: true }], context));
		await editData(h, key, [{ id: "2", set: { name: "Ocean", status: "read" } }], context);
		await h.close(context);
		h = await Harness.open(await openNodeSqliteStorage(first.path), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
		const [deleted] = (await run("browse", { query: "dune" })).items;
		assert.equal(deleted.by, "agent:42");
		const preview = await run("preview", deleted);
		await run("restore", preview);
		assert.deepEqual(await getData(h, key, context), [{ id: "2", name: "Ocean", status: "read" }, book]);
		await assert.rejects(run("restore", preview), /already in use/);
		const item = (await run("browse", { query: "Sea" })).items[0];
		const target = { uid: item.uid, field: "name" };
		const old = await run("preview", target);
		await editData(h, key, [{ id: "2", set: { name: "Tides" } }], context);
		await assert.rejects(run("restore", { ...target, receipt: old.receipt, overwrite: true }), /preview/i);
		const conflict = await run("preview", target);
		assert.equal(conflict.conflict, true);
		assert.deepEqual(conflict.changes, [{ name: "name", from: '"Tides"', to: '"Sea"' }]);
		await assert.rejects(run("restore", { ...target, receipt: conflict.receipt }), /conflict/);
		await editData(h, key, [{ id: "2", set: { note: "keep" } }], context);
		await run("restore", { ...target, receipt: conflict.receipt, overwrite: true });
		assert.deepEqual(await getData(h, key, context), [{ id: "2", name: "Sea", status: "read", note: "keep" }, book]);
		await run("forget", { key });
		assert.deepEqual((await run("browse")).items, []);
	} finally {
		await h.close(context);
		rmSync(join(first.path, ".."), { recursive: true, force: true });
	}
});

test("opt in, privacy, replacement, byte ceiling, checkpoint and expiry", async t => {
	const { harness: h, path, done } = await store();
	const key = "test/items";
	const run = (action: string, name = key) => recover(h, context, { action, key: name, days: 1, bytes: 2048 }, ["test", "shared", "linked-012345678901234567890123"]) as Promise<any>;
	const write = (value: Json) => setData(h, key, value, context);
	try {
		await write([{ id: "0" }, { id: "0" }]);
		await assert.rejects(run("enable"), /unique/);
		await write([{ id: "0" }]);
		await write(null);
		for (const bad of ["test/secrets", "shared/items", "linked-012345678901234567890123/items", "unknown/items"])
			await assert.rejects(run("enable", bad));
		await run("enable");
		await write([{ id: "a", auth: { token: "hidden" } }, { id: "b", text: "Bearer example" }, { id: "c", text: "x".repeat(3000) }]);
		await write([]);
		await write([{ id: "a" }]);
		await as("connection:1", () => write(null));
		assert.deepEqual((await run("browse")).items, []);
		for (let n = 0; n < 250; n++) await write([{ id: "a", n, text: "x".repeat(180) }]);
		const items = (await run("browse")).items;
		assert.ok(items.length > 0 && items.length <= 5);
		assert.deepEqual(revisions(path, "app.recovery"), ["base"]);
		assert.deepEqual(revisions(path, "app.value"), ["base"]);
		const db = new DatabaseSync(path, { readOnly: true });
		try {
			const stored = db.prepare("SELECT length(CAST(r.content AS BLOB)) AS bytes FROM document_revisions r JOIN documents d ON d.id = r.document_id WHERE d.kind = ?")
				.get(JSON.stringify("app.recovery")) as { bytes: number };
			assert.ok(stored.bytes > 0 && stored.bytes <= 2048 + 14);
			t.diagnostic("250 writes, 2048 bytes: " + items.length + " retained, one base of " + stored.bytes + " bytes");
		} finally { db.close(); }
		t.mock.method(Date, "now", () => items[0].at + 86400000);
		assert.deepEqual((await run("browse")).items, []);
		t.mock.restoreAll();
		assert.deepEqual((await run("browse")).items, []);
	} finally { await done(); }
});

test("restore distinguishes missing fields from JSON null and does not recreate a cleared change", async () => {
	const { harness, done } = await store();
	const key = "test/items";
	const call = (action: string, params: Record<string, Json> = {}) => recover(harness, context, { action, key, ...params }, ["test"]) as Promise<any>;
	try {
		const value = [{ id: "n", rating: null }];
		await call("enable", { days: 30, bytes: 4096 });
		await setData(harness, key, value, context);
		await editData(harness, key, [{ id: "n", set: { rating: null, extra: true } }], context);
		const preview = await call("preview", { uid: (await call("browse")).items[0].uid });
		await call("restore", preview);
		assert.deepEqual(await getData(harness, key, context), value);
		await deleteData(harness, key, context);
		const deletion = await call("preview", { uid: (await call("browse")).items[0].uid });
		await call("forget");
		await assert.rejects(call("restore", deletion), /no longer available/);
		assert.deepEqual(await listKeys(harness, context), []);
	} finally { await done(); }
});

test("duplicate review binds both records, preserves unique fields and undoes only the merge after restart", async () => {
	const first = await store();
	let h = first.harness;
	const key = "test/books";
	let match = "exact";
	const run = (action: string, args: Record<string, Json> = {}) =>
		recover(h, context, { action, key, ...args }, ["test"], () => ({ field: "url", match, join: ["note"] })) as Promise<any>;
	const a = { id: "a", url: "example.org", note: "one", read: false };
	const b = { id: "b", url: "example.org", note: "two", stars: 4, title: null };
	try {
		await setData(h, key, [a, b], context);
		await assert.rejects(run("compare"), /history/);
		await run("enable", { days: 7, bytes: 4096 });
		await assert.rejects(as("connection:guest", () => run("compare")), /host/);
		const pair = await run("compare");
		assert.match(pair.reason, /Same url/);
		await assert.rejects(run("merge", { receipt: pair.receipt, choices: {} }), /note/);
		const merge = { receipt: pair.receipt, choices: { note: "both" } };
		match = "fold";
		await assert.rejects(run("merge", merge), /changed/);
		match = "exact";
		await addData(h, key, [{ id: "extra" }], context);
		await run("merge", merge);
		assert.deepEqual(await getData(h, key, context), [{ ...a, note: "one\ntwo", stars: 4, title: null }, { id: "extra" }]);
		await assert.rejects(run("merge", merge), /remains/);
		await h.close(context);
		h = await Harness.open(await openNodeSqliteStorage(first.path), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
		const [item] = (await run("browse")).items;
		assert.equal(item.merged, true);
		const old = await run("preview", { uid: item.uid });
		await editData(h, key, [{ id: "a", set: { stars: 5, read: true } }], context);
		await assert.rejects(run("restore", old), /conflict/);
		const undo = await run("preview", { uid: item.uid });
		await run("restore", undo);
		assert.deepEqual(await getData(h, key, context), [{ ...a, stars: 5, read: true }, b, { id: "extra" }]);
		await assert.rejects(run("restore", undo), /available/);
	} finally {
		await h.close(context);
		rmSync(join(first.path, ".."), { recursive: true, force: true });
	}
});

test("similar products stay separate; stale, unsafe and oversized pairs cannot merge", async () => {
	const { harness: h, done } = await store();
	const key = "test/items";
	const run = (action: string, args: Record<string, Json> = {}) =>
		recover(h, context, { action, key, ...args }, ["test"], () => ({ field: "name", match: "first" })) as Promise<any>;
	const rows = [{ id: "1", name: "Rice milk" }, { id: "2", name: "Rice flour" }];
	try {
		await setData(h, key, [...rows, { id: "3", name: "Rice", password: "example" }], context);
		await run("enable", { days: 7, bytes: 1024 });
		for (const key of ["shared/items", "linked-012345678901234567890123/items", "other/items"])
			await assert.rejects(run("enable", { key, days: 7, bytes: 1024 }), /local/);
		const pair = await run("compare");
		await run("separate", { receipt: pair.receipt });
		assert.equal(await run("compare"), null);
		await editData(h, key, [{ id: "2", set: { name: "Rice milk", size: "x".repeat(1024) } }], context);
		await assert.rejects(run("merge", { receipt: pair.receipt, choices: {} }), /changed/);
		await assert.rejects(run("merge", { receipt: (await run("compare")).receipt, choices: {} }), /undo/);
		assert.equal((await getData(h, key, context) as Json[]).length, 3);
		await run("forget");
		await assert.rejects(run("compare"), /history/);
	} finally { await done(); }
});

test("a connection write blocks both a new preview and a previously approved merge undo", async () => {
	const { harness: h, done } = await store();
	const key = "test/items";
	const run = (action: string, args: Record<string, Json> = {}) =>
		recover(h, context, { action, key, ...args }, ["test"], () => ({ field: "name", match: "exact" })) as Promise<any>;
	const a = { id: "a", name: "Rice" };
	try {
		await setData(h, key, [a, { ...a, id: "b" }], context);
		await run("enable", { days: 7, bytes: 4096 });
		await run("merge", { receipt: (await run("compare")).receipt, choices: {} });
		const { uid } = (await run("browse")).items[0];
		const undo = await run("preview", { uid });
		const replacement = [{ ...a, quantity: 3 }];
		await as("connection:guest", () => setData(h, key, replacement, context));
		await assert.rejects(run("restore", undo), /personal list/);
		await assert.rejects(run("preview", { uid }), /personal list/);
		assert.deepEqual(await getData(h, key, context), replacement);
	} finally { await done(); }
});

test("same-id edits compose in order, counted once, and removal is final", async () => {
	const { harness, done } = await store();
	try {
		await addData(harness, "test/list", [{ id: "a", old: 1 }], context);
		assert.equal(await editData(harness, "test/list", [{ id: "a", set: { n: 2, old: null } }, { id: "a", set: { label: "new" } }], context), 1);
		assert.deepEqual(await getData(harness, "test/list", context), [{ id: "a", n: 2, label: "new" }]);
		await editData(harness, "test/list", [{ id: "a", remove: true }, { id: "a", set: { n: 3 } }], context);
		assert.deepEqual(await getData(harness, "test/list", context), []);
	} finally { await done(); }
});

test("racing first opens keep one row per room", async () => {
	const { harness, done } = await store();
	try {
		const results = await Promise.all(Array.from({ length: 10 }, () => insertData(harness, "test/list", { id: "room" }, context)));
		assert.equal(results.filter(Boolean).length, 1);
		assert.deepEqual(await getData(harness, "test/list", context), [{ id: "room" }]);
	} finally { await done(); }
});

test("lost acknowledgement after an append cannot double a delivery on restart", async () => {
	const { harness, path } = await store();
	const send = (h: Harness, stream: string) => deliverData(h, "test/list", [{ count: 2 }], stream, 7, context);
	assert.equal(await send(harness, "one"), true);
	await harness.close(context);
	const next = await Harness.open(await openNodeSqliteStorage(path), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
	try {
		assert.equal(await send(next, "one"), false);
		assert.deepEqual(await getData(next, "test/list", context), [{ count: 2 }]);
		assert.equal(await send(next, "two"), true);
	} finally { await next.close(context); }
});

test("a commit is made whole or not at all, and says what is there now", async () => {
	const { harness, done } = await store();
	try {
		await setData(harness, "test/list", [{ id: "a", n: 1, tags: { x: 1, y: [1, 2] } }, { id: "b" }], context);
		await setData(harness, "test/total", 0, context);
		const about = await aboutData(harness, "test/total", context);
		const told = (current("changes").value as { n: number }).n;
		const commit = (expect: Json[], writes: Json[] = [{ key: "test/total", set: 5 }, { key: "test/new", set: 1 }]) => commitData(harness, { expect, writes }, context);
		const refused = async (expect: Json, conflict: object) => {
			// One that holds beside it saves nothing.
			assert.deepEqual(await commit([{ key: "test/total", value: 0 }, expect]), { ok: false, conflicts: [conflict] });
		};
		const [a, b] = (await getData(harness, "test/list", context)) as Json[];
		await refused({ key: "test/total", value: null }, { key: "test/total", now: 0 });
		await refused({ key: "test/none", value: 0 }, { key: "test/none", now: null });
		await refused({ key: "test/list", id: "a", fields: { n: 2 } }, { key: "test/list", id: "a", now: a });
		await refused({ key: "test/list", id: "a", fields: { tags: { x: 1, y: [2, 1] } } }, { key: "test/list", id: "a", now: a });
		await refused({ key: "test/list", id: "b", fields: { n: false } }, { key: "test/list", id: "b", now: b });
		// A record that is gone is not one whose field is not set.
		await refused({ key: "test/list", id: "c", fields: { n: null } }, { key: "test/list", id: "c", now: null });
		await refused({ key: "test/total", id: "a" }, { key: "test/total", id: "a", now: null });
		assert.deepEqual(await commit([], [{ key: "test/total", set: 5 }, { key: "test/list", insert: { id: "a" } }]), { ok: false, conflicts: [{ key: "test/list", id: "a", now: a }] });
		await assert.rejects(commit([], [{ key: "test/new", set: 1 }, { key: "test/total", add: [1] }]), /does not hold a list/);
		for (const writes of [[], [{ key: "test/new" }], [{ key: "test/new", set: 1, add: [] }], [{ key: "test/new", set: 1 }, { key: "bad", set: 1 }], [{ key: "test/new", insert: {} }]])
			await assert.rejects(commit([], writes as Json[]));
		await assert.rejects(commit([{ key: "test/total" }]), /expect of test\/total/);
		assert.equal(await getData(harness, "test/total", context), 0);
		assert.deepEqual(await listKeys(harness, context), ["test/list", "test/total"]);
		assert.deepEqual(await aboutData(harness, "test/total", context), about);
		assert.equal((current("changes").value as { n: number }).n, told);

		// By content, whatever the order of the keys; a field not set is null, also when written undefined.
		const held = [{ key: "test/list", id: "a", fields: { tags: { y: [1, 2], x: 1 }, gone: undefined } }, { key: "test/list", id: "b", fields: { n: null } }, { key: "test/none", value: null }];
		const result = await as("phone", () => commit(held as unknown as Json[], [
			{ key: "test/list", edit: { id: "a", set: { n: 2 } } }, { key: "test/list", add: [{ id: "c" }] }, { key: "test/list", insert: { id: "d" } },
			{ key: "test/list", edit: [{ id: "b", remove: true }, { id: "zz", set: { n: 1 } }] }, { key: "test/total", set: null }, { key: "test/same", set: null },
		]));
		assert.deepEqual(result, { ok: true, changed: ["test/list", "test/total"] });
		assert.deepEqual(await getData(harness, "test/list", context), [{ id: "a", n: 2, tags: { x: 1, y: [1, 2] } }, { id: "c" }, { id: "d" }]);
		assert.deepEqual(current("data/test/list").value, await getData(harness, "test/list", context));
		assert.deepEqual(await listKeys(harness, context), ["test/list"]);
		assert.equal((await aboutData(harness, "test/list", context))?.by, "phone");
		const { n, recent } = current("changes").value as { n: number; recent: { key: string }[] };
		assert.equal(n, told + 2);
		assert.deepEqual(recent.slice(-2).map((one) => one.key), ["test/list", "test/total"]);
	} finally { await done(); }
});

test("of commits made at once on the same reading, one is made", async () => {
	const { harness, done } = await store();
	try {
		await setData(harness, "test/seats", [{ id: "s", by: null }], context);
		const take = (by: string) => commitData(harness, { expect: [{ key: "test/seats", id: "s", fields: { by: null } }], writes: [{ key: "test/seats", edit: [{ id: "s", set: { by } }] }, { key: "test/log", add: [{ id: by }] }] }, context);
		const results = await Promise.all(["a", "b", "c", "d"].map(take));
		assert.equal(results.filter((one) => one.ok).length, 1);
		const [seat] = (await getData(harness, "test/seats", context)) as { by: string }[];
		assert.deepEqual(await getData(harness, "test/log", context), [{ id: seat!.by }]);
	} finally { await done(); }
});

test("a commit keeps the history of each list it changes, also after a restart, and leaves a multiplayer key alone", async () => {
	const { harness, path } = await store();
	const lists = ["test/one", "test/two"];
	const reopen = async () => Harness.open(await openNodeSqliteStorage(path), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
	for (const key of lists) {
		await setData(harness, key, [{ id: "r", name: "first" }], context);
		await recover(harness, context, { action: "enable", key, days: 1, bytes: 2048 }, ["test"]);
	}
	await setData(harness, "test/board", { a: 1 }, context);
	await commitCollaboration(harness, "test/board", context, (draft) => void (draft.room = { generation: "g" } as never));
	await assert.rejects(commitData(harness, { writes: [{ key: "test/one", set: [] }, { key: "test/board", set: 1 }] }, context), /multiplayer\.edit/);
	await commitData(harness, { writes: [{ key: "test/one", edit: [{ id: "r", set: { name: "between" } }] }, { key: "test/one", edit: [{ id: "r", set: { name: "last" } }] }, { key: "test/two", edit: [{ id: "r", remove: true }] }] }, context);
	await harness.close(context);
	const next = await reopen();
	try {
		const { items } = (await recover(next, context, { action: "browse" }, ["test"])) as unknown as { items: { key: string }[] };
		assert.deepEqual(items.map((one) => one.key).sort(), lists);
		assert.deepEqual(await getData(next, "test/one", context), [{ id: "r", name: "last" }]);
		assert.deepEqual(await getData(next, "test/two", context), []);
	} finally { await next.close(context); }
});
