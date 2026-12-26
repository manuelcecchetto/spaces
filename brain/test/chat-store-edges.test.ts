// What `ChatStore` (chats.ts) does at the edges a stranger meets: two quick presses of a space's button, a picture that
// cannot be converted, a run that was live when the brain started, a view that failed once while it changed.
// Over a real Harness with the faux model. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "chat-store-edges-"));
process.env.SPACES_HOME = home;

const { createModels, fauxAssistantMessage, fauxProvider } = await import("@earendil-works/pi-ai");
const { createRegistry, Harness } = await import("@earendil-works/pi-durable");
const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");
const { chatStore, context } = await import("./chat-store.fixture.ts");
const { ChatStore } = await import("../src/chats.ts");
const { current, has } = await import("../src/topics.ts");

/** A reply that waits until `release` is called, so the conversation stays busy meanwhile. */
function held(text: string) {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	return { step: async () => (await gate, fauxAssistantMessage(text)), release };
}

test("two quick messages to a space with no conversation in use land in one new conversation", { timeout: 20_000 }, async () => {
	const first = held("one");
	const { store, view, done } = await chatStore([first.step, fauxAssistantMessage("two")]);
	try {
		const [a, b] = await Promise.all([store.send(undefined, "plan my day", "planner"), store.send(undefined, "plan my day", "planner")]);
		assert.equal(a, b);
		first.release();
		await view(a, (value) => !value.busy);
	} finally {
		await done();
	}
});

test("a fresh local pick bypasses a missing default and refuses file attachments before submission", async () => {
	const { harness, done } = await chatStore();
	const model = "apple-local/foundation";
	const store = new ChatStore(harness, async (_space, id, pick) => {
		if (id === undefined) assert.equal(pick?.model, model);
		return { model: { provider: "apple-local", modelId: "foundation" }, thinkingLevel: "off", cwd: home, instructions: null, tools: [] };
	}, context);
	try {
		await store.load();
		// No real generation needed: test the pick handed to the agent, and reject attachments before submission.
		mkdirSync(join(home, "uploads"), { recursive: true });
		writeFileSync(join(home, "uploads", "0badc0de-note.txt"), "file");
		await assert.rejects(store.send(undefined, "read", undefined, ["uploads/0badc0de-note.txt"], undefined, { model }), /only reads text/);
	} finally {
		await done();
	}
});

test("a picture that cannot be converted does not stop the message; the model is told", { timeout: 20_000 }, async () => {
	mkdirSync(join(home, "uploads"), { recursive: true });
	writeFileSync(join(home, "uploads", "0badc0de-broken.png"), "this is not a picture");
	const { store, harness, view, done } = await chatStore([fauxAssistantMessage("ok")]);
	try {
		const id = await store.send(undefined, "look at this", undefined, ["uploads/0badc0de-broken.png"]);
		await view(id, (value) => !value.busy && value.turns[0]?.answer !== undefined);
		const conversation = await harness.conversation(id as never, context);
		const page = await conversation!.entries({ order: "ascending" }, 50, undefined, context);
		const message = page.items.find((entry) => entry.kind === "app.said")?.model?.[0] as { content: unknown };
		assert.match(JSON.stringify(message.content), /could not be converted/);
	} finally {
		await done();
	}
});

test("a run live when the brain starts is followed: the list shows it working without anyone opening it", { timeout: 20_000 }, async () => {
	const first = held("done");
	const { store, harness, view, done } = await chatStore([first.step]);
	try {
		const id = await store.send(undefined, "long work");
		await view(id, (value) => value.busy);
		// A new brain over the same storage: nothing follows the conversation yet.
		const fresh = new ChatStore(harness, async () => ({ model: { provider: "faux", modelId: "one" }, thinkingLevel: "off", cwd: home, instructions: null, tools: null }), context);
		await fresh.load();
		const busyIn = (store: InstanceType<typeof ChatStore>) => ((store as unknown as { list(): { id: number; busy: boolean }[] }).list().find((row) => row.id === id)?.busy);
		assert.equal(busyIn(fresh), false);
		await fresh.followLive();
		const end = Date.now() + 5000;
		while (busyIn(fresh) !== true && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
		assert.equal(busyIn(fresh), true);
		first.release();
		await view(id, (value) => !value.busy);
	} finally {
		await done();
	}
});

test("a view that fails once while the conversation changes goes on following it", { timeout: 20_000 }, async () => {
	const dir = mkdtempSync(join(tmpdir(), "chat-store-edges-db-"));
	const faux = fauxProvider({ provider: "faux", models: [{ id: "one" }], tokensPerSecond: 100_000 });
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses([fauxAssistantMessage("answered")]);
	const harness = await Harness.open(await openNodeSqliteStorage(join(dir, "brain.sqlite")), { registry: createRegistry(), models, env: () => undefined } as never, context);
	let thrown = false;
	// Asked while reducing a reply with usage: it throws the first time, as a fault in reduce would.
	const windowOf = () => {
		if (!thrown) {
			thrown = true;
			throw new Error("once");
		}
		return undefined;
	};
	const store = new ChatStore(harness, async () => ({ model: { provider: "faux", modelId: "one" }, thinkingLevel: "off", cwd: dir, instructions: null, tools: null }), context, windowOf);
	await store.load();
	try {
		const id = await store.send(undefined, "hi");
		const end = Date.now() + 8000;
		let value: any;
		for (;;) {
			value = has(`chat/${id}`) ? current(`chat/${id}`).value : undefined;
			if (value !== undefined && !value.busy && value.turns[0]?.answer !== undefined) break;
			if (Date.now() > end) break;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		assert.equal(thrown, true);
		assert.equal(value?.turns[0]?.answer?.text, "answered");
		assert.equal(value?.busy, false);
	} finally {
		await harness.close(context);
	}
});

test("two new conversations asked for at once are two, and the space then uses one of them", { timeout: 20_000 }, async () => {
	const { store, view, done } = await chatStore([fauxAssistantMessage("one"), fauxAssistantMessage("two")]);
	try {
		const fresh = (text: string) => store.send(undefined, text, "planner", undefined, undefined, undefined, undefined, { fresh: true });
		const [a, b] = await Promise.all([fresh("look into this"), fresh("look into that")]);
		assert.notEqual(a, b);
		assert.equal(await store.send(undefined, "go on", "planner"), b);
		for (const id of [a, b]) await view(id, (value) => !value.busy);
	} finally {
		await done();
	}
});

test("a title is cut before an emoji, not through it", { timeout: 20_000 }, async () => {
	const { store, view, done } = await chatStore([fauxAssistantMessage("one")]);
	try {
		const id = await store.send(undefined, "hello");
		await store.rename(id, "a".repeat(79) + "\u{1F600}");
		const listed = current("chats").value as { id: number; title: string }[];
		assert.equal(listed.find((one) => one.id === id)?.title, "a".repeat(79));
		await view(id, (value) => !value.busy);
	} finally {
		await done();
	}
});
