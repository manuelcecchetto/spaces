// What a live share's visitor may change on the owner's Mac (`seed/brain/shares.mjs`): the Mac's own check of every
// change that comes through the relay. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

const { allowed, rulesOf, whoOf } = await import("../../seed/brain/shares.mjs");

// A recipe space whose scripts also show the shopping list and log meals: the link carries those keys too.
const keys = ["cake/recipe", "groceries/items", "meals/log"];
const share = (mode: string, more: object = {}) => ({ space: "cake", mode, keys, ...more });
const add = { op: "add", records: [{ id: "x" }] };
const wipe = { op: "set", replace: null };

test("a Co-edit or Collect link never writes a key of another space it carries", () => {
	for (const mode of ["coedit", "collect"])
		for (const key of ["groceries/items", "meals/log"]) {
			assert.equal(allowed(share(mode), key, add), false, `${mode} added to ${key}`);
			assert.equal(allowed(share(mode), key, wipe), false, `${mode} replaced ${key}`);
		}
	assert.equal(allowed(share("coedit"), "cake/recipe", wipe), true, "Co-edit still edits the shared space's own key");
	assert.equal(allowed(share("collect"), "cake/recipe", add), true, "Collect still takes answers into the space's own list");
	assert.equal(allowed(share("collect"), "cake/recipe", wipe), false, "Collect only adds");
});

test("nothing outside what the link carries, nothing kept per visitor, nothing in Watch or Review", () => {
	assert.equal(allowed(share("coedit"), "cake/other", add), false, "a key the link does not carry");
	assert.equal(allowed(share("coedit"), "shares/list", add), false);
	assert.equal(allowed(share("coedit", { local: ["cake/recipe"] }), "cake/recipe", wipe), false, "a visitor's own key");
	for (const mode of ["watch", "review"]) assert.equal(allowed(share(mode), "cake/recipe", add), false, mode);
	assert.equal(allowed(share("coedit"), 42, add), false);
});

test("the page is told another space's keys are read-only", () => {
	assert.deepEqual(rulesOf("cake", "coedit", keys, []).keys, { "cake/recipe": "edit", "groceries/items": "read", "meals/log": "read" });
	assert.deepEqual(rulesOf("cake", "collect", keys, ["cake/recipe"]).keys, { "cake/recipe": "own", "groceries/items": "read", "meals/log": "read" });
});

test("who a visitor says they are is kept only as a name, a known shape of animal and a #rrggbb colour", () => {
	assert.deepEqual(whoOf({ name: "Ada", animal: "fox", colour: "#ff7a59" }), { name: "Ada", animal: "fox", colour: "#ff7a59" });
	assert.deepEqual(whoOf({ name: "x".repeat(99), animal: "<img>", colour: '"onclick=' }), { name: "x".repeat(40), animal: "otter", colour: "#888888" });
	assert.deepEqual(whoOf(null), { name: "Someone", animal: "otter", colour: "#888888" });
});

test("a visitor's change to an object several devices edit is only what they changed, in one gesture or not at all", async () => {
	const { changesOf } = await import("../../seed/brain/shares.mjs");
	const before = { pages: [{ id: "p" }], shapes: { a: { x: 1, y: 2 }, b: { x: 3 } } };
	assert.deepEqual(changesOf(before, { pages: [{ id: "p" }], shapes: { a: { x: 9, y: 2 }, c: { x: 4 } } }), [
		{ path: ["shapes", "a", "x"], set: 9 }, { path: ["shapes", "b"], drop: true }, { path: ["shapes", "c"], set: { x: 4 } },
	]);
	assert.deepEqual(changesOf(before, structuredClone(before)), []);
	const many = { ...before, shapes: Object.fromEntries(Array.from({ length: 250 }, (_, n) => ["n" + n, { text: "x".repeat(500) }])) };
	assert.throws(() => changesOf(before, many), /one gesture/);
	assert.throws(() => changesOf({}, { text: "x".repeat(65536) }), /one gesture/);
	assert.equal(changesOf({}, Object.fromEntries(Array.from({ length: 100 }, (_, i) => ["k" + i, true]))).length, 100);
	assert.throws(() => changesOf(before, null), /cannot be replaced/);
});
