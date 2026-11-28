// What a tool call's step carries (`reduce` in chat.ts): the start of its input and output, cut on a whole character,
// how long all of it is, its times and timeout. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cut, failed, reduce, timeoutOf } from "../src/chat.ts";

test("a cut never leaves half of an emoji", () => {
	const flag = "🇧🇩";
	const text = `${"a".repeat(3999)}${flag}`;
	const head = cut(text, 4000);
	assert.equal(head, "a".repeat(3999));
	assert.ok(head.isWellFormed());
	// Every cut of text full of surrogate pairs is well formed, wherever it falls.
	const emoji = "x🇮🇳🇪🇸 ok 😀".repeat(50);
	for (let limit = 0; limit <= emoji.length; limit++) assert.ok(cut(emoji, limit).isWellFormed(), `cut at ${limit}`);
	assert.equal(cut("short", 4000), "short");
});

test("timeouts are read in milliseconds", () => {
	assert.equal(timeoutOf("bash", { command: "x", timeout: 1800 }), 1_800_000);
	assert.equal(timeoutOf("bash", { command: "x", timeout: 0 }), undefined);
	assert.equal(timeoutOf("web_fetch", { timeoutMs: 5000 }), 5000);
	assert.equal(timeoutOf("read", { path: "/x" }), undefined);
});

const entry = (id: number, kind: string, message: object, data?: object) => ({ id, kind, model: [message], ...(data ? { data } : {}) });

test("a step carries its input, the start of its output, its size, times and timeout, and stays well formed JSON", () => {
	const output = `${"o".repeat(3999)}🇧🇩${"tail".repeat(2000)}`;
	const entries = [
		entry(1, "app.said", { role: "user", content: "hi", timestamp: 1000 }, { text: "hi", ref: "r1" }),
		entry(2, "pi.assistant", {
			role: "assistant",
			content: [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "seq 1 9", timeout: 60 } }],
			stopReason: "toolUse",
			timestamp: 2000,
			durationMs: 500,
			provider: "p",
			model: "m",
		}),
		entry(3, "pi.tool-result", { role: "toolResult", toolCallId: "t1", toolName: "bash", content: [{ type: "text", text: output }], isError: false, durationMs: 1500, timestamp: 4000 }),
	];
	const view = reduce({ entries: entries as never, docs: {} });
	const step = view.turns[0]?.steps[0];
	assert.ok(step?.kind === "tool");
	assert.equal(step.input, "seq 1 9");
	assert.equal(step.output, "o".repeat(3999));
	assert.equal(step.size, output.length);
	assert.equal(step.startedAt, 2500);
	assert.equal(step.endedAt, 4000);
	assert.equal(step.timeout, 60_000);
	assert.doesNotMatch(JSON.stringify(view), /\\ud83c"/);
});

test("a call its tool parked (pi-durable 1.7's sleeping or waiting slot) is waiting, not running or failed", () => {
	const call = (id: string) => ({ type: "toolCall", id, name: "bash", arguments: { command: "x" } });
	const entries = [
		entry(1, "app.said", { role: "user", content: "hi", timestamp: 1000 }, { text: "hi", ref: "r1" }),
		entry(2, "pi.assistant", { role: "assistant", content: [call("a"), call("b"), call("c")], stopReason: "toolUse", timestamp: 2000, provider: "p", model: "m" }),
	];
	const tools = [
		{ callId: "a", name: "bash", status: "sleeping" },
		{ callId: "b", name: "bash", status: "waiting" },
		{ callId: "c", name: "bash", status: "running", output: "half" },
	];
	const statuses = (docs: object) => reduce({ entries: entries as never, docs: { "pi.live": docs } }).turns[0]?.steps.map((step) => (step.kind === "tool" ? step.status : step.kind));
	assert.deepEqual(statuses({ run: {}, tools }), ["waiting", "waiting", "running"]);
	// With all its work parked a conversation may not count as busy, and a parked call still waits.
	assert.deepEqual(statuses({ tools }), ["waiting", "waiting", "failed"]);
});

test("a run with no model to use says where to connect one, not the engine or its file", () => {
	assert.equal(failed("no_model", "Model anthropic/claude-x is not available"), "Model anthropic/claude-x is not available. Connect a model in Settings › Models, or pick another model in the message field.");
	assert.match(failed("no_model", undefined), /^No model can be used now\. Connect a model in Settings › Models/);
	assert.doesNotMatch(failed("no_model", "No model is configured"), /\bpi\b|config\.json/);
	assert.equal(failed("turn_limit", "x"), "Stopped at the turn limit. x");
});
