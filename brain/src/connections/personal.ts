// A recipient-only projection. No command, guest handler or model is run on a match.
// One rule per (local connection, published space, key); one private row per source id.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Client } from "./client.ts";
import type { Connection } from "./session.ts";
import { words, type Command, type Snapshot } from "./protocol.ts";

type Options = { list: string; when: "mine" | "dated" | "all"; deadline: boolean };
type Source = { room: string; anchor: string; space: string; key: string };
type Item = { id: string; title: string; deadline?: string; done: boolean };
type Rule = Source & Options & {
	id: string; version: number; enabled: boolean; member: string; revision: number; items: Item[];
};
type Book = { rules: Rule[]; proposal?: Options };
const storage = "personal-lists";
function options(c: Command): Options {
	const { when, deadline } = c;
	if ((when !== "mine" && when !== "dated" && when !== "all") || typeof deadline !== "boolean")
		throw Error("Choose a condition and fields");
	return { when, deadline, list: words(c.list, 48) };
}
function project(s: Snapshot, rule: Rule): Item[] {
	const m = s.room.members.find(x => x.id === rule.member);
	if (!m || m.id !== s.me || m.revoked || m.limited || (m.until && m.until <= s.now))
		throw Error("Access ended");
	if (s.room.revision < rule.revision) throw Error("Older source revision");
	const rows = s.room.spaces?.find(p => p.id === rule.space)?.data?.values[rule.key];
	if (!Array.isArray(rows) || rows.length > 500) throw Error("Choose a list of up to 500 records");
	const done = new Set(rule.items.filter(x => x.done).map(x => x.id));
	const ids = new Set<string>(), items: Item[] = [];
	for (const row of rows) {
		const id = words(row?.id, 120);
		if (id !== row.id || ids.has(id)) throw Error("Each record needs a unique ID");
		ids.add(id);
		if (rule.when !== "all" && row.assignee !== s.me) continue;
		if (rule.when === "dated" && !row.deadline) continue;
		const item: Item = { id, title: words(row.title, 240), done: done.has(id) };
		if (rule.deadline && row.deadline != null && row.deadline !== "") item.deadline = words(row.deadline, 80);
		items.push(item);
	}
	return items;
}
export class PersonalLists {
	private secret = randomBytes(32);
	private expires = 0;
	private blocked = new Set<string>();
	changed = () => {};
	private read(client: Client): Book {
		return client.db?.saved<Book>(storage) ?? { rules: [] };
	}
	references(client: Client, anchor: string) {
		return this.read(client).rules.filter(r => r.anchor === anchor).map(({ id, list, enabled }) => ({ id, list, enabled }));
	}
	private write(client: Client, book: Book) {
		// One synchronous SQLite replacement includes the cursor AND its output.
		client.store().save(storage, book);
		this.changed();
	}
	// Called only for a newly settled authorized read, never from emit, cache or recovery.
	observe(client: Client, l: Connection, s: Snapshot) {
		if (!l.key) return;
		try {
			const book = this.read(client);
			let dirty = false;
			const ok: string[] = [];
			for (const r of book.rules) {
				if (!r.enabled || r.anchor !== l.anchor || r.room !== l.room || r.member !== l.id) continue;
				try {
					if (s.room.revision !== r.revision) {
						r.items = project(s, r);
						r.revision = s.room.revision;
						dirty = true;
					}
					ok.push(r.id);
				} catch {
					if (!this.blocked.has(r.id)) { this.blocked.add(r.id); this.changed(); }
				}
			}
			if (dirty) this.write(client, book);
			for (const id of ok) if (this.blocked.delete(id)) this.changed();
		} catch {
			// Keep the authorized view available; the next poll retries the unsaved revision.
			if (!this.blocked.has(l.anchor!)) { this.blocked.add(l.anchor!); this.changed(); }
			return;
		}
		if (this.blocked.delete(l.anchor!)) this.changed();
	}
	async command(client: Client, c: Command) {
		if (c.action === "preview" || c.action === "enable") {
			const { link, valid } = client.pin(c);
			if (!link.key || !link.anchor || typeof c.space !== "string" || typeof c.key !== "string")
				throw Error("Choose a connected list");
			const source = { room: link.room, anchor: link.anchor, space: c.space, key: c.key };
			const choice = options(c);
			const s = await client.refresh(link);
			valid();
			if (client.views.get(link.room) !== s) throw Error("Refresh the preview");
			const book = this.read(client);
			const existing = book.rules.find(r => r.anchor === source.anchor && r.space === source.space && r.key === source.key);
			const moving = c.from !== undefined;
			const old = moving ? book.rules.find(r => r.id === c.id && r.anchor === c.from) : existing;
			if (moving && (!old || existing || old.anchor === source.anchor)) throw Error("Choose an unused list on another connection");
			if (old ? old.id !== c.id || old.version !== c.version : c.id != null || book.rules.length >= 12)
				throw Error("Check existing rules first (limit 12)");
			const rule: Rule = { ...source, ...choice, member: s.me, enabled: true, id: old?.id ?? "",
				version: (old?.version ?? 0) + 1, revision: moving ? -1 : old?.revision ?? -1, items: moving ? [] : old?.items ?? [] };
			rule.items = project(s, rule);
			rule.revision = s.room.revision;
			if (c.action === "preview") this.secret = randomBytes(32);
			const token = createHmac("sha256", this.secret).update(JSON.stringify(moving ? [old, rule] : rule)).digest("hex");
			if (c.action === "preview") {
				this.expires = Date.now() + 120000;
				return { token, items: rule.items, revision: rule.revision };
			}
			if (Date.now() >= this.expires || c.token !== token || c.authorize !== true) throw Error("Changed since preview. Preview again.");
			if (old) Object.assign(old, rule);
			else { rule.id = randomUUID(); book.rules.push(rule); }
			delete book.proposal;
			this.secret = randomBytes(32);
			this.blocked.delete(rule.id);
			this.write(client, book);
			return rule.id;
		}
		const book = this.read(client);
		switch (c.action) {
			case "lists": return { ...book, blocked: [...this.blocked] };
			case "suggest": book.proposal = options(c); break;
			case "dismiss": delete book.proposal; break;
			case "done":
			case "pause":
			case "remove": {
				const rule = book.rules.find(r => r.id === c.id);
				if (!rule || rule.version !== c.version) throw Error("Rule changed");
				if (c.action === "done") {
					const item = rule.items.find(x => x.id === c.item);
					if (!item || typeof c.done !== "boolean" || rule.revision !== c.revision) throw Error("List changed");
					item.done = c.done;
				} else if (c.action === "pause") { rule.enabled = false; rule.version++; }
				else { book.rules.splice(book.rules.indexOf(rule), 1); this.blocked.delete(rule.id); }
				break;
			}
			default: throw Error("Unknown personal list action");
		}
		this.write(client, book);
		return true;
	}
}
