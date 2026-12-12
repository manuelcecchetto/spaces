// A stranger's first ten minutes (2026-12-11, stranger-first-run): what a new Mac meets before it is used.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SPACES_HOME = mkdtempSync(join(tmpdir(), "stranger-"));
const { ownSpaces, SEED, listSpaces } = await import("../src/app.ts");

const space = (root: string, id: string) => {
	mkdirSync(join(root, "spaces", id), { recursive: true });
	writeFileSync(join(root, "spaces", id, "main.js"), "export default class X {}\n");
};

test("a space the app ships (Shared) does not make a new home count as used, so the introduction shows", () => {
	const root = mkdtempSync(join(tmpdir(), "own-"));
	const seed = join(root, "seed");
	const live = join(root, "live");
	space(seed, "shared");
	space(live, "shared");
	assert.deepEqual(ownSpaces(live, seed), []);
	space(live, "todos");
	assert.deepEqual(ownSpaces(live, seed), ["todos"]);
});

test("the real seed's shipped spaces are never the person's own", () => {
	assert.deepEqual(ownSpaces(SEED, SEED), []);
	assert.equal(typeof listSpaces, "function");
});
