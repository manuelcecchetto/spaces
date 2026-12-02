// The recall index (`recall-worker.ts`, `recall.ts`) and `chat.search` over it: every kind of entry is findable, a
// query is never read as FTS5 syntax, the index catches up when a turn ends, and a deleted chat leaves it.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";

import { ftsQuery, passage, piecesOf, recallIndex } from "../src/recall-worker.ts";
import { chatStore } from "./chat-store.fixture.ts";

test("a query is words, phrases and prefixes, never FTS5's own syntax", () => {
	assert.equal(ftsQuery("login timeout"), '"login"* AND "timeout"*');
	assert.equal(ftsQuery('"login timeout" fix'), '"login timeout" AND "fix"*');
	assert.equal(ftsQuery("pages.ts NEAR(a b) OR -x"), '"pages ts"* AND "NEAR a"* AND "b"* AND "OR"* AND "x"*');
	assert.equal(ftsQuery('  "" -- '), null);
});

test("a passage is the words around the first match, on one line", () => {
	assert.equal(passage("short", "x"), "short");
	const long = `${"a ".repeat(100)}needle\n${"b ".repeat(200)}`;
	const cut = passage(long, "NEEDLE");
	assert.ok(cut.startsWith("…") && cut.endsWith("…") && cut.includes("needle b"), cut);
	assert.ok(cut.length <= 242);
});

test("every kind of entry gives its words, system prompts none", () => {
	const kinds = (record: object) => piecesOf(record as never).map((piece) => `${piece.kind}:${piece.tool ?? ""}:${piece.text}`);
	assert.deepEqual(kinds({ kind: "app.said", data: { text: "find the bug" } }), ["said::find the bug"]);
	assert.deepEqual(kinds({ kind: "pi.user", model: [{ role: "user", content: "a run's prompt" }] }), ["said::a run's prompt"]);
	assert.deepEqual(
		kinds({ kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "done" }, { type: "toolCall", name: "bash", arguments: { command: "ls" } }] }] }),
		["thinking::hmm", "text::done", 'tool:bash:bash {"command":"ls"}'],
	);
	assert.deepEqual(kinds({ kind: "pi.tool-result", model: [{ role: "toolResult", toolName: "bash", content: [{ type: "text", text: "ENOENT" }] }] }), ["output:bash:ENOENT"]);
	assert.deepEqual(kinds({ kind: "pi.compaction", model: [{ role: "user", content: [{ type: "text", text: "summary" }] }] }), ["summary::summary"]);
	assert.deepEqual(kinds({ kind: "pi.system", model: [{ role: "system", content: "huge" }] }), []);
});

test("the index reads a store's entries once, by kind and time, and forgets a chat", () => {
	const dir = mkdtempSync(join(tmpdir(), "recall-"));
	try {
		const store = new DatabaseSync(join(dir, "store.sqlite"));
		store.exec("CREATE TABLE entries (id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL, head INTEGER, commit_seq INTEGER NOT NULL, record TEXT NOT NULL)");
		const add = store.prepare("INSERT INTO entries (conversation_id, commit_seq, record) VALUES (?, 0, ?)");
		add.run(1, JSON.stringify({ kind: "app.said", data: { text: "Why does the deploy fail?" }, model: [{ role: "user", content: "x", timestamp: 1000 }] }));
		add.run(1, JSON.stringify({ kind: "pi.tool-result", model: [{ role: "toolResult", toolName: "bash", content: [{ type: "text", text: "Error: EADDRINUSE port 4173" }], timestamp: 2000 }] }));
		add.run(2, JSON.stringify({ kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text: "The deployment needs the port free." }], timestamp: 3000 }] }));
		add.run(2, "not json");
		const recall = recallIndex(join(dir, "store.sqlite"), join(dir, "recall.sqlite"));
		while (recall.step() > 0);
		const search = (query: string, more: object = {}) => recall.search({ query, chats: [2, 1], limit: 10, passages: 3, order: "newest", ...more });
		assert.deepEqual(search("deploy").map((hit) => hit.chat), [2, 1], "a word matches as a prefix, newest chat first");
		assert.deepEqual(search("eaddrinuse").map((hit) => hit.passages.map((one) => [one.kind, one.tool])), [[["output", "bash"]]]);
		// Each passage is its own piece's words, not the first match's.
		assert.deepEqual(search("deploy").find((hit) => hit.chat === 1)?.passages.map((one) => one.text), ["Why does the deploy fail?"]);
		assert.deepEqual(search("port").flatMap((hit) => hit.passages.map((one) => one.text)), ["The deployment needs the port free.", "Error: EADDRINUSE port 4173"]);
		assert.deepEqual(search("deploy", { kinds: ["said"] }).map((hit) => hit.chat), [1]);
		assert.deepEqual(search("deploy", { since: 2500 }).map((hit) => hit.chat), [2]);
		assert.deepEqual(search("deploy", { chats: [1] }).map((hit) => hit.chat), [1]);
		assert.deepEqual(search('"port free"').map((hit) => hit.chat), [2]);
		assert.deepEqual(search("deploy port 4173").map((hit) => hit.chat), [], "every word in one piece");
		// Nothing is read twice: a second pass finds nothing new, a new entry is read once.
		assert.equal(recall.step(), 0);
		add.run(1, JSON.stringify({ kind: "app.said", data: { text: "deploy again" } }));
		assert.equal(recall.step(), 1);
		assert.equal(search("deploy").find((hit) => hit.chat === 1)?.hits, 2);
		recall.forget(1);
		assert.deepEqual(search("deploy").map((hit) => hit.chat), [2]);
		recall.close();
		store.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("chat.search finds a turn once it has ended, tool output included", { timeout: 30_000 }, async () => {
	const { store, view, done } = await chatStore([fauxAssistantMessage("The flux capacitor is fine.")]);
	try {
		const id = await store.send(undefined, "check the gigawatts");
		await view(id, (value) => !value.busy && value.turns[0]?.answer);
		const found = (await store.search("capacitor")) as { chat: number; passages: { kind: string; text: string }[] }[];
		assert.deepEqual(found.map((one) => one.chat), [id]);
		assert.equal(found[0]!.passages[0]!.kind, "text");
		assert.deepEqual(((await store.search("gigawatts", { kinds: ["said"] })) as unknown[]).length, 1);
		assert.deepEqual(await store.search("gigawatts", { kinds: ["output"] }), []);
		const around = (await store.entries(id, { order: "ascending", limit: 1, around: (found[0]!.passages[0] as unknown as { entry: number }).entry })) as { items: unknown[] };
		assert.ok(around.items.length >= 2, "the passage and what came before it");
		await store.remove(id);
		assert.deepEqual(await store.search("capacitor"), []);
	} finally {
		await done();
	}
});
