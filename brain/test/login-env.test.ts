// The login shell's environment is read again when asked (`reloadLoginEnv` in shell.ts), so a program installed since
// the start onto a PATH only the shell's profile names (Claude Code's `~/.local/bin`) is found without a restart.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("a second read of the login shell takes the PATH its profile gives now", async () => {
	const dir = mkdtempSync(join(tmpdir(), "login-env-"));
	const path = join(dir, "path.txt");
	const shell = join(dir, "fake-shell");
	// git's own folder may be added after it (`provideGit`). A shell whose profile puts on the PATH what path.txt says, printed as `-ilc` with the marks would.
	writeFileSync(shell, `#!/bin/sh\nprintf '__SPACES_ENV__'; PATH="$(cat '${path}')" /usr/bin/env -0; printf '__SPACES_ENV__'\n`);
	chmodSync(shell, 0o755);
	const saved = { SHELL: process.env.SHELL, SPACES_LOGIN_ENV: process.env.SPACES_LOGIN_ENV, PATH: process.env.PATH };
	try {
		process.env.SHELL = shell;
		process.env.SPACES_LOGIN_ENV = "1";
		writeFileSync(path, "/usr/bin:/bin");
		const { loginEnv, reloadLoginEnv } = await import("../src/shell.ts");
		await loginEnv();
		assert.match(process.env.PATH ?? "", /^\/usr\/bin:\/bin(:|$)/);
		writeFileSync(path, "/opt/new/bin:/usr/bin:/bin");
		await loginEnv();
		assert.match(process.env.PATH ?? "", /^\/usr\/bin:\/bin(:|$)/, "read once until asked again");
		await reloadLoginEnv();
		assert.match(process.env.PATH ?? "", /^\/opt\/new\/bin:\/usr\/bin:\/bin(:|$)/);
	} finally {
		for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
});
