// The questions addition (seed/brain/questions.mjs): when a question answers itself, and with what.
import assert from "node:assert/strict";
import { test } from "node:test";
import install, { limit } from "../../seed/brain/questions.mjs";

const asked = (more: object) => ({ chat: 1, id: "q", question: "Which?", at: 1_000, choices: [{ label: "A" }, { label: "B", default: true }], extra: { timeout: 60 }, ...more });

test("a question with a time limit answers itself with its default, counted from when it was asked", () => {
	assert.deepEqual(limit(asked({})), { until: 61_000, answer: "B", label: "B" });
	assert.deepEqual(limit(asked({ choices: [{ label: "A" }, { label: "B" }] })), { until: 61_000, answer: "A", label: "A" }, "the first answer when none is the default");
	assert.deepEqual(limit(asked({ choices: [{ label: "Go", value: "go ahead", default: true }] })), { until: 61_000, answer: "go ahead", label: "Go" }, "an answer's value is what the agent is told");
	assert.equal(limit(asked({ extra: { timeout: 1 } }))?.until, 6_000, "never shorter than five seconds");
});

test("a question without a limit, without answers, or for a secret just waits", () => {
	for (const more of [{ extra: null }, { extra: {} }, { extra: { timeout: "60" } }, { extra: { timeout: 0 } }, { extra: { timeout: Number.NaN } }, { choices: [] }, { choices: undefined }, { secret: true }])
		assert.equal(limit(asked(more)), undefined, JSON.stringify(more));
});

test("Keep waiting only confirms for a still-pending timer before its deadline", () => {
  let follow: any, hold: any, stop: any, timers = {};
  install({ topic: () => ({ get: () => timers, set: (value: object) => { timers = value; } }),
    method: (_: string, f: Function) => { hold = f; }, follow: (_: string, f: Function) => { follow = f; },
    onStop: (f: Function) => { stop = f; }, wrapTool: () => {} });
  try {
    follow([asked({})]); assert.throws(() => hold({ chat: 1, question: "q" }), /expired|too late/i);
    follow([asked({ at: Date.now() })]); assert.throws(() => hold({ chat: 1, question: "other" }), /waiting/);
    hold({ chat: 1, question: "q" }); assert.deepEqual(timers, {});
    follow([]); assert.throws(() => hold({ chat: 1, question: "q" }), /waiting/);
  } finally { stop(); }
});
