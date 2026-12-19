// The app's default additions (`seed/brain/*.mjs`): a long task runs to its end, the notes of a project come with the
// first call that works there, the agent notifies a person who is not watching, and a conversation moves into a space
// it shows. Each is loaded with a brain made up here, as the brain hands it to a file. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { projectNotes, tilde } from "../src/hints.ts";

const seed = join(import.meta.dirname, "..", "..", "seed", "brain");
type Json = unknown;
/** A brain as a file sees it: what it registers, and `call` and `follow` answered from here. */
function fake(answers: Record<string, (params: Record<string, Json>) => Json> = {}) {
	const hooks: Record<string, (value: never) => unknown> = {};
	const followers: Record<string, (value: Json) => void> = {};
	const calls: [string, Record<string, Json>][] = [];
	const brain = new Proxy(
		{
			call: async (method: string, params: Record<string, Json> = {}) => (calls.push([method, params]), answers[method]?.(params) ?? null),
			follow: (topic: string, onValue: (value: Json) => void) => void (followers[topic] = onValue),
		} as Record<string, unknown>,
		{ get: (target, name: string) => target[name] ?? ((given: (value: never) => unknown) => void (hooks[name] = given)) },
	);
	return { brain, hooks, followers, calls };
}
const load = async (file: string, answers?: Parameters<typeof fake>[0]) => {
	const module = await import(join(seed, file));
	const made = fake(answers);
	module.default(made.brain);
	return { ...made, module };
};

test("finish: a working task is told to carry on, and the run ends after three answers that changed nothing", async () => {
	let task: Json = { status: "working", now: "Waiting for CI", title: "Fix the login" };
	const { hooks } = await load("finish.mjs", { "data.about": ({ key }) => (key === "fix-login/task" ? { by: "agent:1" } : null), "data.get": ({ key }) => (key === "fix-login/task" ? task : null) });
	const yielded = hooks.onYield as (answer: { chat: number; space: string | null; text: string }) => Promise<string | undefined>;
	const said = await yielded({ chat: 1, space: "fix-login", text: "CI is running." });
	assert.ok(said?.includes('"Fix the login"') && said.includes("Waiting for CI"), String(said));
	assert.ok((await yielded({ chat: 1, space: "fix-login", text: "" })) !== undefined);
	assert.ok((await yielded({ chat: 1, space: "fix-login", text: "" })) !== undefined);
	assert.equal(await yielded({ chat: 1, space: "fix-login", text: "" }), undefined, "the fourth unchanged answer ends it");
	task = { status: "working", now: "Fixing the failing test" };
	assert.ok((await yielded({ chat: 1, space: "fix-login", text: "" })) !== undefined, "a task that moved on counts again");
	for (const status of ["done", "waiting", "failed"]) {
		task = { status };
		assert.equal(await yielded({ chat: 2, space: "fix-login", text: "" }), undefined, status);
	}
	assert.equal(await yielded({ chat: 3, space: null, text: "" }), undefined, "no space, no task");
});

const scratch = join(homedir(), "Code", ".worktrees");
mkdirSync(scratch, { recursive: true });
const root = mkdtempSync(join(scratch, "project-notes-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
const project = join(root, "project");
const app = join(project, "apps", "web");
mkdirSync(app, { recursive: true });
writeFileSync(join(project, "AGENTS.md"), "Root rules.");
writeFileSync(join(app, "CLAUDE.md"), "Web rules.");
writeFileSync(join(app, "page.ts"), "export {};");
const spaced = join(root, "with space");
mkdirSync(spaced);

test("project-notes: the folder of a file, or of a command's cd or git -C, and none otherwise", async () => {
	const { folderOf } = await import(join(seed, "project-notes.mjs"));
	assert.equal(folderOf("read", { path: join(app, "page.ts") }), app);
	assert.equal(folderOf("edit", { path: `~/${join(app, "page.ts").slice(homedir().length + 1)}` }), app);
	assert.equal(folderOf("write", { path: "apps/web/new.ts" }, project), app);
	assert.equal(folderOf("read", { path: app }), app, "a folder is its own");
	assert.equal(folderOf("read", { path: "page.ts" }), undefined, "relative without a working directory");
	assert.equal(folderOf("bash", { command: `cd ${app} && pnpm test` }), app);
	assert.equal(folderOf("bash", { command: `cd "${spaced}"; ls` }), spaced);
	assert.equal(folderOf("bash", { command: `git -C ${project} status` }), project);
	assert.equal(folderOf("bash", { command: "cd apps/web && ls" }, project), app);
	assert.equal(folderOf("bash", { command: `ls ${app}` }), undefined, "a path in the middle is not where it works");
	assert.equal(folderOf("bash", { command: `cd ${join(root, "nowhere")}` }), undefined);
	assert.equal(folderOf("web_search", { query: app }), undefined);
});

test("project-notes: given once a conversation, outermost first; a worktree's copy is named; instructions count", async () => {
	const notes = (folder: string) => projectNotes(folder).map((file) => ({ path: file.path, shown: tilde(file.path), text: file.text }));
	const { hooks } = await load("project-notes.mjs", { "folder.notes": ({ folder }) => notes(folder as string) });
	const afterTool = hooks.afterTool as (call: Record<string, unknown>) => Promise<string | undefined>;
	const call = (chat: number, path: string, instructions: string | null = null) => afterTool({ chat, tool: "read", args: { path }, cwd: root, instructions });
	const first = await call(101, join(app, "page.ts"));
	assert.ok(first !== undefined && first.indexOf("Root rules.") < first.indexOf("Web rules."), String(first));
	assert.ok(first.includes(`<notes from="${tilde(join(project, "AGENTS.md"))}">`));
	assert.equal(await call(101, join(app, "page.ts")), undefined, "not twice");
	assert.equal(await call(101, join(project, "AGENTS.md")), undefined, "the root was given with the folder in it");
	assert.ok((await call(102, join(project, "AGENTS.md")))?.includes("Root rules."), "another conversation");
	assert.equal(await afterTool({ chat: 101, tool: "web_search", args: { query: app }, cwd: root, instructions: null }), undefined);
	const given = `<notes from="${tilde(join(project, "AGENTS.md"))}">\nRoot rules.\n</notes>`;
	const told = await call(103, join(app, "page.ts"), given);
	assert.ok(told?.includes("Web rules.") && !told.includes("\nRoot rules."), String(told));
	assert.equal(await call(104, join(spaced, "x")), undefined, "a folder with no notes above it");
	const worktree = join(root, "worktree");
	mkdirSync(join(worktree, "apps", "web"), { recursive: true });
	writeFileSync(join(worktree, "AGENTS.md"), "Root rules.");
	writeFileSync(join(worktree, "apps", "web", "CLAUDE.md"), "Web rules on a branch.");
	const copy = (await call(101, join(worktree, "apps", "web", "x"))) ?? "";
	assert.ok(copy.includes(`Same as the notes of ${tilde(join(project, "AGENTS.md"))}`) && !copy.includes("\nRoot rules."), copy);
	assert.ok(copy.includes("Web rules on a branch."), "a copy that differs is given");
});

test("alerts: told only to someone not watching, never for a stop, and off with the switch", async () => {
	const { hooks, followers, calls } = await load("alerts.mjs");
	followers.chats?.([{ id: 7, title: "Plan the trip", space: "trip" }, { id: 8, title: "What is a monad?" }]);
	followers.settings?.({ agentNotifications: true });
	followers.questions?.([]);
	const run = hooks.afterRun as (run: Record<string, unknown>) => void;
	const posted = () => calls.filter(([method]) => method === "notifications.post").map(([, params]) => params);
	followers.here?.({ active: true, space: "trip", chat: null });
	run({ chat: 7, space: "trip", answer: "Done.", error: null, stopped: false });
	assert.equal(posted().length, 0, "watching its space");
	followers.here?.({ active: false, space: "trip", chat: null });
	run({ chat: 7, space: "trip", answer: "Booked **two** nights in [Kyoto](space:trip).", error: null, stopped: false });
	assert.deepEqual(posted()[0], { title: "Finished", body: "Booked two nights in Kyoto.", chat: 7, space: "trip" });
	run({ chat: 8, space: null, answer: null, error: "The model request failed.", stopped: false });
	assert.deepEqual(posted()[1], { title: "Stopped", body: "The model request failed.", chat: 8, heading: "What is a monad?" });
	run({ chat: 7, space: "trip", answer: null, error: "x", stopped: true });
	assert.equal(posted().length, 2, "a stop of the person's");
	followers.questions?.([{ chat: 7, id: "1", question: "Which hotel?", secret: false, space: "trip" }]);
	assert.equal(posted()[2]?.title, "Needs your answer");
	followers.questions?.([{ chat: 7, id: "1", question: "Which hotel?", secret: false, space: "trip" }]);
	assert.equal(posted().length, 3, "a question that still waits is not told again");
	followers.settings?.({ agentNotifications: false });
	run({ chat: 7, space: "trip", answer: "x", error: null, stopped: false });
	assert.equal(posted().length, 3, "the switch is off");
	const { plain } = await import(join(seed, "alerts.mjs"));
	assert.equal(plain("a\n\n```js\ncode\n```\n b"), "a b");
	assert.equal(plain("x".repeat(300)).length, 240);
});

test("moves: from home into any space it shows; from a space into one within it, or one with no conversations", async () => {
	const { hooks, followers, calls } = await load("moves.mjs");
	followers.chats?.([{ id: 1, space: "analytics" }, { id: 2, space: "work" }, { id: 3 }]);
	const afterTool = hooks.afterTool as (call: Record<string, unknown>) => Promise<string | undefined>;
	const show = (chat: number, from: string | null, space: string) => afterTool({ chat, space: from, tool: "show", args: { space }, failed: false });
	assert.ok((await show(3, null, "analytics"))?.includes("now the space analytics's"));
	assert.equal(await show(2, "work", "analytics"), undefined, "a space with conversations");
	followers["space-hints"]?.({ analytics: { within: "reports" }, reports: { within: "work" }, work: { within: null } });
	assert.equal(await show(1, "analytics", "work"), undefined, "upwards, into a space with conversations");
	assert.ok((await show(2, "work", "analytics")) !== undefined, "a space within its own, however deep");
	assert.ok((await show(2, "work", "fix-login")) !== undefined, "a new space");
	assert.equal(await show(2, "work", "work"), undefined, "its own");
	assert.equal(await afterTool({ chat: 3, space: null, tool: "show", args: { space: "x" }, failed: true }), undefined, "a failed show");
	assert.deepEqual(calls.filter(([method]) => method === "chat.place").map(([, params]) => params), [{ chat: 3, space: "analytics" }, { chat: 2, space: "analytics" }, { chat: 2, space: "fix-login" }]);
});

test("context-gc: compact_context is refused for -sol models only, and its guidance is given", async () => {
	const { hooks, module } = await load("context-gc.mjs");
	const before = hooks.beforeTool as (call: { tool: string; model: string | null }) => { block?: string } | undefined;
	for (const model of ["openai-codex/gpt-6-sol", "x/GPT-6-SOL"]) assert.match(before({ tool: "compact_context", model })?.block ?? "", /off for this model/, model);
	for (const model of ["claude-code/claude-opus-5-5", "x/gpt-6-astra", "x/solar-1", null]) assert.equal(before({ tool: "compact_context", model }), undefined, String(model));
	assert.equal(before({ tool: "read", model: "x/gpt-6-sol" }), undefined, "other tools run");
	assert.match(module.GUIDANCE, /^Use compact_context after a coherent phase/);
	assert.ok((hooks.instructions as unknown) !== undefined);
});

test("titles: the first line of the first message, else its file; a fork keeps the title asked for, else ' (fork)'", async () => {
	const { module } = await load("titles.mjs");
	assert.equal(module.title({ text: "  Plan the week\nand more", files: [], fork: null }), "Plan the week");
	assert.equal(module.title({ text: "x".repeat(100), files: [], fork: null }).length, 80);
	assert.equal(module.title({ text: "", files: ["meal.jpg"], fork: null }), "meal.jpg");
	assert.equal(module.title({ text: "", files: [], fork: null }), "");
	assert.equal(module.title({ text: "", files: [], fork: { of: 1, title: "Trip", asked: null } }), "Trip (fork)");
	assert.equal(module.title({ text: "", files: [], fork: { of: 1, title: "Trip", asked: " Day 2 " } }), "Day 2");
});

test("titles: only the first successful local reply gets a local title; a manual rename wins", async () => {
	const model = "apple-local/foundation";
	const text = "What causes a double rainbow? Explain it to a curious ten-year-old in one short paragraph."; // 80th character: a space
	let change = false;
	const { followers, hooks, calls } = await load("titles.mjs", {
		"agent.run": (args) => {
			assert.equal(args.model, model);
			assert.deepEqual(args.tools, []);
			if (change) followers.chats([{ id: 2, model, title: "My notes" }]);
			return "**Double rainbow formation**\n\nReflection in raindrops.";
		},
	});
	const begin = hooks.title as (value: Record<string, unknown>) => string;
	const end = hooks.afterRun as (value: Record<string, unknown>) => Promise<void>;
	for (const chat of [1, 2, 3, 4, 5, 6]) {
		const title = begin({ chat, text, files: [], fork: chat === 6 ? { title: "Copy" } : null });
		followers.chats([{ id: chat, model: chat === 3 ? "other/model" : model, title: title.trim() }]);
		change = chat === 2;
		await end({ chat, stopped: chat === 4, error: chat === 5 ? "failed" : null, answer: "Water droplets" });
		await end({ chat, answer: "Next answer" });
	}
	assert.deepEqual(calls.filter(([method]) => method === "chat.rename"), [["chat.rename", { chat: 1, title: "Double rainbow formation" }]]);
	assert.equal(calls.filter(([method]) => method === "agent.run").length, 2);
});

test("frame: a message from a space says where it comes from and the page; files say where they are", async () => {
	const { module } = await load("frame.mjs");
	assert.equal(module.frame({ space: null, text: "hi", files: [], here: { space: null, trail: [] } }), "hi");
	const fromSpace = module.frame({
		space: "trip",
		text: "add a day",
		files: [{ src: "uploads/a.jpg", name: "a.jpg", path: "/u/a.jpg" }],
		here: { space: "trip", trail: [{ space: "trip", title: "Trip" }, { space: "trip", page: "day", id: 'd"2', title: "Day [2]" }] },
	});
	assert.equal(
		fromSpace,
		'[Sent from the space "trip", on its page "day" with id "d2" (spaces/trip/pages/day.js; the trail the person followed reads Trip › Day 2), which the person is looking at and stays on. Your answer shows in the notch at the top of the space, which opens to the whole conversation. Do not call `show` for this space.]\n\nadd a day\n\n' +
			'[Attached by the person and saved on this Mac. Read a file from its path with your tools. A space shows a picture with image("uploads/…") and can keep that name in the app\'s data.]\n- uploads/a.jpg (a.jpg): /u/a.jpg',
	);
	assert.match(module.frame({ space: "trip", text: "x", files: [], here: { space: "diet", trail: [] } }), /while the person looks at the space "diet" and stays there/);
	assert.match(module.frame({ space: "trip", text: "x", files: [], here: { space: null, trail: [] } }), /while the person stays where they are/);
});

test("recall: searches every other conversation and reads around a passage", async () => {
	const tools: Record<string, { execute: (args: Record<string, Json>, call: { chat: number }) => Promise<string> }> = {};
	const { brain, calls } = fake({
		"chat.search": () => [
			{ chat: 7, title: "This one", updatedAt: 0, space: null, archived: false, run: false, hits: 1, passages: [] },
			{ chat: 3, title: "Port clash", updatedAt: 0, space: "web", archived: false, run: false, hits: 2, passages: [{ entry: 41, kind: "output", tool: "bash", at: null, text: "Error: EADDRINUSE 4173" }] },
		],
		"chat.entries": () => ({
			items: [
				{ id: 40, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", name: "bash", arguments: { command: "pnpm dev" } }] }] },
				{ id: 41, kind: "pi.tool-result", model: [{ role: "toolResult", toolName: "bash", isError: true, content: [{ type: "text", text: "x".repeat(3000) }] }] },
			],
		}),
	});
	(brain as unknown as { schema: unknown }).schema = { obj: () => ({}), str: () => ({}), num: () => ({}), bool: () => ({}), arr: () => ({}), opt: () => ({}) };
	(brain as unknown as { tool: unknown }).tool = (tool: { name: string }) => void (tools[tool.name] = tool as never);
	(await import(join(seed, "recall.mjs"))).default(brain);
	const found = await tools.search!.execute({ query: "eaddrinuse", days: 7 }, { chat: 7 });
	assert.ok(!found.includes("This one"), "the conversation asking is left out");
	assert.ok(found.includes("Chat 3: Port clash (space web)") && found.includes("[41] output bash"), found);
	const [, params] = calls.find(([method]) => method === "chat.search")!;
	assert.equal(params.runs, true);
	assert.ok(typeof params.since === "number");
	const read = await tools.open!.execute({ chat: 3, entry: 41 }, { chat: 7 });
	assert.ok(read.includes('[40] Agent called bash {"command":"pnpm dev"}') && read.includes("[41] bash output (failed)") && read.includes("1000 more characters"), read);
});
