// Kept closed (hooks-raw-commit, durable-news-signal-closed): what an addition is handed has no raw commit, no task of
// its own and no write of the engine's documents, and the brain has no method that wakes any task by id. The one way to
// wake a parked call is `calls.signal`, which checks the key and who asks. These fail if one is opened.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "hooks-closed-test-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
after(() => rmSync(home, { recursive: true, force: true }));

const { addition, loadAdditions, startAdditions } = await import("../src/additions.ts");
const src = join(import.meta.dirname, "..", "src");
const sources = readdirSync(src).filter((file) => file.endsWith(".ts")).map((file) => [file, readFileSync(join(src, file), "utf8")] as const);

test("brain and an addition's tool call have no raw commit, task definition, signal or document write", () => {
	const { brain } = addition("probe", false);
	const names = Object.keys(brain);
	for (const closed of ["commit", "defineTask", "task", "tasks", "signal", "harness", "tx", "doc", "registry"])
		assert.ok(!names.includes(closed), `brain.${closed} is handed to additions`);
	// `brain.conversation` is the chooser of a space's conversation (a hook taking a function), not a handle of one.
	assert.throws(() => (brain as unknown as { conversation: (x: unknown) => void }).conversation({}), /needs a function/);
	// What a tool's `call` holds, read from its type: none of the engine's raw operations.
	const additions = sources.find(([file]) => file === "additions.ts")![1];
	const body = /export type ToolCallNow = \{([\s\S]*?)\n\};/.exec(additions)?.[1] ?? "";
	assert.ok(body.includes("park(spec"), "the scan reads ToolCallNow");
	for (const closed of ["commit(", "createTask(", "signal<", "tx:", "doc("]) assert.ok(!body.includes(closed), `call.${closed} is handed to tools`);
	// Work handed on is one of the file's own methods in the brain's one task kind, never a task the file defines.
	assert.match(additions, /name: "app\.addition-work"/);
	assert.ok(!/brain\.task\(|tasks: made\./.test(additions), "a file can bring its own task kinds");
});

test("chat.note still refuses the engine's and the app's own kinds", async () => {
	const { reservedFree } = await import("../src/chats.ts");
	assert.equal(reservedFree("mine.note"), true);
	for (const kind of ["pi.live", "pi.agent", "pi.inbox", "pi.user", "app.said", "app.chats"]) assert.equal(reservedFree(kind), false, kind);
});

test("only calls.ts delivers a signal, and no method signals a task by id alone", () => {
	const signalling = sources.filter(([, text]) => /harness\.signal\(|tx\.signal\(|\.signal\(task as TaskId/.test(text)).map(([file]) => file);
	assert.deepEqual(signalling, ["calls.ts"], `a signal is delivered outside calls.ts: ${signalling.join(", ")}`);
	const methods = sources.flatMap(([, text]) => [...text.matchAll(/handle\(\s*"([^"]+)"/g)].map((match) => match[1]));
	assert.ok(methods.includes("calls.signal") && methods.includes("chat.answer"), "the scan finds the methods");
	const generic = methods.filter((name) => /signal|wake|task/i.test(name) && name !== "calls.signal");
	assert.deepEqual(generic, [], `a method that may wake tasks: ${generic.join(", ")}`);
	// calls.signal checks that the call waits on that key and who asks, before it delivers.
	const calls = sources.find(([file]) => file === "calls.ts")![1];
	const signal = calls.slice(calls.indexOf("async signal("), calls.indexOf("return harness.signal(task as TaskId, Wake"));
	assert.match(signal, /keys\.includes\(key\)/);
	assert.match(signal, /mayWake\(by/);
	// Pages of spaces cannot reach it.
	const pages = sources.find(([file]) => file === "pages.ts")![1];
	assert.ok(!/calls\.signal|chat\.answer/.test(/METHODS = new Set\(\[([^\]]*)\]/.exec(pages)?.[1] ?? "x"), "a page can wake calls");
});

test("with no file giving afterAnswer, runs are not held: the engine's afterRun is never installed", async () => {
	const installed: string[] = [];
	const registry = { install: (one: { name: string }) => void installed.push(one.name), uninstall: (one: { name: string }) => void installed.splice(installed.indexOf(one.name), 1) };
	startAdditions(registry as never, { spaceOf: () => undefined, windowOf: () => undefined, workOf: () => ({ cwd: home, instructions: null }), move: async () => undefined, goOn: async () => undefined });
	const { writeFileSync } = await import("node:fs");
	writeFileSync(join(home, "live", "brain", "plain.mjs"), "export default function (brain) { brain.afterRun(() => undefined); }");
	await loadAdditions("one");
	assert.deepEqual(installed, ["additions-after-tool"]);
	writeFileSync(join(home, "live", "brain", "holds.mjs"), "export default function (brain) { brain.method(\"w\", () => null); brain.afterAnswer(() => ({ work: { method: \"w\" } })); }");
	await loadAdditions("two");
	assert.ok(installed.includes("additions-after-answer"));
	rmSync(join(home, "live", "brain", "holds.mjs"));
	await loadAdditions("three");
	assert.ok(!installed.includes("additions-after-answer"), "taken away with the last file that gave it");
});
