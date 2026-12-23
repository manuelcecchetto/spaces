// Our patch of pi-claude-code: waiting on Claude Code's full stdin leaves no listener behind (the log filled with
// "11 error listeners added to [Socket]"). Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import type { Writable } from "node:stream";
import { createJiti } from "jiti";

const { drained } = (await createJiti(import.meta.url).import("@earendil-works/pi-claude-code/src/claude-cli.ts")) as { drained: (stdin: Writable) => Promise<void> };

test("a long history written to a slow Claude Code leaves no listeners, and a closed one is an error", async () => {
	const cat = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"] });
	let waits = 0;
	for (let i = 0; i < 14; i++) if (!cat.stdin.write("x".repeat(300_000))) (waits++, await drained(cat.stdin));
	assert.ok(waits > 10);
	assert.equal(cat.stdin.listenerCount("error"), 0);
	cat.stdin.end();
	await once(cat, "exit");

	const gone = spawn(process.execPath, ["-e", "setTimeout(() => process.exit(), 200)"], { stdio: ["pipe", "ignore", "ignore"] });
	while (gone.stdin.write("x".repeat(300_000)));
	await assert.rejects(drained(gone.stdin), /EPIPE|ECONNRESET/);
	assert.equal(gone.stdin.listenerCount("drain"), 0);
});
