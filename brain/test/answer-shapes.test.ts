// What `reduce` (chat.ts) makes of an answer: the pictures it draws, and what a run that ended without one says.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "answer-shapes-"));
process.env.SPACES_HOME ??= home;
const { reduce } = await import("../src/chat.ts");

/** A 1×1 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const entry = (id: number, kind: string, message: object, data?: object) => ({ id, kind, model: [message], ...(data ? { data } : {}) });
const asked = entry(1, "app.said", { role: "user", content: "hi", timestamp: 1000 }, { text: "hi", ref: "r1" });
const answer = (text: string) => entry(2, "pi.assistant", { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: 2000, provider: "p", model: "m" });

test("a picture written inside a fenced code block is code, not a picture of the answer", () => {
	const shown = join(home, "picture with spaces.png");
	const coded = join(home, "coded.png");
	writeFileSync(shown, PNG);
	writeFileSync(coded, PNG);
	const text = `Here it is:\n\n![shot](${shown} "title")\n![plain](${shown})\n\nTo show one, write:\n\n\`\`\`md\n![x](${coded})\n\`\`\`\n`;
	const view = reduce({ entries: [asked, answer(text)] as never, docs: {} });
	const images = view.turns[0]?.answer?.images ?? {};
	assert.deepEqual(Object.keys(images), [shown]);
});

test("no usable model says where to sign in, in the app's words", () => {
	const view = reduce({ entries: [asked] as never, docs: { "pi.live": { runFailure: { reason: "no_model" } } } });
	const error = view.turns[0]?.error ?? "";
	assert.match(error, /Settings › Models/);
	assert.doesNotMatch(error, /\bpi\b|config\.json/);
	const faulted = reduce({ entries: [asked] as never, docs: { "pi.live": { runFailure: { reason: "faulted" } } } });
	assert.doesNotMatch(faulted.turns[0]?.error ?? "", /faulted/);
});
