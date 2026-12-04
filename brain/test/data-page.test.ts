// What data_get hands the agent (`data-page.ts`): compact JSON, a list one record per line and paged, never silently cut.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { at, pageOf, PAGE_LINES } from "../src/data-page.ts";

const meals = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, date: "2026-12-03", kcal: i, items: [{ name: "pasta", grams: 100 }] }));

test("a short value is compact JSON with nothing around it", () => {
	assert.equal(pageOf("x/settings", { goal: 2000 }), '{"goal":2000}');
	assert.equal(pageOf("x/none", null), "null");
	assert.equal(pageOf("x/list", []), "[]");
});

test("a whole list is one record per line, and says how many", () => {
	const text = pageOf("diet/meals", meals);
	const lines = text.split("\n");
	assert.match(lines[0], /a list of 300/);
	assert.equal(lines.length, 301);
	assert.deepEqual(JSON.parse(lines[300]), meals[299]);
});

test("a list larger than a page says so, and the next page and the newest are reachable", () => {
	const big = Array.from({ length: 2000 }, (_, i) => ({ id: i, note: "x".repeat(60) }));
	const first = pageOf("k", big);
	assert.match(first.split("\n")[0], /records 0 to \d+ below/);
	const next = Number(/next: offset (\d+)/.exec(first)?.[1]);
	assert.ok(next > 0 && next < 2000);
	assert.ok(first.split("\n").length - 1 <= PAGE_LINES);
	assert.ok(Buffer.byteLength(first) < 50 * 1024);
	const second = pageOf("k", big, { offset: next });
	assert.deepEqual(JSON.parse(second.split("\n")[1]), big[next]);
	const newest = pageOf("k", big, { offset: -5 });
	assert.deepEqual(newest.split("\n").slice(1).map((l) => JSON.parse(l).id), [1995, 1996, 1997, 1998, 1999]);
	assert.match(newest, /earlier: offset 1990/);
});

test("limit caps the records, and a huge record is cut with a way to read it", () => {
	assert.equal(pageOf("k", meals, { limit: 3 }).split("\n").length, 4);
	const text = pageOf("k", [{ body: "y".repeat(100_000) }, { id: 2 }]);
	assert.match(text, /record 0 is .* KB, cut: read it alone with `path: "0"`/);
	assert.ok(Buffer.byteLength(text) < 50 * 1024);
});

test("an object too large names its fields with their sizes", () => {
	const text = pageOf("k", { a: "z".repeat(60_000), b: 1 });
	assert.match(text.split("\n")[0], /Read one field with `path`: a \(58\.6 KB\), b \(1 B\)/);
	assert.ok(Buffer.byteLength(text) < 50 * 1024);
});

test("path reads a part of the value, negative indexes from the end", () => {
	assert.deepEqual(at({ days: [{ t: 1 }, { t: 2 }] }, "days.-1.t"), { value: 2 });
	assert.equal(at({ days: [] }, "days.0").missing, "0");
	assert.equal(at({ a: 1 }, "b").missing, "b");
	assert.deepEqual(at({ a: 1 }, undefined), { value: { a: 1 } });
});
