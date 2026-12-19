import test from "node:test";
import assert from "node:assert/strict";
import { columns, presentation, source } from "../src/local-design.ts";

const spec = columns({ title: "Orders", fields: [
	{ label: "Shop", kind: "text" }, { label: "Cost", kind: "number" }, { label: "Paid", kind: "status" },
] });
const layout = { group: "shop", sum: "Cost", unfinished: true };

test("resolve only known fields, preserving order and the data key on revision", () => {
	const next = presentation(spec.fields, layout);
	assert.deepEqual(next, { ...layout, group: "Shop" });
	const id = "list-11111111-2222-3333-4444-555555555555";
	const original = source(id, { ...spec, layout: { group: "", sum: "", unfinished: false } });
	const changed = source(id, { ...spec, layout: next });
	assert.equal(original.replace(/"layout":.*;/, ""), changed.replace(/"layout":.*;/, ""));
	assert.match(changed, /\/items/);
	assert.throws(() => presentation(spec.fields, { ...layout, group: "Vendor" }));
	assert.throws(() => presentation(spec.fields, { ...layout, sum: "Shop" }));
	assert.throws(() => presentation(spec.fields.slice(0, 2), layout));
});

test("reject executable names, unrecognized types, duplicate labels and unbounded lists", () => {
	for (const title of ["", "a\nimport", "b\"; alert(1)", "a".repeat(41)]) assert.throws(() => columns({ ...spec, title }));
	for (const fields of [[], [...spec.fields, ...spec.fields], Array(7).fill(spec.fields[0]), [{ label: "Run", kind: "command" }]])
		assert.throws(() => columns({ ...spec, fields }));
});
