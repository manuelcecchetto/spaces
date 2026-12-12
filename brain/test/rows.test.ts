// What a space says about its own row (`seed/lib/rows.js`, read by `load` in seed/main.js), how a tool call reads
// (`seed/steps.js`), and the `order:` of a SPACE.md (`brain/src/hints.ts`). Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { parseHint, placed } from "../src/hints.ts";
import { badgeOf, badgeSource, chatPage, dropTo, indexChats, notchPlace, ordered, rowActions } from "../../seed/lib/rows.js";
import { OTHER, TOOLS, drawStep, stepDrawing, toolOf } from "../../seed/steps.js";

test("a SPACE.md's order is a number, and only a number", () => {
	assert.equal(parseHint("---\norder: 2\n---\n").order, 2);
	assert.equal(parseHint("---\norder: -1.5\n---\n").order, -1.5);
	assert.equal(parseHint("---\norder: first\n---\n").order, undefined);
	assert.equal(parseHint("---\ndescription: x\n---\n").order, undefined);
});

test("the space-hints topic carries each space's order, null without one", () => {
	const root = mkdtempSync(join(tmpdir(), "rows-"));
	try {
		for (const id of ["a", "b"]) mkdirSync(join(root, "spaces", id), { recursive: true });
		writeFileSync(join(root, "spaces", "b", "SPACE.md"), "---\norder: 1\n---\n");
		const map = placed(root, ["a", "b"]);
		assert.equal(map.a?.order, null);
		assert.equal(map.b?.order, 1);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("spaces with no order keep the order they came in (by id), as before", () => {
	const spaces = ["alpha", "beta", "gamma"].map((id) => ({ id }));
	assert.deepEqual(ordered(spaces, () => null).map((one) => one.id), ["alpha", "beta", "gamma"]);
	assert.deepEqual(ordered(spaces, (id) => (id === "gamma" ? 1 : id === "beta" ? 2 : undefined)).map((one) => one.id), ["gamma", "beta", "alpha"]);
	// Equal orders keep their places; the list given is not changed.
	assert.deepEqual(ordered(spaces, () => 0).map((one) => one.id), ["alpha", "beta", "gamma"]);
	assert.deepEqual(spaces.map((one) => one.id), ["alpha", "beta", "gamma"]);
});

test("a badge is a count, a state, a few words or nothing", () => {
	assert.deepEqual(badgeOf(3), { count: "3" });
	assert.deepEqual(badgeOf(250), { count: "99+" });
	assert.equal(badgeOf(0), null);
	assert.equal(badgeOf(Number.NaN), null);
	assert.deepEqual(badgeOf("bad"), { state: "bad" });
	assert.deepEqual(badgeOf("Due today"), { text: "Due today" });
	assert.deepEqual(badgeOf("a very long label indeed"), { text: "a very long…" });
	assert.equal(badgeOf(""), null);
	assert.equal(badgeOf(null), null);
	assert.equal(badgeOf({ n: 1 }), null);
});

test("a badge follows a data key, or a key worked out by a function", () => {
	assert.equal(badgeSource("inbox/unread")?.key, "inbox/unread");
	assert.equal(badgeSource("inbox/unread")?.value(4), 4);
	const worked = badgeSource({ key: "ci/run", value: (run: { failed: number }) => (run.failed > 0 ? "bad" : null) });
	assert.equal(worked?.key, "ci/run");
	assert.equal(worked?.value({ failed: 2 }), "bad");
	assert.equal(badgeSource(undefined), undefined);
	assert.equal(badgeSource("nokey"), undefined);
	assert.equal(badgeSource(5), undefined);
});

test("a space's actions: go, emit or a command; anything else is left out", () => {
	const items = rowActions([
		{ label: "New entry", icon: "plus", go: { page: "entry" } },
		{ label: "Ask", emit: { name: "notch", value: "type" } },
		{ label: "Run tests", icon: "flask-conical", command: "test", confirm: "Run the tests?" },
		{ label: "", go: {} },
		{ label: "Nothing to do" },
		"junk",
	]);
	assert.deepEqual(
		items.map((item) => item.label),
		["New entry", "Ask", "Run tests"],
	);
	assert.equal(items[1]?.glyph, "circle-dot");
	assert.equal(items[2]?.command, "test");
	assert.deepEqual(items[2]?.inputs, {});
	assert.equal(items[2]?.confirm, "Run the tests?");
	assert.deepEqual(rowActions(() => [{ label: "Later", go: { space: "x" } }]).map((item) => item.label), ["Later"]);
	assert.deepEqual(rowActions(undefined), []);
	assert.deepEqual(
		rowActions(() => {
			throw new Error("no");
		}),
		[],
	);
});

test("a notch stays in the middle unless the space says otherwise", () => {
	assert.equal(notchPlace(undefined), "top");
	assert.equal(notchPlace(true), "top");
	assert.equal(notchPlace(false), "none");
	assert.equal(notchPlace({ place: "top-right" }), "top-right");
	assert.equal(notchPlace({ place: "top-left" }), "top-left");
	assert.equal(notchPlace({ place: "bottom" }), "top");
});

test("a tool reads from the table, else from its details' look, else as a wrench", () => {
	assert.equal(toolOf({ name: "bash" }), TOOLS.bash);
	assert.equal(toolOf({ name: "deploy_run" }), OTHER);
	assert.deepEqual(toolOf({ name: "deploy_run", details: { look: { glyph: "rocket", doing: "Deploying" } } }), { glyph: "rocket", doing: "Deploying", did: "" });
	// The table wins: a built-in tool cannot be renamed by its details.
	assert.equal(toolOf({ name: "bash", details: { look: { glyph: "rocket" } } }), TOOLS.bash);
	TOOLS.deploy_run = { glyph: "rocket", doing: "Deploying", did: "Deployed" };
	assert.equal(toolOf({ name: "deploy_run" }).did, "Deployed");
	delete TOOLS.deploy_run;
});

test("a step's details are drawn by the renderer of its tool's name", () => {
	assert.equal(stepDrawing({ name: "progress_tool", details: { done: 1 } }, {}), null);
	drawStep("progress_tool", (step: { details: { done: number } }) => `done ${step.details.done}`);
	assert.equal(stepDrawing({ name: "progress_tool", details: { done: 3 } }, {}), "done 3");
	assert.equal(stepDrawing({ name: "progress_tool" }, {}), null);
	drawStep("broken_tool", () => {
		throw new Error("boom");
	});
	const error = console.error;
	console.error = () => {};
	try {
		assert.equal(stepDrawing({ name: "broken_tool", details: {} }, {}), null);
	} finally {
		console.error = error;
	}
});

test("a drop goes to Settings' section, a space that takes drops, or the field where the agent is asked", () => {
	const files = [{ src: "uploads/a.png" }];
	assert.deepEqual(dropTo({ section: "app", space: "x", drops: true }, files), { to: "settings", section: "app", files });
	assert.deepEqual(dropTo({ space: "slack", drops: true }, files), { to: "space", space: "slack", files });
	// With the notch open the person writes to the agent: the file is for it.
	assert.deepEqual(dropTo({ space: "slack", drops: true, notchOpen: true }, files), { to: "notch", files });
	// As before for everything else.
	assert.deepEqual(dropTo({ space: "diet" }, files), { to: "notch", files });
	assert.deepEqual(dropTo({ chat: 4 }, files), { to: "chat", files });
	assert.deepEqual(dropTo({}, files), { to: "home", files });
	// Nothing there takes them: a section of the app's own, a space with no notch that does not say `drops`.
	assert.deepEqual(dropTo({ section: "app", taking: false }, files), { to: "nowhere", files });
	assert.deepEqual(dropTo({ section: "space:diet", taking: true }, files), { to: "settings", section: "space:diet", files });
	assert.deepEqual(dropTo({ space: "game", notch: "none" }, files), { to: "nowhere", files });
	assert.deepEqual(dropTo({ space: "game", notch: "none", drops: true }, files), { to: "space", space: "game", files });
	assert.deepEqual(dropTo({ space: "diet", notch: "top" }, files), { to: "notch", files });
});

test("Show older walks all 5,000 chats in order and never offers an empty page", () => {
	const chats = Array.from({ length: 5000 }, (_, id) => ({ id, space: id % 2 ? "notes" : undefined }));
	let limit: number | undefined;
	for (let count = 100; count <= chats.length; count += 100) {
		const page = chatPage(chats, limit, undefined, () => assert.fail("no tab filtering"));
		assert.equal(page.rows.length, count);
		assert.equal(page.rows.at(-1), chats[count - 1]);
		limit = page.next;
		assert.equal(limit, count === chats.length ? undefined : count + 100);
	}
});

test("space tabs count only their own chats, including descendants, without a tree walk per chat", () => {
	const chats = Array.from({ length: 5000 }, (_, id) => ({ id, space: id < 4899 ? "other" : "child" }));
	let visits = 0;
	const top = (id: string) => { visits++; return id === "child" ? "parent" : id; };
	const first = chatPage(chats, undefined, "parent", top);
	assert.equal(visits, 2);
	assert.deepEqual(first.rows, chats.slice(-101, -1));
	assert.equal(first.next, 200);
	const last = chatPage(chats, first.next, "parent", top);
	assert.deepEqual(last.rows, chats.slice(-101));
	assert.equal(last.next, undefined);
});

test("the full revision, not just its first page, supplies working spaces and newly unread chats", () => {
	const list = Array.from({ length: 5000 }, (_, id) => ({ id, busy: id > 4996, space: id === 4999 ? "a" : "b" }));
	const unread = new Set([1]);
	const first = indexChats(list, new Map(), undefined, unread);
	assert.deepEqual(first.busySpaces, new Set(["a", "b"]));
	assert.equal(first.byId.get(4998), list[4998]);
	const next = indexChats(list.map(chat => ({ ...chat, busy: false })), first.byId, 4998, unread);
	assert.deepEqual(unread, new Set([1, 4997, 4999]));
	assert.equal(next.busySpaces.size, 0);
	assert.equal(next.icons, true);
	assert.equal(indexChats([], next.byId, undefined, unread).icons, false);
});
