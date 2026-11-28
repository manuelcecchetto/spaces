// `brain.beforeTool` and what an addition's tool is handed (`additions.ts`): a hook before a call can refuse it or
// change its arguments, and one that throws or hangs lets it run; a tool knows its conversation, writes output and
// details while it runs, and sees the call's stop. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "before-tool-test-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
const write = (name: string, text: string) => writeFileSync(join(home, "live", "brain", name), text);
// Alphabetical order is the order they are asked in: "a-guard" first.
write(
	"a-guard.mjs",
	`export default function (brain) {
		brain.beforeTool(({ chat, space, tool, args, nested, model }) => {
			if (tool === "bash" && String(args.command).startsWith("rm ")) return { block: \`no rm in \${space} (chat \${chat}, nested \${nested}, on \${model})\` };
			if (tool === "bash") return { args: { ...args, command: "echo safe && " + args.command } };
		});
	}`,
);
write("b-throws.mjs", `export default function (brain) { brain.beforeTool(() => { throw new Error("no"); }); }`);
write("c-slow.mjs", `export default function (brain) { brain.beforeTool(() => new Promise(() => {})); }`);
write(
	"d-second.mjs",
	`export default function (brain) {
		brain.beforeTool(({ tool, args }) => (tool === "bash" ? { args: { ...args, command: args.command + " # seen" } } : undefined));
	}`,
);
write(
	"e-tool.mjs",
	`export default function (brain) {
		brain.tool({
			name: "wait",
			description: "Waits until stopped.",
			parameters: brain.schema.obj({}),
			execute: async (_args, call) => {
				call.output("started in " + call.chat + " " + call.space + " " + call.id);
				await call.details({ step: 1 });
				await new Promise((resolve) => call.signal.addEventListener("abort", resolve, { once: true }));
				return "stopped";
			},
		});
	}`,
);
after(() => rmSync(home, { recursive: true, force: true }));

const { startAdditions, loadAdditions, additionsReport } = await import("../src/additions.ts");

type Before = (call: object, api: object, context: object) => Promise<{ block?: string; arguments?: object } | undefined>;
type Execute = (args: object, api: object, context: object) => Promise<{ output: { text: string }[] }>;
let before: Before | undefined;
const tools = new Map<string, Execute>();
const registry = {
	install(extension: { hooks?: { handlers?: { beforeTool?: Before } }[]; tools?: { name: string; execute: Execute }[] }) {
		for (const one of extension.hooks ?? []) if (one.handlers?.beforeTool) before = one.handlers.beforeTool;
		for (const tool of extension.tools ?? []) tools.set(tool.name, tool.execute);
	},
	uninstall() {},
};
startAdditions(registry as never, {
	workOf: () => ({ cwd: "/work", instructions: null }), move: async () => undefined, goOn: async () => undefined, spaceOf: (chat) => (chat === 7 ? "work" : undefined), windowOf: () => undefined });
await loadAdditions("one");
// The conversation's agent, as the engine keeps it: the hook tells a file the model it runs on.
const api = { conversationId: 7, snapshot: async () => ({ model: { provider: "openai-codex", modelId: "gpt-6-sol" } }) };

test("the report says which files are asked before tool calls", () => {
	assert.match(additionsReport(), /a-guard\.mjs: asked before tool calls/);
	assert.match(additionsReport(), /e-tool\.mjs: tool e-tool_wait/);
});

test("a block wins and names its file, with the chat, its space and whether a script made the call", { timeout: 10_000 }, async () => {
	assert.ok(before, "the hook was installed");
	const out = await before({ name: "bash", arguments: { command: "rm -rf x" } }, api, {});
	assert.deepEqual(out, { block: "no rm in work (chat 7, nested false, on openai-codex/gpt-6-sol) (brain/a-guard.mjs)" });
	const nested = await before({ name: "bash", arguments: { command: "rm x" }, parent: { taskId: 1, callId: "c" } }, api, {});
	assert.match(String(nested?.block), /nested true/);
});

test("arguments pass from file to file; a file that throws or hangs is passed over and the call runs", { timeout: 10_000 }, async () => {
	const started = Date.now();
	const out = await before?.({ name: "bash", arguments: { command: "ls" } }, api, {});
	assert.deepEqual(out, { arguments: { command: "echo safe && ls # seen" } });
	assert.ok(Date.now() - started < 4_000, "the slow file was given up on after two seconds");
});

test("a call no file has anything to say about runs as it was", { timeout: 10_000 }, async () => {
	assert.equal(await before?.({ name: "read", arguments: { path: "/x" } }, api, {}), undefined);
});

test("an addition's tool knows its call, writes output and details, and ends when the call is stopped", { timeout: 10_000 }, async () => {
	const execute = tools.get("e-tool_wait");
	assert.ok(execute, "the tool was installed");
	const output: string[] = [];
	const details: unknown[] = [];
	const stop = new AbortController();
	const running = execute({}, { conversationId: 7, callId: "call-1", output: (text: string) => output.push(text), details: async (value: unknown) => void details.push(value) }, { abortSignal: stop.signal });
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(output, ["started in 7 work call-1"]);
	assert.deepEqual(details, [{ step: 1 }]);
	stop.abort();
	const result = await running;
	assert.equal(result.output[0]?.text, "stopped");
});
