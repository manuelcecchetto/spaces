// Local-only recipes. A remote request selects a name, never the program that sees local text.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { words } from "./protocol.ts";
import { isolate } from "./isolate.ts";
export type Recipe = {
	checks: { id: string; label: string; hint: string; source: string }[];
	events: { id: string; label: string }[];
	feed?: string;
	attention?: string;
	title?: string;
};
export const empty: Recipe = { checks: [], events: [] };
export function recipes(root: string) {
	const map = new Map<string, Recipe>();
	const starter = recipe(root);
	if (starter !== empty) map.set("starter", starter);
	const dir = join(root, "spaces/shared/workflows");
	try {
		for (const f of readdirSync(dir, { withFileTypes: true })) {
			if (!f.isFile() || !/^([a-z][a-z0-9-]{0,40})\.json$/.test(f.name) || f.name === "starter.json") continue;
			const item = recipe(root, `workflows/${f.name}`);
			if (item !== empty) map.set(f.name.slice(0, -5), item);
		}
	} catch {
		/* Optional directory. */
	}
	return map;
}
function recipe(root: string, file = "workflow.json"): Recipe {
	try {
		const p = JSON.parse(readFileSync(join(root, "spaces/shared", file), "utf8")) as Recipe;
		if (!Array.isArray(p.checks) || !Array.isArray(p.events)) return empty;
		for (const a of [...p.checks, ...p.events]) {
			words(a.label, 60);
			if (!/^[a-z][a-z0-9-]{0,40}$/.test(a.id) || ["job", "review", "finish", "completed", "claimed", "released"].includes(a.id))
				return empty;
		}
		for (const a of p.checks) {
			words(a.source, 6000);
			words(a.hint, 300);
		}
		if (p.title) words(p.title, 60);
		if (p.attention) words(p.attention, 60);
		if (
			new Set(p.checks.map((x) => x.id)).size !== p.checks.length ||
			new Set(p.events.map((x) => x.id)).size !== p.events.length
		)
			return empty;
		if (p.feed) words(p.feed, 6000);
		return p;
	} catch {
		return empty;
	}
}
export function controls({ checks, events, title, attention, feed }: Recipe) {
	return { checks: checks.map(({ id, label, hint }) => ({ id, label, hint })), events, title, attention, feed: !!feed };
}
export async function check(p: Recipe, kind: unknown, input: unknown) {
	const action = p.checks.find((a) => a.id === kind);
	if (!action) throw Error("No local handler for this request");
	const output = await isolate({ job: action.source, input: words(input, 16000), files: {} });
	return words(JSON.parse(output));
}
