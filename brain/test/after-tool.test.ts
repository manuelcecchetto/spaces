// `brain.afterTool` of an addition (`additions.ts`): its words are added at the end of a tool result as a note the
// transcript leaves out, with how full the context is. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "after-tool-test-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
writeFileSync(
	join(home, "live", "brain", "nudge.mjs"),
	`export default function (brain) {
		brain.afterTool(({ chat, space, tool, context }) =>
			context && context.window && context.used / context.window >= 0.5 ? \`\${chat} \${space} \${tool} \${context.model} half\` : undefined);
	}`,
);
writeFileSync(join(home, "live", "brain", "slow.mjs"), `export default function (brain) { brain.afterTool(() => new Promise(() => {})); }`);
writeFileSync(join(home, "live", "brain", "throws.mjs"), `export default function (brain) { brain.afterTool(() => { throw new Error("no"); }); }`);
after(() => rmSync(home, { recursive: true, force: true }));

const { startAdditions, loadAdditions, additionsReport } = await import("../src/additions.ts");
const { NOTE_CODE } = await import("../src/chat.ts");

type Hook = (call: object, result: object, api: object, context: object) => Promise<{ diagnostics?: { code?: string; message: string }[] } | undefined>;
let hookOf: Hook | undefined;
const registry = {
	install(extension: { hooks?: { handlers?: { afterTool?: Hook } }[] }) {
		for (const one of extension.hooks ?? []) if (one.handlers?.afterTool) hookOf = one.handlers.afterTool;
	},
	uninstall() {},
};
startAdditions(registry as never, {
	workOf: () => ({ cwd: "/work", instructions: null }), move: async () => undefined, goOn: async () => undefined, spaceOf: (chat) => (chat === 7 ? "work" : undefined), windowOf: (model) => (model === "claude-code/opus" ? 1000 : undefined) });
await loadAdditions("one");

const reply = (used: number, model = "opus") => ({
	model: [{ role: "assistant", provider: "claude-code", model, usage: { input: used - 100, cacheRead: 50, cacheWrite: 25, output: 25, totalTokens: used } }],
});
const api = (items: object[]) => ({ conversationId: 7, entries: async () => ({ items }) });
const result = { output: [{ type: "text", text: "ok" }], isError: false };

test("the report says the file adds notes after tool calls", () => {
	assert.match(additionsReport(), /nudge\.mjs: notes after tool calls/);
});

test("past half of the window, the note comes with the call, the chat, its space and the model", { timeout: 10_000 }, async () => {
	assert.ok(hookOf, "the hook was installed");
	const out = await hookOf({ name: "bash" }, result, api([{ model: [{ role: "toolResult" }] }, reply(600)]), {});
	assert.deepEqual(out?.diagnostics, [{ severity: "info", code: NOTE_CODE, message: "7 work bash claude-code/opus half" }]);
});

test("below it, or for a model whose window is not known, nothing is added", { timeout: 10_000 }, async () => {
	assert.equal(await hookOf?.({ name: "bash" }, result, api([reply(400)]), {}), undefined);
	assert.equal(await hookOf?.({ name: "bash" }, result, api([reply(900, "other")]), {}), undefined);
	assert.equal(await hookOf?.({ name: "bash" }, result, api([]), {}), undefined, "no reply yet");
});

test("a call made by a running tool is left alone", async () => {
	assert.equal(await hookOf?.({ name: "bash", parent: { taskId: 1, callId: "x" } }, result, api([reply(600)]), {}), undefined);
});

test("the transcript leaves the note out of the output it shows, and keeps other remarks", async () => {
	const { withoutNotes } = await import("../src/chat.ts");
	const note = { severity: "info", code: NOTE_CODE, message: "You reached 50%." };
	assert.equal(withoutNotes("<harness>\n[info] You reached 50%.\n</harness>", { diagnostics: [note] }), "");
	const other = { severity: "warn", code: "truncated", message: "Output cut." };
	assert.match(withoutNotes("<harness>\n[warn] Output cut.\n[info] You reached 50%.\n</harness>", { diagnostics: [other, note] }), /Output cut\.\n\n?<\/harness>|Output cut\./);
	assert.doesNotMatch(withoutNotes("<harness>\n[warn] Output cut.\n[info] You reached 50%.\n</harness>", { diagnostics: [other, note] }), /50%/);
});

test("after a compaction the context is the summary and what it kept, not the last reply before it", { timeout: 10_000 }, async () => {
	const compaction = { id: 9, kind: "pi.compaction", head: 8, data: { reason: "threshold" }, model: [{ role: "user", content: "short summary", timestamp: 9 }] };
	const kept = { id: 8, kind: "pi.user", model: [{ role: "user", content: "kept", timestamp: 8 }] };
	const items = [{ id: 10, model: [{ role: "toolResult" }] }, compaction, { id: 7, ...reply(900) }];
	const compacted = { conversationId: 7, entries: async (query: { minEntryId?: number }) => ({ items: query.minEntryId === 8 ? [kept, compaction] : items }) };
	assert.equal(await hookOf?.({ name: "bash" }, result, compacted, {}), undefined, "900 of 1000 before, a few tokens after");
});
