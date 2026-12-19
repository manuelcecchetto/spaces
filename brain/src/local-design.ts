// The model chooses labels, types and layout. Only this compiler chooses code, paths and storage keys.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { LIVE } from "./home.ts";
import { installSpace, replaceView } from "./app.ts";
import { foundationHelper } from "./on-device.ts";

type Field = { label: string; kind: "text" | "number" | "status" };
type Fields = { title: string; fields: Field[] };
type Design = Fields & { layout: { group: string; sum: string; unfinished: boolean } };

function label(value: unknown): string {
	if (typeof value !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&'()%-]{0,39}$/u.test(value))
		throw new Error("Try shorter, plain field names.");
	return value.trim();
}

export function columns(value: Fields): Fields {
	if (!Array.isArray(value.fields) || !value.fields.length || value.fields.length > 6)
		throw new Error("Describe one to six fields.");
	const fields = value.fields.map(({ label: name, kind }) => {
		if (!["text", "number", "status"].includes(kind)) throw new Error("Unknown field type.");
		return { label: label(name), kind };
	});
	if (new Set(fields.map(f => f.label.toLowerCase())).size !== fields.length ||
		fields.filter(f => f.kind === "status").length > 1 || fields.every(f => f.kind === "status"))
		throw new Error("Use different field names, at most one completion status and at least one text or number field.");
	return { title: label(value.title), fields };
}

export function presentation(fields: Field[], value: Design["layout"]) {
	const numbers = fields.filter(f => f.kind === "number");
	const resolve = (name: string, sum: boolean) => {
		if (!name) return "";
		const field = (sum ? numbers : fields).find(f => f.label.toLowerCase() === name.toLowerCase());
		if (field) return field.label;
		if (sum && numbers.length === 1 && /^(sum|total)$/i.test(name)) return numbers[0].label;
		throw new Error("Name the exact field to group or total.");
	};
	if (typeof value.group !== "string" || typeof value.sum !== "string" || typeof value.unfinished !== "boolean" ||
		(value.unfinished && !fields.some(f => f.kind === "status"))) throw new Error("That filter needs a completion status.");
	return { group: resolve(value.group, false), sum: resolve(value.sum, true), unfinished: value.unfinished };
}

function generate(design: string, prompt: string, instructions: string): Promise<any> {
	return new Promise((resolve, reject) => {
		const child = spawn(foundationHelper(), [], { timeout: 45000, stdio: ["pipe", "pipe", "ignore"] });
		let output = "";
		child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
		child.on("error", () => reject(new Error("Local creation needs Apple Intelligence on this Mac.")));
		child.stdin.on("error", reject);
		child.on("close", code => {
			try {
				if (code !== 0) throw new Error();
				const event = JSON.parse(output);
				if (event.error) reject(new Error(event.error));
				else resolve(JSON.parse(event.design));
			} catch { reject(new Error("Apple Intelligence couldn't design this list. Try a simpler request.")); }
		});
		child.stdin.end(JSON.stringify({ design, prompt, instructions, limit: 600, history: [] }) + "\n");
	});
}

export function source(id: string, spec: Design) {
	return `// ${id}/items: [{id, f0, f1, ...}] in field order. Keep the order to preserve records.
import { Collection } from "../../collection.js";
export const name = ${JSON.stringify(spec.title)};
export const icon = "list";
const design = ${JSON.stringify(spec)};
export default class Records extends Collection {
  init(_, cx) { this.setup("${id}", design, cx); }
}
`;
}

export async function designList(prompt: string, space?: string) {
	if (!prompt.trim() || prompt.length > 800) throw new Error("Describe your list in 1–800 characters.");
	const id = space ?? "list-" + randomUUID();
	if (!/^list-[a-f0-9-]{36}$/.test(id)) throw new Error("Not an offline list.");
	let original = "";
	let previous: Design["layout"] | undefined;
	let schema: Fields;
	let customLayout = true;
	if (space) {
		original = readFileSync(join(LIVE, "spaces", id, "main.js"), "utf8");
		const raw = JSON.parse(/^const design = (.+);$/m.exec(original)?.[1] ?? "null");
		if (!raw) throw new Error("No editable list description.");
		schema = columns(raw);
		previous = presentation(schema.fields, raw.layout);
		if (source(id, { ...schema, layout: previous }) !== original)
			throw new Error("This list has custom edits. Offline changes would overwrite them.");
	} else {
		const draft = await generate("create", prompt, "Design a record list. Include only explicitly requested fields. Do not add notes, dates or status unless requested. Status means finished or not. For totals include a numeric amount.");
		schema = columns(draft);
		if (typeof draft.customLayout !== "boolean") throw new Error("Missing layout choice.");
		customLayout = draft.customLayout;
	}
	const fields = schema.fields.map(f => f.label + " (" + f.kind + ")").join(", ");
	const current = previous ? JSON.stringify(previous) : "no grouping, totals or filter";
	const layout = !customLayout ? { group: "", sum: "", unfinished: false } : presentation(schema.fields, await generate("layout", prompt,
		`Revise the layout. Available fields: ${fields}. Currently ${current}. Keep unchanged settings. Do not group unless grouping or totals by a field are requested. For totals by a field, group by that field and sum the numeric field. Use exact field labels or empty strings.`));
	const next = source(id, { ...schema, layout });
	if (space) {
		if (next === original) throw new Error("No layout change. Try grouping by a field, summing a number or showing unfinished items.");
		await replaceView(id, original, next);
	} else await installSpace(id, { "main.js": next });
	return { space: id };
}
