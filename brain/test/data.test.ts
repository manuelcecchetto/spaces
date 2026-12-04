// What keeps the store from growing with every write (`data.ts`): a key holds its newest value and no history, and a
// write that changes nothing is not stored. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { aboutData, addData, deleteData, describeKeys, editData, getData, listKeys, setData } from "../src/data.ts";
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
	// it is the same in 1.5.2 and 1.7.0. Only the Claude Code provider is patched here (`postinstall`).
	const patches = readdirSync(new URL("../patches/", import.meta.url));
	assert.deepEqual(patches.filter((file) => !file.startsWith("@earendil-works+pi-claude-code+")), []);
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
