// What a publish reaches (`reach` in app.ts): the window loads the app anew only for what it runs, a space's page
// reloads alone, and the rest (the brain's files, notes, updaters) leaves the window as it is. Publish sweep, gate-1.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SPACES_HOME = mkdtempSync(join(tmpdir(), "reach-"));
const { forgetful, reach, swappable } = await import("../src/app.ts");

test("a script the window runs loads the app anew", () => {
	assert.deepEqual(reach(["spaces/diet/main.js"]), { window: true, web: [] });
	assert.deepEqual(reach(["theme.js", "spaces/diet/SPACE.md"]), { window: true, web: [] });
	assert.deepEqual(reach(["spaces/diet/pages/meal.js"]), { window: true, web: [] });
	assert.deepEqual(reach(["assets/logo.png"]), { window: true, web: [] });
});

test("what the window never loads leaves it as it is", () => {
	for (const path of ["brain/alerts.mjs", "prompts/role.md", "skills/x/SKILL.md", "DESIGN.md", "spaces/diet/SPACE.md", "spaces/diet/update.js", "spaces/diet/commands.json", "checks.json", "mirror.json"])
		assert.deepEqual(reach([path]), { window: false, web: [] }, path);
});

test("a space's page reloads alone", () => {
	assert.deepEqual(reach(["spaces/pitch-deck/web/index.html", "spaces/pitch-deck/web/deck.js", "spaces/pitch-deck/SPACE.md"]), { window: false, web: ["pitch-deck"] });
	assert.deepEqual(reach(["spaces/pitch-deck/web/deck.js", "spaces/pitch-deck/main.js"]), { window: true, web: ["pitch-deck"] });
});

test("what is not known loads the app anew", () => {
	assert.deepEqual(reach(undefined), { window: true, web: [] });
});

test("a change to one space's own modules swaps that space alone", () => {
	const none = () => [];
	assert.deepEqual(swappable([{ status: "M", path: "spaces/diet/main.js" }, { status: "M", path: "spaces/diet/pages/meal.js" }, { status: "M", path: "spaces/diet/SPACE.md" }], none), ["diet"]);
	assert.deepEqual(swappable([{ status: "M", path: "spaces/diet/main.js" }, { status: "M", path: "spaces/gym/main.js" }], none), ["diet", "gym"]);
});

test("anything wider loads the whole app", () => {
	const none = () => [];
	assert.deepEqual(swappable([{ status: "M", path: "spaces/diet/main.js" }, { status: "M", path: "theme.js" }], none), []);
	assert.deepEqual(swappable([{ status: "A", path: "spaces/diet/shared.js" }], none), []);
	assert.deepEqual(swappable([{ status: "D", path: "spaces/diet/old.js" }], none), []);
	assert.deepEqual(swappable([{ status: "M", path: "spaces/diet/settings.js" }], none), []);
	assert.deepEqual(swappable([{ status: "M", path: "spaces/diet/logo.svg" }], none), []);
	// A module of the space another space imports reaches that one too.
	assert.deepEqual(swappable([{ status: "M", path: "spaces/diet/shared.js" }], () => ["spaces/life/main.js"]), []);
});

test("a view that lets the person choose and keeps nothing is named", () => {
	const files: Record<string, string> = {
		"spaces/a/main.js": "class A extends View { render(cx) { return segmented(this.tab, [], cx); } }",
		"spaces/b/main.js": "class B extends View { init(_p, cx) { local.follow(cx, 'b/view', (v) => {}); } render(cx) { return picker(); } }",
		"spaces/c/pages/day.js": "class D extends View { init() { this.sel = kept('c:sel', []); } render(cx) { return searchField(); } }",
		"spaces/d/main.js": "class E extends View { render(cx) { return div(); } }",
		"theme.js": "segmented(",
	};
	assert.deepEqual(forgetful(Object.keys(files), (path) => files[path]), ["spaces/a/main.js"]);
});
