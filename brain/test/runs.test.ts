// What shapes an agent and a background run (`hints.ts`, `runs.ts`, `engine.ts`): `thinking:` and `tools:` in SPACE.md,
// a tool filter the engine applies (the model is offered only those), the engine's run policy from config.json, and the
// record of `agent.run`'s sessions, which outlives a restart of the brain. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "runs-test-"));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));

const { BACKGROUND_CONTEXT: context } = await import("@earendil-works/chord/context");
const { createModels, fauxAssistantMessage, fauxProvider } = await import("@earendil-works/pi-ai");
const { createRegistry, defineExtension, defineTool, Harness } = await import("@earendil-works/pi-durable");
const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");
const { obj } = await import("@earendil-works/pi-schema");
const { hintProblems, parseHint, thinkingOf, toolFilter, toolsOf } = await import("../src/hints.ts");
const { engineSettings } = await import("../src/engine.ts");
const { KEPT, RunStore } = await import("../src/runs.ts");
const { asChange } = await import("../src/chats.ts");
const { current } = await import("../src/topics.ts");

test("SPACE.md says how long a space's work thinks and which tools it has; the spaces within it take them", () => {
	const root = join(home, "copy");
	const space = (id: string, head: string) => {
		mkdirSync(join(root, "spaces", id), { recursive: true });
		writeFileSync(join(root, "spaces", id, "SPACE.md"), `---\n${head}\n---\nNotes.`);
	};
	space("recipes", "description: Recipes\nthinking: low\ntools: data_get, data_set web_search");
	space("pasta", "within: recipes");
	space("shell-free", "tools: -bash, -write");
	space("wrong", "thinking: lots\ntools: read, -bash");
	const spaces = ["recipes", "pasta", "shell-free", "wrong"];
	assert.equal(parseHint("---\nthinking: high\n---\n").thinking, "high");
	assert.equal(thinkingOf("pasta", root, spaces), "low");
	assert.deepEqual(toolsOf("pasta", root, spaces), ["data_get", "data_set", "web_search"]);
	assert.deepEqual(toolsOf("shell-free", root, spaces), { remove: ["bash", "write"] });
	assert.equal(thinkingOf("shell-free", root, spaces), undefined);
	assert.equal(toolsOf("wrong", root, spaces), undefined);
	const problems = hintProblems(root, spaces);
	assert.equal(problems.length, 2, problems.join("\n"));
	assert.ok(problems.some((one) => one.includes('not "lots"')));
	assert.ok(problems.some((one) => one.includes("mixes tools")));
	assert.equal(typeof toolFilter(""), "string");
	assert.equal(typeof toolFilter("rm -rf"), "string");
});

test("config.json's engine runs tools sequentially by default and passes on only supported settings", () => {
	for (const given of [undefined, null, "invalid", {}, { toolExecution: "other" }, { toolExecution: "sequential" }])
		assert.deepEqual(engineSettings(given), { toolExecution: "sequential" });
	assert.deepEqual(engineSettings({ toolExecution: "parallel" }), { toolExecution: "parallel" });
	assert.deepEqual(engineSettings({ retry: { maxRetries: 8 }, compaction: { reserveTokens: 30000 }, restartLimit: 2, afterFailedRun: "withdraw", steeringMode: "all", followUpMode: "sideways", bogus: 1 }), {
		toolExecution: "sequential",
		retry: { maxRetries: 8 },
		compaction: { reserveTokens: 30000 },
		restartLimit: 2,
		afterFailedRun: "withdraw",
		steeringMode: "all",
	});
	assert.deepEqual(engineSettings({ restartLimit: 0, afterFailedRun: "maybe", retry: "yes" }), { toolExecution: "sequential" });
});

/** A Harness on a faux provider, whose answers the test queues, and two tools. */
async function open(path: string, answers: ReturnType<typeof fauxProvider>) {
	const models = createModels();
	models.setProvider(answers.provider);
	const tool = (name: string) => defineTool({ name, description: `The ${name} tool.`, parameters: obj({}), execute: async () => ({ output: [{ type: "text" as const, text: name }] }) });
	const registry = createRegistry();
	registry.install(defineExtension({ name: "test", tools: [tool("read"), tool("bash"), tool("data_get")] }));
	return Harness.open(await openNodeSqliteStorage(path), { models, registry, env: () => undefined }, context);
}

test("a run's tool filter is the engine's: the model is offered only the tools it names", async () => {
	const answers = fauxProvider({ provider: "faux", models: [{ id: "one" }] });
	const harness = await open(join(home, "filter.sqlite"), answers);
	try {
		const model = { provider: "faux", modelId: "one" };
		const only = await harness.createConversation({ ownership: { kind: "ownerless" }, agent: asChange({ model, thinkingLevel: "low", cwd: home, instructions: null, tools: [{ name: "data_get" }] }) }, context);
		assert.deepEqual((await only.agent(context)).tools.map((one) => one.name), ["data_get"]);
		assert.equal((await only.agent(context)).thinkingLevel, "low");
		const without = await harness.createConversation({ ownership: { kind: "ownerless" }, agent: asChange({ model, thinkingLevel: "medium", cwd: home, instructions: null, tools: { remove: [{ name: "bash" }] }, maxTurns: 3 }) }, context);
		assert.deepEqual((await without.agent(context)).tools.map((one) => one.name), ["read", "data_get"]);
		assert.equal((await without.agent(context)).maxTurns, 3);
		// No filter is every tool, as before.
		const all = await harness.createConversation({ ownership: { kind: "ownerless" }, agent: asChange({ model, thinkingLevel: "medium", cwd: home, instructions: null, tools: null }) }, context);
		assert.deepEqual((await all.agent(context)).tools.map((one) => one.name), ["read", "bash", "data_get"]);
		// A filter changed later applies, and null takes it away.
		await only.configure(asChange({ model, thinkingLevel: "low", cwd: home, instructions: null, tools: null }), context);
		assert.equal((await only.agent(context)).tools.length, 3);
	} finally {
		await harness.close(context);
	}
});

test("a run is recorded with its answer and spend, and one a restart cut off is settled after it", async () => {
	const path = join(home, "runs.sqlite");
	const answers = fauxProvider({ provider: "faux", models: [{ id: "one" }] });
	answers.setResponses([fauxAssistantMessage("Three dinners.")]);
	let harness = await open(path, answers);
	const model = { provider: "faux", modelId: "one" };
	const start = async (store: InstanceType<typeof RunStore>, name: string) => {
		const session = await harness.createConversation({ ownership: { kind: "ownerless" }, agent: asChange({ model, thinkingLevel: "off", cwd: home, instructions: null, tools: null }) }, context);
		const submission = await session.submit({ type: "input", content: "Suggest dinners." }, context);
		await store.start({ name, chat: session.id as number, space: null, model: "faux/one", startedAt: Date.now(), submission: submission.id as unknown as number });
		return session.id as number;
	};
	try {
		harness.resume();
		const store = new RunStore(harness, context);
		await store.load();
		const chat = await start(store, "dinners");
		assert.equal(store.chatOf("dinners"), chat);
		assert.ok(store.has(chat));
		const { text, usage } = await store.settle(chat);
		assert.equal(text, "Three dinners.");
		assert.equal(typeof usage.cost, "number");
		const listed = current("runs").value as { chat: number; status: string; text: string; submission?: unknown }[];
		assert.equal(listed.at(-1)?.status, "done");
		assert.equal(listed.at(-1)?.text, "Three dinners.");
		assert.equal(listed.at(-1)?.submission, undefined);
		// A run says who started it when it was told, and nothing otherwise: a window nests it under that conversation.
		assert.deepEqual([(listed.at(-1) as { parent?: unknown }).parent, (listed.at(-1) as { by?: unknown }).by], [null, null]);
		const child = await harness.createConversation({ ownership: { kind: "ownerless" }, agent: asChange({ model, thinkingLevel: "off", cwd: home, instructions: null, tools: null }) }, context);
		answers.setResponses([fauxAssistantMessage("From the child.")]);
		const asked = await child.submit({ type: "input", content: "Read the sidebar." }, context);
		await store.start({ name: "lane", chat: child.id as number, space: "sweep", parent: chat, by: `agent:${chat}`, title: "Read the sidebar.", model: "faux/one", startedAt: Date.now(), submission: asked.id as unknown as number });
		await store.settle(child.id as number);
		const lane = (current("runs").value as { name: string; parent: number; by: string; title: string; status: string }[]).at(-1);
		assert.deepEqual([lane?.name, lane?.parent, lane?.by, lane?.title, lane?.status], ["lane", chat, `agent:${chat}`, "Read the sidebar.", "done"]);
		assert.equal(store.chatOf("dinners"), undefined);

		// A run under way when the brain stops: the next brain finds it running and settles it once the engine answers.
		const later = await start(store, "later");
		await harness.close(context);
		answers.setResponses([fauxAssistantMessage("After the restart.")]);
		harness = await open(path, answers);
		harness.resume();
		const next = new RunStore(harness, context);
		await next.load();
		assert.equal(next.chatOf("later"), later);
		const settled = await next.settle(later);
		assert.equal(settled.text, "After the restart.");
		assert.equal((current("runs").value as { status: string }[]).at(-1)?.status, "done");
	} finally {
		await harness.close(context);
	}
});

// Kept closed (past-chats-subagent-closed): a second agent is the app's to build on `agent.run` and an addition's tool;
// the brain and the files it ships with offer the agent no tool that starts one. This fails if one is added.
test("the brain ships no tool that starts another agent", async () => {
	const { readFileSync, readdirSync } = await import("node:fs");
	const src = join(import.meta.dirname, "..", "src");
	const seedBrain = join(import.meta.dirname, "..", "..", "seed", "brain");
	const names: string[] = [];
	for (const file of readdirSync(src).filter((one) => one.endsWith(".ts")))
		for (const match of readFileSync(join(src, file), "utf8").matchAll(/defineTool\(\{\s*name:\s*"([^"]+)"/g)) names.push(match[1]);
	for (const file of readdirSync(seedBrain).filter((one) => one.endsWith(".mjs")))
		for (const match of readFileSync(join(seedBrain, file), "utf8").matchAll(/brain\.tool\(\{\s*name:\s*"([^"]+)"/g)) names.push(match[1]);
	assert.ok(names.includes("publish"), "the scan finds the brain's own tools");
	const spawning = names.filter((name) => /agent|spawn|subagent|delegate|review|fan/i.test(name));
	assert.deepEqual(spawning, [], `a tool that starts an agent is shipped: ${spawning.join(", ")}`);
	// And no tool calls agent.run for the model: only a method the app's views and additions call.
	for (const file of readdirSync(src).filter((one) => one.endsWith(".ts") && one !== "brain.ts"))
		assert.ok(!readFileSync(join(src, file), "utf8").includes('"agent.run"'), `${file} reaches agent.run`);
});

test("a run still at work stays in the record however many start after it", async () => {
	const harness = await open(join(home, "kept.sqlite"), fauxProvider({ provider: "faux", models: [{ id: "one" }] }));
	try {
		const store = new RunStore(harness, context);
		const start = (chat: number) => store.start({ name: `run-${chat}`, chat, space: null, model: null, startedAt: chat, submission: chat });
		await start(1);
		for (let chat = 2; chat <= KEPT + 5; chat++) {
			await start(chat);
			await store.fail(chat, "over");
		}
		assert.equal(store.chatOf("run-1"), 1);
		assert.equal(store.has(2), false, "one that ended makes room");
		assert.equal((current("runs").value as unknown[]).length, KEPT);
	} finally {
		await harness.close(context);
	}
});
