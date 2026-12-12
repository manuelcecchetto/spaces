import { tree } from "./tree.ts";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isolate } from "./isolate.ts";
import { program, records, type Records, type Program } from "./portable.ts";
// Only the shipped pure view library goes in. Never pass a home path, its theme source or its settings.
const library = ["theme", "ui", "parts", "motion", "lib/format", "lib/brain", "lib/bus", "lib/turns", "lib/chat-actions"];
const files = Object.fromEntries(
	library.map((f) => [f + ".js", readFileSync(new URL("../../../seed/" + f + ".js", import.meta.url), "utf8")]),
);
// Inspection is replayable, not a way to mint persistent identifiers.
function simulatedID(asOf: number, index: number, nonce = "") {
	const hex = createHash("sha256").update(`${nonce}${asOf}:${index}`).digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
function view(p: Program, data: Records, dark: boolean, asOf?: number, nonce?: string) {
	program(p);
	records(p.owner, data);
	const root = `spaces/${p.owner}/`;
	const input = { values: data.values, dark, ids: Array.from({ length: 16 }, (_, i) => asOf === undefined ? randomUUID() : simulatedID(asOf, i, nonce)) };
	const src = { ...files, ...Object.fromEntries(Object.entries(p.files).map(([k, v]) => [root + k, v])) };
	return { entry: root + "main.js", files: src, input };
}
// Read-only compatibility check for importing or proposing modules. No live selection.
export async function render(p: Program, data: Records, dark: boolean) {
	return tree(JSON.parse(await isolate(view(p, data, dark))));
}

// No click/commit result here. Only the worker shell sees the binding, never the guest.
export async function inspect(p: Program, data: Records, dark: boolean, binding: string, asOf: number, preview?: string) {
	return JSON.parse(await isolate({ ...view(p, data, dark, asOf), inspection: { binding, asOf, preview } }));
}

// Distinct from inspection. A draw nonce makes new record IDs unique even within one millisecond.
export async function liveView(p: Program, data: Records, dark: boolean, binding: string, asOf: number, nonce: string, preview?: string) {
	const result = JSON.parse(await isolate({ ...view(p, data, dark, asOf, nonce), live: { binding, asOf, nonce, preview } }));
	if (preview !== undefined) return records(p.owner, { revision: data.revision, values: result });
	return result;
}
