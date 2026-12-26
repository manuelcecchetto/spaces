// A gesture is atomic. Keep only the inverse, not a second board. A text inverse
// also tells us exactly how far a later cursor shifted in the forward edit.
import { createHash } from "node:crypto";
import type { Json } from "./rpc.ts";

export type Fields = Record<string, Json>;
type Splice = { at: number; remove: string; insert: string };
type Change = { path: string[]; splice: Splice } | { path: string[]; set: Json } | { path: string[]; drop: true };
// A device grants access. Its window, chats and additions are different authors.
// A window (including every pre-attribution receipt) needs no separate device stamp.
export type Author = { by: string; via?: string };
export const authorOf = (by: string, via: string): Author => by === via ? { by } : { by, via };
export const sameAuthor = (a: Author, b: Author) => a.by === b.by && a.via === b.via;
export const ownAgent = (window: Author, other: Author) =>
	window.via === undefined && other.via === window.by && other.by.startsWith("agent:");
type Gesture = Author & { id: string; signature: string; rev: number; inverse: Change[]; undone?: boolean; undoes?: number };
export type Journal = { rev: number; history: Gesture[] };
export const object = (v: unknown): v is Fields => v !== null && typeof v === "object" && !Array.isArray(v);
export const signature = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function requireThat(ok: unknown, why = "Invalid multiplayer request"): asserts ok {
	if (!ok) throw Error(why);
}

function change(raw: Json): Change {
	requireThat(object(raw));
	const { path, splice } = raw;
	requireThat(Array.isArray(path) && path.length && path.length <= 12 && path.every(x =>
		typeof x === "string" && x.length && x.length <= 150 && !Object.hasOwn(Object.prototype, x) && x !== "prototype"));
	requireThat(["splice", "set", "drop"].filter(k => Object.hasOwn(raw, k)).length === 1);
	if ("splice" in raw) {
		requireThat(object(splice) && typeof splice.at === "number" && Number.isSafeInteger(splice.at) && splice.at >= 0 &&
			typeof splice.remove === "string" && splice.remove.isWellFormed() && typeof splice.insert === "string" && splice.insert.isWellFormed());
		return { path: path as string[], splice: { at: splice.at, remove: splice.remove, insert: splice.insert } };
	}
	if ("set" in raw) return { path: path as string[], set: raw.set };
	requireThat(raw.drop === true);
	return { path: path as string[], drop: true };
}

const conflict = "Conflict: keep your draft and read the latest value";
const overlaps = (a: string[], b: string[]) => a.slice(0, Math.min(a.length, b.length)).every((x, i) => x === b[i]);

// The earlier commit wins the left position at a shared insertion point.
// Never delete characters inserted into the middle of someone else's range.
function rebase(next: Change, inverse: Change) {
	if (!overlaps(next.path, inverse.path)) return;
	requireThat(next.path.length === inverse.path.length && "splice" in next && "splice" in inverse, conflict);
	const a = next.splice;
	const b = inverse.splice;
	if (b.at + b.insert.length <= a.at) a.at += b.remove.length - b.insert.length;
	else requireThat(a.at + a.remove.length <= b.at, conflict);
}

function apply(root: Fields, edit: Change): Change {
	const { path } = edit;
	let parent = root;
	for (const part of path.slice(0, -1)) {
		const sub = parent[part];
		requireThat(Object.hasOwn(parent, part) && object(sub), conflict);
		parent = sub;
	}
	const field = path.at(-1)!;
	const before = parent[field];
	if ("splice" in edit) {
		const { at, remove, insert } = edit.splice;
		requireThat(typeof before === "string" && at <= before.length && before.startsWith(remove, at) && remove !== insert, conflict);
		const left = before.slice(0, at), right = before.slice(at + remove.length);
		requireThat(left.isWellFormed() && right.isWellFormed(), "Invalid character boundary");
		parent[field] = left + insert + right;
		return { path, splice: { at, remove: insert, insert: remove } };
	}
	if ("drop" in edit) {
		requireThat(Object.hasOwn(parent, field), conflict);
		delete parent[field];
	} else {
		requireThat(JSON.stringify(before) !== JSON.stringify(edit.set), "No change");
		parent[field] = edit.set;
	}
	return before === undefined ? { path, drop: true } : { path, set: before };
}

/** Both halves of an undone pair are after `base`, so together they changed nothing since then. An undo that was
 * itself undone no longer cancels what it took back. */
const cancelled = (history: Gesture[], g: Gesture, base: number) =>
	history.some(h => h.undoes === g.rev && !h.undone) || (g.undoes !== undefined && g.undoes > base && !g.undone);

/** Run only against detached copies in a transaction. A refusal discards all changes. */
export function gesture(value: Fields, journal: Journal, by: string, id: string, p: Fields, via = by): number {
	const { history, rev } = journal;
	const sig = signature([p.base, p.changes, p.undo]);
	const author = authorOf(by, via);
	const seen = history.find(g => sameAuthor(author, g) && g.id === id);
	if (seen) {
		requireThat(seen.signature === sig, "Operation id already used");
		return seen.rev;
	}
	requireThat(typeof p.base === "number" && Number.isSafeInteger(p.base) && p.base <= rev && p.base >= rev - history.length,
		"Edit base expired or unknown; read again");
	let base = p.base;
	let changes: Change[];
	let undoes: number | undefined;
	if ("undo" in p) {
		// An explicit window choice names the exact agent receipt. A string never crosses authors.
		const undo = p.undo;
		const target = object(undo)
			? history.find(g => ownAgent(author, g) && g.by === undo.by && g.id === undo.id && g.rev === undo.rev)
			: history.find(g => sameAuthor(author, g) && g.id === undo);
		requireThat(target && !target.undone && target.rev <= base && !("changes" in p), "No such undoable gesture of yours");
		target.undone = true;
		changes = structuredClone(target.inverse);
		base = undoes = target.rev;
	} else {
		requireThat(Array.isArray(p.changes) && p.changes.length && p.changes.length <= 100 && JSON.stringify(p.changes).length <= 65536);
		changes = p.changes.map(change);
	}
	for (const [i, edit] of changes.entries()) {
		// When all that touched this since was taken back, it is as it was then, text too: nothing to shift through.
		const since = history.filter(g => g.rev > base && g.inverse.some(prior => overlaps(prior.path, edit.path)));
		const asItWas = undoes !== undefined && since.every(g => cancelled(history, g, base));
		requireThat(!changes.slice(0, i).some(prev => overlaps(prev.path, edit.path)), "Overlapping paths in one gesture");
		if (!asItWas) for (const g of history) if (g.rev > base) for (const prior of g.inverse) {
			// A field set and then set back is as it was: undoing two steps on one field, newest first, is no conflict.
			// Text still shifts through both, since others may have typed between them.
			if (undoes !== undefined && cancelled(history, g, base) && !("splice" in edit) && !("splice" in prior)) continue;
			rebase(edit, prior);
		}
	}
	const inverse = changes.map(edit => apply(value, edit));
	requireThat(JSON.stringify(inverse).length <= 131072 && JSON.stringify(value).length <= 1048576, "Gesture or document too large");
	history.push({ ...author, id, signature: sig, rev: ++journal.rev, inverse, ...(undoes === undefined ? {} : { undoes }) });
	while (history.length > 128 || JSON.stringify(history).length > 262144) history.shift();
	return journal.rev;
}
