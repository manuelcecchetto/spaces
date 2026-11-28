// The pi-claude-code patch (brain/patches/): a tool result marked as an error goes to Claude as text only. Anthropic
// rejects an image in an error result ("all content must be type `text` if `is_error`"), Claude Code drops it, and
// the relay, which matches Pi's blocks to Claude Code's, threw "Claude Code request lost a image block" on every
// later request of that conversation. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createJiti } from "jiti";

// Node does not strip TypeScript under node_modules; the brain loads the package with jiti too.
const jiti = createJiti(import.meta.url);
const { prepareFrames } = (await jiti.import("@earendil-works/pi-claude-code/src/transcript.ts")) as {
	prepareFrames: (messages: unknown[]) => { type: string; message: { content: { type: string; content?: unknown; is_error?: boolean }[] } }[];
};

const image = { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" };
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const conversation = (isError: boolean) => [
	{ role: "user", content: "Take a screenshot.", timestamp: 1 },
	{ role: "assistant", content: [{ type: "toolCall", id: "toolu_1", name: "shot", arguments: {} }], api: "x", provider: "x", model: "x", usage, stopReason: "toolUse", timestamp: 2 },
	{ role: "toolResult", toolCallId: "toolu_1", toolName: "shot", content: [{ type: "text", text: "step 3 failed" }, image, { type: "text", text: "window 1366x785" }], isError, timestamp: 3 },
];
const result = (isError: boolean) => {
	const users = prepareFrames(conversation(isError)).filter((frame) => frame.type === "user");
	return users.at(-1)?.message.content.find((block) => block.type === "tool_result");
};

test("an error result with an image goes as text, saying the image was left out", () => {
	const block = result(true);
	assert.equal(block?.is_error, true);
	assert.equal(block?.content, "step 3 failed\nwindow 1366x785\n[An image of this result left out: an error result carries text only]");
});

test("a result that is not an error keeps its image where it was", () => {
	const content = result(false)?.content as { type: string }[];
	assert.deepEqual(content.map((block) => block.type), ["text", "image", "text"]);
});
