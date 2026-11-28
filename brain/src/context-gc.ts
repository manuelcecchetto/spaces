// Context garbage collection the agent asks for, as pi-context-gc does in pi: when a phase of a long task is done and
// the next one no longer needs its raw reads, logs and test output, the agent calls `compact_context` with a checkpoint
// of what was done and what must survive. The conversation is compacted with that checkpoint as the summarizer's
// instructions, the way pi-context-gc hands it to Pi's compaction.
//
// Pi Durable does the compaction itself (`Conversation.compact`): it summarizes in the background while the run goes
// on and puts the summary in at the next step boundary, so the agent does not stop and nothing has to resume it. The
// call's own arguments are the newest part of the context, which a summary keeps verbatim, so the checkpoint is there
// after the swap as it was written. Durable's own threshold and overflow compaction stay as they are.
//
// When to call it, and which models may not, are the app's (`seed/brain/context-gc.mjs`, through `brain.instructions`
// and `brain.beforeTool`): until 2026-11-27 the guidance and a refusal of every "-sol" model were fixed here.
import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, defineExtension, defineTool, type Extension, type Harness, LiveDoc } from "@earendil-works/pi-durable";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";

export const TOOL = "compact_context";

/** What the agent hands over: the same fields as pi-context-gc's, so guidance written for one fits the other. */
export type Checkpoint = {
	readonly completed_phase: string;
	readonly next_focus: string;
	readonly keep: readonly string[];
	readonly open_loops?: readonly string[];
	readonly ruled_out?: readonly string[];
	readonly verification: readonly string[];
};

function list(title: string, values: readonly string[] | undefined): string {
	if (values === undefined || values.length === 0) return `${title}: none recorded`;
	return `${title}:\n${values.map((value) => `- ${value}`).join("\n")}`;
}

/** The summarizer's instructions: a handoff contract, not a summary of its own (pi-context-gc's `instructions.ts`). */
export function instructions(checkpoint: Checkpoint): string {
	return [
		"This compaction was requested at a semantic phase boundary by the active agent.",
		"Preserve the task state needed to continue accurately after compaction, including user intent, acceptance criteria, exact identifiers and paths, decisions, invariants, edits already made, unresolved dependencies, verification state, and negative search state.",
		"Raw tool logs, superseded file snapshots, repeated reads, completed exploration, and resolved hypotheses may be discarded unless they are required to support a retained decision or an unresolved issue.",
		"Do not reinterpret the task as complete and do not reopen completed work without new evidence.",
		"",
		`Completed phase: ${checkpoint.completed_phase}`,
		`Next focus: ${checkpoint.next_focus}`,
		list("Durable state to retain", checkpoint.keep),
		list("Open loops", checkpoint.open_loops),
		list("Investigated or ruled out", checkpoint.ruled_out),
		list("Verification already performed", checkpoint.verification),
	].join("\n");
}

const text = (value: string) => ({ output: [{ type: "text" as const, text: value }] });

/** The tool. `harness` is the open Harness, read when a call runs. */
export function contextGc(harness: () => Harness): Extension {
	const tool = defineTool({
		name: TOOL,
		description:
			"Request semantic context garbage collection at a real phase boundary. Use only after a coherent phase is complete and the next phase no longer needs its raw reads, logs, test output, or superseded snapshots. This records a task/search checkpoint; the older context is summarized with it in the background and replaced at the next step boundary while you keep working. Do not call merely because context is large, while hypotheses are unresolved, or immediately before the final answer. Call it alone when possible.",
		parameters: obj({
			completed_phase: str({ minLength: 1, description: "The coherent phase that is now complete, including its outcome." }),
			next_focus: str({ minLength: 1, description: "The exact next subtask or working set to continue after compaction." }),
			keep: arr(str({ minLength: 1 }), {
				minItems: 1,
				maxItems: 16,
				description: "Durable decisions, invariants, changed files, identifiers, constraints, and facts the next phase needs.",
			}),
			open_loops: opt(arr(str({ minLength: 1 }), { maxItems: 12 })),
			ruled_out: opt(
				arr(str({ minLength: 1 }), { maxItems: 12, description: "Investigated paths that should not be repeated without new evidence." }),
			),
			verification: arr(str({ minLength: 1 }), {
				minItems: 1,
				maxItems: 12,
				description:
					"Concrete evidence that the completed phase is done: tests, checks, acceptance criteria, or validated conclusions. Put remaining failures in open_loops.",
			}),
		}),
		executionMode: "sequential",
		execute: async (args, api, context: Context) => {
			const id = api.conversationId as ConversationId;
			const live = await api.snapshot(LiveDoc, id, context);
			if ((live?.compactions ?? []).length > 0)
				return text("A compaction is already under way; it will take in this phase too. Go on with next_focus.");
			const conversation = await harness().conversation(id, context);
			if (conversation === undefined) return text("This conversation is not open; nothing was compacted. Go on with next_focus.");
			await conversation.compact(instructions(args), context);
			return text(
				"Semantic checkpoint recorded. The older context is being summarized with it in the background and will be replaced at a step boundary; this checkpoint stays as written. Go on with next_focus now.",
			);
		},
	});
	return defineExtension({
		name: "context_gc",
		tools: [tool],
	});
}
