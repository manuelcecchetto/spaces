// The watch spaces (`seed/brain/watch.mjs`): every space with a watch.json, a broken one left out.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const { watchSpaces } = await import("../../seed/brain/watch.mjs");

test("watch.spaces lists the spaces with a watch.json, in order, leaving out one that is not JSON", () => {
	const app = mkdtempSync(join(tmpdir(), "watch-"));
	for (const id of ["water", "run", "plain", "broken"]) mkdirSync(join(app, "spaces", id), { recursive: true });
	writeFileSync(join(app, "spaces", "run", "watch.json"), JSON.stringify({ name: "Run", kind: "workout" }));
	writeFileSync(join(app, "spaces", "water", "watch.json"), JSON.stringify({ name: "Water", kind: "tracker" }));
	writeFileSync(join(app, "spaces", "broken", "watch.json"), "{ not json");
	assert.deepEqual(watchSpaces(app), [
		{ id: "run", name: "Run", kind: "workout" },
		{ id: "water", name: "Water", kind: "tracker" },
	]);
	assert.deepEqual(watchSpaces(join(app, "nowhere")), []);
});
