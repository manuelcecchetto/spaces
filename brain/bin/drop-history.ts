// Drops the history the app's data piled up before 0.1.15, when every write of a value was kept as a change on top
// of the first copy. With the app quit:
//   node --max-old-space-size=8192 brain/bin/drop-history.ts <home>/brain.sqlite
// Each value, the list of keys and the list of conversations is read the way the brain reads it and stored again as
// one full copy; what was read is compared with what is stored before anything is committed. Then the file is
// compacted. Make a copy of the file first: this rewrites it.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const path = process.argv[2];
if (path === undefined) throw new Error("usage: drop-history.ts <brain.sqlite>");
const KINDS = ['"app.value"', '"app.keys"', '"app.chats"'];
const size = () => `${(statSync(path).size / 1e6).toFixed(0)} MB`;
const before = size();

type Loaded = { version: number; value: unknown };
type Store = { db: unknown; materializeDocument(db: unknown, id: number, at: "current"): Promise<Loaded | undefined> };
const load = async (ids: number[]): Promise<Map<number, Loaded>> => {
	const opened = await openNodeSqliteStorage(path);
	const store = opened as unknown as Store;
	const found = new Map<number, Loaded>();
	try {
		for (const id of ids) {
			const doc = await store.materializeDocument(store.db, id, "current");
			if (doc !== undefined) found.set(id, { version: doc.version, value: doc.value });
		}
	} finally {
		await opened.close(BACKGROUND_CONTEXT);
	}
	return found;
};

const list = (db: DatabaseSync): number[] =>
	(
		db
			.prepare(
				`SELECT d.id AS id FROM documents d WHERE d.scope_kind = 'session' AND d.retired_at IS NULL AND d.kind IN (${KINDS.map(() => "?").join(",")})
				AND (SELECT count(*) FROM document_revisions r WHERE r.document_id = d.id) > 1 ORDER BY d.id`,
			)
			.all(...KINDS) as { id: number }[]
	).map((row) => row.id);

let db = new DatabaseSync(path);
const ids = list(db);
db.close();
const values = await load(ids);
db = new DatabaseSync(path);
const last = db.prepare("SELECT max(seq) AS seq FROM document_revisions WHERE document_id = ?");
const clear = db.prepare("DELETE FROM document_revisions WHERE document_id = ?");
const put = db.prepare("INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, 'base', ?, ?)");
db.exec("BEGIN IMMEDIATE");
for (const [id, doc] of values) {
	const { seq } = last.get(id) as { seq: number };
	clear.run(id);
	put.run(id, seq, doc.version, JSON.stringify(doc.value));
}
db.exec("COMMIT");
db.close();
// Read again through the storage itself: every value must be what it was.
const after = await load(ids);
for (const [id, doc] of values) assert.deepEqual(after.get(id), doc, `document ${id} changed`);
db = new DatabaseSync(path);
assert.deepEqual(list(db), []);
db.exec("VACUUM");
const check = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
db.close();
assert.equal(check.integrity_check, "ok");
console.log(`${values.size} documents now hold one copy each; the file went from ${before} to ${size()}`);
