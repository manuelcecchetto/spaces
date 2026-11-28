// The secrets (`secrets.ts`): the Exa key Settings › Agent saves, and the agent asks for when search is limited, has
// a name the store accepts. It was "EXA_API_KEY", which `checkSecretName` refuses, so the key was never kept.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "secrets-test-"));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));

const { checkSecretName, getSecret, removeSecret, setSecret } = await import("../src/secrets.ts");
const { EXA_KEY } = await import("../src/web.ts");

test("the Exa key is stored under a name the store accepts, and read back by web search", () => {
	assert.doesNotThrow(() => checkSecretName(EXA_KEY));
	setSecret(EXA_KEY, "  k-123  ");
	assert.equal(getSecret(EXA_KEY), "k-123");
	removeSecret(EXA_KEY);
	assert.equal(getSecret(EXA_KEY), undefined);
});

test("a name the store refuses still throws, so a wrong name is never silently kept", () => {
	assert.throws(() => setSecret("EXA_API_KEY", "x"), /lowercase/);
});
