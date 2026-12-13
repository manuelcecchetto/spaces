// A projection, not a filesystem or a remote view. Select local originals first. In particular,
// never follow another connection, enumerate its private collections, or serialize raw chat entries.
import type { ChatStore } from "../chats.ts";
import type { Run } from "../runs.ts";
import type { Json } from "../rpc.ts";
import { at, pageOf } from "../data-page.ts";
import { cut } from "../chat.ts";
import { words } from "./protocol.ts";
import type { Projection } from "./sources.ts";

type Item = { id: string; kind: "chat" | "space" | "agent"; title: string; space?: string };
type Block = { edit?: string; entry?: number; title: string; text: string };
type Home = {
	spaces: () => string[];
	title: (space: string) => string;
	tools?: (space: string) => string[];
	notes?: (space: string) => string;
	keys: () => Promise<string[]>;
	get: (key: string) => Promise<Json>;
	conversations: () => { id: number; title: string }[];
	runs: () => Run[];
	history: Pick<ChatStore, "entries" | "search">;
};
// These namespaces represent other people, credentials or application plumbing, not original spaces.
const reserved = /^(?:window|shared|shares|sources|connections|explore|secrets|linked-[a-f0-9]{24})$/;
const sensitive =
	/(?:password|passwd|secret|cookie|credential|authorization|access[-_]?key|api[-_]?key|private[-_]?key|token|invitation|invite|webhook|session[-_]?id)/i;
export const privateText =
	/(?:spaces-[\w-]+:|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\/s\/[\w-]+#|\b(?:github_pat_|xox[abpr]-|AKIA)[\w.-]{10,}|-----BEGIN [^\n]*PRIVATE KEY|\bbearer\s+\S+|\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_\w{16,})|(?:password|token|secret|api[-_]?key|authorization)\s*['"]?\s*[:=]|https?:\/\/[^\s/]*:[^\s/]*@)/i;
const safeTitle = (s: string) => (privateText.test(s) ? "Withheld" : cut(s.toWellFormed(), 150));
export function originalKey(key: string) {
	return (
		/^[a-z0-9][a-z0-9-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+$/.test(key) &&
		key.length <= 240 &&
		!sensitive.test(key) &&
		!key.includes("/commands/") &&
		!privateText.test(key)
	);
}
export function clean(value: Json) {
	return JSON.parse(
		JSON.stringify(value, (k, v) => (sensitive.test(k) ? undefined : typeof v === "string" && privateText.test(v) ? "[withheld]" : v)),
	) as Json;
}
function render(value: Json) {
	if (typeof value === "string") return value;
	return JSON.stringify(value, (key, v) => (sensitive.test(key) ? undefined : v), 2);
}
type Entry = {
	id: number;
	kind: string;
	data?: { text?: string };
	model?: { role: string; content?: { type: string; text?: string }[]; stopReason?: string }[];
};
function message(e: Entry): Block | undefined {
	const m = e.model?.[0];
	if (e.kind === "app.said" && typeof e.data?.text === "string") return { title: "Person", text: e.data.text };
	if (e.kind !== "pi.assistant" || m?.role !== "assistant" || !Array.isArray(m.content) || m.content.some((p) => p.type === "toolCall"))
		return;
	const text = m.content
		.filter((p) => p.type === "text")
		.map((p) => p.text)
		.join("\n");
	if (text) return { title: "Answer", text };
}
export function catalogue(home: Home): Projection {
	const originals = () => home.spaces().filter((s) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(s) && !reserved.test(s));
	const spaces = () => originals().map((id) => ({ id, title: safeTitle(home.title(id)) }));
	return {
		spaces,
		async fetch(scope, c) {
			const ids = originals().filter((s) => !scope.space || s === scope.space);
			if (scope.space && !ids.length) throw Error("Original no longer present");
			const items: Item[] = ids.map((space) => ({ id: "s:" + space, kind: "space", title: safeTitle(home.title(space)), space }));
			const options = (c.options ?? {}) as Record<string, unknown>;
			const notes = new Map(ids.map((id) => [id, home.notes?.(id) ?? ""]).filter(([, v]) => v && !privateText.test(v)) as [string, string][]);
			if (c.op === "keys" || c.op === "get") {
				const owned = (await home.keys()).filter((k) => ids.includes(k.split("/")[0]));
				const keys = owned.filter(originalKey);
				const partial = keys.length !== owned.length;
				for (const id of notes.keys()) keys.push(id + "/.notes");
				if (c.op === "keys") {
					const tools = Object.fromEntries(ids.slice(0, 1000).map((id) => [id, home.tools?.(id) ?? []]));
					return {
						keys: keys.slice(0, 5000),
						items: items.slice(0, 1000),
						tools,
						more: partial || keys.length > 5000 || items.length > 1000,
					};
				}
				if (typeof c.id !== "string" || !keys.includes(c.id)) throw Error("Not available");
				const path = typeof options.path === "string" ? words(options.path, 240) : undefined;
				const raw = c.id.endsWith("/.notes") ? notes.get(c.id.split("/")[0])! : await home.get(c.id),
					safe = clean(raw),
					v = at(safe, path).value;
				if (v === undefined) throw Error("No such field");
				const offset = typeof options.offset === "number" && Number.isSafeInteger(options.offset) ? options.offset : undefined;
				const limit = typeof options.limit === "number" && Number.isSafeInteger(options.limit) ? Math.max(1, options.limit) : undefined;
				return { text: pageOf(c.id, v, { path, offset, limit }), more: JSON.stringify(raw) !== JSON.stringify(safe) };
			}
			const runs =
				scope.kind === "brain" ? home.runs().filter((r) => r.status === "done" && r.text && !r.model?.startsWith("spaces-borrowed/")) : [];
			for (const r of runs) items.push({ id: "a:" + r.chat, kind: "agent", title: safeTitle(r.name || "Agent result " + r.chat) });
			const chats = scope.kind === "brain" ? home.conversations() : [];
			for (const chat of chats) items.push({ id: "c:" + chat.id, kind: "chat", title: safeTitle(chat.title || "Conversation") });
			if (c.op === "browse") return { items: items.slice(0, 1000), more: items.length > 1000 };
			const selected = items.find((i) => i.id === c.id);
			const search = c.op === "search";
			if (!search && (c.op !== "read" || !selected)) throw Error("Not in this source");
			const query = search ? words(c.query, 160) : "";
			const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
			const matches = (s: string) => terms.every((t) => s.toLowerCase().includes(t));
			const hits: { item: Item; block: Block }[] = [];
			let more = false,
				remaining = search ? 36000 : 100000;
			const full = () => hits.length >= (search ? 32 : 200) || remaining <= 0;
			function add(item: Item, title: string, raw: string, entry?: number, edit?: string) {
				if (!raw) return;
				if (full() || privateText.test(raw)) {
					more = true;
					return;
				}
				let text = raw.toWellFormed();
				if (search) {
					if (!matches(item.title + " " + title + " " + text)) return;
					const at = text.toLowerCase().indexOf(terms[0]!);
					if (at > 240) text = "…" + text.slice(at - 200).toWellFormed();
				}
				const short = cut(text, Math.min(search ? 1200 : 16000, remaining));
				if (short.length < text.length) more = true;
				remaining -= short.length;
				hits.push({
					item,
					block: {
						title: cut(title, 160),
						text: short,
						entry,
						...(edit && !search && short === raw && raw.length <= 3000 && !/[\r\n]/.test(raw) ? { edit } : {}),
					},
				});
			}
			// Index hits are candidates only. Re-open the exact entry and apply the same allow-list as read.
			const byId = new Map(items.map((item) => [item.id, item]));
			if (search && chats.length) {
				const results = (await home.history.search(query, { kinds: ["said", "text"], limit: 12, passages: 2 })) as {
					chat: number;
					partial?: boolean;
					passages: { entry: number }[];
				}[];
				if (results.length >= 12) more = true;
				for (const row of results) {
					const item = byId.get("c:" + row.chat);
					if (!item) continue;
					if (row.partial) more = true;
					for (const p of row.passages) {
						const page = (await home.history.entries(row.chat, { around: p.entry, order: "descending", limit: 1 })) as { items: Entry[] };
						const e = page.items.find((e) => e.id === p.entry);
						const block = e && message(e);
						if (block) add(item, block.title, block.text, e?.id);
					}
				}
			} else if (selected?.kind === "chat") {
				const page = (await home.history.entries(Number(selected.id.slice(2)), {
					order: "descending",
					...(typeof options.entry === "number" && Number.isSafeInteger(options.entry)
						? { around: options.entry, limit: Math.min(30, Math.max(1, Number(options.around) || 6)) }
						: { limit: 160 }),
				})) as {
					items: Entry[];
					next: Json;
				};
				if (page.next !== null) more = true;
				for (const e of page.items) {
					const block = message(e);
					if (block) add(selected, block.title, block.text, e.id);
				}
				if (!options.entry) hits.reverse();
			}
			for (const r of runs) {
				const item = byId.get("a:" + r.chat)!;
				if (search || item === selected) add(item, "Result", r.text!);
			}
			if (search || selected?.kind === "space") {
				for (const [id, note] of notes) {
					const item = byId.get("s:" + id)!;
					if (search || item === selected) add(item, "Notes", note);
				}
				let budget = 12000000,
					keys = 0;
				for (const key of await home.keys()) {
					const owner = key.split("/")[0];
					const item = byId.get("s:" + owner);
					if (!item || (!search && selected !== item)) continue;
					const title = key.slice(owner!.length + 1);
					if (!originalKey(key)) {
						more = true;
						continue;
					}
					if (full() || budget <= 0 || ++keys > 400) {
						more = true;
						break;
					}
					const raw = await home.get(key);
					const value = clean(raw);
					if (JSON.stringify(value) !== JSON.stringify(raw)) more = true;
					for (const v of Array.isArray(value) ? value : [value]) {
						if (full() || budget <= 0) {
							more = true;
							break;
						}
						if (v === null) continue;
						const text = render(v);
						budget -= text.length;
						add(item, title, text, undefined, typeof value === "string" ? key : undefined);
					}
				}
			}
			if (search) {
				const seen = new Set(hits.map((h) => h.item.id));
				for (const item of items) if (!seen.has(item.id) && matches(item.title)) add(item, "Title", item.title);
				return { hits, more };
			}
			return { item: selected, blocks: hits.map((h) => h.block), more };
		},
	};
}
