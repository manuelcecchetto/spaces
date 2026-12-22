// A changed prompt section stays in place for Claude Opus 5.6 (the pi-claude-code patch in brain/patches/). Claude Code
// offered the model before the bundled Anthropic catalogue listed it, so each change was folded into the leading
// prompt and the whole conversation was cached again. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { modelFromDiscovery, supportsNativeToolChanges } = (await jiti.import("@earendil-works/pi-claude-code/src/model-catalog.ts")) as {
	modelFromDiscovery: (row: Record<string, unknown>) => { id: string };
	supportsNativeToolChanges: (id: string) => boolean;
};
const { prepareNativeTranscript } = (await jiti.import("@earendil-works/pi-claude-code/src/transcript.ts")) as {
	prepareNativeTranscript: (messages: unknown[], supported: boolean) => { systemInjections: unknown[] } | undefined;
};
const row = (value: string, resolvedModel: string) => ({ value, resolvedModel, displayName: value, description: "", supportsAdaptiveThinking: true });

test("Opus 5.6 takes changes in the middle of a conversation, under each name Claude Code gives it", () => {
	for (const one of [row("opus", "claude-opus-5-6"), row("claude-opus-5-6", "claude-opus-5-6[1m]"), row("default", "claude-opus-5-6[1m]")])
		assert.equal(supportsNativeToolChanges(modelFromDiscovery(one).id), true, one.value);
});

test("a model nobody checked still has its changes folded", () => {
	assert.equal(supportsNativeToolChanges(modelFromDiscovery(row("claude-new-9", "claude-new-9")).id), false);
});

test("a changed section is sent where it happened", () => {
	const messages = [
		{ role: "system", content: "Base", sections: { status: "worked" }, toolsAdded: [{ name: "look", description: "", parameters: { type: "object", properties: {} } }], timestamp: 1 },
		{ role: "user", content: "Hello", timestamp: 2 },
		{ role: "system", content: "", sections: { status: "failed" }, timestamp: 3 },
	];
	assert.equal(prepareNativeTranscript(messages, supportsNativeToolChanges("claude-opus-5-6"))?.systemInjections.length, 1);
});
