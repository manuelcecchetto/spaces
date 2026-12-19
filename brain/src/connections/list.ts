// The guest declares fields, never who is acting. Selection stays in the window.
// Sign the verbs against the same snapshot as ordinary clicks, in a separate domain.
import { createHmac } from "node:crypto";
import type { Records } from "./portable.ts";

export function listActions(spec: Record<string, unknown>, data: Records, binding: string, prefix: string) {
	const { key, title = "title", flag, label } = spec;
	if (typeof key !== "string" || !Object.hasOwn(data.values, key)) throw Error("Choose a shared key");
	const rows = data.values[key];
	const fields = [title, flag];
	if (!Array.isArray(rows) || rows.length > 500 || typeof title !== "string" || typeof flag !== "string" || title === flag ||
		fields.some(k => typeof k !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(k) ||
			["id", "prototype", "constructor"].includes(k)) ||
		typeof label !== "string" || !label.trim() || label.length > 24)
		throw Error("Choose a shared list and its title and flag fields");
	const seen = new Set<string>();
	const items = rows.map(row => {
		if (typeof row?.id !== "string" || !row.id || seen.has(row.id) ||
			typeof row[title] !== "string" || !row[title].trim() ||
			(row[flag] != null && typeof row[flag] !== "boolean"))
			throw Error("Use unique IDs, titles and boolean flag");
		seen.add(row.id);
		return { id: row.id, title: row[title], flag: !!row[flag] };
	});
	const token = (verb: string) => prefix + "." + createHmac("sha256", binding)
		.update(JSON.stringify(["list", prefix, key, title, flag, label, verb])).digest("hex");
	const actions = { set: token("set"), clear: token("clear") };
	const apply = (action: string, ids: unknown) => {
		const verb = Object.entries(actions).find(([, v]) => v === action)?.[0];
		if (!verb || !Array.isArray(ids) || !ids.length || ids.length > rows.length ||
			new Set(ids).size !== ids.length || !ids.every(id => seen.has(id))) throw Error("Choose current list items");
		const selection = new Set(ids);
		const next = rows.map((row, i) => {
			if (!selection.has(row.id)) return row;
			if (items[i].flag === (verb === "set")) throw Error("Selection changed");
			return { ...row, [flag]: verb === "set" };
		});
		return { revision: data.revision, values: { ...data.values, [key]: next } };
	};
	return { list: { items, label, actions }, apply };
}
