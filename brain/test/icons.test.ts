import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ICONS, iconProblems } from "../src/icons.ts";

const app = (files: Record<string, string>) => {
	const directory = mkdtempSync(join(tmpdir(), "icons-"));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(directory, name, ".."), { recursive: true });
		writeFileSync(join(directory, name), text);
	}
	return directory;
};
const SPACE = 'export const name = "Groceries";\nexport const icon = "shopping-cart";\n';

test("an icon the app does not have is refused, with the names near it", () => {
	const directory = app({ "spaces/a/main.js": `${SPACE}chip({ label: "Needs you", glyph: "message-circle-question" }, cx);\n` });
	const problems = iconProblems(directory, ["spaces/a/main.js"]);
	assert.equal(problems.length, 1);
	assert.match(problems[0] ?? "", /spaces\/a\/main\.js:3: there is no icon "message-circle-question"/);
	assert.match(problems[0] ?? "", /"message-circle-question-mark"/);
});

test("every way a view names an icon is checked, and known names pass", () => {
	const directory = app({
		"spaces/a/main.js": "export const name = 'A';\nexport const icon = 'nope-1';\nicon(\"nope-2\", 16);\nitem({ icon: `nope-3` });\nsvg(\"icons/nope-4.svg\");\nicon(\"check\");\n",
	});
	const problems = iconProblems(directory, ["spaces/a/main.js"]);
	assert.deepEqual(
		problems.map((problem) => problem.match(/"(nope-\d)"/)?.[1]),
		["nope-1", "nope-2", "nope-3", "nope-4"],
	);
});

test("a comment's example, a web page and an unchanged file are not checked", () => {
	const directory = app({
		"spaces/a/main.js": `${SPACE}// icon("nope")\n`,
		"spaces/a/web/page.js": 'icon("nope");\n',
		"spaces/b/main.js": `${SPACE}icon("nope");\n`,
	});
	assert.deepEqual(iconProblems(directory, ["spaces/a/main.js", "spaces/a/web/page.js"]), []);
});

test("a space's main.js without name or icon is refused; a page or another file is not", () => {
	const directory = app({ "spaces/groceries/main.js": "export default class Groceries {}\n", "spaces/groceries/pages/item.js": "export default class Item {}\n", "spaces/groceries/store.js": "export const x = 1;\n" });
	const problems = iconProblems(directory, ["spaces/groceries/main.js", "spaces/groceries/pages/item.js", "spaces/groceries/store.js"]);
	assert.equal(problems.length, 1);
	assert.match(problems[0] ?? "", /spaces\/groceries\/main\.js: export `name` and `icon`/);
});

test("the names are the kernel's: icons.txt is the gpui-kit-assets crate's set", { skip: !existsSync(join(homedir(), ".cargo/registry/src")) }, () => {
	const registry = join(homedir(), ".cargo/registry/src");
	const lock = readFileSync(new URL("../../Cargo.lock", import.meta.url), "utf8");
	const version = lock.match(/name = "gpui-kit-assets"\nversion = "([^"]+)"/)?.[1];
	assert.ok(version, "gpui-kit-assets is in Cargo.lock");
	const crate = readdirSync(registry)
		.map((index) => join(registry, index, `gpui-kit-assets-${version}`, "assets", "icons"))
		.find((directory) => existsSync(directory));
	if (crate === undefined) return;
	const names = new Set(readdirSync(crate).filter((file) => file.endsWith(".svg")).map((file) => file.slice(0, -4)));
	assert.deepEqual([...ICONS].sort(), [...names].sort(), "regenerate brain/src/icons.txt from the crate's assets/icons");
});

test("with the lines a publish adds, only those are checked, and only a new main.js must have a name", () => {
	const text = `export default class Old {}\nchip({ glyph: "message-circle-question" });\nicon("nope-new");\n`;
	const directory = app({ "spaces/old/main.js": text });
	const problems = iconProblems(directory, ["spaces/old/main.js"], new Map([["spaces/old/main.js", new Set([3])]]));
	assert.equal(problems.length, 1);
	assert.match(problems[0] ?? "", /:3: there is no icon "nope-new"/);
	assert.deepEqual(iconProblems(directory, ["spaces/old/main.js"], new Map()), []);
	const made = iconProblems(directory, ["spaces/old/main.js"], new Map([["spaces/old/main.js", new Set([1, 2, 3])]]));
	assert.ok(made.some((problem) => /export `name` and `icon`/.test(problem)));
});

test("same-line space exports count, including custom icon checks", () => {
	const path = "spaces/a/main.js";
	assert.deepEqual(iconProblems(app({ [path]: SPACE.replace("\n", " ") }), [path]), []);
	assert.match(iconProblems(app({ [path]: `export const name="A"; export const icon="./missing.svg";` }), [path]).join(), /not there/);
});

test("a conflicting import names the binding in the space", () => {
	const path = "spaces/a/main.js";
	for (const binding of ["icon", "icon as drawIcon"]) {
		const problems = iconProblems(app({ [path]: `import { ${binding} } from "../../ui.js";\n${SPACE}` }), [path]);
		if (binding === "icon") assert.match(problems.join(), /main.js: .*icon.*already been declared/);
		else assert.deepEqual(problems, []);
	}
});
