import assert from "node:assert/strict";
import { test } from "node:test";
import { modelName } from "../src/model-name.ts";

test("a model Claude Code labels itself is named from its id", () => {
	assert.equal(modelName({ id: "claude-fable-5-2", name: "Fable (Claude Code)" }), "Claude Fable 5.2");
	assert.equal(modelName({ id: "claude-opus-6", name: "Opus (Claude Code)" }), "Claude Opus 6");
	assert.equal(modelName({ id: "claude-haiku-4-5-20251001", name: "Haiku (Claude Code)" }), "Claude Haiku 4.5");
	assert.equal(modelName({ id: "claude-sonnet-6-1[1m]", name: "Sonnet (Claude Code)" }), "Claude Sonnet 6.1");
});

test("an id that is not a Claude model keeps the label, without the suffix", () => {
	assert.equal(modelName({ id: "best", name: "Best (Claude Code)" }), "Best");
});

test("a name from the catalogue stays as it is", () => {
	assert.equal(modelName({ id: "claude-fable-5-1", name: "Claude Fable 5.1" }), "Claude Fable 5.1");
	assert.equal(modelName({ id: "default", name: "Default (Claude Opus 5.5)" }), "Default (Claude Opus 5.5)");
	assert.equal(modelName({ id: "gpt-6.2-sol", name: "GPT-6.2 Sol" }), "GPT-6.2 Sol");
});
