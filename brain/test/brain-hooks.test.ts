// The engine's other hooks, passed on to the app's additions (`additions.ts`): a failed reply can move a conversation
// to another model (the "catch block"), a request's messages and payload can be changed, a final answer can be kept
// going, a run's end is told, a compaction can be declined or given its summary, and `afterTool` can replace what
// the agent reads of a result. A hook that throws or hangs changes nothing. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "brain-hooks-test-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
const write = (name: string, text: string) => writeFileSync(join(home, "live", "brain", name), text);
write(
	"a-hooks.mjs",
	`export const seen = [];
	export default function (brain) {
		brain.afterResponse((reply) => {
			globalThis.replies = [...(globalThis.replies ?? []), reply];
			if (reply.failed && /usage limit/.test(reply.error)) return { model: "claude-code-2/opus" };
		});
		brain.beforeRequest(({ chat, messages }) => ({ messages: [...messages, { role: "user", content: "remember " + chat, timestamp: 0 }] }));
		brain.beforeProviderRequest(({ model, payload }) => ({ payload: { ...payload, seenBy: model } }));
		brain.onYield(({ text }) => (text.includes("done") ? undefined : "Not done yet: " + text));
		brain.afterRun((run) => { globalThis.runs = [...(globalThis.runs ?? []), run]; });
		brain.beforeCompact(({ reason }) => (reason === "manual" ? { summary: "kept short" } : { decline: true }));
		brain.afterTool(({ tool }) => (tool === "read" ? { output: "(hidden)", note: "a note" } : undefined));
	}`,
);
write("b-throws.mjs", `export default function (brain) { brain.beforeRequest(() => { throw new Error("no"); }); brain.onYield(() => new Promise(() => {})); }`);
write("c-twice.mjs", `export default function (brain) { brain.onYield(() => undefined); brain.onYield(() => undefined); }`);
after(() => rmSync(home, { recursive: true, force: true }));

const { startAdditions, loadAdditions, additionsReport, runEnded } = await import("../src/additions.ts");

type Handlers = Record<string, (...args: unknown[]) => Promise<unknown>>;
const handlers: Handlers = {};
const registry = {
	install(extension: { hooks?: { handlers?: Handlers }[] }) {
		for (const one of extension.hooks ?? []) Object.assign(handlers, one.handlers ?? {});
	},
	uninstall() {},
};
const moves: [number, string][] = [];
const goneOn: number[] = [];
startAdditions(registry as never, {
	workOf: () => ({ cwd: "/work", instructions: null }),
	spaceOf: (chat) => (chat === 7 ? "work" : undefined),
	windowOf: () => undefined,
	move: async (chat, model) => void moves.push([chat, model]),
	goOn: async (chat) => void goneOn.push(chat),
});
await loadAdditions("one");
const api = { conversationId: 7, entries: async () => ({ items: [] }) };
const usage = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 3, cost: { total: 0.01 } };
const reply = (fields: object) => ({ role: "assistant", provider: "claude-code", model: "opus", content: [{ type: "text", text: "hi" }], usage, stopReason: "stop", ...fields });
const g = globalThis as { replies?: { failed: boolean }[]; runs?: unknown[] };

test("the report names each file's hooks, and a file that gives one twice is not loaded", () => {
	const report = additionsReport();
	assert.match(report, /a-hooks\.mjs: .*hook afterResponse, hook beforeRequest, hook beforeProviderRequest, hook onYield, hook afterRun, hook beforeCompact/);
	assert.match(report, /c-twice\.mjs: Not loaded: c-twice\.mjs calls brain\.onYield twice/);
});

test("a request's messages and payload are changed; a file that throws is passed over", { timeout: 10_000 }, async () => {
	const out = (await handlers.beforeRequest?.({ messages: [{ role: "user", content: "hi", timestamp: 0 }] }, api, {})) as { messages: { content: string }[] };
	assert.deepEqual(
		out.messages.map((one) => one.content),
		["hi", "remember 7"],
	);
	const payload = await handlers.beforeProviderRequest?.({ model: { provider: "openai", id: "gpt" }, payload: { a: 1 } }, api, {});
	assert.deepEqual(payload, { payload: { a: 1, seenBy: "openai/gpt" } });
});

test("a good reply is told and moves nothing; a failed one moves the conversation, and the run is continued there", { timeout: 10_000 }, async () => {
	await handlers.afterResponse?.(reply({}), api, {});
	assert.equal(g.replies?.at(-1)?.failed, false);
	assert.deepEqual(moves, []);
	await handlers.afterResponse?.(reply({ stopReason: "error", errorMessage: "You have hit your usage limit", content: [] }), api, {});
	assert.deepEqual(moves, [[7, "claude-code-2/opus"]]);
	runEnded(7, { answer: null, error: "You have hit your usage limit", stopped: false });
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.deepEqual(goneOn, [7]);
	assert.deepEqual(g.runs?.at(-1), { chat: 7, space: "work", answer: null, error: "You have hit your usage limit", stopped: false });
});

test("moves stop after three in a row without a good reply", { timeout: 10_000 }, async () => {
	moves.length = 0;
	for (let i = 0; i < 5; i++) await handlers.afterResponse?.(reply({ stopReason: "error", errorMessage: "usage limit", model: `opus-${i}`, content: [] }), api, {});
	assert.equal(moves.length, 2, "one move was made in the test before, so two more reach three");
	await handlers.afterResponse?.(reply({}), api, {});
	await handlers.afterResponse?.(reply({ stopReason: "error", errorMessage: "usage limit", content: [] }), api, {});
	assert.equal(moves.length, 3, "a good reply starts the count again");
});

test("a final answer is kept going with words from the app, at most five times in a run; a hanging file is given up on", { timeout: 20_000 }, async () => {
	runEnded(7, { answer: "x", error: null, stopped: false });
	const kept = (await handlers.onYield?.(reply({ content: [{ type: "text", text: "half" }] }), api, {})) as { kind: string; continue: string };
	assert.equal(kept.kind, "continue", "the engine takes a tagged result since pi-durable 1.6.1");
	assert.equal(kept.continue, "[From the app, not the person] Not done yet: half (brain/a-hooks.mjs)");
	assert.equal(await handlers.onYield?.(reply({ content: [{ type: "text", text: "all done" }] }), api, {}), undefined);
	for (let i = 0; i < 4; i++) assert.ok(await handlers.onYield?.(reply({}), api, {}));
	assert.equal(await handlers.onYield?.(reply({}), api, {}), undefined, "the sixth is not");
	runEnded(7, { answer: "x", error: null, stopped: false });
	assert.ok(await handlers.onYield?.(reply({}), api, {}), "a new run counts again");
});

test("a compaction is given its summary or declined", { timeout: 10_000 }, async () => {
	assert.deepEqual(await handlers.beforeCompact?.({ reason: "manual", messages: [], entries: [], firstKept: 1 }, api, {}), { kind: "summary", summary: "kept short" });
	assert.deepEqual(await handlers.beforeCompact?.({ reason: "threshold", messages: [], entries: [], firstKept: 1 }, api, {}), { kind: "decline" });
});

test("afterTool can replace what the agent reads of a result, and still add a note", { timeout: 10_000 }, async () => {
	const out = (await handlers.afterTool?.({ name: "read" }, { output: [{ type: "text", text: "secret" }] }, api, {})) as {
		output: { text: string }[];
		diagnostics: { message: string }[];
	};
	assert.equal(out.output[0]?.text, "(hidden)");
	assert.deepEqual(
		out.diagnostics.map((one) => one.message),
		["a note"],
	);
	assert.equal(await handlers.afterTool?.({ name: "bash" }, { output: [] }, api, {}), undefined);
});
