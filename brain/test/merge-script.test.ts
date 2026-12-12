import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeScript } from "../src/merge-script.ts";

test("take adjacent changes and independent additions, preserving trivia and final newline exactly", () => {
	const base = 'import { first } from "./a.js";\r\nclass App {\r\n  a() { return 1; }\r\n  b() { return 2; }\r\n}';
	const mine = base.replace("first", "first, mine").replace("return 1", "return 3");
	const next = base.replace("first", "first, next").replace("return 2", "return 4");
	assert.equal(mergeScript("main.js", base, mine, next), mine.replace("first, mine", "first, mine, next").replace("return 2", "return 4"));
	const add = (name: string, value: number) => base.replace("class App {", `class App {\r\n  // ${name}\r\n  ${name}() { return ${value}; }`);
	assert.match(mergeScript("main.js", base, add("x", 1), add("y", 2)), /x\(\).*\r\n  \/\/ y\r\n  y\(\)/);
	assert.throws(() => mergeScript("main.js", base, add("x", 1), add("x", 2)));
});

test("a customized theme property beats a changed default, not the other changes in its block", () => {
	const base = 'const colors = {\n  accent: "#112233",\n  radius: 5,\n};\n';
	const mine = base.replace("112233", "445566").replace("5,", "7,");
	const next = base.replace("112233", "778899").replace("const colors", "export const colors");
	assert.equal(mergeScript("theme.js", base, mine, next), `export ${mine}`);
	assert.throws(() => mergeScript("other.js", base, mine, next));
	const condition = "function allowed(n) { return n < 4; }";
	assert.throws(() => mergeScript("theme.js", condition, condition.replace("4", "5"), condition.replace("4", "6")));
});

test("do not splice strings, duplicate menu ids or choose one side of changed behaviour", () => {
	const menu = "const rows = [\n];\n";
	const add = (label: string) => menu.replace("[\n", `[\n  item({ id: "open", label: "${label}" }),\n`);
	assert.throws(() => mergeScript("rows.js", menu, add("A"), add("B")));
	assert.equal(mergeScript("rows.js", menu, add("A"), add("A")), add("A"));
	const base = 'run("a b");\n';
	assert.throws(() => mergeScript("main.js", base, 'run("a z");\n', 'run("z b");\n'));
	assert.throws(() => mergeScript("main.js", base, 'keep("a b");\n', 'discard("a b");\n'));
});

test("a large personal window can still take an adjacent import", () => {
	const base = 'import { first } from "./a.js";\n';
	const owner = base.replace("first", "first, mine") + "// local addition\n".repeat(2500);
	assert.equal(mergeScript("main.js", base, owner, base.replace("first", "first, next")), owner.replace("mine", "mine, next"));
});
