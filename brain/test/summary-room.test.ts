// The room a compaction's summary gets, and the one more try after the token limit cut it off (the pi-durable patch).
// Real scheduler and SQLite with a scripted model.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels, fauxAssistantMessage, fauxProvider, type AssistantMessage, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import { createRegistry, Harness, LiveDoc, type Conversation, type HarnessSettings } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const dir = mkdtempSync(join(tmpdir(), "summary-room-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const fake = fauxProvider({
	provider: "test",
	tokensPerSecond: 1_000_000,
	models: [
		{ id: "opus", reasoning: true, contextWindow: 200_000, maxTokens: 64_000 },
		{ id: "large", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
		{ id: "small", reasoning: true, contextWindow: 131_072, maxTokens: 8_192 },
		{ id: "plain", contextWindow: 200_000, maxTokens: 64_000 },
	],
});
const models = createModels();
models.setProvider(fake.provider);

type Asked = { maxTokens?: number; reasoning?: string; text: string };
const asked: Asked[] = [];
const reply = (text: string, stopReason: AssistantMessage["stopReason"] = "stop", errorMessage?: string) =>
	(context: { messages: readonly { role: string; content: unknown }[] }, options: SimpleStreamOptions | undefined) => {
		asked.push({ maxTokens: options?.maxTokens, reasoning: options?.reasoning, text: JSON.stringify(context.messages.at(-1)?.content) });
		return fauxAssistantMessage(text, { stopReason, ...(errorMessage === undefined ? {} : { errorMessage }) });
	};

let files = 0;
async function using(modelId: string, thinkingLevel: "off" | "minimal" | "medium" | "max", body: (c: Conversation, h: Harness) => Promise<void>, compaction: HarnessSettings["compaction"] = {}) {
	const h = await Harness.open(await openNodeSqliteStorage(join(dir, `${files++}.sqlite`)), {
		registry: createRegistry(),
		models,
		env: () => undefined,
		settings: { compaction: { keepRecentTokens: 1, backgroundTokens: 0, ...compaction }, retry: { enabled: true, maxRetries: 2, baseDelayMs: 1 } },
	}, ctx);
	asked.length = 0;
	try {
		await body(await h.createConversation({ ownership: { kind: "ownerless" }, agent: { model: { provider: "test", modelId }, tools: [], thinkingLevel } }, ctx), h);
	} finally {
		await h.close(ctx);
	}
}
const write = (c: Conversation, content: string) => c.submit({ type: "write", entry: { kind: "example", model: [{ role: "user", content, timestamp: Date.now() }] } }, ctx);
const compact = async (c: Conversation, h: Harness, first = "blue book", instructions?: string) => {
	await write(c, first);
	await write(c, "tail");
	await c.compact(instructions, ctx);
	await h.waitForIdle(ctx);
};
const summary = async (c: Conversation) => JSON.stringify((await c.context(ctx)).head?.model ?? null);
const failure = async (c: Conversation, h: Harness) => (await h.snapshot(LiveDoc, c.id, ctx))?.compactionFailure?.error;

for (const [model, thinking, room, effort] of [
	["opus", "medium", 25_000, "low"],
	["large", "max", 32_000, "low"],
	["small", "medium", 8_192, "low"],
	["opus", "off", 25_000, undefined],
	["opus", "minimal", 25_000, "minimal"],
	["plain", "medium", 25_000, undefined],
] as const)
	test(`${model} at ${thinking}: ${room} tokens, ${effort ?? "no"} thinking`, async () => {
		await using(model, thinking, async (c, h) => {
			fake.setResponses([reply("whole")]);
			await compact(c, h);
			assert.deepEqual(asked.map(({ maxTokens, reasoning }) => ({ maxTokens, reasoning })), [{ maxTokens: room, reasoning: effort }]);
			assert.match(await summary(c), /whole/);
		});
	});

test("a larger reserve still raises the limit", async () => {
	await using("opus", "medium", async (c, h) => {
		fake.setResponses([reply("whole")]);
		await compact(c, h);
		assert.equal(asked[0].maxTokens, 32_000);
	}, { reserveTokens: 40_000 });
});

test("a nearly full window gets what fits, never less than before", async () => {
	await using("opus", "medium", async (c, h) => {
		fake.setResponses([reply("whole")]);
		await compact(c, h, "x".repeat(4 * 156_000));
		assert.ok(asked[0].maxTokens! >= 13_107 && asked[0].maxTokens! < 25_000, String(asked[0].maxTokens));
	});
	await using("opus", "medium", async (c, h) => {
		fake.setResponses([reply("whole")]);
		await compact(c, h, "x".repeat(4 * 170_000));
		assert.equal(asked[0].maxTokens, 13_107);
	});
});

test("a summary cut off is tried once more, larger and asked to be shorter", async () => {
	await using("opus", "medium", async (c, h) => {
		fake.setResponses([reply("half a", "length"), reply("whole")]);
		await compact(c, h, "blue book", "Keep the title");
		assert.deepEqual(asked.map((one) => one.maxTokens), [25_000, 50_000]);
		assert.doesNotMatch(asked[0].text, /cut off/);
		assert.match(asked[1].text, /blue book.*Keep the title.*at most 6250 words/);
		assert.match(await summary(c), /whole/);
		assert.doesNotMatch(await summary(c), /half a/);
		assert.equal(await failure(c, h), undefined);
	});
});

test("where the model has no more room it is only asked to be shorter", async () => {
	await using("small", "medium", async (c, h) => {
		fake.setResponses([reply("half a", "length"), reply("whole")]);
		await compact(c, h);
		assert.deepEqual(asked.map((one) => one.maxTokens), [8_192, 8_192]);
		assert.match(asked[1].text, /at most 2048 words/);
		assert.match(await summary(c), /whole/);
	});
});

test("cut off twice, it says so and keeps the conversation", async () => {
	await using("opus", "medium", async (c, h) => {
		fake.setResponses([reply("half a", "length"), reply("half b", "length"), reply("never asked")]);
		await compact(c, h);
		assert.equal(asked.length, 2);
		assert.match((await failure(c, h)) ?? "", /hit the token limit/);
		assert.deepEqual((await c.context(ctx)).messages.map((m) => m.content), ["blue book", "tail"]);
	});
});

test("a waiting reply whose summary is cut off twice says why", async () => {
	await using("opus", "medium", async (c, h) => {
		await write(c, "x".repeat(4 * 190_000));
		fake.setResponses([reply("half a", "length"), reply("half b", "length"), reply("never asked")]);
		const sent = await c.submit({ type: "input", content: "go on" }, ctx);
		await c.waitForIdle(ctx);
		assert.equal(asked.length, 2);
		assert.match(JSON.stringify(await (await h.submission(sent.id, ctx))!.status(ctx)), /unanswered.*Compaction failed: Summarization hit the token limit/);
	});
});

test("a summary under way when the app was updated thinks little and gets its second try", async () => {
	const file = join(dir, "resumed.sqlite");
	const open = async () => Harness.open(await openNodeSqliteStorage(file), { registry: createRegistry(), models, env: () => undefined, settings: { compaction: { keepRecentTokens: 1, backgroundTokens: 0 } } }, ctx);
	let h = await open();
	const c = await h.createConversation({ ownership: { kind: "ownerless" }, agent: { model: { provider: "test", modelId: "opus" }, tools: [], thinkingLevel: "high" } }, ctx);
	const id = c.id;
	await write(c, "blue book");
	await write(c, "tail");
	const started = Promise.withResolvers<void>();
	fake.setResponses([async (_, options) => {
		started.resolve();
		await new Promise<void>((resolve) => options!.signal!.addEventListener("abort", () => resolve(), { once: true }));
		return fauxAssistantMessage("late");
	}]);
	await c.compact(undefined, ctx);
	await started.promise;
	await h.close(ctx);
	// What the version before wrote: its limit and the conversation's own thinking.
	const db = new DatabaseSync(file);
	const changed = db.prepare("update tasks set record = json_set(record, '$.state.checkpoint.maxTokens', 13107, '$.state.checkpoint.thinkingLevel', 'high') where json_extract(record, '$.kind') = 'pi.compaction' and status <> 'terminal'").run().changes;
	db.close();
	assert.equal(changed, 1);
	asked.length = 0;
	fake.setResponses([reply("half a", "length"), reply("whole")]);
	h = await open();
	try {
		await h.waitForIdle(ctx);
		assert.deepEqual(asked.map(({ maxTokens, reasoning }) => [maxTokens, reasoning]), [[13_107, "low"], [26_214, "low"]]);
		assert.match(await summary((await h.conversation(id, ctx))!), /whole/);
	} finally { await h.close(ctx); }
});

test("a dropped connection during the second try keeps its size and its own tries", async () => {
	await using("opus", "medium", async (c, h) => {
		fake.setResponses([reply("half a", "length"), reply("", "error", "fetch failed"), reply("whole")]);
		await compact(c, h);
		assert.deepEqual(asked.map((one) => one.maxTokens), [25_000, 50_000, 50_000]);
		assert.match(asked[2].text, /at most 6250 words/);
		assert.match(await summary(c), /whole/);
	});
});

test("a reply waiting for its context to fit goes on after the second try", async () => {
	await using("opus", "medium", async (c) => {
		await write(c, "x".repeat(4 * 190_000));
		fake.setResponses([reply("half a", "length"), reply("whole"), reply("the answer")]);
		await c.submit({ type: "input", content: "go on" }, ctx);
		await c.waitForIdle(ctx);
		assert.equal(asked.length, 3);
		assert.match(JSON.stringify((await c.context(ctx)).messages.at(-1)), /the answer/);
	});
});
