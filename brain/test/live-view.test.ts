// What the view passes on of the engine's live state and entries (`reduce` in chat.ts): a compaction marked where it
// happened, compactions under way and the newest that failed, a script's nested calls under its call, and when a failed
// request is tried again. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { reduce } from "../src/chat.ts";

const said = (id: number, text: string) => ({ id, conversationId: 1, kind: "app.said", data: { text, ref: `r${id}` }, model: [{ role: "user", content: text, timestamp: id }] });
const call = (id: number, callId: string) => ({
	id,
	conversationId: 1,
	kind: "pi.assistant",
	model: [{ role: "assistant", provider: "p", model: "m", content: [{ type: "toolCall", id: callId, name: "codemode", arguments: { code: "x" } }], stopReason: "toolUse", timestamp: id, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { total: 0 } } }],
});
const compaction = (id: number) => ({ id, conversationId: 1, kind: "pi.compaction", data: { reason: "threshold" }, model: [{ role: "user", content: "summary", timestamp: id }] });

test("a compaction is marked in the turn it happened in, after the steps before it", () => {
	const view = reduce({ entries: [said(1, "go"), call(2, "c1"), compaction(3)] as never, docs: {} });
	assert.deepEqual(view.turns[0].compacted, [{ id: "compaction:3", reason: "threshold", at: 3, step: 1 }]);
	assert.equal(view.turns[0].steps.length, 1, "no step is added for it");
	assert.equal(view.turns.length, 1, "it opens no turn of its own");
});

test("compactions under way and the newest failure, nested calls of a script, and the retry's time", () => {
	const live = {
		run: { taskId: 9, inputs: [], turns: 1 },
		generation: { attempt: 2, retry: { at: 5_000, error: "503" }, deferred: { pollAt: 6_000 } },
		tools: [{ callId: "c1", name: "codemode", status: "running" }],
		nestedTools: [
			{ callId: "c1/a", parentCallId: "c1", parentTaskId: 3, taskId: 4, name: "read", status: "done", arguments: { path: "x" }, summary: { isError: false, durationMs: 12, usage: { cost: { total: 0.5 } } } },
			{ callId: "c1/b", parentCallId: "c1", parentTaskId: 3, taskId: 5, name: "bash", status: "running", arguments: { command: "ls" }, output: "a\nb" },
		],
		compactions: [{ taskId: 7, trigger: "manual", blocking: false, attempt: 1, retry: { at: 4_000, error: "busy" } }],
		compactionFailure: { taskId: 6, trigger: "overflow", error: "too long" },
	};
	const view = reduce({ entries: [said(1, "go"), call(2, "c1")] as never, docs: { "pi.live": live } });
	assert.deepEqual(view.compacting, {
		running: [{ reason: "manual", blocking: false, attempt: 1, retryAt: 4_000, error: "busy" }],
		failed: { reason: "overflow", error: "too long" },
	});
	const step = view.turns[0].steps[0] as { nested?: { id: string; status: string; args: unknown; took?: number; cost?: number; output?: string }[] };
	assert.deepEqual(
		step.nested?.map((one) => [one.id, one.status, one.took, one.cost, one.output]),
		[
			["c1/a", "done", 12, 0.5, undefined],
			["c1/b", "running", undefined, undefined, "a\nb"],
		],
	);
	assert.deepEqual(step.nested?.[1]?.args, { command: "ls" });
	assert.equal(view.turns[0].retryAt, 5_000);
	assert.equal(view.turns[0].pollAt, 6_000);
	assert.equal(view.turns[0].error, "Retrying: 503");
});

test("with nothing live, nothing extra is said", () => {
	const view = reduce({ entries: [said(1, "go")] as never, docs: {} });
	assert.deepEqual(view.compacting, { running: [], failed: null });
	assert.equal(view.turns[0].compacted, undefined);
	assert.equal(view.turns[0].retryAt, undefined);
});

test("after a compaction the context is the summary and what was kept, until the next reply says", () => {
	const big = (id: number) => ({ ...call(id, `c${id}`), model: [{ ...call(id, `c${id}`).model[0], usage: { input: 150_000, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 150_001, cost: { total: 0 } } }] });
	const summary = { ...compaction(4), head: 3, model: [{ role: "user", content: "x".repeat(4_000), timestamp: 4 }] };
	const after = reduce({ entries: [said(1, "go"), big(2), big(3), summary] as never, docs: {} }, [], () => 200_000);
	assert.ok(after.context !== null && after.context.used < 5_000, `estimated from the summary and the kept reply, not 150k (${after.context?.used})`);
	assert.equal(after.context?.window, 200_000);
	const next = reduce({ entries: [said(1, "go"), big(2), big(3), summary, call(5, "c5")] as never, docs: {} }, [], () => 200_000);
	assert.equal(next.context?.used, 2, "the next reply's usage wins");
});
