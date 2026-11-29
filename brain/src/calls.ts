// Tool calls that wait: parked by a tool (an addition's `call.park`, `ask_question`) or held by a gate before they
// run (an addition's `beforeTool` returning `{ sleep }`). A parked call holds no process and outlives a restart of the
// brain; it runs again when a value is delivered to the key it waits on, or its deadline comes.
//
// This file is the only place the brain delivers such a value (the engine's `harness.signal`, which checks nothing
// about who asks). It delivers only to a call that is parked on that very key, and only for this computer, the app's
// own additions, or the device that last wrote in the call's conversation: never a generic "signal any task" method,
// or any window could wake, and so approve, any call.
import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, defineSignal, type Harness, type TaskId } from "@earendil-works/pi-durable";
import { nullable, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import type { Json } from "./rpc.ts";
import { publish, seed } from "./topics.ts";

/** What wakes a call an addition parked, under a key `<file>:<key>`: any JSON value. */
export const Wake = defineSignal({ name: "app.wake", version: 1, schema: unknown() });
/** The person's answer to `ask_question`, under the key "answer"; `text: null` with a `reason` withdraws it. */
export const Answer = defineSignal({ name: "app.answer", version: 1, schema: obj({ text: nullable(str()), reason: opt(str()) }) });
/** The engine's task kind of a tool call. */
const TOOL_TASK = "pi.tool";

/** A call waiting on keys of `app.wake`, as the `calls` topic lists it. */
export type Parked = {
	readonly task: number;
	readonly chat: number;
	readonly space: string | null;
	readonly call: string;
	readonly tool: string;
	readonly args: Json;
	/** The keys it waits on, `<file>:<key>`: deliver one with `calls.signal`. */
	readonly keys: readonly string[];
	/** When it wakes by itself, in milliseconds since 1970, or null. */
	readonly until: number | null;
	/** Held by a `beforeTool` gate before it ran (true), or parked by its tool (false). */
	readonly gate: boolean;
};

type Node = { readonly id: number; readonly kind: string; readonly conversationId: number; readonly state: { readonly status: string; readonly until?: number; readonly signals?: readonly { signal: string; key: string }[] } };
type Graph = { readonly tasks: Readonly<Record<string, Node>> };
type CallOf = { name: string; arguments: Json; id: string };

/** The call a tool task runs: its name, arguments and id, from its assistant entry or, for a nested call, its input. */
async function callOf(harness: Harness, task: number, context: Context): Promise<{ call: CallOf; gate: boolean } | undefined> {
	const record = (await harness.getTask(task as TaskId, context)) as { input?: Record<string, unknown>; state?: { checkpoint?: { phase?: string } } } | undefined;
	const input = record?.input;
	if (input === undefined) return undefined;
	const gate = record?.state?.checkpoint?.phase === "call";
	if (input.kind === "nested") {
		const call = input.call as { id?: string; name: string; arguments?: Json };
		return { call: { id: `${String(input.parentCallId)}/${String(input.key)}`, name: call.name, arguments: call.arguments ?? {} }, gate };
	}
	const entry = await harness.commit((tx) => tx.entry(input.assistant as never), context);
	const message = entry?.model?.[0] as { content?: readonly { type: string; id?: string; name?: string; arguments?: Json }[] } | undefined;
	const part = message?.content?.find((one) => one.type === "toolCall" && one.id === input.callId);
	return part === undefined ? undefined : { call: { id: String(part.id), name: String(part.name), arguments: part.arguments ?? {} }, gate };
}

/** Who may wake a call: this computer, the app's additions, or the device that wrote last in its conversation. */
export type Writer = (chat: number) => Promise<string | undefined>;
export const mayWake = async (by: string, chat: number, writer: Writer): Promise<boolean> =>
	by === "host" || by.startsWith("addition:") || (await writer(chat).catch(() => undefined)) === by;

/**
 * Follows the engine's task graph and keeps the `calls` topic: every tool call parked on a key of `app.wake`. Gives
 * `signal`, the one way to wake one.
 */
export async function startCalls(
	harness: Harness,
	context: Context,
	about: { readonly spaceOf: (chat: number) => string | undefined; readonly writer: Writer },
): Promise<{ list: () => readonly Parked[]; signal: (by: string, task: number, key: string, value: Json) => Promise<string>; stop: () => void }> {
	seed("calls", []);
	let parked: Parked[] = [];
	const known = new Map<number, Parked>();
	const refresh = async (graph: Graph) => {
		const waiting = Object.values(graph.tasks).filter(
			(node) => node.kind === TOOL_TASK && node.state.status === "sleeping" && (node.state.signals ?? []).some((one) => one.signal === Wake.name),
		);
		const next: Parked[] = [];
		for (const node of waiting) {
			const keys = (node.state.signals ?? []).filter((one) => one.signal === Wake.name).map((one) => one.key);
			const before = known.get(node.id);
			if (before !== undefined && JSON.stringify(before.keys) === JSON.stringify(keys) && before.until === (node.state.until ?? null)) {
				next.push(before);
				continue;
			}
			const found = await callOf(harness, node.id, context).catch((error: unknown) => (console.error(`the parked call ${node.id} could not be read: ${String(error)}`), undefined));
			if (found === undefined) continue;
			const chat = Number(node.conversationId);
			next.push({ task: node.id, chat, space: about.spaceOf(chat) ?? null, call: found.call.id, tool: found.call.name, args: found.call.arguments, keys, until: node.state.until ?? null, gate: found.gate });
		}
		known.clear();
		for (const one of next) known.set(one.task, one);
		if (JSON.stringify(next) !== JSON.stringify(parked)) publish("calls", next as unknown as Json);
		parked = next;
	};
	const watch = await harness.watchTaskGraph(context);
	await refresh(watch.value as unknown as Graph);
	watch.start(async (call) => {
		if (call.kind === "value") await refresh(call.value as unknown as Graph).catch((error) => console.error(`the parked calls could not be listed: ${String(error)}`));
	});
	return {
		list: () => parked,
		async signal(by, task, key, value) {
			const one = parked.find((call) => call.task === task);
			if (one === undefined) throw new Error(`No call ${task} is waiting.`);
			if (!one.keys.includes(key)) throw new Error(`The call ${task} does not wait on "${key}"; it waits on ${one.keys.map((name) => `"${name}"`).join(", ")}.`);
			if (!(await mayWake(by, one.chat, about.writer))) throw new Error("Only this computer, or the window that wrote in that conversation, can wake its calls.");
			return harness.signal(task as TaskId, Wake, key, value, context);
		},
		stop: () => void watch.stop(),
	};
}

/** Delivers the person's answer to the `ask_question` call parked in `task`. */
export const deliverAnswer = (harness: Harness, task: number, value: { text: string | null; reason?: string }, context: Context): Promise<string> =>
	harness.signal(task as TaskId, Answer, "answer", value.reason === undefined ? { text: value.text } : value, context);

/**
 * An answer a question offers: its `label`, and whatever else was asked with it (`words`, `image`, a mark of the
 * app's own such as `default`). The brain reads only `label` and `image`; the rest is the card's.
 */
export type Choice = { readonly label: string; readonly [more: string]: Json };
/** A question as its call keeps it while parked. */
export type Asked = { readonly id: string; readonly task: number; readonly question: string; readonly choices: readonly Choice[]; readonly extra: Json; readonly at: number };

/** The choices kept with a parked call, read back: before 2026-11-29 a call kept `options`, a list of words. */
const choicesOf = (held: { choices?: unknown; options?: unknown }): Choice[] => {
	const list = Array.isArray(held.choices) ? held.choices : Array.isArray(held.options) ? held.options : [];
	return list.flatMap((one): Choice[] =>
		typeof one === "string" ? [{ label: one }] : typeof one === "object" && one !== null && typeof (one as { label?: unknown }).label === "string" ? [one as Choice] : [],
	);
};

/** The `ask_question` calls parked now, with what each asked: for the `questions` topic after a restart. */
export async function parkedQuestions(harness: Harness, context: Context): Promise<(Asked & { chat: number })[]> {
	const watch = await harness.watchTaskGraph(context);
	const graph = watch.value as unknown as Graph;
	void watch.stop();
	const found: (Asked & { chat: number })[] = [];
	for (const node of Object.values(graph.tasks)) {
		if (node.kind !== TOOL_TASK || node.state.status !== "sleeping" || !(node.state.signals ?? []).some((one) => one.signal === Answer.name)) continue;
		const record = (await harness.getTask(node.id as TaskId, context).catch(() => undefined)) as { state?: { checkpoint?: { checkpoint?: { id?: unknown; question?: unknown; options?: unknown; choices?: unknown; extra?: unknown; at?: unknown } } } } | undefined;
		const held = record?.state?.checkpoint?.checkpoint;
		if (typeof held?.id !== "string" || typeof held.question !== "string") continue;
		found.push({ chat: Number(node.conversationId as ConversationId), task: node.id, id: held.id, question: held.question, choices: choicesOf(held), extra: (held.extra ?? null) as Json, at: typeof held.at === "number" ? held.at : Date.now() });
	}
	return found;
}
