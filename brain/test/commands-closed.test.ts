// Commands stay declared-only (`commands.ts`): a run takes only the `run` of commands.json, inputs reach it as
// environment variables and never its command line, options are enforced, and neither a space's web page
// (`pages.ts` METHODS) nor an updater (`updates.ts`, `call`) can start one. This test fails if any of that is opened.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const home = mkdtempSync(join(tmpdir(), "commands-closed-"));
process.env.SPACES_HOME = home;
const folder = join(home, "work");
mkdirSync(folder, { recursive: true });
mkdirSync(join(home, "live", "spaces", "s"), { recursive: true });
writeFileSync(
	join(home, "live", "spaces", "s", "commands.json"),
	JSON.stringify({ echo: { run: 'printf "%s" "$INPUT_MESSAGE" > out.txt', inputs: ["message"] }, pick: { run: "true", inputs: { target: { options: ["staging"] } } } }),
);
const harness = await Harness.open(await openNodeSqliteStorage(join(home, "brain.sqlite")), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
after(async () => {
	await harness.close(context);
	rmSync(home, { recursive: true, force: true });
});

const { runCommand } = await import("../src/commands.ts");
const { METHODS } = await import("../src/pages.ts");
const commands = { harness: () => harness, context, folder: () => folder, exists: (space: string) => space === "s" };

test("an input stays text: it is never part of the command line", async () => {
	const hostile = `$(touch ${join(folder, "pwned")}); \`touch ${join(folder, "pwned2")}\` "; touch ${join(folder, "pwned3")}`;
	await runCommand(commands, "s", "echo", { message: hostile });
	for (let tries = 0; tries < 100; tries++) {
		try {
			if (readFileSync(join(folder, "out.txt"), "utf8") === hostile) break;
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.equal(readFileSync(join(folder, "out.txt"), "utf8"), hostile);
	for (const name of ["pwned", "pwned2", "pwned3"]) assert.throws(() => readFileSync(join(folder, name)), /ENOENT/);
});

test("only declared commands, declared inputs and their options run", async () => {
	await assert.rejects(runCommand(commands, "s", "rm -rf /"), /declares no command/);
	await assert.rejects(runCommand(commands, "s", "pick", { target: "production" }), /is one of "staging"/);
	await assert.rejects(runCommand(commands, "s", "pick", { target: "staging", run: "x" }), /takes no input "run"/);
	await assert.rejects(runCommand(commands, "nope", "echo", { message: "x" }), /there is no space/);
});

test("a space's web page cannot run or stop a command, nor reach the agent or secrets", () => {
	for (const method of METHODS) assert.ok(!/^(commands|agent|secrets|chat|updates)\./.test(method), `pages may call ${method}`);
});

test("an updater cannot call commands, the agent or secrets", () => {
	const source = readFileSync(join(import.meta.dirname, "..", "src", "updates.ts"), "utf8");
	const closed = /const CLOSED = \[([^\]]*)\]/.exec(source)?.[1] ?? "";
	for (const prefix of ["agent.", "commands.", "secrets."]) assert.ok(closed.includes(`"${prefix}"`), `updaters may call ${prefix}`);
});

test("a command whose folder is gone says so instead of blaming the shell", async () => {
	const gone = join(home, "moved-away");
	await assert.rejects(runCommand({ ...commands, folder: () => gone }, "s", "pick", { target: "staging" }), (error: Error) =>
		error.message.includes(`The folder ${gone} of this space is gone`),
	);
});

test("a space whose folder is gone names it, so its commands do not run in the home folder", async () => {
	const { workOf } = await import("../src/hints.ts");
	const root = join(home, "live"), gone = join(home, "moved-away");
	writeFileSync(join(root, "spaces", "s", "SPACE.md"), `---\nfolder: ${gone}\n---\n`);
	assert.equal(workOf("s", root, ["s"], root).folder, undefined);
	assert.equal(workOf("s", root, ["s"], root).gone, gone);
	rmSync(join(root, "spaces", "s", "SPACE.md"));
	assert.equal(workOf("s", root, ["s"], root).gone, undefined);
});
