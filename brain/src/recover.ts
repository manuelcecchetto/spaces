// What keeps one bad moment from taking every conversation with it.
//
// The storage is a single SQLite file that only one brain may write. A second brain on the same home (a second copy
// of the app started on it) once kept streaming a reply into a document the first had already reset: the delta it
// saved could no longer apply, every load of that document failed, and Pi Durable ends the whole Harness on a
// storage error. Each start then failed the same way, and every conversation and updater with it. Evidence:
// 2026-11-19, `Spaces --version` run by the agent started a second app and brain on the person's home.
//
// So before the storage opens: no second brain on a home (`anotherBrain`), and the live documents, which runs write
// while they stream, are replayed as the storage loads them; a delta that does not apply is set aside in
// `recovered/` and taken out (`repairLiveDocuments`). Only `pi.live` documents: they hold a run's state while it
// streams, and are the ones written in many small steps. Losing a bad delta there loses part of a reply in progress,
// never a conversation's history, which is in its entries.

import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { applyImmutable } from "@earendil-works/chord/delta";

/** Whether another brain answers on the home's socket. A socket file nobody listens on is not one. */
export function anotherBrain(socket: string): Promise<boolean> {
	return new Promise((resolve) => {
		const probe = connect(socket);
		const done = (alive: boolean) => {
			probe.destroy();
			resolve(alive);
		};
		probe.once("connect", () => done(true));
		probe.once("error", () => done(false));
		probe.setTimeout(1000, () => done(false));
	});
}

/** A delta row taken out of a live document, as it was stored, and why it could not apply. */
export type SetAside = { document: number; seq: number; kind: string; version: number; content: string; error: string };

/** The storage schema versions this repair knows the tables of. Another version is left alone. */
const KNOWN_SCHEMA = new Set([2]);

/**
 * Replays every live `pi.live` document from its last base, as the storage does when it loads one, and takes out the
 * deltas that do not apply, keeping each in `<recovered>/live-<time>.json`. Returns what it set aside. Does nothing
 * on a storage that does not exist yet or whose schema it does not know.
 */
export function repairLiveDocuments(storage: string, recovered: string, now = Date.now()): SetAside[] {
	let db: DatabaseSync;
	try {
		db = new DatabaseSync(storage, { open: true });
	} catch {
		return [];
	}
	try {
		const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('durable_schema', 'documents', 'document_revisions')").all();
		if (tables.length < 3) return [];
		const schema = db.prepare("SELECT version FROM durable_schema").get() as { version: number } | undefined;
		if (schema === undefined || !KNOWN_SCHEMA.has(schema.version)) return [];
		const rows = db
			.prepare(
				`SELECT r.document_id AS document, r.seq AS seq, r.kind AS kind, r.version AS version, r.content AS content
				 FROM document_revisions r JOIN documents d ON d.id = r.document_id
				 WHERE d.kind = '"pi.live"' AND d.retired_at IS NULL
				   AND r.seq >= (SELECT MAX(b.seq) FROM document_revisions b WHERE b.document_id = r.document_id AND b.kind = 'base')
				 ORDER BY r.document_id, r.seq`,
			)
			.all() as { document: number; seq: number; kind: string; version: number; content: string }[];
		const bad: SetAside[] = [];
		let value: unknown;
		let current = -1;
		let version = -1;
		for (const row of rows) {
			if (row.document !== current) {
				current = row.document;
				value = undefined;
			}
			if (row.kind === "base") {
				value = JSON.parse(row.content);
				version = row.version;
				continue;
			}
			// A delta of another version than its base is the storage's own error to report, not one to repair.
			if (value === undefined || row.version !== version) continue;
			try {
				value = applyImmutable(value, JSON.parse(row.content));
			} catch (error) {
				// The value stays as it was: the next delta applies to what the storage will load once this one is out.
				bad.push({ ...row, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
			}
		}
		if (bad.length === 0) return [];
		mkdirSync(recovered, { recursive: true });
		writeFileSync(join(recovered, `live-${now}.json`), `${JSON.stringify(bad, null, 1)}\n`);
		const remove = db.prepare("DELETE FROM document_revisions WHERE document_id = ? AND seq = ? AND kind = 'delta'");
		db.exec("BEGIN IMMEDIATE");
		try {
			for (const row of bad) remove.run(row.document, row.seq);
			db.exec("COMMIT");
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
		return bad;
	} finally {
		db.close();
	}
}
