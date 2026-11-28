// What the brain gives of past conversations without opening its store by hand (`chats.ts`): a chat's spend by model
// and tool (`chat.usage`), a text search over conversations (`chat.search`), and archive and restore. Over a real
// Harness with the faux model. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";

import { current } from "../src/topics.ts";
import { chatStore } from "./chat-store.fixture.ts";

test("usage, search, archive and restore", { timeout: 20_000 }, async () => {
	const { store, view, done } = await chatStore([fauxAssistantMessage("The pelican nests by the river."), fauxAssistantMessage("Tomatoes need sun.")]);
	try {
		const birds = await store.send(undefined, "Tell me about pelicans");
		await view(birds, (value) => !value.busy && value.turns[0]?.answer);
		const garden = await store.send(undefined, "And my garden?", "garden");
		await view(garden, (value) => !value.busy && value.turns[0]?.answer);

		const spent = (await store.usage(birds)) as { models: Record<string, { output: number }>; total: { output: number } };
		assert.ok(spent.models["faux/one"]?.output > 0, JSON.stringify(spent));
		assert.equal(spent.total.output, spent.models["faux/one"]?.output);

		const hits = (await store.search("PELICAN river")) as { chat: number; passages: { text: string }[] }[];
		assert.deepEqual(hits.map((hit) => hit.chat), [birds]);
		assert.match(hits[0]?.passages[0]?.text ?? "", /pelican/i);
		assert.deepEqual(await store.search("pelican garden"), [], "every word must be there");
		assert.deepEqual(((await store.search("sun", { space: "garden" })) as { chat: number }[]).map((hit) => hit.chat), [garden]);

		await store.archive(garden);
		const listed = () => (current("chats").value as { id: number }[]).map((one) => one.id);
		assert.deepEqual(listed(), [birds]);
		assert.equal((current("assistants").value as Record<string, number>).garden, undefined, "the space no longer uses it");
		assert.deepEqual(((await store.archived()) as { id: number }[]).map((one) => one.id), [garden]);
		assert.deepEqual(await store.search("tomatoes"), [], "archived chats are searched only when asked");
		assert.equal(((await store.search("tomatoes", { archived: true })) as unknown[]).length, 1);

		await store.restore(garden);
		assert.deepEqual(listed().sort(), [birds, garden].sort());
		assert.deepEqual(await store.archived(), []);
		assert.equal((current("assistants").value as Record<string, number>).garden, garden);
	} finally {
		await done();
	}
});
