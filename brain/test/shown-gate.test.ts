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

test("sharing that changes reaches a device that is waiting, with or without an epoch", async () => {
	const { follow, publish } = await import("../src/topics.ts");
	handle("watch", (params) => follow(String(params.topic), Number(params.rev), params.epoch as string | undefined) as never);
	publish("spaces", ["jotter", "diet"]);
	publish("chats", [{ id: 1 }]);
	publish("settings", { model: "one" });
	publish("app", { commit: "a" });
	type Next = { value: unknown; rev: number; epoch?: string };
	const share = (method: string, params: object) => ask("host", method, { device: "fresh", ...params });
	for (const epoch of [true, false]) {
		const watch = async (topic: string, from?: Next) =>
			(await ask("fresh", "watch", { topic, rev: from?.rev ?? 0, ...(epoch && from ? { epoch: from.epoch } : {}) })).result as Next;
		const waits = async (pending: Promise<unknown>) =>
			assert.equal(await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 40, "waiting"))]), "waiting");
		/** Follows as a window does, until the value is the one expected; an answer without end would not get there. */
		const until = async (topic: string, from: Next, pending: Promise<Next>, value: unknown) => {
			let next = await pending;
			for (let turn = 0; turn < 3 && JSON.stringify(next.value) !== JSON.stringify(value); turn++) next = await watch(topic, next);
			assert.deepEqual(next.value, value, topic);
			// At most one answer more, then it waits.
			const again = watch(topic, next);
			const settled = await Promise.race([again, new Promise<undefined>((resolve) => setTimeout(resolve, 40))]);
			if (settled !== undefined) (assert.deepEqual(settled.value, value), (next = settled), await waits(watch(topic, next)));
			return next;
		};
		await share("spaces.shareAll", { all: false });
		let spaces = await watch("spaces"), chats = await watch("chats"), settings = await watch("settings");
		assert.deepEqual([spaces.value, chats.value, settings.value], [[], null, null]);
		let waiting = [watch("spaces", spaces), watch("chats", chats), watch("settings", settings)];
		await waits(Promise.race(waiting));
		await share("spaces.showOn", { space: "jotter" });
		spaces = await until("spaces", spaces, waiting[0], ["jotter"]);
		chats = await until("chats", chats, waiting[1], null);
		settings = await until("settings", settings, waiting[2], null);
		waiting = [watch("spaces", spaces), watch("chats", chats), watch("settings", settings)];
		await share("spaces.shareAll", { all: true });
		spaces = await until("spaces", spaces, waiting[0], spaces.value && ["jotter", "diet"]);
		chats = await until("chats", chats, waiting[1], [{ id: 1 }]);
		settings = await until("settings", settings, waiting[2], { model: "one" });
		let list = watch("spaces", spaces);
		await share("spaces.hideFrom", { space: "diet" });
		spaces = await until("spaces", spaces, list, ["jotter"]);
		const app = await watch("app");
		waiting = [watch("spaces", spaces), watch("chats", chats), watch("settings", settings), watch("app", app)];
		await waits(Promise.race(waiting));
		await share("spaces.shareAll", { all: false });
		spaces = await until("spaces", spaces, waiting[0], []);
		await until("chats", chats, waiting[1], null);
		await until("settings", settings, waiting[2], null);
		// Its copy of the app is always its own: the real snapshot, with a revision the mirror can check.
		const copy = await waiting[3];
		assert.equal((copy.value as { commit: string }).commit, "a");
		assert.equal(copy.rev, app.rev + 1);
	}
});
