// Code mode's limits from config.json (`codemode.ts`): none set changes nothing; `codeModeLimits` sets the declarations'
// budget, a script's default deadline (added to its options line unless it names one) and its VM's memory. And an
// addition's tools are a code mode namespace named after its file. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "codemode-limits-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "brain"), { recursive: true });
writeFileSync(
	join(home, "live", "brain", "notes.mjs"),
	`export default function (brain) { brain.tool({ name: "find", description: "Find a note", parameters: brain.schema.obj({}), execute: () => "x" }); }`,
);
after(() => rmSync(home, { recursive: true, force: true }));
const config = (value: object) => writeFileSync(join(home, "config.json"), JSON.stringify(value));

const { applyCodeMode, codeModeLimits, withDeadline } = await import("../src/codemode.ts");
const { startAdditions, loadAdditions } = await import("../src/additions.ts");

type Extension = { name: string; namespace?: { name: string; description: string }; tools?: { name: string; execute: (args: unknown, api: unknown, context: unknown) => unknown }[] };
const installed = new Map<string, Extension>();
const registry = { install: (one: Extension) => void installed.set(one.name, one), uninstall: (one: { name: string }) => void installed.delete(one.name) };

test("without codeModeLimits nothing changes: pi's budget, no deadline, 256 MB", () => {
	config({});
	assert.deepEqual(codeModeLimits(), { memoryBytes: 256 * 1024 * 1024 });
	applyCodeMode(registry as never);
	const first = installed.get("codemode");
	assert.ok(first);
	applyCodeMode(registry as never);
	assert.equal(installed.get("codemode"), first, "the same limits keep the extension");
});

test("codeModeLimits are read, and a bad value is left out", () => {
	config({ codeModeLimits: { inlineBudget: 8000, timeout: 30, memory: 512 } });
	assert.deepEqual(codeModeLimits(), { inlineBudget: 8000, timeoutMs: 30_000, memoryBytes: 512 * 1024 * 1024 });
	config({ codeModeLimits: { inlineBudget: -1, timeout: "long", memory: 0 } });
	assert.deepEqual(codeModeLimits(), { memoryBytes: 256 * 1024 * 1024 });
});

test("the default deadline goes into the script's options line, unless the script names its own", () => {
	assert.equal(withDeadline("return 1", undefined), "return 1");
	assert.equal(withDeadline("return 1", 30_000), '// @options: {"timeout_ms":30000}\nreturn 1');
	assert.equal(withDeadline('// @options: {"max_output_tokens": 10}\nreturn 1', 30_000), '// @options: {"max_output_tokens":10,"timeout_ms":30000}\nreturn 1');
	assert.equal(withDeadline('// @options: {"timeout_ms": 5}\nreturn 1', 30_000), '// @options: {"timeout_ms": 5}\nreturn 1');
	assert.equal(withDeadline("// @options: nope\nreturn 1", 30_000), "// @options: nope\nreturn 1");
});

test("a deadline from config reaches the code mode tool's scripts", async () => {
	const { deadlined } = await import("../src/codemode.ts");
	let got: unknown;
	const fake = { name: "codemode", description: "", parameters: {}, execute: async (args: unknown) => ((got = args), { output: [] }) };
	await deadlined(fake as never, 2_000).execute({ code: "return 1" } as never, {} as never, {} as never);
	assert.deepEqual(got, { code: '// @options: {"timeout_ms":2000}\nreturn 1' });
	const other = { ...fake, name: "read" };
	assert.equal(deadlined(other as never, 2_000), other);
	config({ codeModeLimits: { timeout: 2 } });
	applyCodeMode(registry as never);
	assert.notEqual(installed.get("codemode")?.tools?.find((one) => one.name === "codemode")?.execute, undefined);
	config({});
	applyCodeMode(registry as never);
});

test("an addition's tools are a code mode namespace named after its file", async () => {
	startAdditions(registry as never, { spaceOf: () => undefined, windowOf: () => undefined, workOf: () => ({ cwd: home, instructions: null }), move: async () => undefined, goOn: async () => undefined } as never);
	await loadAdditions("one");
	const extension = installed.get("addition-notes");
	assert.equal(extension?.namespace?.name, "notes");
	assert.equal(extension?.tools?.[0]?.name, "notes_find");
});
