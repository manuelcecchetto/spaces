// The public room never contains these rows, their ids, revisions or their audit trail. Filtering a
// snapshot in an editor would still disclose them via recovery, models and old clients.
import { randomUUID } from "node:crypto";
import { limit, member, identifier, subset } from "./limits.ts";
import { words, type Command, type Snapshot } from "./protocol.ts";
import type { Workspace } from "./workspace.ts";

type Phase = "approved" | "cancelled" | "unconfirmed" | "complete";
type Reports = { writer: string; until: number; credits: number; entries: { at: number; text: string }[] };
type Item = { id: string; at: number; readers: string[] } & (
	| { kind: "entry"; text: string; reports?: Reports }
	| { kind: "progress"; events: { at: number; phase: Phase }[] }
);
function save(db: Workspace, room: string, value: Item) {
	db.db.prepare(`INSERT INTO audience(room,id,body) VALUES(?,?,?) ON CONFLICT(room,id)
		DO UPDATE SET body=excluded.body`).run(room, value.id, JSON.stringify(value));
	return value;
}
function one(db: Workspace, room: string, id: unknown) {
	const row = db.db.prepare("SELECT body FROM audience WHERE room=? AND id=?").get(room, identifier(id));
	return row && JSON.parse(String(row.body)) as Item;
}
// Only authority transitions can write progress. Never reconstruct the original readership from an approval.
export function progress(db: Workspace, s: Snapshot, id: string, phase: Phase, readers?: string[]) {
	const item: Item | undefined = readers
		? { id, kind: "progress", at: s.now, readers, events: [] }
		: one(db, s.room.id, id);
	if (item?.kind !== "progress") throw Error("Missing progress record");
	item.events.push({ at: s.now, phase });
	save(db, s.room.id, item);
}
export function record(db: Workspace, s: Snapshot, c: Command) {
	const owner = s.me === s.room.members[0].id;
	function view(item: Item | undefined) {
		if (!item || (!owner && !item.readers.includes(s.me))) throw Error("Record unavailable");
		const { readers, ...entry } = item;
		return owner ? item : entry;
	}
	if (c.action === "create" && owner) {
		const readers = subset(c.readers, id => member(s, id).id);
		const item: Item = { id: randomUUID(), at: s.now, kind: "entry", readers, text: words(c.text, 8000) };
		if (c.writer !== undefined || c.credits !== undefined || c.until !== undefined) {
			const writer = member(s, c.writer);
			if (writer.id === s.me || !readers.includes(writer.id)) throw Error("Choose a reader to report");
			item.reports = { writer: writer.id, until: limit(c.until, s.now + 1, writer.until),
				credits: limit(c.credits, 1, 16), entries: [] };
		}
		return save(db, s.room.id, item);
	}
	if (c.action === "list") {
		// Use a visible ID as cursor. No offset or count spanning other members' records.
		const after = c.after === undefined ? "" : view(one(db, s.room.id, c.after)).id;
		return db.db.prepare(`SELECT body FROM audience WHERE room=? AND rowid >
			COALESCE((SELECT rowid FROM audience WHERE room=? AND id=?),0)
			AND (? OR EXISTS(SELECT 1 FROM json_each(body,'$.readers') WHERE value=?))
			ORDER BY rowid LIMIT 20`).all(s.room.id, s.room.id, after, Number(owner), s.me)
			.map(row => view(JSON.parse(String(row.body))));
	}
	const item = one(db, s.room.id, c.record);
	if (c.action === "read") return view(item);
	// These are a writer's assertions, never host lifecycle events. Restricting readership also
	// withdraws that writer. A lost acknowledgement can be retried only with the same sequence and text.
	if (c.action === "report") {
		if (item?.kind !== "entry" || !item.readers.includes(s.me) || item.reports?.writer !== s.me || item.reports.until <= s.now)
			throw Error("Record unavailable");
		const { entries, credits } = item.reports;
		const sequence = limit(c.sequence, 1, credits), text = words(c.text, 400);
		if (text !== c.text) throw Error("Use exact report text");
		if (sequence === entries.length + 1) {
			entries.push({ at: s.now, text });
			save(db, s.room.id, item);
		} else if (entries[sequence - 1]?.text !== text) throw Error("Report changed or out of order");
		return { accepted: sequence, record: item.id, room: s.room.id, actor: s.me };
	}
	if (c.action !== "restrict" || !owner || !item) throw Error("Record unavailable");
	item.readers = subset(c.readers, identifier, item.readers);
	return save(db, s.room.id, item);
}
