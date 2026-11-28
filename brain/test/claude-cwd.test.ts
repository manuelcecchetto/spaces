// Claude Code is started in the folder of the conversation it answers, not the brain's (`claude-cwd.ts`, the
// pi-claude-code patch in brain/patches/). Claude Code tells the model the directory it was started in, and the app's
// brain runs from `/`, so every conversation on Claude was told "Primary working directory: /". A stand-in `claude`
// writes the directory it was started in and fails. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { createJiti } from "jiti";
import { cwdOf, note } from "../src/claude-cwd.ts";

const jiti = createJiti(import.meta.url);
type Stream = { result(): Promise<{ stopReason: string }> };
type Provider = { getModels(): { id: string }[]; streamSimple(model: unknown, context: unknown, options?: unknown): Stream };
const { createClaudeCodeProvider } = (await jiti.import("@earendil-works/pi-claude-code/src/provider.ts")) as {
	createClaudeCodeProvider: (account?: { cwdOf?: typeof cwdOf }) => Provider;
};

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "claude-cwd-")));
const folder = join(scratch, "project");
const where = join(scratch, "started-in");
const claude = join(scratch, "claude");
// It says it is signed in when the provider checks first, and notes where a request (`-p`) was started.
writeFileSync(
	claude,
	`#!/bin/sh\nif [ "$1" = auth ]; then echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0; fi\n[ "$1" = "-p" ] && pwd -P > "${where}"\nexit 3\n`,
);
chmodSync(claude, 0o755);
(await import("node:fs")).mkdirSync(folder);
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The directory the stand-in was started in, for a request of the given session. */
async function startedIn(provider: Provider, sessionId: string): Promise<string> {
	rmSync(where, { force: true });
	const model = provider.getModels()[0];
	const context = { messages: [{ role: "user", content: "Where am I?", timestamp: 1 }] };
	await provider.streamSimple(model, context, { sessionId, env: { PI_CLAUDE_CODE_COMMAND: claude } }).result();
	return readFileSync(where, "utf8").trim();
}

test("a request is started in the folder noted for its session", async () => {
	note("session-a", folder);
	assert.equal(await startedIn(createClaudeCodeProvider({ cwdOf }), "session-a"), folder);
});

test("a session with no folder noted is started in the brain's own directory, as before", async () => {
	assert.equal(await startedIn(createClaudeCodeProvider({ cwdOf }), "session-unknown"), realpathSync(process.cwd()));
});

test("without cwdOf the provider behaves as upstream", async () => {
	note("session-b", folder);
	assert.equal(await startedIn(createClaudeCodeProvider(), "session-b"), realpathSync(process.cwd()));
});

test("a conversation whose folder is cleared goes back to the brain's directory", () => {
	note("session-c", folder);
	note("session-c", undefined);
	assert.equal(cwdOf("session-c"), undefined);
	assert.equal(cwdOf(undefined), undefined);
});
