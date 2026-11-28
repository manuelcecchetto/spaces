// What keeps one bad moment from taking every conversation (`recover.ts`): a live document with a delta that cannot
// apply, as a second brain on the same home once left, is set aside before the storage opens; and a second brain is
// found by its socket. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { anotherBrain, repairLiveDocuments } from "../src/recover.ts";

const thinking = (text: string) => ({ role: "assistant", content: [{ type: "thinking", thinking: text }] });

/** A storage made by Pi Durable itself, with two live documents written as runs write them. */
async function storage(bad: boolean): Promise<{ dir: string; path: string }> {
	const dir = mkdtempSync(join(tmpdir(), "recover-"));
	const path = join(dir, "brain.sqlite");
	const made = await openNodeSqliteStorage(path);
	await made.close(BACKGROUND_CONTEXT);
	const db = new DatabaseSync(path);
	const doc = db.prepare(
		"INSERT INTO documents (id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record) VALUES (?, '\"pi.live\"', 0, '\"\"', 'conversation', ?, 1, NULL, ?)",
	);
	const rev = db.prepare("INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, ?, 3, ?)");
	const ops = (value: unknown) => JSON.stringify(value);
	// The reply that broke: attempt 1 streams, the host stops, the new brain resets the reply for a retry, and the old
	// brain, still running, saves one more piece of its stream into the reply that is gone.
	doc.run(10, 1, JSON.stringify({ id: 10, kind: "pi.live", scope: { kind: "conversation", conversationId: 1 } }));
	rev.run(10, 1, "base", ops({ run: { taskId: 5 } }));
	rev.run(10, 2, "delta", ops([["s", ["generation"], { attempt: 1 }]]));
	rev.run(10, 3, "delta", ops([["s", ["generation", "message"], thinking("")]]));
	rev.run(10, 4, "delta", ops([["a", ["generation", "message", "content", 0, "thinking"], "first "]]));
	rev.run(10, 5, "delta", ops([["s", ["generation"], { attempt: 1, retry: { error: "The host stopped" } }]]));
	if (bad) rev.run(10, 6, "delta", ops([["a", ["generation", "message", "content", 0, "thinking"], "late"]]));
	rev.run(10, 7, "delta", ops([["s", ["generation"], { attempt: 2 }]]));
	rev.run(10, 8, "delta", ops([["s", ["generation", "message"], thinking("")]]));
	rev.run(10, 9, "delta", ops([["a", ["generation", "message", "content", 0, "thinking"], "again"]]));
	// Another conversation's reply, whole.
	doc.run(20, 2, JSON.stringify({ id: 20, kind: "pi.live", scope: { kind: "conversation", conversationId: 2 } }));
	rev.run(20, 10, "base", ops({}));
	rev.run(20, 11, "delta", ops([["s", ["generation"], { attempt: 1, message: thinking("") }]]));
	rev.run(20, 12, "delta", ops([["a", ["generation", "message", "content", 0, "thinking"], "fine"]]));
	db.close();
	return { dir, path };
}

/** Loads a document the way Pi Durable does when a conversation opens. */
async function load(path: string, id: number): Promise<unknown> {
	const opened = await openNodeSqliteStorage(path);
	try {
		const store = opened as unknown as { db: unknown; materializeDocument(db: unknown, id: number, at: "current"): Promise<{ value: unknown }> };
		return (await store.materializeDocument(store.db, id, "current")).value;
	} finally {
		await opened.close(BACKGROUND_CONTEXT);
	}
}

const revisions = (path: string) => {
	const db = new DatabaseSync(path);
	const rows = db.prepare("SELECT document_id AS document, seq FROM document_revisions ORDER BY document_id, seq").all();
	db.close();
	return rows.map((row) => `${row.document}@${row.seq}`);
};

test("a delta that cannot apply fails the storage's load: the failure this repairs", async () => {
	const { dir, path } = await storage(true);
	await assert.rejects(load(path, 10), { name: "PathError" });
	rmSync(dir, { recursive: true, force: true });
});

test("the delta that cannot apply is set aside and kept, and the document loads again", async () => {
	const { dir, path } = await storage(true);
	const recovered = join(dir, "recovered");
	const aside = repairLiveDocuments(path, recovered, 1000);
	assert.deepEqual(
		aside.map((row) => [row.document, row.seq]),
		[[10, 6]],
	);
	assert.match(aside[0].error, /PathError/);
	const kept = JSON.parse(readFileSync(join(recovered, "live-1000.json"), "utf8"));
	assert.equal(kept[0].content, JSON.stringify([["a", ["generation", "message", "content", 0, "thinking"], "late"]]));
	assert.deepEqual(await load(path, 10), { run: { taskId: 5 }, generation: { attempt: 2, message: thinking("again") } });
	assert.deepEqual(await load(path, 20), { generation: { attempt: 1, message: thinking("fine") } });
	// Nothing else was taken out, and a second pass finds nothing.
	assert.deepEqual(revisions(path), ["10@1", "10@2", "10@3", "10@4", "10@5", "10@7", "10@8", "10@9", "20@10", "20@11", "20@12"]);
	assert.deepEqual(repairLiveDocuments(path, recovered, 2000), []);
	assert.deepEqual(readdirSync(recovered), ["live-1000.json"]);
	rmSync(dir, { recursive: true, force: true });
});

test("a storage whose documents all load is left as it is", async () => {
	const { dir, path } = await storage(false);
	const before = revisions(path);
	assert.deepEqual(repairLiveDocuments(path, join(dir, "recovered")), []);
	assert.deepEqual(revisions(path), before);
	assert.equal(existsSync(join(dir, "recovered")), false);
	rmSync(dir, { recursive: true, force: true });
});

test("a storage of a schema it does not know, or none yet, is not touched", async () => {
	const { dir, path } = await storage(true);
	const db = new DatabaseSync(path);
	db.exec("UPDATE durable_schema SET version = 99");
	db.close();
	const before = revisions(path);
	assert.deepEqual(repairLiveDocuments(path, join(dir, "recovered")), []);
	assert.deepEqual(revisions(path), before);
	assert.deepEqual(repairLiveDocuments(join(dir, "none.sqlite"), join(dir, "recovered")), []);
	rmSync(dir, { recursive: true, force: true });
});

test("another brain is the one answering on the socket, not a socket file left behind", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brain-sock-"));
	const socket = join(dir, "brain.sock");
	assert.equal(await anotherBrain(socket), false);
	const server = createServer(() => {});
	await new Promise<void>((resolve) => server.listen(socket, resolve));
	assert.equal(await anotherBrain(socket), true);
	await new Promise<void>((resolve) => server.close(() => resolve()));
	writeFileSync(join(dir, "stale.sock"), "");
	assert.equal(await anotherBrain(join(dir, "stale.sock")), false);
	rmSync(dir, { recursive: true, force: true });
});
