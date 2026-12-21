// What a paired device may reach of this computer by what is shared with it (`shown.ts`): refused at the source.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "shown-"));
process.env.SPACES_HOME = home;
for (const space of ["jotter", "diet"]) {
	mkdirSync(join(home, "live", "spaces", space), { recursive: true });
	writeFileSync(join(home, "live", "spaces", space, "main.js"), `export const name = "${space}";\n`);
}
writeFileSync(join(home, "live", "theme.js"), "export {};\n");
writeFileSync(join(home, "remote.json"), JSON.stringify({ devices: [{ id: "old", name: "Old", key: "k", added: 1 }] }));

const { answer, handle } = await import("../src/rpc.ts");
const { startShown } = await import("../src/shown.ts");
handle("data.get", (params) => `value of ${String(params.key)}`);
handle("chat.watch", () => "a conversation");
// The brain is never "settled" here, so a method nobody handles would wait rather than fail.
handle("remote.file", () => "Ynl0ZXM=");
handle("remote.files", () => ({ files: [["theme.js", 1, 1], ["spaces/jotter/main.js", 1, 1], ["spaces/diet/main.js", 1, 1]] }));
startShown();

/** One request as a device would send it, answered as `{ result }` or `{ error }`. */
const ask = (by: string, method: string, params: object): Promise<{ result?: unknown; error?: string }> =>
	new Promise((resolve) => void answer(JSON.stringify({ id: 1, method, params }), (reply) => resolve(reply as never), by));

test("a device paired before sharing existed keeps everything", async () => {
	assert.equal((await ask("old", "data.get", { key: "diet/meals" })).result, "value of diet/meals");
	assert.equal((await ask("old", "chat.watch", {})).result, "a conversation");
});

test("a new device reaches nothing until a space is shared", async () => {
	assert.match(String((await ask("new", "data.get", { key: "jotter/lines" })).error), /not shared/);
	assert.match(String((await ask("new", "chat.watch", {})).error), /not shared/);
	assert.deepEqual((await ask("new", "remote.files", { root: "live" })).result, { files: [["theme.js", 1, 1]] });
	await ask("host", "spaces.showOn", { space: "jotter", device: "new" });
	assert.equal((await ask("new", "data.get", { key: "jotter/lines" })).result, "value of jotter/lines");
	assert.match(String((await ask("new", "data.get", { key: "diet/meals" })).error), /not shared/);
	assert.deepEqual((await ask("new", "remote.files", { root: "live" })).result, { files: [["theme.js", 1, 1], ["spaces/jotter/main.js", 1, 1]] });
	assert.match(String((await ask("new", "remote.file", { root: "uploads", path: "a.png" })).error), /not shared/);
	assert.match(String((await ask("new", "chat.watch", {})).error), /not shared/);
});

test("a space taken back is refused even with everything shared", async () => {
	await ask("host", "spaces.shareAll", { device: "new", all: true });
	assert.equal((await ask("new", "chat.watch", {})).result, "a conversation");
	await ask("host", "spaces.hideFrom", { space: "diet", device: "new" });
	assert.match(String((await ask("new", "data.get", { key: "diet/meals" })).error), /not shared/);
	assert.equal((await ask("new", "data.get", { key: "jotter/lines" })).result, "value of jotter/lines");
});

test("this computer itself is never refused", async () => {
	assert.equal((await ask("host", "data.get", { key: "diet/meals" })).result, "value of diet/meals");
});

test("a device's page is refused what its window is (invoke, the pages' path)", async () => {
	const { allowed, as, invoke } = await import("../src/rpc.ts");
	const { fromDevice } = await import("../src/device.ts");
	await ask("host", "spaces.shareAll", { device: "page", all: false });
	await ask("host", "spaces.showOn", { space: "jotter", device: "page" });
	const asDevice = <T>(work: () => T): T => fromDevice("page", () => as("page", work));
	assert.equal(await asDevice(() => invoke("data.get", { key: "jotter/lines" })), "value of jotter/lines");
	await assert.rejects(asDevice(() => invoke("data.get", { key: "diet/meals" })), /not shared/);
	assert.equal(asDevice(() => allowed("chat.send")), false);
	assert.equal(asDevice(() => allowed("remote.file", { root: "live", path: "spaces/diet/web/index.html" })), false);
	assert.equal(asDevice(() => allowed("remote.file", { root: "live", path: "spaces/jotter/web/index.html" })), true);
	assert.equal(asDevice(() => allowed("remote.file", { root: "uploads", path: "uploads/a.png" })), false);
});
