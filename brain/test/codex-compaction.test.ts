// Real scheduler and SQLite. A scripted transport records the final body without using a login or network.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels, fauxAssistantMessage, fauxProvider, type FauxResponseFactory } from "@earendil-works/pi-ai";
import { createRegistry, Harness, UsageDoc, type Conversation } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const dir = process.env.SPACES_HOME = mkdtempSync(join(tmpdir(), "native-checkpoint-"));
const folder = join(dir, "live", "brain");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "policy.mjs"), `export default brain => brain.beforeCompact(({model}) => model.startsWith("openai-codex/") ? {native:true} : undefined)`);
const { startAdditions, loadAdditions, heardModels } = await import("../src/additions.ts");
const { ChatStore } = await import("../src/chats.ts");
const { compactCodex } = await import("../src/codex-compaction.ts");
const registry = createRegistry();
startAdditions(registry, { spaceOf: () => undefined, windowOf: () => undefined, workOf: () => ({ cwd: dir, instructions: null }), move: async () => {}, goOn: async () => {} });
await loadAdditions("test");
const provider = "openai-codex";
const model = { provider, modelId: "book" };
const api = "openai-codex-responses";
const fake = fauxProvider({ provider, api, models: [{ id: "book", contextWindow: 8192 }], tokensPerSecond: 100_000 });
fake.getModel().baseUrl = "https://chatgpt.com/backend-api";
const other = fauxProvider({ provider: "elsewhere", models: [{ id: "book" }] });
const models = createModels();
models.setProvider(fake.provider);
models.setProvider(other.provider);
const open = async () => Harness.open(await openNodeSqliteStorage(join(dir, "test.sqlite")), {
	registry, models: heardModels(models), env: () => undefined,
	settings: { compaction: { reserveTokens: 200, keepRecentTokens: 1, backgroundTokens: 0 }, retry: { enabled: false } },
}, ctx);
const fresh = (h: Harness) => h.createConversation({ ownership: { kind: "ownerless" }, agent: { model, tools: [], thinkingLevel: "off" } }, ctx);
const write = async (c: Conversation, content: string) => c.submit({ type: "write", entry: { kind: "example", model: [{ role: "user", content, timestamp: Date.now() }] } }, ctx);
const ask = async (c: Conversation, content: string) => {
	await c.submit({ type: "input", content }, ctx);
	await c.waitForIdle(ctx);
};
const wire: string[] = [];
const raw: string[] = [];
const original = globalThis.fetch;
globalThis.fetch = async (_, init) => { wire.push(String(init?.body)); return new Response(); };
after(() => { globalThis.fetch = original; rmSync(dir, { recursive: true, force: true }); });
function respond(account: string, checkpoint?: string): FauxResponseFactory {
	return async (context, options, resolved, m) => {
		raw.push(JSON.stringify([context, options]));
		const input = context.messages.map(({ role, content }) => ({ role, content: [{ type: "input_text", text: typeof content === "string" ? content : content.map(b => b.type === "text" ? b.text : "").join("") }] }));
		const payload = await options?.onPayload?.({ input }, m) ?? { input };
		await (options?.fetch ?? fetch)("https://chatgpt.com/backend-api/codex/responses", { headers: { "chatgpt-account-id": account }, body: JSON.stringify(payload) });
		if (checkpoint) {
			const item = { type: "compaction", id: `step-${resolved.callCount}`, encrypted_content: checkpoint };
			await options?.onProviderStreamEvent?.({ type: "response.output_item.done", item }, m);
			if (checkpoint !== "interrupted") await options?.onProviderStreamEvent?.({ type: "response.completed", response: { output: [item] } }, m);
		}
		return fauxAssistantMessage(checkpoint ? "" : "fallback answer");
	};
}

test("manual checkpoint, restart, tail exactly once, repeat, account and provider change, reset", {timeout: 15000}, async () => {
	let h = await open();
	try {
		let c = await fresh(h);
		fake.setResponses([respond("first", "opaque-one"), respond("first"), respond("first", "opaque-two"), respond("second"), respond("first")]);
		await write(c, "Blue book");
		await write(c, "tail one");
		await c.compact("Keep the title", ctx);
		await h.waitForIdle(ctx);
		assert.match(wire[0], /Blue book.*Keep the title.*compaction_trigger/);
		assert.doesNotMatch(wire[0], /tail one/);
		const head = (await c.context(ctx)).head!;
		assert.match(JSON.stringify(head.data), /opaque-one/);
		assert.ok((await h.snapshot(UsageDoc, c.id, ctx))?.models["openai-codex/book"]?.totalTokens);
		const id = c.id;
		await h.close(ctx);
		h = await open();
		c = (await h.conversation(id, ctx))!;
		const store = new ChatStore(h, async () => { throw Error("unused"); }, ctx);
		store.isRun = () => true;
		for (const around of [undefined, head.id]) {
			const page = await store.entries(id, { order: "ascending", limit: 10, around });
			assert.match(JSON.stringify(page), /"native":true/);
			assert.doesNotMatch(JSON.stringify(page), /opaque-one|encrypted_content/);
		}
		await ask(c, "question");
		assert.match(wire[1], /opaque-one.*tail one.*question/);
		assert.equal(wire[1].match(/tail one/g)?.length, 1);
		assert.doesNotMatch(wire[1], /Blue book|compaction_trigger/);
		await write(c, "tail two");
		await c.compact(undefined, ctx);
		await h.waitForIdle(ctx);
		assert.match(wire[2], /opaque-one.*question.*compaction_trigger/);
		assert.doesNotMatch(wire[2], /Blue book|tail two/);
		await ask(c, "changed login");
		assert.match(wire[3], /Blue book.*Keep the title.*tail two/);
		assert.doesNotMatch(wire[3], /opaque|encrypted_content/);
		await c.configure({ model: { provider: "elsewhere", modelId: "book" } }, ctx);
		other.setResponses([respond("different")]);
		await ask(c, "changed provider");
		assert.match(wire[4], /Blue book.*changed provider/);
		assert.doesNotMatch(wire[4], /opaque|encrypted_content/);
		await c.configure({ model }, ctx);
		const fork = await c.fork(head.id, { ownership: { kind: "ownerless" }, agent: { model } }, ctx);
		fake.appendResponses([respond("first"), respond("first")]);
		await ask(fork, "fork at first checkpoint");
		assert.match(wire[5], /opaque-one.*tail one/);
		assert.doesNotMatch(wire[5], /opaque-two|tail two/);
		await fork.submit({ type: "write", entry: { kind: "note", edits: [{ target: head.id, action: "omit" }] } }, ctx);
		await ask(fork, "after edit");
		assert.doesNotMatch(wire[6], /opaque|Blue book/);
		await c.reset(undefined, ctx);
		await ask(c, "start over");
		assert.doesNotMatch(wire[7], /opaque|Blue book/);
		assert.doesNotMatch(raw.join(""), /encrypted_content|opaque-/);
	} finally { await h.close(ctx); }
});

test("threshold uses the same path; an incomplete stream falls back to ordinary text summarization", {timeout: 15000}, async () => {
	const h = await open();
	try {
		const c = await fresh(h);
		fake.setResponses([respond("one", "opaque-threshold"), respond("one"), respond("one", "interrupted"), respond("one")]);
		await write(c, "long history ".repeat(4000));
		await ask(c, "retained");
		const head = (await c.context(ctx)).head;
		assert.match(JSON.stringify(head?.data), /threshold.*opaque-threshold/);
		assert.match(wire.at(-1)!, /opaque-threshold.*retained/);
		await write(c, "another tail");
		await c.compact(undefined, ctx);
		await h.waitForIdle(ctx);
		const next = (await c.context(ctx)).head;
		assert.match(JSON.stringify(next?.model), /fallback answer/);
		assert.doesNotMatch(JSON.stringify(next), /encrypted_content|opaque-threshold/);
	} finally { await h.close(ctx); }
});

test("no transport for cancellation or an unrelated provider", async () => {
	const input = { reason: "manual", entries: [], messages: [], firstKept: 1, signal: AbortSignal.abort() } as const;
	await assert.rejects(compactCodex({ ...input, model: fake.getModel() } as never, models), /abort/i);
	assert.equal(await compactCodex({ ...input, model: other.getModel() } as never, models), undefined);
});


test("stop during a provider request leaves the original range intact", { timeout: 10000 }, async () => {
	const h = await open();
	try {
		const c = await fresh(h);
		const started = Promise.withResolvers<void>();
		fake.setResponses([async (_, options) => {
			started.resolve();
			await new Promise<void>(resolve => options!.signal!.addEventListener("abort", () => resolve(), { once: true }));
			return fauxAssistantMessage("late");
		}]);
		await write(c, "first");
		await write(c, "second");
		await c.compact(undefined, ctx);
		await started.promise;
		await c.abort(ctx);
		const after = await c.context(ctx);
		assert.equal(after.head, undefined);
		assert.deepEqual(after.messages.map(m => m.content), ["first", "second"]);
	} finally { await h.close(ctx); }
});
