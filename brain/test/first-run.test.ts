// A stranger's first minutes (2026-11-28): a provider's error said plainly, and the PATH found without a shell.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { plainError } from "../src/chat.ts";
import { addKnownPaths, shellArgs } from "../src/shell.ts";

test("a refused key is one sentence that says where to fix it, not the provider's JSON", () => {
	const google = `{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 400,\\n    \\"message\\": \\"API key not valid. Please pass a valid API key.\\"\\n  }\\n}\\n","code":400}}`;
	const said = plainError(google);
	assert.equal(said, "The provider refused the key or sign-in: API key not valid. Please pass a valid API key. Check it in Settings › Models.");
	assert.ok(!said.includes("{"));
});

test("a used-up plan says so; anything else is left as it is", () => {
	assert.match(plainError('429 {"error":{"type":"rate_limit_error","message":"You have hit your usage limit."}}'), /^The provider says the plan or key has run out for now: You have hit your usage limit\.$/);
	assert.equal(plainError("the model went away"), "the model went away");
	assert.match(plainError("socket hang up"), /^The connection was lost/);
});

test("Claude Code's and Homebrew's folders are found when the shell could not be read", () => {
	const home = mkdtempSync(join(tmpdir(), "first-run-"));
	mkdirSync(join(home, ".local", "bin"), { recursive: true });
	const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin" };
	addKnownPaths(env, home);
	assert.ok(env.PATH?.startsWith("/usr/bin:/bin:"));
	assert.ok(env.PATH?.split(":").includes(join(home, ".local", "bin")));
	addKnownPaths(env, home);
	assert.equal(env.PATH?.split(":").filter((dir) => dir === join(home, ".local", "bin")).length, 1);
});

test("tcsh and csh are asked without -l, which they refuse with -c", () => {
	assert.deepEqual(shellArgs("/bin/tcsh", "x"), ["-ic", "x"]);
	assert.deepEqual(shellArgs("/bin/csh", "x"), ["-ic", "x"]);
	assert.deepEqual(shellArgs("/bin/zsh", "x"), ["-ilc", "x"]);
	assert.deepEqual(shellArgs("/opt/homebrew/bin/fish", "x"), ["-ilc", "x"]);
});

test("a space may name a drawing of its own as its icon; one that is not there is refused", async () => {
	const { iconProblems } = await import("../src/icons.ts");
	const { writeFileSync } = await import("node:fs");
	const app = mkdtempSync(join(tmpdir(), "icons-"));
	mkdirSync(join(app, "spaces", "gym"), { recursive: true });
	const main = join(app, "spaces", "gym", "main.js");
	writeFileSync(main, 'export const name = "Gym";\nexport const icon = "./icon.svg";\n');
	assert.match(iconProblems(app, ["spaces/gym/main.js"]).join("\n"), /its icon "\.\/icon\.svg" is not there/);
	writeFileSync(join(app, "spaces", "gym", "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>');
	assert.deepEqual(iconProblems(app, ["spaces/gym/main.js"]), []);
	writeFileSync(main, 'export const name = "Gym";\nexport const icon = "./icon.svg#original";\n');
	assert.deepEqual(iconProblems(app, ["spaces/gym/main.js"]), []);
	writeFileSync(main, 'export const name = "Gym";\nexport const icon = "dumbel";\n');
	assert.match(iconProblems(app, ["spaces/gym/main.js"]).join("\n"), /there is no icon "dumbel"/);
});
