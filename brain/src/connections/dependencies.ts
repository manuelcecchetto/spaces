// Local references only. No polling, executing modules, consulting replicas or saving an inventory.
// The addition gets counts, never private rule metadata, remote titles or a control token.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "./client.ts";
import type { Command } from "./protocol.ts";
import { placement } from "./placement.ts";

export const pinsKey = "window.ui/source-pins";
type Pin = { id: string; anchor: string; kind: string; name: string; within?: string; item?: string; room?: string; space?: string };
type Row = { kind: string; id: string; name: string; pin?: Pin };
function pins(value: unknown): Pin[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap(p => {
		if (!p || !["id","name","kind","anchor"].every(k => typeof p[k] === "string" && p[k]) ||
			!["item","room","space","within"].every(k => p[k] == null || typeof p[k] === "string")) return [];
		const { id, name, kind, anchor, within, item, room, space } = p;
		return [{ id, name, kind, anchor, within, item, room, space }];
	});
}

function installed(root: string, anchor: string): Row[] {
	const rows: Row[] = [];
	for (const id of readdirSync(join(root, "spaces"))) {
		if (!/^linked-[a-f0-9]{24}$/.test(id)) continue;
		const code = readFileSync(join(root, "spaces", id, "main.js"), "utf8").replaceAll("\r\n","\n");
		const space = /const space = "([a-f0-9-]{36})";/.exec(code)?.[1];
		if (!space || placement(anchor, space, "Local").id !== id) continue;
		let name = id;
		try {
			const label = JSON.parse(/^export const name = (.+);$/m.exec(code)?.[1] ?? "");
			if (typeof label === "string") name = label;
		} catch { /* A customized wrapper is still worth checking. */ }
		rows.push({ kind: "placement", id, name });
	}
	return rows;
}

// Resolve a name only inside this home. Do not send search terms to every source to find one.
export function matchAnchor(client: Client, value: unknown) {
	if (typeof value !== "string" || !value.trim()) throw Error("Name the connection");
	const sources = [...client.state.links, ...(client.sources?.directory() ?? [])];
	const exact = sources.filter(s => s.name.toLowerCase() === value.trim().toLowerCase());
	if (exact.length !== 1 || !exact[0].anchor)
		throw Error("No unique local connection by that name. Check Connections and choose the exact anchor.");
	return exact[0].anchor;
}

export function dependencies(client: Client, root: string, value: unknown, anchor: unknown, local: boolean) {
	if (typeof anchor !== "string" || !/^[a-f0-9-]{36}$/.test(anchor)) throw Error("Choose a connection");
	const link = client.state.links.find(l => l.anchor === anchor);
	const direct = client.sources?.directory().find(l => l.anchor === anchor);
	const rows: Row[] = pins(value).filter(p => p.anchor === anchor)
		.map(pin => ({ kind: "pin", id: pin.id, name: pin.name, pin }));
	rows.push(...installed(root, anchor));
	for (const [id, layout] of Object.entries(link?.layouts ?? {}))
		rows.push({ kind: "layout", id, name: layout });
	if (link?.workflow) rows.push({ kind: "workflow", id: link.room, name: "Local workflow" });
	if (link?.offer?.left && link.offer.until > Date.now()) rows.push({ kind: "jobs", id: link.room, name: "Automatic task pickup" });
	if (link?.copying) rows.push({ kind: "copy", id: link.room, name: "Recovery copy" });
	for (const rule of client.personal.references(client, anchor))
		rows.push({ kind: rule.enabled ? "rule" : "paused", id: rule.id, name: rule.list });
	const status = link ? (!link.key ? "host" : link.paused ? "disconnected" : "connected") : direct ? "connected" : "removed";
	const chat = direct ? direct.model : !!link && !link.paused;
	const spaces = [...new Set(rows.flatMap(r => {
		const id = r.kind === "placement" ? r.id : r.pin?.within?.replace(/^@/,"");
		return id && /^[a-z0-9-]{1,63}$/.test(id) ? [id] : [];
	}))];
	const summary = { anchor, status, chat, spaces, counts: Object.fromEntries([...new Set(rows.map(r => r.kind))]
		.map(kind => [kind, rows.filter(r => r.kind === kind).length])) };
	if (!local) return summary;
	const version = createHash("sha256").update(JSON.stringify([summary,rows])).digest("hex");
	return { ...summary, version, rows, room: link?.room, name: direct?.name ?? link?.name };
}

// Only a presentation preference can move. Both layouts persist together in the local registry.
// Never overwrite another preference, rebind an installed module or inherit write authority.
export async function moveLayout(client: Client, c: Command) {
	const origin = client.state.links.find(l => l.anchor === c.anchor);
	if (!origin?.key || typeof c.id !== "string" || typeof c.layout !== "string" ||
		!["compact","reading","grouped"].includes(c.layout) || c.target === c.anchor) throw Error("Choose a local layout");
	const { link, space } = await client.place({anchor:c.target, room:c.room, space:c.space, name:"Layout"});
	if (!client.state.links.includes(origin) || origin.layouts?.[c.id] !== c.layout || link.layouts?.[space])
		throw Error("Layout changed");
	const prior = link.layouts;
	link.layouts = { ...prior, [space]: c.layout };
	delete origin.layouts[c.id];
	try { client.save(); }
	catch (e) {
		link.layouts = prior;
		origin.layouts[c.id] = c.layout;
		throw e;
	}
	return true;
}

// Send only the NEW coordinates to the chosen source. The old item ID can itself be private.
export async function redirect(client: Client, value: unknown, c: Command) {
	const current = (v: unknown) => {
		const hits = pins(v).filter(p => p.id === c.id);
		if (hits.length !== 1 || hits[0].anchor !== c.anchor) throw Error("Pin changed");
		return hits[0];
	};
	const old = current(value);
	if (old.kind !== c.kind || old.item !== (c.previousItem ?? undefined) || old.space !== (c.previousSpace ?? undefined))
		throw Error("Review this pin again");
	if (typeof c.target !== "string" || c.target === old.anchor) throw Error("Choose another connection");
	const set: Record<string,string | null> = { anchor: c.target };
	let valid: () => void;
	if (old.kind === "shared") {
		const target = { room: c.room, anchor: c.target, space: c.space, name: old.name };
		const pin = client.pin(target);
		await client.place(target);
		valid = pin.valid;
		set.room = pin.link.room;
		set.space = String(c.space);
	} else {
		const sources = client.sources!;
		valid = () => {
			if (!sources.directory().some(l => l.anchor === c.target && l.kind === old.kind)) throw Error("Connection changed");
		};
		valid();
		const result = await sources.act({ op: "browse", anchor: c.target }) as { items: { id: string; kind: string }[] };
		if (old.item) {
			const hit = result.items.find(i => i.id === c.item);
			if (!hit || !old.item.startsWith(({ chat: "c:", space: "s:", agent: "a:" } as Record<string,string>)[hit.kind])) throw Error("Choose a matching item");
			set.item = hit.id;
		} else if (c.item != null || (old.kind === "space" && (result.items.length !== 1 || result.items[0].kind !== "space")))
			throw Error("Choose a matching source");
	}
	return { edit: { id: old.id, set }, guard: (now: unknown) => {
		valid();
		if (JSON.stringify(current(now)) !== JSON.stringify(old)) throw Error("Pin changed");
	} };
}
