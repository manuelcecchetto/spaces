// A code Claude Code refuses without ending is said and asked for again, instead of "Signing in…" for good. A stand-in
// for `claude auth login` answers as 2.1.354 does. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "spaces-sign-in-"));
process.env.SPACES_HOME = home;
const fake = join(home, "claude");
writeFileSync(
	fake,
	`#!${process.execPath}
process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://example.test/sign-in\\nPaste code here if prompted > ");
let text = "";
process.stdin.on("data", (chunk) => {
  text += chunk;
  for (let end; (end = text.indexOf("\\n")) >= 0; ) {
    const code = text.slice(0, end);
    text = text.slice(end + 1);
    if (code === "silent#x") continue;
    if (!code.includes("#")) console.error("That doesn't look like the full code.");
    else if (code === "whole#code") process.exit(0);
    else { console.error("Couldn't log in: That code wasn't accepted."); process.exit(1); }
  }
});
`,
);
chmodSync(fake, 0o755);
process.env.PI_CLAUDE_CODE_COMMAND = fake;
const { claudeSignIn } = await import("../src/providers.ts");

/** Signs in giving `codes` in turn; what was asked each time, and how it ended. */
async function run(codes: string[], wait?: number): Promise<{ asked: string[]; pages: number; error: string | null }> {
	const asked: string[] = [];
	let pages = 0;
	const prompt = (one: { message: string }) => {
		asked.push(one.message);
		const code = codes.shift();
		return code === undefined ? new Promise<string>(() => undefined) : Promise.resolve(code);
	};
	const show = (step: { kind: string }) => void (step.kind === "open" && pages++);
	const error = await claudeSignIn("claude-code", { prompt } as never, show as never, AbortSignal.timeout(15_000), wait).then(
		() => null,
		(why: Error) => why.message,
	);
	return { asked, pages, error };
}

test("an incomplete code is said and asked for again, with the page still at hand", { skip: process.platform === "win32" }, async () => {
	const { asked, pages, error } = await run(["whole", "whole#code"]);
	assert.equal(error, null);
	assert.equal(asked[1], "That doesn't look like the full code.");
	assert.equal(asked.length, 2);
	assert.equal(pages, 2);
});

test("a code copied over two lines is one code", { skip: process.platform === "win32" }, async () => {
	assert.deepEqual(await run([" whole\n#code "]).then(({ asked, error }) => [asked.length, error]), [1, null]);
});

test("a refused code ends the sign-in with the reason, and is not asked for again", { skip: process.platform === "win32" }, async () => {
	const { asked, error } = await run(["wrong#code"]);
	assert.match(error ?? "", /wasn't accepted/);
	assert.equal(asked.length, 1);
});

test("a code with no answer ends the sign-in", { skip: process.platform === "win32" }, async () => {
	assert.match((await run(["silent#x"], 300)).error ?? "", /did not answer/);
});
