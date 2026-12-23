// An extra account whose id has model settings in models.json is still there after a restart.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "extra-account-"));
after(() => rmSync(home, { recursive: true, force: true }));
process.env.SPACES_HOME = home;
process.env.PI_CODING_AGENT_DIR = home;
// No Claude Code to ask: the models that come with the app, the same on every computer.
process.env.PI_CLAUDE_CODE_COMMAND = join(home, "no-claude");
writeFileSync(join(home, "config.json"), JSON.stringify({ accounts: [{ id: "claude-code-2", provider: "claude-code", name: "Second", folder: join(home, "claude") }, { id: "claude-code-3", provider: "claude-code", name: "Third", folder: join(home, "claude3") }] }));
const custom = { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: "invented", models: [{ id: "mine" }] };
writeFileSync(join(home, "models.json"), JSON.stringify({ providers: { "claude-code-2": { modelOverrides: { "claude-opus-5-5": { contextWindow: 500000 } } }, "claude-code-3": custom } }));
const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
const providers = await import("../src/providers.ts");

test("settings for an account's models do not take its id; a real provider of that id does", async () => {
	const models = await ModelRuntime.create({ modelsPath: join(home, "models.json"), authPath: join(home, "auth.json") } as never);
	assert.ok(models.getProviders().some((provider) => provider.id === "claude-code-2"), "the runtime lists it from its settings alone");
	assert.equal(models.getModels("claude-code-2").length, 0);
	await providers.loadProviders(models);
	await providers.syncAccounts(models);
	const opus = models.getModels("claude-code-2").find((model) => model.id === "claude-opus-5-5");
	assert.equal(opus?.contextWindow, 500000, "with the settings applied");
	assert.deepEqual(models.getModels("claude-code-3").map((model) => model.id), ["mine"]);
});
