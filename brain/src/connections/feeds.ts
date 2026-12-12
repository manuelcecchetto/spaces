// A source can append bounded numeric events, not read a room. Only the issuer selects a transformation.
import { randomUUID } from "node:crypto";
import { isolate } from "./isolate.ts";
import { words, type Room } from "./protocol.ts";
export type Feed = {
	id: string;
	title: string;
	until: number;
	left: number;
	sequence: number;
	automatic: boolean;
	transformed?: boolean;
	arity?: number;
};
export async function transform(f: Feed, values: unknown, source?: string) {
	if (!f.arity || !Array.isArray(values) || values.length !== f.arity || !values.every(Number.isFinite))
		throw Error("Invalid event values");
	if (f.transformed && !source) throw Error("Transformation unavailable");
	if (!source) return { text: `${f.title}: ${JSON.stringify(values)}`, open: "" };
	const result = JSON.parse(await isolate({ job: source, input: { title: f.title, values }, files: {} }));
	return { text: words(result.text), open: result.open ? words(result.open, 300) : "" };
}
export function emit(room: Room, by: string, at: number, text: string, suggest: boolean, open = "") {
	const id = randomUUID();
	(room.signals ??= []).unshift({ id, by, at, text, kind: "event", suggest, addressed: !!open });
	if (open)
		room.tasks.unshift({
			id: randomUUID(),
			title: open,
			version: 0,
			holder: "",
			expires: 0,
			result: "",
			events: [{ by, at, kind: "opened", text: id }],
		});
}
