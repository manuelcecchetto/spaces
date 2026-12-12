// A local standing approval can run only pure jobs, never a provider or a personal tool.
import { isolate } from "./isolate.ts";
import { context, words, type Task, type Room } from "./protocol.ts";
export type Offer = { from: string; left: number; until: number; last?: string };
export async function execute(room: Room, t: Task) {
	const job = words(t.request?.job, 6000);
	const input = JSON.parse(context(room, t));
	return words(JSON.parse(await isolate({ job, input, files: {} })), 1800);
}
