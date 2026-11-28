// What an addition can now shape of the agent (`additions.ts`): `brain.model` choosing thinking and tools too, and told
// what config.json named; `brain.wrapTool` rewording or replacing a tool, the brain's own included; `brain.wrapSection`
// dropping or rewriting a section of the prompt; `brain.shell` adding a prefix and variables to each command; and
// `afterResponse` told the provider's status and headers. Without any of them nothing changes.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "agent-config-test-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
const write = (name: string, text: string) => writeFileSync(join(home, "live", "brain", name), text);
write(
	"a-shape.mjs",
	`export default function (brain) {
		brain.model(({ space, configured }) => {
			if (space === "recipes") return { thinkingLevel: "off", tools: ["data_get", "data_set", "web_search"] };
			if (space === "cheap") return { model: "faux/missing" };
			if (configured === "claude-code/opus") return "copilot/gpt";
		});
		brain.wrapTool("web_search", (tool) => ({
			description: "Search with Brave. " + tool.description,
			execute: async (args, call, base) => "brave: " + args.query + " (key " + (brain.secret("brave_search") ?? "none") + ")",
		}));
		brain.wrapTool("look", (tool) => ({ description: tool.description + " Stop after one round." }));
		brain.wrapSection("runtime_guide", ({ model }) => (model === "faux/small" ? null : undefined));
		brain.wrapSection("published_spaces", ({ text, space }) => "Only " + space + ": " + text);
		brain.shell(({ space, command }) => (space === "work" ? { prefix: "export PATH=/pnpm:$PATH", env: { NODE_ENV: "test", "bad name": "x" } } : undefined));
		brain.afterResponse((reply) => { globalThis.replies = [...(globalThis.replies ?? []), reply]; });
	}`,
);
write("b-throws.mjs", `export default function (brain) { brain.shell(() => { throw new Error("no"); }); brain.wrapSection("role", () => { throw new Error("no"); }); }`);
write("c-twice.mjs", `export default function (brain) { brain.wrapTool("read", () => ({})); brain.wrapTool("read", () => ({})); }`);
writeFileSync(join(home, "secrets.json"), JSON.stringify({ brave_search: "k1" }));
after(() => rmSync(home, { recursive: true, force: true }));

const { startAdditions, loadAdditions, chooseModel, shellPrepare, heardModels, additionsReport } = await import("../src/additions.ts");
const { ProviderDoc } = await import("@earendil-works/pi-durable");

type Wrap = { kind: "tool" | "section"; tool?: string; section?: string; wrap: (item: never) => never };
const wraps: Wrap[] = [];
let afterResponse: ((message: object, api: object, context: object) => Promise<void>) | undefined;
const registry = {
	install(extension: { wraps?: Wrap[]; hooks?: { handlers?: { afterResponse?: typeof afterResponse } }[] }) {
		wraps.push(...(extension.wraps ?? []));
		for (const one of extension.hooks ?? []) if (one.handlers?.afterResponse) afterResponse = one.handlers.afterResponse;
	},
	uninstall() {},
};
startAdditions(registry as never, {
	workOf: () => ({ cwd: "/work", instructions: null }),
	spaceOf: (chat) => (chat === 7 ? "work" : chat === 8 ? "recipes" : undefined),
	windowOf: () => undefined,
	move: async () => undefined,
	goOn: async () => undefined,
});
await loadAdditions("one");
const wrapOf = (kind: "tool" | "section", name: string) => wraps.find((one) => one.kind === kind && (one.tool ?? one.section) === name);

test("the report names the wraps, and a file that wraps the same tool twice is not loaded", () => {
	const report = additionsReport();
	assert.match(report, /a-shape\.mjs: .*hook shell/);
	assert.match(report, /c-twice\.mjs: Not loaded: .*wraps the tool read twice/);
});

test("brain.model may choose thinking and tools as well as a model, and is told what config.json named", async () => {
	const usable = (model: string) => model !== "faux/missing";
	assert.deepEqual(await chooseModel({ space: "recipes", chat: null, model: "a/b", configured: null }, usable), { thinkingLevel: "off", tools: ["data_get", "data_set", "web_search"], file: "a-shape.mjs" });
	// A model that cannot be used passes over the whole choice.
	assert.equal(await chooseModel({ space: "cheap", chat: null, model: "a/b", configured: null }, usable), undefined);
	assert.deepEqual(await chooseModel({ space: null, chat: 1, model: "openai/x", configured: "claude-code/opus" }, usable), { model: "copilot/gpt", file: "a-shape.mjs" });
	assert.equal(await chooseModel({ space: null, chat: 1, model: "openai/x", configured: null }, usable), undefined);
});

test("brain.wrapTool rewords a tool, and may run it its own way with the secret it names", async () => {
	const search = wrapOf("tool", "web_search");
	assert.ok(search);
	const base = { name: "web_search", description: "Search the web.", parameters: { type: "object" }, execute: async () => ({ output: [{ type: "text", text: "exa" }] }) };
	const wrapped = search.wrap(base as never) as unknown as typeof base;
	assert.equal(wrapped.name, "web_search");
	assert.equal(wrapped.description, "Search with Brave. Search the web.");
	const api = { conversationId: 8, callId: "c1", output: () => undefined, details: async () => undefined };
	const result = (await (wrapped.execute as (args: object, api: object, context: object) => Promise<{ output: { text: string }[] }>)({ query: "pasta" }, api, {})).output[0].text;
	assert.equal(result, "brave: pasta (key k1)");
	const look = wrapOf("tool", "look")?.wrap({ name: "look", description: "Returns a picture.", execute: base.execute } as never) as unknown as typeof base;
	assert.equal(look.description, "Returns a picture. Stop after one round.");
	assert.equal(look.execute, base.execute);
});

test("brain.wrapSection drops or rewrites a section for the chat and model, and one that throws keeps it", async () => {
	const section = (key: string, text: string) => ({ key, render: async () => text });
	const input = (model: string, chat = 8) => ({ conversationId: chat, agent: { model: { provider: model.split("/")[0], modelId: model.split("/")[1] } } });
	const guide = wrapOf("section", "runtime_guide")?.wrap(section("runtime_guide", "the guide") as never) as unknown as ReturnType<typeof section>;
	assert.equal(await (guide.render as (i: object, c: object) => Promise<string | undefined>)(input("faux/small"), {}), undefined);
	assert.equal(await (guide.render as (i: object, c: object) => Promise<string | undefined>)(input("faux/big"), {}), "the guide");
	const spaces = wrapOf("section", "published_spaces")?.wrap(section("published_spaces", "- recipes") as never) as unknown as ReturnType<typeof section>;
	assert.equal(await (spaces.render as (i: object, c: object) => Promise<string>)(input("faux/big"), {}), "Only recipes: - recipes");
	const role = wrapOf("section", "role")?.wrap(section("role", "who you are") as never) as unknown as ReturnType<typeof section>;
	assert.equal(await (role.render as (i: object, c: object) => Promise<string>)(input("faux/big"), {}), "who you are");
});

test("brain.shell adds a prefix and variables to a space's commands, and leaves the others as they were", async () => {
	const execution = { command: "pnpm test", cwd: "/work", env: {} as Record<string, string>, inheritEnv: true };
	await shellPrepare(execution, 7);
	assert.equal(execution.command, "export PATH=/pnpm:$PATH\npnpm test");
	assert.deepEqual(execution.env, { NODE_ENV: "test" });
	const other = { command: "ls", cwd: "/work", env: {} as Record<string, string>, inheritEnv: true };
	await shellPrepare(other, 1);
	assert.deepEqual(other, { command: "ls", cwd: "/work", env: {}, inheritEnv: true });
});

test("afterResponse is told the provider's last status and headers for the conversation's requests", async () => {
	const told: unknown[] = [];
	const models = heardModels({
		streamSimple: (_model: unknown, _context: unknown, options: { onResponse?: (response: object, model: unknown) => Promise<void> }) => {
			void options.onResponse?.({ status: 429, headers: { "retry-after": "40" } }, {});
			return "stream";
		},
		getModels: () => ["one"],
	} as never) as unknown as { streamSimple: (m: unknown, c: unknown, o: object) => string; getModels: () => string[] };
	assert.equal(models.streamSimple({}, {}, { sessionId: "s-7", onResponse: async (response: unknown) => void told.push(response) }), "stream");
	assert.deepEqual(models.getModels(), ["one"]);
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.deepEqual(told, [{ status: 429, headers: { "retry-after": "40" } }]);
	const api = { conversationId: 7, snapshot: async (doc: unknown) => (doc === ProviderDoc ? { sessionId: "s-7" } : undefined) };
	const usage = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3, cost: { total: 0 } };
	await afterResponse?.({ role: "assistant", provider: "p", model: "m", content: [], usage, stopReason: "error", errorMessage: "429" }, api, {});
	const replies = () => (globalThis as { replies?: { response: unknown }[] }).replies ?? [];
	assert.deepEqual(replies().at(-1)?.response, { status: 429, headers: { "retry-after": "40" } });
	// A conversation the provider never answered has none.
	await afterResponse?.({ role: "assistant", provider: "p", model: "m", content: [], usage, stopReason: "stop" }, { ...api, snapshot: async () => ({ sessionId: "other" }) }, {});
	assert.equal(replies().at(-1)?.response, null);
});
