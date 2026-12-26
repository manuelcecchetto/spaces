// Calls that wait (`calls.ts`, `additions.ts`, `ask_question` in agent.ts) on a real Harness with the faux model: a
// question parks its call and is still waiting, and answered, after the Harness is closed and opened again (a secret
// keeps waiting in memory); a gate of an addition holds a call until it is woken, and only through `calls.signal`,
// which checks the key and who asks; an addition's tool parks and wakes, returns a result with control and a value
// for scripts, starts a run of its own; `afterTool` marks a failure; work handed on by `onYield`, `afterTools` and
// `afterAnswer` runs as a durable task. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Json } from "../src/rpc.ts";

const home = mkdtempSync(join(tmpdir(), "parked-calls-test-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
const write = (name: string, text: string) => writeFileSync(join(home, "live", "brain", name), text);
write(
	"gate.mjs",
	`export default function (brain) {
		brain.beforeTool(async ({ tool, args, woken }) => {
			if (tool !== "echo" || args.say !== "push") return;
			const came = await woken("ok");
			if (came === null) return { sleep: { keys: ["ok"] } };
			return came.value === true ? undefined : { block: "not approved" };
		});
		brain.afterTool(({ tool }) => (tool === "echo" ? { failed: true, details: { marked: true } } : undefined));
	}`,
);
write(
	"tools.mjs",
	`export default function (brain) {
		brain.tool({
			name: "hold",
			description: "Parks until woken.",
			parameters: brain.schema.obj({}),
			replay: "safe",
			execute: async (_args, call) => {
				const came = await call.woken("go");
				if (came === null) return call.park({ keys: ["go"], checkpoint: { step: 1 } });
				return call.result({ text: "woke with " + JSON.stringify(came.value) + " at " + JSON.stringify(call.checkpoint), terminate: true, details: { done: 1 } });
			},
		});
		brain.tool({
			name: "count",
			description: "Counts, for scripts.",
			parameters: brain.schema.obj({}),
			callers: ["tools"],
			deferred: true,
			structuredOutput: brain.schema.obj({ n: brain.schema.num() }),
			outputLimits: { maxLines: 5 },
			prepareArguments: (args) => ({ ...args }),
			execute: async () => ({ n: 3 }),
		});
		brain.tool({
			name: "ask_child",
			description: "Asks its own run.",
			parameters: brain.schema.obj({}),
			execute: async (_args, call) => {
				const ran = await call.run({ prompt: "Say hi." });
				const nested = await call.tool("tools_count", {});
				return "child said " + ran.text + ", count " + JSON.stringify(nested.output);
			},
		});
		brain.method("review", ({ text }) => (globalThis.reviewed = [...(globalThis.reviewed ?? []), text], text.includes("first") ? { continue: "Check again." } : null));
		brain.method("after", ({ text }) => void (globalThis.answered = [...(globalThis.answered ?? []), text]));
		brain.method("round", ({ text }) => (globalThis.rounds = (globalThis.rounds ?? 0) + 1, null));
		brain.onYield(({ text }) => (text.startsWith("review:") ? { work: { method: "review" } } : undefined));
		brain.afterAnswer(({ text }) => (text.includes("checked") ? { work: { method: "after", params: { extra: 1 } } } : undefined));
		brain.afterTools(() => ({ work: { method: "round" } }));
		brain.wrapTool("echo", () => ({
			execute: async (args, call, base) => {
				if (args.say === "park") return call.park({ keys: ["never"] });
				if (args.say !== "wrapped") return base(args);
				return call.result({ text: "redacted " + (await base(args)).length, failed: true, details: { wrapped: true } });
			},
		}));
	}`,
);
after(() => rmSync(home, { recursive: true, force: true }));

const { BACKGROUND_CONTEXT: context } = await import("@earendil-works/chord/context");
const { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } = await import("@earendil-works/pi-ai");
const { defineExtension, defineTool, Harness } = await import("@earendil-works/pi-durable");
const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");
const { obj, str } = await import("@earendil-works/pi-schema");
const { startAdditions, loadAdditions } = await import("../src/additions.ts");
const { createAgentRegistry } = await import("../src/agent.ts");
const { mayWake, parkedQuestions, startCalls } = await import("../src/calls.ts");
const { ChatStore } = await import("../src/chats.ts");
const { current } = await import("../src/topics.ts");

const answers = fauxProvider({ provider: "faux", models: [{ id: "one" }], tokensPerSecond: 100_000 });
const models = createModels();
models.setProvider(answers.provider);
const echo = defineTool({ name: "echo", description: "Echoes.", parameters: obj({ say: str() }), execute: async ({ say }) => ({ output: [{ type: "text" as const, text: `echo ${say}` }] }) });

let chats!: InstanceType<typeof ChatStore>;
const { registry: agentRegistry } = createAgentRegistry({
	harness: () => harness,
	guide: "",
	writer: chat => chats.lastWriter(chat),
	agentDevice: chat => chats.agentDevice(chat),
	ask: (chat, question, options, secret) => chats.ask(chat, question, options, secret),
	park: (chat, question) => chats.park(chat, question),
	unpark: (chat, id) => chats.unpark(chat, id),
});
// The brain's own registry, with the app's tools (ask_question among them), and a plain tool to gate.
const registry = agentRegistry;
registry.install(defineExtension({ name: "test", tools: [echo] }));
const model = { provider: "faux", modelId: "one" };
const choice = { model, thinkingLevel: "off" as const, cwd: home, instructions: null, tools: null };
/** The child runs the tools started, as the brain is told of them to record them. */
const started: { chat: number; parent: number; via?: string | null; title: string }[] = [];
startAdditions(registry, {
	spaceOf: () => undefined,
	windowOf: () => undefined,
	workOf: () => ({ cwd: home, instructions: null }),
	move: async () => undefined,
	goOn: async () => undefined,
	agentDevice: chat => chats.agentDevice(chat),
	childAgent: async () => choice as never,
	childStarted: (run) => void started.push(run),
});
await loadAdditions("one");

const path = join(home, "brain.sqlite");
let harness: import("@earendil-works/pi-durable").Harness;
const open = async () => {
	harness = await Harness.open(await openNodeSqliteStorage(path), { registry, models, env: () => undefined } as never, context);
	harness.resume();
	chats = new ChatStore(harness, async () => choice, context);
	await chats.load();
};
after(async () => harness?.close(context));
await open();

const until = async <T>(what: string, get: () => T | Promise<T>, ok: (value: T) => boolean, ms = 8_000): Promise<T> => {
	const end = Date.now() + ms;
	for (;;) {
		const value = await get();
		if (ok(value)) return value;
		if (Date.now() > end) throw new Error(`${what} never came: ${JSON.stringify(value)?.slice(0, 800)}`);
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
};
const toolResults = async (chat: number) => {
	const conversation = await harness.conversation(chat as never, context);
	const page = await conversation!.entries({ order: "ascending" }, 200, undefined, context);
	return page.items.flatMap((entry) => (entry.model?.[0]?.role === "toolResult" ? [entry.model[0]] : [])) as { toolName: string; isError: boolean; content: { type: string; text?: string }[]; details?: unknown }[];
};
/** A reply that calls tools, as a model's does (its stop reason says so). */
const call = (parts: Parameters<typeof fauxAssistantMessage>[0]) => fauxAssistantMessage(parts, { stopReason: "toolUse" });
const textOf = (result: { content: { type: string; text?: string }[] }) => result.content.map((part) => part.text ?? "").join("");
type Q = { chat: number; id: string; question: string; secret: boolean };

test("a question parks its call, and it is waiting and answered after a restart; a secret still waits in memory", { timeout: 30_000 }, async () => {
	answers.setResponses([call([fauxToolCall("ask_question", { question: "Which color?", options: ["red", "blue"] })])]);
	const chat = await chats.send(undefined, "Ask me.");
	const asked = await until("the question", () => current("questions").value as Q[], (list) => list.some((one) => one.chat === chat));
	const id = asked.find((one) => one.chat === chat)!.id;
	// The call holds no process: its task sleeps on the answer.
	assert.equal((await parkedQuestions(harness, context)).find((one) => one.chat === chat)?.question, "Which color?");

	await harness.close(context);
	answers.setResponses([fauxAssistantMessage("You chose blue.")]);
	await open();
	for (const one of await parkedQuestions(harness, context)) chats.park(one.chat, one);
	const again = (current("questions").value as Q[]).find((one) => one.chat === chat);
	assert.equal(again?.id, id, "the same question, by its id, after the restart");
	chats.answer(chat, id, "blue");
	const results = await until("the answer", () => toolResults(chat), (list) => list.length > 0);
	assert.equal(textOf(results[0]!), "blue");
	assert.equal((current("questions").value as Q[]).some((one) => one.chat === chat), false);

	// A secret is never a signal (signals are stored): it waits in memory as before.
	answers.setResponses([call([fauxToolCall("ask_question", { question: "Paste the key.", secret: "test_key" })]), fauxAssistantMessage("Stored.")]);
	const other = await chats.send(undefined, "Ask a secret.");
	const secret = await until("the secret question", () => current("questions").value as Q[], (list) => list.some((one) => one.chat === other));
	assert.equal(secret.find((one) => one.chat === other)?.secret, true);
	assert.equal((await parkedQuestions(harness, context)).some((one) => one.chat === other), false, "no parked call holds a secret question");
	chats.answer(other, secret.find((one) => one.chat === other)!.id, "s3cret");
	const stored = await until("the secret stored", () => toolResults(other), (list) => list.length > 0);
	assert.match(textOf(stored[0]!), /stored as the secret "test_key"/);
	const raw = (await import("node:fs")).readFileSync(path).toString("latin1");
	assert.ok(!raw.includes("s3cret"), "the secret's value is not in the store");
});

test("a question's answers as records, its pictures and its extra reach the topic as written, and after a restart", { timeout: 30_000 }, async () => {
	// A one-pixel PNG, for an answer with a picture.
	const png = join(home, "option.png");
	writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
	type Rich = Q & { options: string[]; choices: { label: string; picture?: { src: string; width: number } }[]; extra: unknown; at: number };
	const options: Json[] = [{ label: "Compact", words: "One row.", image: png, default: true, mine: { any: [1, 2] } }, "Roomy", { label: "No picture", image: join(home, "missing.png") }];
	const extra: Json = { timeout: 600, multiple: true, mine: "kept" };
	const before = Date.now();
	answers.setResponses([call([fauxToolCall("ask_question", { question: "Which layout?", options, extra })])]);
	const chat = await chats.send(undefined, "Ask richly.");
	const asked = await until("the question", () => current("questions").value as Rich[], (list) => list.some((one) => one.chat === chat));
	const one = asked.find((one) => one.chat === chat)!;
	// The words alone stay where they were, for a card that knows nothing of records.
	assert.deepEqual(one.options, ["Compact", "Roomy", "No picture"]);
	const { picture, ...first } = one.choices[0]!;
	assert.deepEqual(first, options[0], "every field of a record is passed on, the app's own among them");
	assert.match(picture!.src, /^uploads\/shown-/);
	assert.equal(picture!.width, 1);
	assert.deepEqual(one.choices.slice(1), [{ label: "Roomy" }, options[2]], "a path that is no picture leaves the answer without one");
	assert.deepEqual(one.extra, extra);
	assert.ok(one.at >= before && one.at <= Date.now());

	await harness.close(context);
	answers.setResponses([fauxAssistantMessage("Compact it is.")]);
	await open();
	for (const parked of await parkedQuestions(harness, context)) chats.park(parked.chat, parked);
	const again = (current("questions").value as Rich[]).find((one) => one.chat === chat)!;
	assert.deepEqual([again.id, again.choices, again.extra, again.at], [one.id, one.choices, one.extra, one.at], "the same question, with when it was asked, after the restart");
	chats.answer(chat, one.id, "Compact");
	const results = await until("the answer", () => toolResults(chat), (list) => list.length > 0);
	assert.equal(textOf(results[0]!), "Compact");
});

test("Stop withdraws a parked question", { timeout: 20_000 }, async () => {
	answers.setResponses([call([fauxToolCall("ask_question", { question: "Stop me?" })])]);
	const chat = await chats.send(undefined, "Ask.");
	await until("the question", () => current("questions").value as Q[], (list) => list.some((one) => one.chat === chat));
	await chats.stop(chat);
	await until("the question gone", () => current("questions").value as Q[], (list) => !list.some((one) => one.chat === chat));
});

test("a gate holds a call until calls.signal wakes it with the key it waits on, and only for who may", { timeout: 30_000 }, async () => {
	const calls = await startCalls(harness, context, { spaceOf: () => undefined, writer: async () => "device-a" });
	try {
		answers.setResponses([call([fauxToolCall("echo", { say: "push" })]), fauxAssistantMessage("Pushed.")]);
		const chat = await chats.send(undefined, "Push.");
		const held = await until("the held call", () => calls.list(), (list) => list.some((one) => one.chat === chat));
		const one = held.find((call) => call.chat === chat)!;
		assert.deepEqual([one.tool, one.keys, one.gate, one.args], ["echo", ["gate:ok"], true, { say: "push" }]);
		assert.deepEqual(current("calls").value, held);
		await assert.rejects(calls.signal("host", one.task, "gate:other", true), /does not wait on "gate:other"/);
		await assert.rejects(calls.signal("device-b", one.task, "gate:ok", true), /Only this computer/);
		await assert.rejects(calls.signal("host", 999_999, "gate:ok", true), /No call 999999/);
		assert.equal(await calls.signal("device-a", one.task, "gate:ok", true), "delivered");
		const results = await until("the call ran", () => toolResults(chat), (list) => list.length > 0);
		assert.equal(textOf(results[0]!).startsWith("echo push"), true);
		// afterTool marked it failed and gave it details.
		assert.equal(results[0]!.isError, true);
		assert.deepEqual(results[0]!.details, { marked: true });
		await until("off the list", () => calls.list(), (list) => !list.some((call) => call.chat === chat));
	} finally {
		calls.stop();
	}
	assert.equal(await mayWake("addition:x", 1, async () => undefined), true);
	assert.equal(await mayWake("phone", 1, async () => undefined), false);
});

test("an addition's tool parks and wakes with its checkpoint, and a result can end the run", { timeout: 30_000 }, async () => {
	const calls = await startCalls(harness, context, { spaceOf: () => undefined, writer: async () => undefined });
	try {
		answers.setResponses([call([fauxToolCall("tools_hold", {})])]);
		const chat = await chats.send(undefined, "Hold.");
		const held = await until("the parked tool", () => calls.list(), (list) => list.some((one) => one.chat === chat));
		const one = held.find((call) => call.chat === chat)!;
		assert.deepEqual([one.keys, one.gate], [["tools:go"], false]);
		assert.equal(await calls.signal("host", one.task, "tools:go", { n: 2 }), "delivered");
		const results = await until("the woken result", () => toolResults(chat), (list) => list.length > 0);
		assert.equal(textOf(results[0]!), 'woke with {"n":2} at {"step":1}');
		// terminate: the run ends with no other request (none was queued; a request would have failed the run).
		await until("idle", () => harness.conversation(chat as never, context).then((c) => c!.waitForIdle(context)).then(() => true), (ok) => ok);
	} finally {
		calls.stop();
	}
});

test("tool options reach the engine, and a tool runs its own run and calls a tool only scripts may", { timeout: 30_000 }, async () => {
	const conversation = await harness.createConversation({ ownership: { kind: "ownerless" } }, context);
	const agent = await conversation.agent(context);
	const count = agent.callable.find((tool) => tool.name === "tools_count");
	assert.ok(count, "scripts and tools can call it");
	assert.equal(agent.tools.some((tool) => tool.name === "tools_count"), false, "the model is not offered it");
	assert.equal(count.deferred, true);
	assert.deepEqual(count.callers, ["tools"]);
	assert.deepEqual(count.outputLimits, { maxLines: 5 });
	assert.ok(count.structuredOutputSchema);
	assert.equal(typeof count.prepareArguments, "function");
	assert.equal(agent.tools.find((tool) => tool.name === "tools_hold")?.replay, "safe");
	const look = agent.tools.find((tool) => tool.name === "look");
	assert.ok(look);
	assert.notEqual(look.replay, "safe", "native stage clicks can write and cannot be replayed automatically");

	answers.setResponses([call([fauxToolCall("tools_ask_child", {})]), fauxAssistantMessage("hi from the child"), fauxAssistantMessage("Done.")]);
	const chat = await chats.send(undefined, "Ask the child.");
	const results = await until("the child's answer", () => toolResults(chat), (list) => list.length > 0, 15_000);
	assert.equal(textOf(results[0]!), 'child said hi from the child, count {"n":3}');
	// The run the tool started is told to the brain with the conversation that started it, to be recorded and shown.
	assert.deepEqual(started.map((run) => [run.parent, run.title]), [[chat, "Say hi."]]);
	assert.notEqual(started[0]!.chat, chat);
});

test("a wrapper of another tool returns a full result, and is refused a park", { timeout: 20_000 }, async () => {
	answers.setResponses([call([fauxToolCall("echo", { say: "wrapped" }), fauxToolCall("echo", { say: "park" })]), fauxAssistantMessage("Ok.")]);
	const chat = await chats.send(undefined, "Wrap.");
	const results = await until("both results", () => toolResults(chat), (list) => list.length === 2);
	assert.equal(textOf(results[0]!), "redacted 12");
	assert.equal(results[0]!.isError, true);
	assert.match(textOf(results[1]!), /cannot park/);
	assert.equal(results[1]!.isError, true);
});

test("work handed on runs as tasks: a review sends the agent back, a round and an answer are worked on", { timeout: 30_000 }, async () => {
	const g = globalThis as { reviewed?: string[]; answered?: string[]; rounds?: number };
	answers.setResponses([call([fauxToolCall("echo", { say: "hi" })]), fauxAssistantMessage("review: first try"), fauxAssistantMessage("review: checked")]);
	const chat = await chats.send(undefined, "Work.");
	await until("the answer work", () => g.answered ?? [], (list) => list.length > 0, 15_000);
	assert.deepEqual(g.reviewed, ["review: first try", "review: checked"]);
	assert.deepEqual(g.answered, ["review: checked"]);
	assert.ok((g.rounds ?? 0) >= 1);
	const conversation = await harness.conversation(chat as never, context);
	const page = await conversation!.entries({ order: "ascending" }, 200, undefined, context);
	assert.ok(page.items.some((entry) => JSON.stringify(entry.model ?? []).includes("Check again.")), "the review's words went to the agent");
});

test("a question is asked at once beside a command of the same reply; a command after it waits for the answer", { timeout: 30_000 }, async () => {
	const order: string[] = [];
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => (release = resolve));
	registry.install(
		defineExtension({
			name: "waits",
			tools: [
				defineTool({ name: "long", description: "Waits.", executionMode: "sequential", parameters: obj({}), execute: async () => (order.push("long"), await gate, { output: [{ type: "text" as const, text: "long done" }] }) }),
				defineTool({ name: "act", description: "Acts.", parameters: obj({}), execute: async () => (order.push("act"), { output: [{ type: "text" as const, text: "acted" }] }) }),
			],
		}),
	);
	answers.setResponses([call([fauxToolCall("long", {}), fauxToolCall("ask_question", { question: "Go on?", options: ["yes", "no"] }), fauxToolCall("act", {})]), fauxAssistantMessage("Fine.")]);
	const chat = await chats.send(undefined, "Wait and ask.");
	const asked = (await until("the question", () => current("questions").value as Q[], (list) => list.some((one) => one.chat === chat))).find((one) => one.chat === chat)!;
	await until("the command", () => order, (list) => list.length > 0);
	release();
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(order, ["long"], "what follows the question waits for its answer");
	chats.answer(chat, asked.id, "yes");
	const results = await until("every result", () => toolResults(chat), (list) => list.length === 3);
	assert.deepEqual(order, ["long", "act"]);
	assert.deepEqual(results.map(textOf).sort(), ["acted", "long done", "yes"]);
});

test("a phone's addition message survives restart and its child keeps that grant after a host steer", { timeout: 30_000 }, async () => {
	const { fromDevice, device } = await import("../src/device.ts");
	const { as, caller, handle, unhandle } = await import("../src/rpc.ts");
	const { addition } = await import("../src/additions.ts");
	const { brain } = addition("board", true);
	handle("chat.send", () => chats.send(undefined, "Start."));
	handle("multiplayer.read", () => ({ by: caller(), via: device() }));
	try {
		answers.setResponses([call([fauxToolCall("ask_question", { question: "Go?" })])]);
		const chat = await fromDevice("phone", () => as("phone", () => brain.call("chat.send"))) as number;
		await until("parked", () => parkedQuestions(harness, context), rows => rows.some(q => q.chat === chat));
		await harness.close(context);
		await open();
		const question = (await parkedQuestions(harness, context)).find(q => q.chat === chat)!;
		chats.park(chat, question);
		assert.equal(await chats.lastWriter(chat), "addition:board");
		answers.setResponses([call([fauxToolCall("multiplayer", { key: "board/page" })]), call([fauxToolCall("tools_ask_child", {})]),
			fauxAssistantMessage("child"), call([fauxToolCall("ask_question", { question: "Finish?" })]), fauxAssistantMessage("Done.")]);
		chats.answer(chat, question.id, "yes");
		const next = await until("second question", () => parkedQuestions(harness, context), rows => rows.some(q => q.chat === chat && q.id !== question.id));
		const read = (await toolResults(chat)).find(r => r.toolName === "multiplayer")!;
		assert.deepEqual(JSON.parse(textOf(read)), { by: `agent:${chat}`, via: "phone" });
		const child = started.find(r => r.parent === chat)!;
		await chats.send(chat, "Also this.");
		assert.equal(await chats.agentDevice(chat), "phone", "the steer is still queued");
		chats.answer(chat, next.find(q => q.chat === chat)!.id, "yes");
		await (await harness.conversation(chat as never, context))!.waitForIdle(context);
		assert.equal(await chats.lastWriter(chat), "host");
		assert.equal(child.via, "phone");
	} finally {
		unhandle("chat.send");
		unhandle("multiplayer.read");
	}
});
