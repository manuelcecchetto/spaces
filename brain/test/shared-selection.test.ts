import { test } from "node:test";
import assert from "node:assert/strict";
import { selection } from "../../seed/spaces/shared/selection.js";

const section = (title: string, text = title) => ({ kind: "text", title, text });
const a = section("Morning"), b = section("Evening"), c = section("Night");
const page = (sections: typeof a[], files = { "main.js": "start" }) => ({
	document: { title: "Day", layout: "reading", sections }, program: { owner: "day", files },
});
test("heading follows the section, program is indivisible, every combination previews exactly", () => {
	const renamed = section("Early", a.text);
	const before = page([a,b]);
	const files = { "main.js": "import './chart.js'", "chart.js": "chart" };
	const after = page([b,renamed], files);
	for (let mask = 0; mask < 8; mask++) {
		const edits = selection(before, after, [0,1,2].filter(i => mask & (1 << i)));
		assert.equal(edits.changes.length, 3);
		const first = mask & 1 ? a : renamed;
		assert.deepEqual(edits.document.sections, mask & 2 ? [first,b] : [b,first]);
		assert.equal(edits.takeProgram, !(mask & 4));
	}
});
test("duplicates, ambiguous replacements and insertion tied to reorder are not split", () => {
	for (const proposed of [[b,c,a], [c,b], [b,b]]) {
		const before = page([a,b]), after = page(proposed);
		assert.equal(selection(before, after, []).changes.length, 1);
		assert.deepEqual(selection(before, after, []).document, after.document);
		assert.deepEqual(selection(before, after, [0]).document, before.document);
	}
});
test("independent new sections, removals, body and layout", () => {
	const before = page([a]), after = page([b,section(a.title,"Updated"),c]);
	after.document.layout = "compact";
	assert.deepEqual(selection(before, after, [0,1,2]).document, page([a,c]).document);
	assert.deepEqual(selection(after, before, [2]).document.sections, [b,a]);
});
