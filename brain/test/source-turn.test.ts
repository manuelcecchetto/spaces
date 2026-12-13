// A turn sent from another home uses real history but never the original's tools.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("original continuation refuses concurrent reconfiguration and restores local tools afterwards", { timeout: 15000 }, async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "source-turn-"));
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
		[1, 2, 3].map((i) => (request: { messages: Parameters<typeof getCurrentTools>[0] }) => {
			seen.push(getCurrentTools(request.messages).map((t) => t.name));
			history.push(JSON.stringify(request.messages));
			return fauxAssistantMessage("reply " + i);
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
		const original = meta();
		const races: Promise<void>[] = [];
		const turn = (updatedAt: number) =>
			chats.send(id, "Connected question", undefined, [], undefined, {}, undefined, { whenBusy: "reject" }, undefined, {
				model: original.model,
				check: () => {
					if (updatedAt === original.updatedAt) races.push(assert.rejects(chats.choose(id, {}), /busy/));
				},
				updatedAt,
			});
		await assert.rejects(turn(original.updatedAt - 1));
		assert.equal(await turn(original.updatedAt), id);
		assert.ok(races.length > 0);
		await Promise.all(races);
		await idle();
		await chats.send(id, "Back here");
		await idle();
		assert.equal(seen.length, 3);
		assert.ok(seen[0]!.includes("local_only"));
		assert.deepEqual(seen[1], []);
		assert.ok(seen[2]!.includes("local_only"));
		assert.match(history[1]!, /Opening question/);
		assert.match(history[2]!, /Connected question/);
	} finally {
		await harness.close(ctx);
	}
});
