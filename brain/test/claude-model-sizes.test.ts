// Claude models the bundled Anthropic catalogue does not list yet keep their real size and price (the pi-claude-code
// patch in brain/patches/). Opus 5.6 and Sonnet 5.6 were taken for 200k tokens, so the context meter filled five times
// too fast. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
type Model = { id: string; contextWindow: number; maxTokens: number; cost: { input: number; output: number } };
const { modelFromDiscovery, withKnownFacts } = (await jiti.import("@earendil-works/pi-claude-code/src/model-catalog.ts")) as {
	modelFromDiscovery: (row: Record<string, unknown>) => Model;
	withKnownFacts: <M extends { id: string }>(model: M) => M;
};
const size = (value: string, resolvedModel: string, description = "") => {
	const model = modelFromDiscovery({ value, resolvedModel, displayName: value, description, supportsAdaptiveThinking: true });
	return [model.contextWindow, model.maxTokens, model.cost.input, model.cost.output];
};

test("Opus 5.6 and Sonnet 5.6 have a million tokens, under each name Claude Code gives them", () => {
	for (const [value, resolved] of [["opus", "claude-opus-5-6"], ["claude-opus-5-6", "claude-opus-5-6[1m]"], ["default", "claude-opus-5-6[1m]"]])
		assert.deepEqual(size(value, resolved), [1_000_000, 128_000, 4, 20], value);
	assert.deepEqual(size("sonnet", "claude-sonnet-5-6"), [1_000_000, 128_000, 2, 10]);
});

test("a model the catalogue lists keeps what the catalogue says", () => {
	assert.deepEqual(size("claude-opus-5-5", "claude-opus-5-5"), [1_000_000, 128_000, 4, 20]);
	assert.deepEqual(size("claude-haiku-4-5", "claude-haiku-4-5").slice(0, 2), [200_000, 64_000]);
});

test("a model nobody checked keeps the careful guess, and the size its description gives", () => {
	assert.deepEqual(size("claude-new-9", "claude-new-9"), [200_000, 64_000, 0, 0]);
	assert.equal(size("claude-new-9", "claude-new-9", "New 9 with 1M context")[0], 1_000_000);
});

test("a list an older version saved shows the real size before Claude Code answers", async () => {
	const { createClaudeCodeProvider } = (await jiti.import("@earendil-works/pi-claude-code/src/provider.ts")) as {
		createClaudeCodeProvider: () => { getModels: () => readonly Model[]; refreshModels: (context: unknown) => Promise<void> };
	};
	const provider = createClaudeCodeProvider();
	const saved = (id: string) => ({ id, provider: "claude-code", type: "chat", contextWindow: 200_000, maxTokens: 64_000, cost: { input: 0, output: 0 } });
	await provider.refreshModels({
		stored: { models: [saved("claude-opus-5-6"), saved("claude-new-9")], checkedAt: 0 },
		publish: async (one: { update?: () => void }) => (one.update?.(), true),
		allowNetwork: false,
		signal: new AbortController().signal,
	});
	const size = (id: string) => provider.getModels().find((one) => one.id === id)?.contextWindow;
	assert.equal(size("claude-opus-5-6"), 1_000_000);
	assert.equal(size("claude-new-9"), 200_000);
	assert.equal(withKnownFacts(saved("claude-sonnet-5-6")).maxTokens, 128_000);
});
