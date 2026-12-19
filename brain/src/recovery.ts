// Local, inverse changes only. Never put recovery in app.value, topics or connection projections.
// Both documents checkpoint on every write: replay cost is independent of the number of changes.
import { createHash, randomUUID } from "node:crypto";
import { defineDoc, type Tx } from "@earendil-works/pi-durable";
import { originalKey, originalSpace, privateText, sensitive as reservedField } from "./personal-data.ts";
import type { Json } from "./rpc.ts";

type Row = Record<string, Json> & { id: string };
type Rule = { key: string; days: number; bytes: number; separate?: string[] };
type Entry = { uid: string; key: string; at: number; by: string; before: Row; after: Row | null; merged?: { row: Row; index: number } };
const Rules = defineDoc<{ rules: Rule[] }>({
	kind: "app.recovery.rules", version: 1, scope: "session", initial: () => ({ rules: [] }), checkpointWhen: () => true,
});
const Journal = defineDoc<{ entries: Entry[] }>({
	kind: "app.recovery", version: 1, scope: "session", initial: () => ({ entries: [] }), checkpointWhen: () => true,
});

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const privateName = /passphrase|sensitive/i;
export function eligible(key: string) {
	return originalSpace(key.split("/")[0]!) && originalKey(key) && !privateName.test(key);
}

function sensitive(row: Row) {
	const pending: Json[] = [row];
	while (pending.length) {
		const item = pending.pop();
		if (item && typeof item === "object") {
			for (const [name, value] of Object.entries(item)) {
				if (reservedField.test(name) || privateName.test(name) || privateText.test(name) || (typeof value === "string" && privateText.test(value))) return true;
				if (value && typeof value === "object") pending.push(value);
			}
		}
	}
	return false;
}

export function records(value: Json) {
	const map = new Map<string, Row>();
	if (value === null) return map;
	if (!Array.isArray(value)) return null;
	for (const row of value) {
		if (!row || typeof row !== "object" || Array.isArray(row) || typeof row.id !== "string" || !row.id || map.has(row.id)) return null;
		map.set(row.id, row as Row);
	}
	return map;
}

const changed = (a: Row, b: Row) =>
	[...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !equal(own(a, k), own(b, k)));
const own = (row: Row, k: string) => Object.hasOwn(row, k) ? row[k] : undefined;

function trim(entries: Entry[], rules: Rule[], now: number) {
	const remaining = new Map(rules.map(rule => [rule.key, rule.bytes]));
	let total = 1024 * 1024;
	const kept: Entry[] = [];
	for (const entry of entries) {
		if (kept.length >= 300) break;
		const rule = rules.find(r => r.key === entry.key);
		if (!rule || now - entry.at >= rule.days * 86400000) continue;
		const bytes = size(entry) + 1;
		const left = remaining.get(entry.key)!;
		if (bytes > left || bytes > total) continue;
		total -= bytes;
		remaining.set(entry.key, left - bytes);
		kept.push(entry);
	}
	return kept;
}

export async function remember(tx: Tx, key: string, previous: Json, next: Json, by: string, at: number) {
	if (!Array.isArray(previous) || !previous.length || !eligible(key) || by.startsWith("connection:")) return;
	const rules = copy((await tx.doc(Rules)).rules);
	const rule = rules.find(r => r.key === key);
	if (!rule) return;
	const old = records(copy(previous)), current = records(next);
	if (!old || !current) return;
	const additions: Entry[] = [];
	let budget = rule.bytes;
	for (const before of old.values()) {
		const after = current.get(before.id) ?? null;
		if (after && !changed(before, after).length) continue;
		const entry = { uid: randomUUID(), key, at, by, before, after };
		const bytes = size(entry) + 1;
		if (bytes > Math.min(16384, budget) || sensitive(before) || (after && sensitive(after))) continue;
		additions.push(entry);
		budget -= bytes;
		if (additions.length === 300) break;
	}
	if (!additions.length) return;
	const journal = await tx.doc(Journal);
	journal.entries = trim([...additions, ...copy(journal.entries)], rules, at);
}

export async function history(tx: Tx, params: Record<string, Json>, now: number) {
	const config = await tx.doc(Rules);
	let rules = copy(config.rules);
	const { action, key, days, bytes } = params;
	if (action === "enable" || action === "forget") {
		if (typeof key !== "string" || !eligible(key)) throw Error("Choose a personal list.");
		rules = rules.filter(r => r.key !== key);
		if (action === "enable") {
			if (rules.length >= 64 || typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 90 ||
				typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 1024 || bytes > 1048576)
				throw Error("Use 1–90 days and 1–1024 KiB, for up to 64 lists.");
			rules.push({ key, days, bytes });
		}
		config.rules = rules;
	}
	const journal = await tx.doc(Journal);
	const original = copy(journal.entries);
	const entries = trim(original, rules, now);
	if (original.length !== entries.length) journal.entries = entries;
	return { rules, entries };
}

export function results(entries: Entry[], query: string) {
	return entries.filter(e => JSON.stringify(e).toLowerCase().includes(query.toLowerCase())).map(e => ({
		uid: e.uid, key: e.key, at: e.at, by: e.by, deleted: !e.after, merged: !!e.merged,
		title: [e.before.title, e.before.name, e.before.text].find(v => typeof v === "string" && v.length) ?? e.before.id,
		fields: e.after ? changed(e.before, e.after) : Object.keys(e.before),
	}));
}

// The receipt binds the effect, not the list. A concurrent change outside the selected fields survives.
export function plan(entry: Entry, value: Json, field: Json | undefined) {
	const list = records(value);
	if (!list) throw Error("This is no longer a list with unique record IDs.");
	const { before, after } = entry;
	const row = list.get(before.id);
	if (!after && row) throw Error("That ID is already in use. The existing record was left alone.");
	if (after && !row) throw Error("This item was deleted. Restore the deletion first.");
	if (entry.merged) {
		if (!row || !after || sensitive(row) || list.has(entry.merged.row.id))
			throw Error("Cannot undo: check that the kept item exists and the other ID is free.");
		const changes = [];
		for (const name of changed(before, after)) {
			const from = own(row, name), to = own(before, name);
			// A later edit wins, even on a field that the merge changed.
			if (!equal(from, own(after, name))) continue;
			changes.push({ name, from: JSON.stringify(from) ?? "(absent)", to: JSON.stringify(to) ?? "(remove)" });
			if (to === undefined) delete row[name];
			else Object.defineProperty(row, name, { value: to, enumerable: true, configurable: true, writable: true });
		}
		const next = [...list.values()];
		next.splice(entry.merged.index, 0, entry.merged.row);
		changes.push({ name: "Restore separate record", from: "(merged)", to: JSON.stringify(entry.merged.row) });
		const effect = { uid: entry.uid, key: entry.key, id: before.id, append: false, undo: true, changes, conflict: false };
		return { preview: { ...effect, receipt: digest(effect) }, next };
	}
	let conflict = false;
	const changes = [];
	if (after && row) {
		const fields = changed(before, after).filter(k => field === undefined || k === field);
		if (!fields.length || sensitive(row)) throw Error("This field is unavailable.");
		for (const name of fields) {
			const from = own(row, name), to = own(before, name);
			if (equal(from, to)) continue;
			if (!equal(from, own(after, name))) conflict = true;
			changes.push({ name, from: JSON.stringify(from) ?? "(absent)", to: JSON.stringify(to) ?? "(remove)" });
			if (to === undefined) delete row[name];
			else Object.defineProperty(row, name, { value: to, enumerable: true, configurable: true, writable: true });
		}
		if (!changes.length) throw Error("The selected values are already restored.");
	} else {
		for (const [name, value] of Object.entries(before)) changes.push({ name, from: "(deleted)", to: JSON.stringify(value) });
		list.set(before.id, before);
	}
	const effect = { uid: entry.uid, key: entry.key, id: before.id, append: !after, changes, conflict };
	const receipt = digest(effect);
	return { preview: { ...effect, receipt }, next: [...list.values()] };
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function consumeMerge(tx: Tx, entries: Entry[], uid: string) {
	(await tx.doc(Journal)).entries = entries.filter(e => e.uid !== uid);
}

// No executable matchers or cross-key lookups. The owner supplies one rule for its own list.
function matcher(spec: Json) {
	if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw Error("Ask to add a duplicate rule for this list.");
	const { field, match, join = [] } = spec;
	if (typeof field !== "string" || !field || !["exact", "fold", "first"].includes(String(match)) ||
		typeof match !== "string" || !Array.isArray(join) || !join.every(k => typeof k === "string"))
		throw Error("Check field, match and join in duplicates.json.");
	return { field, match, join };
}

export async function reconcile(tx: Tx, rule: Rule, rules: Rule[], entries: Entry[], value: Json,
	spec: Json, params: Record<string, Json>, at: number) {
	const list = records(value);
	if (!list) throw Error("Choose a list with unique string IDs.");
	const { field, match, join } = matcher(spec);
	const groups = new Map<string, Row[]>();
	const separate = new Set(rule.separate);
	const key = rule.key;
	for (const right of list.values()) {
		const raw = own(right, field);
		if (typeof raw !== "string" || !raw.trim() || sensitive(right)) continue;
		const folded = raw.toLowerCase().trim().replace(/\s+/gu, " ");
		const token = match === "exact" ? raw : match === "fold" ? folded : folded.split(" ")[0]!;
		const group = groups.get(token) ?? [];
		for (const left of group) {
			const receipt = digest([key, spec, left, right]);
			if (separate.has(receipt)) continue;
			if (params.action === "compare") {
				const why = match === "exact" ? "Same " + field : match === "first" ? "Same first word in " + field :
					"Same " + field + " ignoring case and spacing";
				return { result: { left, right, receipt, join, reason: why + ": " + token } };
			}
			if (params.receipt !== receipt) throw Error("The pair changed. Compare again.");
			if (params.action === "separate") {
				rule.separate = [receipt, ...separate].slice(0, 100);
				(await tx.doc(Rules)).rules = rules;
				return { result: null };
			}
			const choices = params.choices;
			if (!choices || Array.isArray(choices) || typeof choices !== "object") throw Error("Choose values first.");
			const after = { ...left };
			for (const [name, other] of Object.entries(right)) {
				const original = own(left, name);
				if (name === "id" || equal(original, other)) continue;
				let chosen = other;
				if (original !== undefined) {
					const pick = Object.hasOwn(choices, name) && choices[name];
					if (pick === "left") continue;
					if (pick === "both" && join.includes(name) && typeof original === "string" && typeof other === "string")
						chosen = original + "\n" + other;
					else if (pick !== "right") throw Error("Choose which " + name + " to keep.");
				}
				Object.defineProperty(after, name, { value: chosen, enumerable: true, configurable: true, writable: true });
			}
			const merged = { row: right, index: [...list.keys()].indexOf(right.id) };
			const entry = { uid: randomUUID(), key, at, by: "host", before: left, after, merged };
			if (sensitive(after) || size(entry) + 1 > Math.min(16384, rule.bytes))
				throw Error("This merge cannot be saved for undo. Keep the records separate.");
			(await tx.doc(Journal)).entries = trim([entry, ...entries], rules, at);
			list.set(left.id, after);
			list.delete(right.id);
			return { result: null, next: [...list.values()] };
		}
		group.push(right);
		groups.set(token, group);
	}
	if (params.action !== "compare") throw Error("No matching pair remains. Compare again.");
	return { result: null };
}
