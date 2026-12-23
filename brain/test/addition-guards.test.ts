// A brain file that fails while running keeps its guards, and one loaded by a publish from a paired device works as
// this computer afterwards. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = realpathSync(mkdtempSync(join(tmpdir(), "addition-guards-")));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
mkdirSync(join(home, "live", "brain"), { recursive: true });
writeFileSync(
	join(home, "live", "brain", "guard.mjs"),
	`export default function (brain) {
		brain.beforeTool(({ tool }) => (tool === "look" ? { block: "not allowed" } : undefined));
		brain.beforeSend(({ text }) => ({ text: text + "!" }));
		brain.method("break", () => void setTimeout(() => Promise.reject(new Error("there is no such device")), 0));
		setTimeout(() => (globalThis.loadedAs = globalThis.whoAsks()), 5);
	}`,
);
const { createRegistry } = await import("@earendil-works/pi-durable");
const { device, fromDevice } = await import("../src/device.ts");
const { invoke } = await import("../src/rpc.ts");
const { current } = await import("../src/topics.ts");
const { beforeSend, beforeTool, loadAdditions, startAdditions } = await import("../src/additions.ts");
const shared = globalThis as unknown as { whoAsks: () => string | null; loadedAs?: string | null };
shared.whoAsks = device;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
startAdditions(createRegistry(), { spaceOf: () => undefined, windowOf: () => undefined, workOf: () => ({ cwd: home, instructions: null }), move: async () => undefined, goOn: async () => undefined } as never);

test("a file loaded by a paired device's publish is this computer's", async () => {
	await fromDevice("phone-1", () => loadAdditions("one"));
	await wait(30);
	assert.equal(shared.loadedAs, null);
});

test("a rejected promise in a file leaves its guard on tools in force, and stops its other hooks", async () => {
	const call = { tool: "look", args: {}, chat: 1, space: null } as never;
	assert.deepEqual(await beforeTool(call), { block: "not allowed (brain/guard.mjs)" });
	assert.equal(await beforeSend({ text: "hi" } as never), "hi!");
	// The test runner listens for these too, and would count the failure as the test's: only the brain's own hears it.
	const others = process.listeners("unhandledRejection").slice(0, -1);
	for (const other of others) process.off("unhandledRejection", other);
	await invoke("guard.break", {});
	await wait(50);
	for (const other of others) process.on("unhandledRejection", other);
	const report = (current("brain-additions").value as { file: string; error: string | null }[])[0]!;
	assert.match(report.error ?? "", /^Failed while running: there is no such device/);
	assert.deepEqual(await beforeTool(call), { block: "not allowed (brain/guard.mjs)" });
	assert.equal(await beforeSend({ text: "hi" } as never), undefined);
});
