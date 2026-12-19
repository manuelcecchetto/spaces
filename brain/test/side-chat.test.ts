import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("side chat receives just the passage, keeps follow-ups and never feeds the parent", { timeout: 15000 }, async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "side-"));
	process.env.SPACES_HOME = dir;
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const { BACKGROUND_CONTEXT: ctx } = await import("@earendil-works/chord/context");
	const { createModels, fauxProvider, fauxAssistantMessage, getCurrentTools } = await import("@earendil-works/pi-ai");
	const { Harness, createRegistry, defineExtension, defineTool } = await import("@earendil-works/pi-durable");
	const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");
	const { obj } = await import("@earendil-works/pi-schema");
	const { ChatStore } = await import("../src/chats.ts");
	const { current } = await import("../src/topics.ts");
	const models = createModels(),
		faux = fauxProvider({ provider: "faux", models: [{ id: "one" }], tokensPerSecond: 100000 });
	models.setProvider(faux.provider);
	const seen: string[][] = [];
	const history: string[] = [];
	faux.setResponses(
		[1, 2, 3, 4].map((i) => (request: { messages: Parameters<typeof getCurrentTools>[0] }) => {
			seen.push(getCurrentTools(request.messages).map((t) => t.name));
			history.push(JSON.stringify(request.messages));
			return fauxAssistantMessage(i === 1 ? "before passage after" : "reply " + i);
		}),
	);
	const registry = createRegistry();
	registry.install(
		defineExtension({
			name: "home",
			tools: [defineTool({ name: "local_only", description: "Home only", parameters: obj({}), execute: async () => ({ output: [] }) })],
		}),
	);
	const harness = await Harness.open(await openNodeSqliteStorage(join(dir, "brain.sqlite")), { registry, models, env: () => undefined }, ctx);
	const chats = new ChatStore(
		harness,
		async () => ({ model: { provider: "faux", modelId: "one" }, thinkingLevel: "off", cwd: dir, instructions: null, tools: null }),
		ctx,
	);
	const idle = async () => {
		await harness.waitForIdle(ctx);
		for (let n = 0; n < 100; n++) {
			await new Promise((r) => setTimeout(r, 10));
			if (!meta().busy) return;
		}
		assert.fail("never idle");
	};
	const meta = () => (current("chats").value as { busy: boolean; updatedAt: number; model: string }[])[0]!;
	try {
		await chats.load();
		const id = await chats.send(undefined, "Opening question");
		await idle();
		const view = (chat: number) => current(`chat/${chat}`).value as { turns: { answer: { id: string } }[]; parent?: number; quote?: string };
		const answer = view(id).turns[0]!.answer.id;
		await assert.rejects(chats.side(id, answer, "Opening question"));
		await assert.rejects(chats.side(id, "wrong", "passage"));
		const side = await chats.side(id, answer, "passage");
		await chats.open(side);
		assert.equal(view(side).parent, id);
		assert.equal(view(side).quote, "passage");
		assert.deepEqual(view(side).turns, []);
		await chats.send(side, "private question");
		await idle();
		await chats.choose(side, {});
		await chats.send(side, "follow up");
		await idle();
		await assert.rejects(chats.entries(side, { order: "descending", limit: 1 }));
		await assert.rejects(chats.fork(side));
		await assert.rejects(chats.place(side, "home"));
		assert.equal(view(id).turns.length, 1);
		await chats.send(id, "Back here");
		await idle();
		assert.deepEqual(seen, [["local_only"], [], [], ["local_only"]]);
		assert.match(history[1]!, /passage/);
		assert.doesNotMatch(history[1]!, /Opening question|before passage after/);
		assert.match(history[2]!, /private question/);
		assert.match(history[2]!, /reply 2/);
		assert.doesNotMatch(history[3]!, /private question|follow up|reply 2|reply 3/);
	} finally {
		await harness.close(ctx);
	}
});
