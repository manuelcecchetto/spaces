import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { referenceProblems } from "../src/references.ts";

const app = (files: Record<string, string>) => {
	const directory = mkdtempSync(join(tmpdir(), "references-"));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(directory, name, ".."), { recursive: true });
		writeFileSync(join(directory, name), text);
	}
	return directory;
};

test("a link in code to a space that does not exist is refused", () => {
	const directory = app({ "spaces/a/main.js": 'go({ space: "weather" });\n' });
	const problems = referenceProblems(directory, ["a"], [], ["spaces/a/main.js"]);
	assert.equal(problems.length, 1);
	assert.match(problems[0] ?? "", /"weather"/);
});

test("an example link in a Markdown file is not checked", () => {
	const directory = app({ "prompts/app.md": 'heading("Weather", cx, { opens: { space: "weather" } });\n' });
	assert.deepEqual(referenceProblems(directory, [], [], ["prompts/app.md"]), []);
});

test("a Markdown note that names a deleted space is still stale", () => {
	const directory = app({ "spaces/b/SPACE.md": "Plan into `go({ space: \"gone\" })`.\n" });
	assert.equal(referenceProblems(directory, ["b"], ["gone"], []).length, 1);
});
