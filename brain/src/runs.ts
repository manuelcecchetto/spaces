// The sessions `agent.run` starts: a conversation of their own each, answered in the background and never listed with
// the chats. The brain keeps a record of each (the `runs` topic and the `app.runs` document), so a person can ask for
// a panel of background runs with their spend, follow one as it works (`chat.watch` and `chat.entries` read its
// conversation), and get its answer after a restart of the brain: the engine carries the run on, and the record is
// settled when it ends. What the runs are for (a subagent, a fan-out, a summary button) is the app's.
import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { AssistantEntry, type Conversation, type ConversationId, defineDoc, type Harness, type SubmissionId, UsageDoc } from "@earendil-works/pi-durable";
import { writerDevice } from "./device.ts";
import type { Json } from "./rpc.ts";
import { publish, seed } from "./topics.ts";

/** What a run cost: tokens and US dollars, summed over its models. */
export type RunUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };
export type RunStatus = "running" | "done" | "failed" | "stopped";
/** One run as the `runs` topic lists it. */
export type Run = {
	/** The name its caller gave it (`id` of `agent.run`), for `agent.stop`; null for none. */
	name: string | null;
	/** Its conversation, which `chat.entries`, `chat.watch` and `chat.output` read. */
	chat: number;
	space: string | null;
	/** The conversation that started it (a chat, or another run's), so a window can show it under that one; null for none. */
	parent: number | null;
	/** Who started it, as `caller()` says: "host", a device's id, `agent:<chat>`, `addition:<file>`. */
	by: string | null;
	/** Frozen at creation, not the parent’s current device. */
	via?: string | null;
	/** The start of what it was asked, to name it by when it has no name. */
	title: string | null;
	model: string | null;
	status: RunStatus;
	startedAt: number;
	endedAt: number | null;
	usage: RunUsage | null;
	/** Its answer once done, why it failed once failed. */
	text: string | null;
	error: string | null;
	/** Its submission, to wait for it again after a restart. */
	submission: number;
};

/** How many runs the record keeps, the newest; one still at work is never dropped, or it could not be stopped or settled. */
export const KEPT = 100;

const Runs = defineDoc<{ runs: Run[] }>({
	kind: "app.runs",
	version: 1,
	scope: "session",
	initial: () => ({ runs: [] }),
	checkpointWhen: () => true,
});

const empty = (): RunUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });

/** The answer text of a settled run's answer entry. */
const textOf = (message: AssistantMessage | undefined): string => (message?.content ?? []).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

export class RunStore {
	private runs: Run[] = [];
	private readonly harness: Harness;
	private readonly context: Context;

	constructor(harness: Harness, context: Context) {
		this.harness = harness;
		this.context = context;
	}

	/** Reads the record, and waits again for the runs a restart cut off, which the engine carries on. */
	async load(): Promise<void> {
		this.runs = structuredClone((await this.harness.snapshot(Runs, this.context))?.runs ?? []) as Run[];
		seed("runs", this.list());
		for (const run of this.runs.filter((one) => one.status === "running")) void this.settle(run.chat).catch((error) => console.error(`the run of chat ${run.chat} could not be followed after the restart: ${String(error)}`));
	}

	/** Whether a conversation is a run's, so it can be read as a chat's is. */
	has(chat: number): boolean {
		return this.runs.some((run) => run.chat === chat);
	}

	deviceOf(chat: number): string | null | undefined {
		const run = this.runs.find(run => run.chat === chat);
		// A local shell could have started a child for a paired device.
		if (run?.via === undefined && run?.parent != null && run.by === "host") return undefined;
		return writerDevice(run);
	}

	/** The space a run's conversation works for, as a chat's space is known. */
	spaceOf(chat: number): string | undefined {
		return this.runs.find((run) => run.chat === chat)?.space ?? undefined;
	}

	/** Every run kept, as a search lists it beside the chats. */
	records(): { chat: number; title: string | null; space: string | null; startedAt: number }[] {
		return this.runs.map((run) => ({ chat: run.chat, title: run.title ?? null, space: run.space ?? null, startedAt: run.startedAt }));
	}

	/** The chat of the run under way with this name, also one a restart carried on. */
	chatOf(name: string): number | undefined {
		return this.runs.find((run) => run.name === name && run.status === "running")?.chat;
	}

	private list(): Json {
		// A record from before runs said who started them has no parent.
		return this.runs.map(({ submission: _, ...run }) => ({ ...run, parent: run.parent ?? null, by: run.by ?? null, title: run.title ?? null })) as unknown as Json;
	}

	private async save(): Promise<void> {
		const runs = this.runs;
		await this.harness.commit(async (tx) => {
			(await tx.doc(Runs)).runs = structuredClone(runs);
		}, this.context);
		publish("runs", this.list());
	}

	/** Records a run that started, keeping the newest `KEPT`. */
	async start(run: Omit<Run, "status" | "endedAt" | "usage" | "text" | "error" | "parent" | "by" | "title"> & Partial<Pick<Run, "parent" | "by" | "title">>): Promise<void> {
		const started: Run = { parent: null, by: null, title: null, ...run, status: "running", endedAt: null, usage: null, text: null, error: null };
		let over = this.runs.length + 1 - KEPT;
		this.runs = [...this.runs.filter((one) => one.status === "running" || over-- <= 0), started];
		await this.save();
	}

	/** What a conversation spent so far, from the engine's own ledger of it. */
	async usage(chat: number): Promise<RunUsage> {
		const state = await this.harness.snapshot(UsageDoc, chat as ConversationId, this.context);
		const total = empty();
		for (const one of Object.values(state?.models ?? {}) as unknown as { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total?: number } }[]) {
			total.input += one.input;
			total.output += one.output;
			total.cacheRead += one.cacheRead;
			total.cacheWrite += one.cacheWrite;
			total.cost += one.cost?.total ?? 0;
		}
		return total;
	}

	/**
	 * Waits for a run's submission to settle and records how it ended; resolves with its answer, or rejects with why it
	 * has none. Also after a restart, from the submission's id.
	 */
	async settle(chat: number): Promise<{ text: string; usage: RunUsage }> {
		const run = this.runs.find((one) => one.chat === chat);
		if (run === undefined) throw new Error(`there is no run of chat ${chat}`);
		const conversation = (await this.harness.conversation(chat as ConversationId, this.context)) as Conversation | undefined;
		const submission = await this.harness.submission(run.submission as unknown as SubmissionId, this.context);
		if (conversation === undefined || submission === undefined) {
			await this.end(chat, "failed", null, "its session is gone");
			throw new Error("the session ended without an answer: its session is gone");
		}
		const settled = await submission.wait(this.context);
		const usage = await this.usage(chat).catch(() => null);
		if (settled.status !== "done" || settled.type !== "input") {
			const reason = "reason" in settled && typeof settled.reason === "string" ? settled.reason : "no answer";
			await this.end(chat, reason === "aborted" ? "stopped" : "failed", null, reason, usage);
			throw new Error(`the session ended without an answer: ${reason}`);
		}
		const entry = await conversation.commit((tx) => tx.entry(AssistantEntry, settled.answer), this.context);
		const text = textOf(entry?.model?.[0] as AssistantMessage | undefined);
		await this.end(chat, "done", text, null, usage);
		return { text, usage: usage ?? empty() };
	}

	/** Told when a run ends, whatever it ended on (the recall index catches up). */
	onEnd: () => void = () => {};

	private async end(chat: number, status: RunStatus, text: string | null, error: string | null, usage: RunUsage | null = null): Promise<void> {
		const run = this.runs.find((one) => one.chat === chat);
		if (run === undefined) return;
		this.onEnd();
		Object.assign(run, { status, text, error, usage, endedAt: Date.now() });
		await this.save();
	}

	/** Records a run that could not be submitted at all. */
	async fail(chat: number, error: string): Promise<void> {
		await this.end(chat, "failed", null, error);
	}
}
