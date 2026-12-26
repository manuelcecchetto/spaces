// What the window shows of a conversation, reduced here so the app's scripts only draw.
//
// A conversation is a list of turns: what the person said, the work the agent did (thinking, narration and tool
// calls, in order), and the answer. The whole list is sent on every change; entries never change once committed, so
// the scripts key what they draw by `id`. Each turn says what it cost (`usage`), and the view how full the model's
// context is (`context`): what the brain knows is passed on, so the app can show it however it likes. The raw
// entries are `chat.entries`.
import type { AssistantMessage, Message, ToolResultMessage, Usage, UserMessage } from "@earendil-works/pi-ai";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import {
	AssistantEntry,
	CompactionEntry,
	type EntryRecord,
	type LiveRun,
	type LiveState,
	ResetEntry,
	ToolResultEntry,
	UserEntry,
} from "@earendil-works/pi-durable";
import { connectionLoss, lostWords, STALLED, STALLED_AGAIN, stalled, waitingWords } from "./connection-loss.ts";
import { type Picture, pictureAt, pictureOf, upload } from "./files.ts";
import type { Json } from "./rpc.ts";

/** A file the person attached, as the transcript shows it. `src` is what `image(...)` takes. */
export type Shown = { readonly src: string; readonly name: string; readonly image: boolean; readonly tile?: string; readonly folder?: true };

/**
 * The entry a message from the person is placed as, and what it holds: what they wrote and attached, apart from
 * what the model is told around it (where the message comes from, where the files are).
 */
export const SAID = "app.said";
export type Said = {
	readonly text: string;
	/** Names this message before it has an entry, while it waits for the agent to reach it. */
	readonly ref: string;
	/** Sent while the agent was working, to steer that work. */
	readonly steer?: boolean;
	/** Sent while the agent was working, to wait for that work and start the next run (`whenBusy: "followUp"`). */
	readonly followUp?: boolean;
	readonly files?: readonly string[];
	/** Who sent it: "host", a paired device's id, or the brain's own work (`caller()` in rpc.ts). */
	readonly by?: string;
	/** The device behind this message, even through an addition. null is local; absent on older messages. */
	readonly via?: string | null;
};

/** The pictures a text shows, by the reference in its `![](…)` (`pictures`). */
export type Pictures = Readonly<Record<string, Picture>>;

export type Step =
	| { readonly id: string; readonly kind: "thinking" | "text"; readonly text: string; readonly images?: Pictures }
	| {
			readonly id: string;
			/** Something the person said while the agent was working. It belongs to the work it steered. */
			readonly kind: "note";
			readonly text: string;
			readonly files: readonly Shown[];
			readonly by?: string;
			/** Sent, and not yet read: the agent takes it in when the step it is on ends. */
			readonly queued: boolean;
	  }
	| {
			readonly id: string;
			readonly kind: "tool";
			readonly name: string;
			/** What the call is about, such as the path or the command. */
			readonly target: string;
			readonly status: "running" | "waiting" | "done" | "failed";
			/** What it was called with: a bash call's command, else its arguments as JSON. Cut at `INPUT_LIMIT`. */
			readonly input: string;
			/** The start of what the tool returned, cut at `OUTPUT_LIMIT` on a whole character. */
			readonly output: string;
			/** How long all it returned is, in characters: more than `output` holds when it was cut. `chat.output` gives it whole. */
			readonly size: number;
			/** When it started and ended, in milliseconds since the epoch, when that is known. */
			readonly startedAt?: number;
			readonly endedAt?: number;
			/** The timeout the call asked for, in milliseconds (bash's `timeout`, in seconds, and the like). */
			readonly timeout?: number;
			/** The pictures it returned: a screenshot, a picture it read. */
			readonly images?: readonly Picture[];
			/** What the tool set as its details (an addition's `call.details`, while it runs and in its result), for a view of its own. */
			readonly details?: Json;
			/**
			 * The calls a running script made inside this one (code mode's `tools.<name>(…)`), while it runs: each with what it
			 * was called with and, once done, how it ended. The engine drops them when the call settles.
			 */
			readonly nested?: readonly Nested[];
	  };

/** A call a running tool made (`pi.live.nestedTools`). */
export type Nested = {
	readonly id: string;
	readonly name: string;
	readonly status: "pending" | "running" | "sleeping" | "waiting" | "done";
	readonly args: Json;
	readonly output?: string;
	readonly failed?: boolean;
	readonly took?: number;
	readonly error?: string;
	readonly cost?: number;
};

/** Live work on the context beside the run: compactions under way, and the newest that failed. */
export type Compacting = {
	readonly running: readonly { readonly reason: string; readonly blocking: boolean; readonly attempt: number; readonly retryAt?: number; readonly error?: string }[];
	readonly failed: { readonly reason: string; readonly error: string } | null;
};

/** What the model's replies in a turn took, added up. `cost` is in US dollars: what the provider billed when it says, else the catalog price. */
export type TurnUsage = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	/** Of `output`, the tokens spent thinking, when the provider says. */
	reasoning: number;
	cost: number;
	/** How many replies of the model the turn took: one per step of its work. */
	replies: number;
};

/**
 * How full the model's context was after the last reply: what it read (`input` with the cache) and wrote, against the
 * most it can hold. `window` is null when the model is not known.
 */
export type ContextUse = { readonly used: number; readonly window: number | null; readonly model: string };

export type Turn = {
	id: string;
	/** What the person said. Empty for work that started without a message. */
	text: string;
	/** What they attached to it. */
	files: readonly Shown[];
	/** Who sent it (`Said.by`), when that was kept. */
	by?: string;
	/** When the turn started, in milliseconds since the epoch. */
	at: number;
	steps: Step[];
	answer?: { id: string; text: string; images?: Pictures };
	/** Why the turn ended without an answer, or what is being retried. */
	error?: string;
	/**
	 * Where the context was compacted in this turn (`pi.compaction` entries): after `step` steps of its work, for what
	 * `reason` (`manual`: `compact_context` or `chat.compact`; `threshold`: near the limit; `overflow`). What came before
	 * is a summary to the model from then on.
	 */
	compacted?: { readonly id: string; readonly reason: string; readonly at?: number; readonly step: number }[];
	/** When the request that failed is tried again, in milliseconds since the epoch, while it waits to be. */
	/** The reply waits for the network, and goes on by itself: what to say meanwhile. */
	waiting?: string;
	retryAt?: number;
	/** A reply the provider answers later is being polled: when next. */
	pollAt?: number;
	endedAt?: number;
	/** The agent is still working on it. */
	live: boolean;
	/** A follow-up the agent has not reached yet: it waits for the work before it to end. */
	queued?: boolean;
	/** What its replies took, once there was one. */
	usage?: TurnUsage;
	/** The model of its last reply, as `provider/id`, and why that reply ended ("stop", "toolUse", "length", "error"…). */
	model?: string;
	stopReason?: string;
};

export type ChatView = { readonly run: string | null; readonly busy: boolean; readonly turns: readonly Turn[]; readonly context: ContextUse | null; readonly compacting: Compacting };

/** The most a model can hold, by `provider/id`. */
export type WindowOf = (model: string) => number | undefined;

/** What a message sent from a space starts with, which the agent reads and the person does not. */
const FROM_SPACE = /^\[Sent from the space "[^"]*"[^\]]*\]\n\n/;

type View = { readonly entries: readonly EntryRecord[]; readonly docs: Record<string, unknown> };
type Results = Map<string, { failed: boolean; output: string; size: number; images: Picture[]; endedAt: number; took?: number; details?: Json }>;
/** A running call's output and details so far, by its id (`pi.live`'s tool slots), and the calls it made. */
type Running = Map<string, { output?: string; details?: Json; parked?: true; nested?: Nested[] }>;

/** What a step carries of a tool's output and input: the rest is asked for when the person opens it (`chat.output`). */
const OUTPUT_LIMIT = 4_000;
const INPUT_LIMIT = 4_000;

/**
 * The first `limit` characters of `text`, never ending inside a character: a cut between the two halves of an emoji
 * leaves half of it, which JSON writes as a lone `\ud83c`, and the window's reader rejected the whole conversation
 * for it (2026-11-21, a fetched page's flag 🇧🇩 at character 4,000: the conversation showed blank).
 */
export function cut(text: string, limit: number): string {
	if (text.length <= limit) return text;
	const code = text.charCodeAt(limit - 1);
	return text.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit);
}

/** A tool's output as the person reads it: its text, without the notes that came with it for the agent. */
export function outputOf(result: ToolResultMessage, data: unknown): string {
	return result.content.map((part) => (part.type === "text" ? withoutNotes(part.text, data) : "[image]")).join("");
}

/** What a call was made with, as the person reads it: a command as it is, anything else as JSON. */
export function inputOf(name: string, args: Record<string, Json>): string {
	if (name === "bash" && typeof args.command === "string") return args.command;
	return Object.keys(args).length === 0 ? "" : JSON.stringify(args, null, 2);
}

/** The timeout a call asked for, in milliseconds: bash's `timeout` and the like are seconds. None for 0, which is no cap. */
export function timeoutOf(name: string, args: Record<string, Json>): number | undefined {
	const number = (value: Json | undefined) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);
	const seconds = number(name === "bash" ? args.timeout : undefined) ?? number(args.timeoutSeconds) ?? number(args.timeout_seconds);
	return seconds !== undefined ? seconds * 1000 : (number(args.timeoutMs) ?? number(args.timeout_ms));
}

function userText(message: UserMessage): string {
	if (typeof message.content === "string") return message.content;
	return message.content.map((part) => (part.type === "text" ? part.text : "[image]")).join("");
}

/** The argument a person would name the call by. */
function target(args: Record<string, Json>): string {
	for (const key of ["path", "command", "message", "key", "space", "query", "url", "question", "completed_phase"]) {
		const value = args[key];
		if (typeof value === "string") return cut(value.split("\n")[0], 200);
	}
	return "";
}

function addAssistant(
	turn: Turn,
	id: string,
	message: Pick<AssistantMessage, "content" | "stopReason" | "errorMessage" | "timestamp">,
	results: Results | undefined,
	running: boolean,
	slots: Running = new Map(),
): void {
	// A call starts once the reply that makes it is written: its start, and how long writing it took.
	const written = message.timestamp + ((message as { durationMs?: number }).durationMs ?? 0);
	// An answer that more work follows was narration.
	if (turn.answer !== undefined) {
		turn.steps.push({ id: turn.answer.id, kind: "text", text: turn.answer.text });
		turn.answer = undefined;
	}
	const calls = message.content.some((part) => part.type === "toolCall");
	const answer: string[] = [];
	message.content.forEach((part, index) => {
		if (part.type === "thinking" && part.thinking.trim() !== "")
			turn.steps.push({ id: `${id}:${index}`, kind: "thinking", text: part.thinking });
		else if (part.type === "text" && part.text.trim() !== "") {
			if (calls) turn.steps.push({ id: `${id}:${index}`, kind: "text", text: part.text });
			else answer.push(part.text);
		} else if (part.type === "toolCall") {
			const result = results?.get(part.id);
			const slot = result === undefined ? slots.get(part.id) : undefined;
			const details = result?.details ?? slot?.details;
			const nested = result === undefined ? slot?.nested : undefined;
			const args = (part.arguments ?? {}) as Record<string, Json>;
			const timeout = timeoutOf(part.name, args);
			// A call with no result belongs to the run that is working, or to one that ended without finishing it.
			// A call parked by its tool (pi-durable's `sleep` or `wait`) is waiting, not working, and has no output meanwhile.
			const status = result === undefined ? (slot?.parked ? "waiting" : running ? "running" : "failed") : result.failed ? "failed" : "done";
			const startedAt = result?.took !== undefined ? result.endedAt - result.took : status === "running" && results !== undefined ? written : undefined;
			turn.steps.push({
				id: `call:${part.id}`,
				kind: "tool",
				name: part.name,
				target: target(args),
				status,
				input: cut(inputOf(part.name, args), INPUT_LIMIT),
				output: cut(result?.output ?? slot?.output ?? "", OUTPUT_LIMIT),
				size: result?.size ?? slot?.output?.length ?? 0,
				...(startedAt === undefined ? {} : { startedAt }),
				...(result === undefined ? {} : { endedAt: result.endedAt }),
				...(timeout === undefined ? {} : { timeout }),
				...(result !== undefined && result.images.length > 0 ? { images: result.images } : {}),
				...(details === undefined ? {} : { details }),
				...(nested === undefined || nested.length === 0 ? {} : { nested }),
			});
		}
	});
	if (answer.length > 0) turn.answer = { id, text: answer.join("\n\n") };
	// A request that failed is how the turn ends only while nothing came after it: a run that went on, as after a
	// retry, leaves it behind.
	turn.error = message.stopReason === "error" ? (message.errorMessage === undefined ? turn.error : plainError(message.errorMessage)) : undefined;
}

/**
 * A provider's error said plainly. Providers answer with JSON, often JSON inside a string inside JSON, which the
 * transcript showed whole: a wrong key's first message ended on fifteen lines of braces. The deepest "message" is
 * taken, and a refused key or an exhausted plan says where to go next.
 */
export function plainError(text: string): string {
	if (connectionLoss(text) !== undefined) return lostWords(text);
	if (stalled(text)) return STALLED;
	if (/rejected zero-turn history replay/i.test(text)) return "Your Claude Code is too old to continue this conversation. Update it (run “claude update” in a terminal), then send the message again.";
	const message = providerMessage(text);
	const all = text.toLowerCase();
	if (/api[_ ]?key[_ ]?(not valid|invalid)|invalid[_ ]api[_ ]key|incorrect api key|unauthori[sz]ed|\b401\b|authentication/.test(all))
		return `The provider refused the key or sign-in: ${message} Check it in Settings › Models.`;
	if (/quota|rate limit|usage limit|\b429\b|insufficient|billing|credit/.test(all)) return `The provider says the plan or key has run out for now: ${message}`;
	return message === text ? text : `The model request failed: ${message}`;
}

/**
 * The words a provider's error says, out of the JSON it is wrapped in (Gemini nests JSON inside a JSON string), on
 * one line and at most 300 characters; the text as it is when it holds no message.
 */
export function providerMessage(text: string): string {
	/** The deepest `message` of a value, opening JSON kept inside strings as it goes. */
	const deepest = (value: unknown, depth: number): string | undefined => {
		if (depth > 6) return undefined;
		if (typeof value === "string") {
			const at = value.indexOf("{");
			if (at < 0) return undefined;
			try {
				return deepest(JSON.parse(value.slice(at)), depth + 1);
			} catch {
				return undefined;
			}
		}
		if (value === null || typeof value !== "object") return undefined;
		const record = value as Record<string, unknown>;
		const own = typeof record.message === "string" ? record.message : undefined;
		for (const inner of [record.message, record.error, record.detail]) {
			const found = deepest(inner, depth + 1);
			if (found !== undefined) return found;
		}
		return own ?? (typeof record.detail === "string" ? record.detail : undefined);
	};
	const found = deepest(text, 0);
	if (found === undefined) return text;
	const message = found.replace(/\s+/g, " ").trim();
	return message.length > 300 ? `${cut(message, 297)}…` : message;
}

const FAILURES: Record<string, string> = {
	// pi-durable's detail ("Model x/y is not available") goes first here: the words after it say what to do.
	no_model: "Connect a model in Settings › Models, or pick another model in the message field.",
	model_error: "The model request failed.",
	turn_limit: "Stopped at the turn limit.",
	interrupted: "Interrupted.",
	restart_limit: "Stopped after repeated restarts.",
	faulted: "The run stopped because of an error in Spaces. Send the message again to go on.",
	orphaned: "The run could not go on after Spaces was updated. Send the message again to go on.",
	nothing_to_answer: "There was nothing new to answer.",
};

/** The words a run that failed ends its turn with. Exported for the tests. */
export function failed(reason: string, detail: string | undefined): string {
	const words = FAILURES[reason] ?? `The run ended: ${reason}.`;
	if (detail === undefined) return reason === "no_model" ? `No model can be used now. ${words}` : words;
	return reason === "no_model" ? `${detail.replace(/\.?$/, ".")} ${words}` : `${words} ${detail}`;
}

const shown = (files: readonly string[] | undefined): Shown[] =>
	(files ?? []).flatMap((src) => {
		const file = upload(src);
		return file === undefined ? [] : [{ src: file.src, name: file.name, image: file.image, tile: file.tile, ...(file.folder ? { folder: true as const } : {}) }];
	});

const said = (entry: EntryRecord): Said | undefined => (entry.kind === SAID ? (entry.data as unknown as Said) : undefined);

const byOf = (said: Said): { by?: string } => (said.by === undefined ? {} : { by: said.by });

/** Continuing a failed run may reuse its first entry, but not its starting submission. During afterRun only the
 * generation task remains; a Stop of that phase still names exactly the task it was pressed for. */
export const runName = (run: LiveRun): string => run.inputs?.[0] === undefined ? `task:${run.taskId}` : `input:${run.inputs[0]}`;

/** The messages of the person that have an entry, by their `ref`. */
export const placed = (view: View): Set<string> =>
	new Set(view.entries.flatMap((entry) => said(entry)?.ref ?? []));

/**
 * @param waiting Messages sent while the agent was working that it has not reached yet. They show at once, at the
 * end of the work, so that what the person wrote never disappears.
 */
export function reduce(view: View, waiting: readonly (Said & { readonly at?: number })[] = [], windowOf: WindowOf = () => undefined): ChatView {
	const live = (view.docs["pi.live"] ?? {}) as LiveState;
	const busy = live.run !== undefined;
	// The conversation the person sees starts at the newest reset.
	let entries = view.entries;
	const reset = entries.findLastIndex((entry) => ResetEntry.is(entry));
	if (reset >= 0) entries = entries.slice(reset + 1);

	const results: Results = new Map();
	for (const entry of entries) {
		if (!ToolResultEntry.is(entry)) continue;
		const result = entry.model?.[0] as ToolResultMessage | undefined;
		if (result === undefined) continue;
		const output = outputOf(result, entry.data);
		const images = result.content.flatMap((part) => (part.type === "image" ? (pictureOf(part.data, part.mimeType) ?? []) : []));
		const took = (result as { durationMs?: number }).durationMs;
		const details = (result as { details?: Json }).details;
		results.set(result.toolCallId, {
			failed: result.isError,
			output: cut(output, OUTPUT_LIMIT),
			size: output.length,
			images,
			endedAt: result.timestamp,
			...(typeof took === "number" ? { took } : {}),
			...(details === undefined || details === null ? {} : { details }),
		});
	}

	// A call that is running shows what it has written so far: a command's lines, an addition's `call.output`.
	const slots: Running = new Map();
	// A parked call (`sleeping` or `waiting`) is told apart, whether or not the run counts as busy meanwhile.
	for (const slot of live.tools ?? []) {
		if (slot.status === "sleeping" || slot.status === "waiting") slots.set(slot.callId, { parked: true, ...(slot.details === undefined ? {} : { details: slot.details as Json }) });
		else if (busy && slot.status === "running" && (slot.output !== undefined || slot.details !== undefined))
			slots.set(slot.callId, { ...(slot.output === undefined ? {} : { output: slot.output }), ...(slot.details === undefined ? {} : { details: slot.details as Json }) });
	}
	// What a script running inside a call has called so far, under that call.
	for (const one of live.nestedTools ?? []) {
		const [top] = one.callId.split("/");
		if (top === undefined) continue;
		const summary = one.summary;
		const nested: Nested = {
			id: one.callId,
			name: one.name,
			status: one.status,
			args: (one.arguments ?? {}) as Json,
			...(one.output === undefined ? {} : { output: cut(one.output, OUTPUT_LIMIT) }),
			...(summary === undefined ? {} : { failed: summary.isError }),
			...(summary?.durationMs === undefined ? {} : { took: summary.durationMs }),
			...(summary?.error === undefined ? {} : { error: summary.error }),
			...(typeof summary?.usage?.cost?.total === "number" ? { cost: summary.usage.cost.total } : {}),
		};
		const slot = slots.get(top) ?? {};
		slots.set(top, { ...slot, nested: [...(slot.nested ?? []), nested] });
	}
	const compacting: Compacting = {
		running: (live.compactions ?? []).map((one) => ({
			reason: one.trigger,
			blocking: one.blocking,
			attempt: one.attempt,
			...(one.retry === undefined ? {} : { retryAt: one.retry.at, error: one.retry.error }),
		})),
		failed: live.compactionFailure === undefined ? null : { reason: live.compactionFailure.trigger, error: live.compactionFailure.error },
	};
	const turns: Turn[] = [];
	let context: ContextUse | null = null;
	// What the agent says is named by its turn and its place in it, not by its entry: while it is being written it
	// has no entry yet, and a name that changed when it got one would make the window draw it anew.
	const spoken = new Map<Turn, number>();
	const naming = (turn: Turn, committed: boolean): string => {
		const nth = spoken.get(turn) ?? 0;
		if (committed) spoken.set(turn, nth + 1);
		return `${turn.id}.${nth}`;
	};
	// A display-only answer can arrive between two steps of an ordinary run.
	// Never attach that run's generation, tools, usage or errors to the note.
	let ordinaryIndex = -1;
	const ordinary = (): Turn | undefined => turns[ordinaryIndex];
	const open = (id: string, text: string, at: number, files: readonly Shown[] = [], by?: string): Turn => {
		const turn: Turn = { id, text, files, at, steps: [], live: false, ...(by === undefined ? {} : { by }) };
		turns.push(turn);
		ordinaryIndex = turns.length - 1;
		return turn;
	};
	for (const entry of entries) {
		if (entry.kind === "app.borrowed") {
			const data = entry.data as { input?: unknown; text?: unknown; at?: unknown } | undefined;
			if (typeof data?.input === "string" && typeof data.text === "string") {
				const id = `borrowed:${entry.id}`;
				const at = typeof data.at === "number" ? data.at : 0;
				turns.push({ id, text: data.input, at, endedAt: at, files: [], steps: [], live: false,
					answer: { id: `${id}.0`, text: data.text } });
			}
			continue;
		}
		const message = entry.model?.[0];
		const mine = said(entry);
		const last = ordinary();
		if (mine !== undefined && message?.role === "user") {
			// A message that steered work is part of that work: the turn goes on, and so does its clock.
			if (mine.steer === true && last !== undefined && last.answer === undefined && last.error === undefined)
				last.steps.push({ id: `note:${mine.ref ?? entry.id}`, kind: "note", text: mine.text, files: shown(mine.files), queued: false, ...byOf(mine) });
			else open(mine.ref?.startsWith("ui:") ? `said:${mine.ref}` : String(entry.id), mine.text, message.timestamp, shown(mine.files), mine.by);
		} else if (UserEntry.is(entry) && message?.role === "user" && userText(message).startsWith(FROM_APP)) {
			// The app keeping the run going (`brain.onYield`, such as a task that is not done): the same work goes on, in the same turn.
		} else if (UserEntry.is(entry) && message?.role === "user")
			// Conversations from before messages had an entry of their own.
			open(String(entry.id), userText(message).replace(FROM_SPACE, ""), message.timestamp);
		else if (AssistantEntry.is(entry) && message?.role === "assistant") {
			const turn = ordinary() ?? open(String(entry.id), "", message.timestamp);
			addAssistant(turn, naming(turn, true), message, results, busy, slots);
			turn.endedAt = message.timestamp;
			count(turn, message);
			if (message.usage !== undefined && message.usage.totalTokens > 0) context = contextOf(message, windowOf);
		} else if (CompactionEntry.is(entry)) {
			// Where the context was compacted: a mark in the work of the turn it happened in.
			const turn = ordinary() ?? open(String(entry.id), "", (message as { timestamp?: number } | undefined)?.timestamp ?? 0);
			const at = (message as { timestamp?: number } | undefined)?.timestamp;
			(turn.compacted ??= []).push({ id: `compaction:${entry.id}`, reason: String((entry.data as { reason?: string } | undefined)?.reason ?? "manual"), ...(at === undefined ? {} : { at }), step: turn.steps.length });
			// The context is smaller from now on, but no reply has said by how much yet: until the next one does, it is
			// the summary and what was kept, estimated. Waiting for that reply left the meter full for minutes, or for
			// good when the conversation went idle after the compaction.
			const before = context as ContextUse | null;
			if (before !== null) context = { used: compactedSize(entries, entry), window: before.window, model: before.model };
		} else if (ToolResultEntry.is(entry) && message !== undefined) {
			// A turn that was stopped ends with a tool's result, not with words.
			const turn = ordinary();
			if (turn !== undefined) turn.endedAt = message.timestamp;
		}
	}

	const last = ordinary();
	if (last !== undefined) {
		const partial = live.generation?.message as AssistantMessage | undefined;
		if (partial !== undefined) addAssistant(last, naming(last, false), partial, undefined, true);
		for (const note of waiting)
			if (note.followUp !== true) last.steps.push({ id: `note:${note.ref}`, kind: "note", text: note.text, files: shown(note.files), queued: true, ...byOf(note) });
		const retry = live.generation?.retry;
		if (retry !== undefined) {
			if (connectionLoss(retry.error) === undefined) last.error = stalled(retry.error) ? STALLED_AGAIN : `Retrying: ${plainError(retry.error)}`;
			else last.waiting = waitingWords(retry.error);
			last.retryAt = retry.at;
		}
		const deferred = live.generation?.deferred;
		if (deferred !== undefined) last.pollAt = deferred.pollAt;
		const failure = live.runFailure;
		if (!busy && failure !== undefined && failure.reason !== "aborted" && failure.reason !== "reset")
			last.error = failure.reason === "model_error" && failure.detail !== undefined ? plainError(failure.detail) : failed(failure.reason, failure.detail);
		last.live = busy;
		if (busy) last.endedAt = undefined;
	}
	// A follow-up waits for the work before it to end, and is a turn of its own from the start: shown after the work,
	// queued, until the run it starts places it.
	for (const next of waiting)
		if (next.followUp === true)
			open(next.ref.startsWith("ui:") ? `said:${next.ref}` : `queued:${next.ref}`, next.text, next.at ?? last?.at ?? 0, shown(next.files), next.by).queued = true;
	for (const turn of turns) {
		turn.steps = turn.steps.map((step) => (step.kind === "text" ? withPictures(step) : step));
		// An external answer cannot request reads of pictures on this computer.
		if (turn.answer !== undefined && !turn.id.startsWith("borrowed:")) turn.answer = withPictures(turn.answer);
	}
	return { busy, turns, context, compacting, run: live.run ? runName(live.run) : null };
}

/**
 * A tool result's text without the notes of a folder that came with it (`folder-notes.ts`): they are for the agent, and
 * the person sees the tool's own output. A remark block left with nothing else in it goes too.
 */
/** The code of a note an addition added after a tool call (`brain.afterTool` in additions.ts), left out like the folder notes. */
/** How a message from the app to the agent starts: a run an addition keeps going (`brain.onYield`). */
export const FROM_APP = "[From the app, not the person]";
export const NOTE_CODE = "addition_note";

export function withoutNotes(text: string, data: unknown): string {
	if (!text.startsWith("<harness>")) return text;
	const diagnostics = (data as { diagnostics?: { code?: string; severity?: string; message?: string }[] } | undefined)?.diagnostics ?? [];
	let rest = text;
	for (const one of diagnostics) if ((one.code === "folder_notes" || one.code === NOTE_CODE) && one.message !== undefined) rest = rest.replace(`[${one.severity ?? "info"}] ${one.message}`, "");
	return /^<harness>\s*<\/harness>\s*$/.test(rest) ? "" : rest;
}

/** A local picture a text references, `![alt](reference)`: the reference, without a title after it. */
const PICTURE = /!\[[^\]]*\]\(\s*(<[^>]+>|(?:\/|~\/|file:\/\/|[A-Za-z]:[\\/])[^)\n]+?|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

/** A text with the pictures on this Mac that it references, for the window to draw where they stand. */
function withPictures<T extends { text: string; images?: Pictures }>(part: T): T {
	const images: Record<string, Picture> = {};
	// A reference inside a fenced block is code to read, not a picture: the window shows it as text (`prose` in
	// seed/lib/pictures.js, which fences the same way), and one collected here was drawn again after the answer.
	let fenced = false;
	for (const line of part.text.split("\n")) {
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		if (fenced) continue;
		for (const [, reference] of line.matchAll(PICTURE)) {
			const picture = reference === undefined ? undefined : pictureAt(reference);
			if (picture !== undefined && reference !== undefined) images[reference] = picture;
		}
	}
	return Object.keys(images).length === 0 ? part : { ...part, images };
}

/** Adds a reply's usage to its turn's. @param message A committed reply. */
function count(turn: Turn, message: AssistantMessage): void {
	turn.model = `${message.provider}/${message.model}`;
	turn.stopReason = message.stopReason;
	const usage: Usage | undefined = message.usage;
	if (usage === undefined) return;
	const sum = (turn.usage ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, replies: 0 });
	sum.input += usage.input;
	sum.output += usage.output;
	sum.cacheRead += usage.cacheRead;
	sum.cacheWrite += usage.cacheWrite;
	sum.reasoning += usage.reasoning ?? 0;
	sum.cost += usage.cost?.total ?? 0;
	sum.replies += 1;
}

/**
 * How big the context is right after a compaction: its summary and the entries it kept (from its `head`), estimated
 * message by message. Not `estimateContextTokens`, which starts from the newest reply's usage, and that reply's usage
 * is of the context before the compaction.
 */
export function compactedSize(entries: readonly EntryRecord[], compaction: EntryRecord): number {
	const head = compaction.head;
	let used = 0;
	for (const one of entries) {
		if (one.id === compaction.id || (head !== undefined && one.id >= head && one.id < compaction.id))
			for (const message of one.model ?? []) used += estimateMessageTokens(message as Message);
	}
	return used;
}

/** How full the context was after a reply: all it read, cached or not, and what it wrote, which the next reply reads. */
function contextOf(message: AssistantMessage, windowOf: WindowOf): ContextUse {
	const usage = message.usage;
	const model = `${message.provider}/${message.model}`;
	return { used: usage.input + usage.cacheRead + usage.cacheWrite + usage.output, window: windowOf(model) ?? null, model };
}
