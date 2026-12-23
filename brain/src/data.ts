// App data: JSON values the app's views show and the agent edits, stored as Pi Durable documents so a change is
// committed with the same guarantees as the transcript. Every writer goes through `setData`, which is what lets the
// topic `data/<key>` carry each change to the views following it.
import { consumeMerge, reconcile, eligible, history, plan, records, remember, results } from "./recovery.ts";
import type { Context } from "@earendil-works/chord/context";
import { defineDoc, defineDocFamily, type Harness, type Tx } from "@earendil-works/pi-durable";
import type { Multiplayer } from "./multiplayer.ts";
import { isDeepStrictEqual } from "node:util";
import { caller, type Json } from "./rpc.ts";
import { has, publish, seed } from "./topics.ts";

/**
 * How many small changes a document may pile on its last full copy. Reading a document replays every change since
 * that copy, all of them in memory at once, so without a limit a value written every minute takes longer to read
 * each day and, in the end, more memory than the brain has (2026-11-23: 4.6 GB of history behind one key).
 */
export const REPLAY_LIMIT = 64;

/**
 * One document per key, such as `todos/items`. The value is wrapped because a document is a JSON object.
 * Every write is stored as a full copy: a write replaces the whole value, so a change is as big as a copy anyway,
 * and the storage drops what came before a full copy. A key therefore costs its newest value, not its history.
 */
const Value = defineDocFamily<{ value: Json; by?: string; at?: number; multiplayer?: Multiplayer }, null>({
	kind: "app.value",
	version: 1,
	scope: "session",
	family: true,
	initial: () => ({ value: null }),
	checkpointWhen: () => true,
});

/** The keys that hold a value, because a family cannot be listed. */
const Keys = defineDoc<{ keys: string[] }>({
	kind: "app.keys",
	version: 1,
	scope: "session",
	initial: () => ({ keys: [] }),
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= REPLAY_LIMIT,
});

/**
 * Who changed a value last and when, kept beside it (one per key, overwritten: there is no history), and every change
 * as it happens on the topic `changes`, `{ n, recent: [{ n, key, by, at }] }` with the newest few. `by` is the
 * request's `caller()`: "host", a paired device's id, or the brain's own work ("agent:<chat>", "update:<space>"…).
 * Something that wants a history follows `changes` and keeps what it wants.
 */
const RECENT = 32;
let changed = 0;
const recent: { n: number; key: string; by: string; at: number }[] = [];
seed("changes", { n: 0, recent: [] });
function told(key: string, by: string, at: number): void {
	recent.push({ n: ++changed, key, by, at });
	recent.splice(0, Math.max(0, recent.length - RECENT));
	publish("changes", { n: changed, recent: [...recent] } as unknown as Json);
}

/** Who changed a key last, and when; null for a key never written since this was kept. */
export async function aboutData(harness: Harness, key: string, context: Context): Promise<{ by: string; at: number } | null> {
	checkKey(key);
	const doc = await harness.snapshot(Value, key, context);
	return doc?.by === undefined || doc.at === undefined ? null : { by: doc.by, at: doc.at };
}

const KEY = /^[a-z0-9][a-z0-9._-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+$/;
const PREFIX = "data/";

export function checkKey(key: unknown): asserts key is string {
	if (typeof key !== "string" || !KEY.test(key))
		throw new Error(`a data key is "<owner>/<name>", such as "todos/items"; got ${JSON.stringify(key)}`);
}

/** The data key a topic name follows, if it is a data topic. */
export function dataKey(topic: string): string | undefined {
	return topic.startsWith(PREFIX) ? topic.slice(PREFIX.length) : undefined;
}

/**
 * A copy of the stored value, never the store's own object: a caller in this process (a file of `brain/`) that changed
 * what it read and wrote it back would otherwise change the stored value in place, so `setData` found nothing new and
 * stored nothing; the change lived in memory until the next start. (2026-12-04, design_edit lost its edits that way.)
 */
export async function getData(harness: Harness, key: string, context: Context): Promise<Json> {
	checkKey(key);
	const value = (await harness.snapshot(Value, key, context))?.value ?? null;
	return (value === null ? null : structuredClone(value)) as Json;
}

/** Makes the key's topic hold its stored value, so the first `wait` on it answers with that. */
export async function loadData(harness: Harness, key: string, context: Context): Promise<void> {
	if (!has(PREFIX + key)) seed(PREFIX + key, await getData(harness, key, context));
}

/** Collaboration keeps one ordinary data value. Its history and conversation
 * are internal: neither data.get nor sharing a data snapshot includes them. */
export async function collaborative(harness: Harness, key: string, context: Context) {
	checkKey(key);
	const doc = await harness.snapshot(Value, key, context);
	return { value: doc?.value ?? null, room: doc?.multiplayer } as { value: Json; room?: Multiplayer };
}

export async function commitCollaboration(harness: Harness, key: string, context: Context,
	change: (draft: { value: Json; room?: Multiplayer }) => void) {
	checkKey(key);
	const by = caller();
	let changed: Json | undefined;
	await harness.commit(async tx => {
		const doc = await tx.doc(Value, key, null);
		const before = JSON.stringify(doc.value);
		const metadata = JSON.stringify(doc.multiplayer ?? null);
		const draft = { value: JSON.parse(before), room: JSON.parse(metadata) ?? undefined };
		change(draft);
		if (JSON.stringify(draft.room ?? null) !== metadata) {
			if (draft.room) doc.multiplayer = draft.room;
			else delete doc.multiplayer;
		}
		if (JSON.stringify(draft.value) !== before) {
			changed = draft.value;
			doc.value = draft.value;
			doc.by = by;
			doc.at = Date.now();
		}
	}, context);
	if (changed !== undefined) {
		publish(PREFIX + key, changed);
		told(key, by, Date.now());
	}
	publish("multiplayer/" + key, null);
}

export async function setData(harness: Harness, key: string, value: Json, context: Context, guard?: (current: Json) => void): Promise<void> {
	checkKey(key);
	const text = JSON.stringify(value);
	const by = caller();
	const at = Date.now();
	let same = false;
	await harness.commit(async (tx) => {
		const doc = await tx.doc(Value, key, null);
		if (doc.multiplayer) throw Error("Use multiplayer.edit for this key");
		// An updater often stores what it stored last time. That is no change: nothing is written and nobody is told.
		same = JSON.stringify(doc.value) === text;
		const index = await tx.doc(Keys);
		guard?.(doc.value as Json);
		// A key that holds null holds nothing: it is not listed (one written null before this is dropped now).
		if (value === null && index.keys.includes(key)) index.keys.splice(index.keys.indexOf(key), 1);
		if (same) return;
		await remember(tx, key, doc.value as Json, value, by, at);
		doc.value = value;
		doc.by = by;
		doc.at = at;
		if (value !== null && !index.keys.includes(key)) index.keys.push(key);
	}, context);
	if (!same) {
		publish(PREFIX + key, value);
		told(key, by, at);
	}
}

/** The id of a record of a list, when it has one. */
const idOf = (record: Json): string | number | undefined => {
	const id = record !== null && typeof record === "object" && !Array.isArray(record) ? record.id : undefined;
	return typeof id === "string" || typeof id === "number" ? id : undefined;
};

/**
 * Adds records to the end of the list a key holds, starting the list when the key holds nothing. It reads and
 * writes in one commit, so records added at the same time by several writers are all kept. A record that is there
 * already, the same id and all, is not added twice. Returns the list's length.
 */
export async function addData(harness: Harness, key: string, records: readonly Json[], context: Context, guard?: (current: Json, tx: Tx) => void | false | Promise<void | false>): Promise<number> {
	checkKey(key);
	const by = caller();
	const at = Date.now();
	let list: Json[] = [];
	let skipped = false;
	let added: readonly Json[] = [];
	await harness.commit(async (tx) => {
		const doc = await tx.doc(Value, key, null);
		const index = await tx.doc(Keys);
		if (guard && await guard(doc.value as Json, tx) === false) {
			skipped = true;
			return;
		}
		if (doc.value !== null && !Array.isArray(doc.value))
			throw new Error(`${key} does not hold a list, so nothing can be added to it; replace it with data_set instead`);
		// What a transaction reads is a view of the stored value that ends with the commit, so the list is copied out
		// as plain JSON before it is written back and published.
		const before = JSON.parse(JSON.stringify(doc.value ?? [])) as Json[];
		// Sent again because its answer was lost (a watch out of reach): the same record, id and all, is there already.
		list = [...before];
		added = records.filter((record) => {
			const id = idOf(record);
			const plain = JSON.parse(JSON.stringify(record)) as Json;
			if (id !== undefined && list.some((one) => idOf(one) === id && isDeepStrictEqual(one, plain))) return false;
			list.push(record);
			return true;
		});
		if (added.length === 0) return;
		doc.value = list;
		doc.by = by;
		doc.at = at;
		if (!index.keys.includes(key)) index.keys.push(key);
	}, context);
	if (skipped) return 0;
	if (added.length > 0) {
		publish(PREFIX + key, list);
		told(key, by, at);
	}
	return list.length;
}

/** One change of `editData`: the record with this id gets these fields (null removes one), or is taken out. */
export type Edit = { id: string; set?: Record<string, Json>; remove?: boolean };

/** The edits a request carries, checked: `{ id, set? , remove? }`, each id a non-empty string. */
export function edits(value: unknown): Edit[] {
	const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
	if (list.length === 0) throw new Error("edits is a list of { id, set?: { field: value }, remove?: true }");
	return list.map((one) => {
		const { id, set, remove } = (one ?? {}) as Record<string, unknown>;
		if (typeof id !== "string" || id === "") throw new Error("each edit names the record it changes by its id");
		if (set !== undefined && (set === null || typeof set !== "object" || Array.isArray(set))) throw new Error(`the set of ${id} is an object of fields`);
		return { id, ...(set ? { set: set as Record<string, Json> } : {}), ...(remove === true ? { remove: true } : {}) };
	});
}

/**
 * Changes records of the list a key holds, found by their `id`, in one commit: each edit merges its fields into its
 * record (a field set to null is taken off) or takes it out. Two writers changing the list at once both keep their
 * change, which a get then a set cannot promise (2026-12-03: two ticks a phone sent a millisecond apart read the same
 * list, and the second write unticked the first). A record not in the list is left out of the count, not an error:
 * someone else took it away. Returns how many records were changed.
 */
export async function editData(harness: Harness, key: string, changes: readonly Edit[], context: Context, guard?: (current: Json) => void): Promise<number> {
	checkKey(key);
	const by = caller();
	const at = Date.now();
	let list: Json[] = [];
	let count = 0;
	await harness.commit(async (tx) => {
		const doc = await tx.doc(Value, key, null);
		guard?.(doc.value as Json);
		if (doc.value !== null && !Array.isArray(doc.value))
			throw new Error(`${key} does not hold a list, so its records cannot be edited; replace it with data_set instead`);
		list = JSON.parse(JSON.stringify(doc.value ?? [])) as Json[];
		const byId = new Map<string, Edit>();
		for (const change of changes) {
			const prior = byId.get(change.id);
			if (prior?.remove) continue;
			byId.set(change.id, prior && !change.remove ? { id: change.id, set: { ...prior.set, ...change.set } } : change);
		}
		const next: Json[] = [];
		for (const record of list) {
			const id = record && typeof record === "object" && !Array.isArray(record) ? (record as Record<string, Json>).id : undefined;
			const change = typeof id === "string" ? byId.get(id) : undefined;
			if (!change) {
				next.push(record);
				continue;
			}
			if (change.remove) {
				count++;
				continue;
			}
			const merged = { ...(record as Record<string, Json>) };
			for (const [field, value] of Object.entries(change.set ?? {})) {
				if (field === "id") continue;
				if (value === null) delete merged[field];
				else merged[field] = value;
			}
			if (JSON.stringify(merged) !== JSON.stringify(record)) count++;
			next.push(merged);
		}
		list = next;
		if (count === 0) return;
		await remember(tx, key, doc.value as Json, list, by, at);
		doc.value = list;
		doc.by = by;
		doc.at = at;
	}, context);
	if (count > 0) {
		publish(PREFIX + key, list);
		told(key, by, at);
	}
	return count;
}

export async function listKeys(harness: Harness, context: Context): Promise<string[]> {
	return [...((await harness.snapshot(Keys, context))?.keys ?? [])].sort();
}

/**
 * Takes a key away: its value becomes null (stored as one full copy, so what it held before is dropped by the
 * storage), it leaves the list of keys, and the views following it are told null. The store has no other delete.
 */
export const deleteData = (harness: Harness, key: string, context: Context): Promise<void> => setData(harness, key, null, context);

export type KeyAbout = { key: string; size: number; by: string | null; at: number | null };

/**
 * Every key that holds a value, with its size (the bytes of its value as JSON) and who changed it last, sorted by key;
 * with `prefix`, only the keys that start with it. It reads every value, so it costs what the values weigh. A key
 * listed with null from before nulls were taken out of the list is dropped from it here.
 */
export async function describeKeys(harness: Harness, context: Context, prefix = ""): Promise<KeyAbout[]> {
	const found: KeyAbout[] = [];
	const empty: string[] = [];
	for (const key of await listKeys(harness, context)) {
		if (!key.startsWith(prefix)) continue;
		const doc = await harness.snapshot(Value, key, context);
		if (doc === undefined || doc.value === null) {
			empty.push(key);
			continue;
		}
		found.push({ key, size: Buffer.byteLength(JSON.stringify(doc.value)), by: doc.by ?? null, at: doc.at ?? null });
	}
	if (empty.length > 0)
		await harness.commit(async (tx) => {
			const index = await tx.doc(Keys);
			for (const key of empty) if (index.keys.includes(key)) index.keys.splice(index.keys.indexOf(key), 1);
		}, context);
	return found;
}

/** Host only. Read and re-check the selected change in the same commit that applies it. */
export async function recover(harness: Harness, context: Context, params: Record<string, Json>, spaces: string[], matchRule?: (key: string) => Json): Promise<Json> {
	const { action, key, uid, field } = params;
	const personal = (name: string) => eligible(name) && spaces.includes(name.split("/")[0]!);
	if (action === "enable" || action === "forget") {
		checkKey(key);
		if (action === "enable" && !personal(key)) throw Error("Choose a local space you own.");
	}
	const by = caller();
	let result: Json = null;
	if (by !== "host") throw Error("Use record recovery on the host computer.");
	const writes: { key: string; value: Json; at: number }[] = [];
	await harness.commit(async tx => {
		const at = Date.now();
		if (action === "enable" && typeof key === "string") {
			const value = (await tx.doc(Value, key, null)).value;
			if (!records(value as Json)) throw Error("Choose a list of records with unique string IDs.");
		}
		const { rules, entries } = await history(tx, params, at);
		if (action === "browse") {
			const keys = [...(await tx.doc(Keys)).keys].filter(personal).sort();
			result = { rules, keys, items: results(entries.filter(e => personal(e.key)), String(params.query ?? "")) };
		}
		if (action === "compare" || action === "merge" || action === "separate") {
			checkKey(key);
			const rule = rules.find(r => r.key === key);
			if (!rule || !personal(key) || !matchRule) throw Error("Turn on history for a personal list first.");
			const doc = await tx.doc(Value, key, null);
			if (doc.multiplayer) throw Error("Use multiplayer.edit for this key");
			if (doc.by?.startsWith("connection:")) throw Error("Choose a personal list.");
			const pair = await reconcile(tx, rule, rules, entries, JSON.parse(JSON.stringify(doc.value)), matchRule(key), params, at);
			result = pair.result as Json;
			if (pair.next) {
				doc.value = pair.next;
				doc.by = by;
				doc.at = at;
				writes.push({ key, value: pair.next, at });
			}
			return;
		}
		if (action !== "preview" && action !== "restore") return;
		const entry = entries.find(e => e.uid === uid);
		if (!entry || !personal(entry.key)) throw Error("This change is no longer available.");
		const doc = await tx.doc(Value, entry.key, null);
		if (doc.multiplayer) throw Error("Use multiplayer.edit for this key");
		if (doc.by?.startsWith("connection:")) throw Error("Choose a personal list.");
		const { preview, next } = plan(entry, JSON.parse(JSON.stringify(doc.value)), field);
		if (action === "preview") {
			result = preview;
			return;
		}
		if (params.receipt !== preview.receipt || (preview.conflict && params.overwrite !== true))
			throw Error("The current value conflicts with this restore. Preview it again.");
		if (entry.merged) await consumeMerge(tx, entries, entry.uid);
		else await remember(tx, entry.key, doc.value as Json, next, by, at);
		doc.value = next;
		doc.by = by;
		doc.at = at;
		const index = await tx.doc(Keys);
		if (!index.keys.includes(entry.key)) index.keys.push(entry.key);
		writes.push({ key: entry.key, value: next, at });
	}, context);
	for (const write of writes) {
		publish(PREFIX + write.key, write.value);
		told(write.key, by, write.at);
	}
	return result;
}

/** Insert a single named row only if absent, checking inside the append transaction. */
export async function insertData(harness: Harness, key: string, record: Json, context: Context): Promise<boolean> {
	if (!record || typeof record !== "object" || Array.isArray(record) || typeof record.id !== "string" || !record.id) throw Error("A record needs an id");
	return (await addData(harness, key, [record], context, (current) => {
		if (Array.isArray(current) && current.some((row) => row && typeof row === "object" && !Array.isArray(row) && row.id === record.id)) return false;
	})) > 0;
}

// A delivery and its receipt must survive the very same commit. Receipts stay out of user records.
const Delivery = defineDocFamily<{ accepted: boolean }, null>({
	kind: "app.delivery", version: 1, scope: "session", family: true, initial: () => ({ accepted: false }),
	checkpointWhen: () => true,
});

export async function deliverData(harness: Harness, key: string, records: readonly Json[], stream: string, seq: Json, context: Context): Promise<boolean> {
	if (!stream || stream.length > 128 || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1 || !records.length) throw Error("Invalid delivery");
	return (await addData(harness, key, records, context, async (_, tx) => {
		const receipt = await tx.doc(Delivery, JSON.stringify([stream, seq]), null);
		if (receipt.accepted) return false;
		receipt.accepted = true;
	})) > 0;
}
