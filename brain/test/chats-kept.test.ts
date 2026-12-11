// The conversations kept for the next start (`CHATS_KEPT`, chats.ts): the window waits for the list before it is shown,
// and the brain's start seeds it from this file (`main.ts`) instead of waiting for pi and the storage. Run:
// `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "chats-kept-"));
process.env.SPACES_HOME = home;

const { chatStore, fauxAssistantMessage } = await import("./chat-store.fixture.ts");
const { CHATS_KEPT } = await import("../src/home.ts");
const { current } = await import("../src/topics.ts");

const kept = () => JSON.parse(readFileSync(CHATS_KEPT, "utf8")) as { chats: { id: number; title: string; busy: boolean; run: unknown; space?: string }[]; assistants: Record<string, number> };

test("the list of conversations is kept as the window gets it, at rest, and follows each change", { timeout: 20_000 }, async () => {
	const { store, view, done } = await chatStore([fauxAssistantMessage("hello"), fauxAssistantMessage("again")]);
	try {
		assert.ok(existsSync(CHATS_KEPT), "a start writes the list, empty or not");
		assert.deepEqual(kept().chats, []);
		const id = await store.send(undefined, "plan my garden", "garden");
		await view(id, (value) => !value.busy);
		const list = current("chats").value as { id: number; title: string }[];
		assert.deepEqual(kept().chats.map((row) => [row.id, row.title]), list.map((row) => [row.id, row.title]));
		assert.ok(kept().chats.every((row) => row.busy === false && row.run === null), "kept at rest: a run now is none at the next start");
		assert.deepEqual(kept().assistants, current("assistants").value);
		assert.equal(kept().assistants.garden, id);
	} finally {
		await done();
	}
});
