// What `data_get` hands the agent: a value as compact JSON, a list one record per line and a page at a time.
//
// Every tool result is cut by the engine at 2,000 lines or 50 KB, keeping its head. `data_get` used to write a value
// as indented JSON, so a list of about 150 records passed 2,000 lines and its newest records, at the end, were
// dropped with no notice (2026-12-03: diet/meals, 48 KB, today's two meals missing, the agent said none were logged).
// Here a value is sized against a budget under that limit, a list is paged with `offset` and `limit` (a negative
// offset counts from the end, for the newest), and every page says where it is and how to read the next.

import { utf8ByteLength } from "@earendil-works/chord/output";
import { cut } from "./chat.ts";
import type { Json } from "./rpc.ts";

/** What one answer may hold, under the engine's 50 KB and 2,000 lines, with room for the lines around it. */
export const PAGE_BYTES = 40_000;
export const PAGE_LINES = 1_500;

export type PageAsk = { readonly path?: string; readonly offset?: number; readonly limit?: number };

/** `value` at a dot path (`meals.3.items`), or undefined with the step that was missing. */
export function at(value: Json, path: string | undefined): { value: Json | undefined; missing?: string } {
	let here: Json | undefined = value;
	for (const step of (path ?? "").split(".").filter((one) => one.length > 0)) {
		if (Array.isArray(here) && /^-?\d+$/.test(step)) {
			const index = Number(step);
			here = here[index < 0 ? here.length + index : index];
		} else if (here !== null && typeof here === "object" && !Array.isArray(here) && Object.hasOwn(here, step)) {
			here = (here as Record<string, Json>)[step];
		} else return { value: undefined, missing: step };
		if (here === undefined) return { value: undefined, missing: step };
	}
	return { value: here };
}

/** The text the agent reads of `value` (already at its path), with a first line saying what it is when that helps. */
export function pageOf(key: string, value: Json, ask: PageAsk = {}, budget = PAGE_BYTES): string {
	const name = ask.path ? `${key} at ${ask.path}` : key;
	if (!Array.isArray(value)) {
		const whole = JSON.stringify(value);
		if (utf8ByteLength(whole) <= budget) return whole;
		const fields = value !== null && typeof value === "object" ? Object.keys(value) : [];
		const sizes = fields.map((field) => `${field} (${size((value as Record<string, Json>)[field])})`).join(", ");
		return (
			`[${name} is ${size(whole)}, more than one answer holds: the start is below, cut. ` +
			(fields.length > 0 ? `Read one field with \`path\`: ${sizes}.]\n` : "]\n") +
			cut(whole, Math.floor(budget / 2))
		);
	}
	const total = value.length;
	const from = Math.max(0, Math.min(total, (ask.offset ?? 0) < 0 ? total + (ask.offset ?? 0) : (ask.offset ?? 0)));
	const most = Math.max(1, Math.min(ask.limit ?? PAGE_LINES, PAGE_LINES));
	const lines: string[] = [];
	let bytes = 0;
	let end = from;
	while (end < total && lines.length < most) {
		let line = JSON.stringify(value[end]) ?? "null";
		const long = utf8ByteLength(line) > budget;
		if (long) line = `${cut(line, Math.floor(budget / 2))} …[record ${end} is ${size(line)}, cut: read it alone with \`path: "${ask.path ? `${ask.path}.` : ""}${end}"\` and its fields]`;
		if (lines.length > 0 && bytes + utf8ByteLength(line) + 1 > budget) break;
		lines.push(line);
		bytes += utf8ByteLength(line) + 1;
		end += 1;
	}
	if (from === 0 && end === total) return total === 0 ? "[]" : `[${name}: a list of ${total}, one record per line]\n${lines.join("\n")}`;
	const shown = lines.length === 0 ? "none" : `records ${from} to ${end - 1}`;
	const rest = [
		from > 0 ? `earlier: offset ${Math.max(0, from - lines.length)}` : "",
		end < total ? `next: offset ${end}` : "",
	].filter((one) => one.length > 0);
	return (
		`[${name}: a list of ${total}, ${shown} below, one record per line. ` +
		(rest.length > 0 ? `More with ${rest.join(", ")}; the newest are at offset ${-Math.min(total, Math.max(1, lines.length))}.]\n` : "]\n") +
		lines.join("\n")
	);
}

function size(value: Json | string): string {
	const bytes = utf8ByteLength(typeof value === "string" ? value : (JSON.stringify(value) ?? ""));
	return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}
