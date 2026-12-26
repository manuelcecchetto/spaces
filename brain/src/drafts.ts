// Unsent prompts are neither conversation entries nor space data. Only a wake-up is a topic:
// a parked watch (or a forwarded watch from another computer) can never carry the words.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME } from "./home.ts";
import { caller, handle, type Json } from "./rpc.ts";
import { device } from "./device.ts";
import { publish, seed } from "./topics.ts";

type Draft = { id: string; text: string; files: Json[]; at: number };
type Receipt = { seq: number; at: number; rev: number };
type Book = { rev: number; slots: Record<string, Draft[]>; seen: Record<string, Receipt | number>; floor?: number };
const file = join(HOME, "drafts.json");
const present = (d: Draft) => d.text !== "" || d.files.length > 0;

// The first copy belongs in the field. An edit replaces only the copy it started from,
// even if that copy is no longer first. Concurrent edits are ordered by typing, not reconnect.
function change(copies: Draft[], p: Record<string, Json>): Draft[] {
	const { id, base, text, files, at, take, sent } = p;
	if (typeof id !== "string" || !id || typeof base !== "string" || typeof text !== "string" ||
		!Array.isArray(files) || !files.every(f => f && typeof f === "object" && "src" in f && typeof f.src === "string" && /^uploads\/[^/]+$/.test(f.src) && typeof f.name === "string") ||
		typeof at !== "number" || !Number.isSafeInteger(at)) throw new Error("Invalid draft");
	// Only the sent version and its uncommitted predecessors are consumed.
	if (Array.isArray(sent)) return copies.filter(d => !sent.includes(d.id));
	const next = { id, text, files, at };
	const rest = copies.filter(d => d.id !== (take ?? base) && d.id !== id);
	if (!present(next)) return rest;
	if (!take && copies[0] && copies[0].id !== base && copies[0].at > at) return [...rest, next];
	return [next, ...rest];
}

let book: Book | undefined;
// A failed read is not an empty book. Never overwrite the original on that path.
const read = (): Book => book ??= existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Book : { rev: 0, slots: {}, seen: {} };

function write(next: Book): void {
	writeFileSync(file + ".next", JSON.stringify(next), { mode: 0o600 });
	renameSync(file + ".next", file);
	book = next;
	publish("drafts", null);
}

export function forgetDraft(id: number): void {
	if (!book) return;
	const old = book;
	const slot = `chat:${id}`;
	if (!old.slots[slot]) return;
	const slots = { ...old.slots };
	delete slots[slot];
	write({ ...old, rev: old.rev + 1, slots });
}

// A retry carries the revision read before its FIRST attempt. Once a receipt ages
// out, that revision distinguishes a possible replay from a new window's first edit.
function prune(paired: string[]): void {
	const old = read();
	const seen = { ...old.seen };
	const now = Date.now();
	let floor = old.floor ?? 0;
	let changed = false;
	for (const [key, entry] of Object.entries(seen)) {
		const by = key.split("/")[0]!;
		const receipt = typeof entry === "number" ? { seq: entry, at: now, rev: old.rev } : entry;
		if ((by !== "host" && !paired.includes(by)) || now - receipt.at > 30 * 86400_000) {
			delete seen[key];
			floor = Math.max(floor, receipt.rev);
			changed = true;
		} else if (typeof entry === "number") {
			seen[key] = receipt;
			changed = true;
		}
	}
	if (changed) write({ ...old, seen, floor });
}

export function startDrafts(allowed: (by: string) => boolean, paired: () => string[], hasChat?: (id: number) => boolean) {
	book = undefined;
	const sweep = () => prune(paired());
	const may = () => (device() ?? "host") === caller() && allowed(caller());
	seed("drafts", null);
	// Repair a quit between deleting the conversation and writing the draft book.
	try {
		sweep();
		for (const slot of Object.keys(read().slots)) {
			if (hasChat && slot.startsWith("chat:") && !hasChat(Number(slot.slice(5)))) forgetDraft(Number(slot.slice(5)));
		}
	} catch { console.error("Could not clean up drafts"); }
	handle("drafts.read", () => {
		if (!may()) return null;
		const { rev, slots } = read();
		return { rev, slots };
	}, "Private prompt fields, only for this computer and devices explicitly chosen for drafts.");
	handle("drafts.save", p => {
		if (!may()) throw new Error("Drafts are not shared with this device.");
		const { slot, writer, seq } = p;
		if (typeof slot !== "string" || !/^(home|chat:[1-9]\d*|space:[^\s]+)$/.test(slot) || typeof writer !== "string" || !writer ||
			typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) throw new Error("Invalid draft address");
		if (slot.startsWith("chat:") && !hasChat?.(Number(slot.slice(5)))) return null;
		sweep();
		const old = read();
		// Each window drains one ordered queue. Remember its last receipt across a lost reply,
		// even if another window has sent and cleared that message in the meantime.
		const key = `${caller()}/${writer}`;
		const receipt = old.seen[key];
		if ((typeof receipt === "number" ? receipt : receipt?.seq ?? 0) >= seq) return old.rev;
		if (!receipt && (typeof p.since === "number" ? p.since : 0) < (old.floor ?? 0)) return "expired";
		const slots = { ...old.slots };
		const copies = change(slots[slot] ?? [], p);
		if (copies.length) slots[slot] = copies;
		else delete slots[slot];
		const rev = old.rev + 1;
		write({ ...old, rev, slots, seen: { ...old.seen, [key]: { seq, at: Date.now(), rev } } });
		return rev;
	}, "Save one private draft against the version in the field. Returns its receipt, not the words.");
	return sweep;
}
