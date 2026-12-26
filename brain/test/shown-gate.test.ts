// What a paired device may reach of this computer by what is shared with it (`shown.ts`): refused at the source.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "shown-"));
process.env.SPACES_HOME = home;
for (const space of ["jotter", "diet"]) {
	mkdirSync(join(home, "live", "spaces", space), { recursive: true });
	writeFileSync(join(home, "live", "spaces", space, "main.js"), `export const name = "${space}";\n`);
}
writeFileSync(join(home, "live", "theme.js"), "const logo = (id) => image(`assets/logos/${id}.svg`);\n");
writeFileSync(join(home, "live", "spaces", "jotter", "main.js"), 'export const name = "jotter";\nconst tile = (x) => `uploads/map-${x}.jpg`;\n');
writeFileSync(join(home, "live", "spaces", "diet", "main.js"), 'export const name = "diet";\nimage("assets/brand/mark.png"); image("assets/logos/one.svg");\n');
writeFileSync(join(home, "remote.json"), JSON.stringify({ devices: [{ id: "old", name: "Old", key: "k", added: 1 }] }));

const { answer, handle } = await import("../src/rpc.ts");
const { startShown } = await import("../src/shown.ts");
const HELD: Record<string, object> = { "jotter/lines": { photo: "uploads/aaaaaaaa-it's mine.png" }, "diet/meals": { photo: "uploads/bbbbbbbb-lunch.png" } };
let reading = false;
handle("data.get", (params) => (reading ? HELD[String(params.key)]! : `value of ${String(params.key)}`) as never);
let commits = 0;
let committing: () => object | Promise<object> = () => ({ ok: true, changed: [] });
handle("data.commit", () => (commits++, committing()) as never);
handle("chat.watch", () => "a conversation");
// The brain is never "settled" here, so a method nobody handles would wait rather than fail.
handle("remote.file", () => "Ynl0ZXM=");
const APP_FILES = ["theme.js", "assets/logos/one.svg", "assets/brand/mark.png", "assets/plain.png", "assets/diet/plate.png", "brain/guard.mjs", "spaces/jotter/main.js", "spaces/diet/main.js"];
const UPLOADS = ["aaaaaaaa-it's mine.png", "tile/aaaaaaaa-it's mine.png.jpg", "bbbbbbbb-lunch.png", "map-1-2.jpg", "run-tile-1-2-3.jpg", "cccccccc-nobody.png"];
handle("remote.files", (params) => ({ files: (params.root === "uploads" ? UPLOADS : APP_FILES).map((path) => [path, 1, 1]) }));
handle("data.keys", () => [{ key: "jotter/lines" }, { key: "diet/meals" }]);
startShown();
const files = (...paths: string[]) => paths.map((path) => [path, 1, 1]);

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
	assert.deepEqual((await ask("new", "remote.files", { root: "live" })).result, { files: files("theme.js", "assets/logos/one.svg", "assets/plain.png") });
	await ask("host", "spaces.showOn", { space: "jotter", device: "new" });
	assert.equal((await ask("new", "data.get", { key: "jotter/lines" })).result, "value of jotter/lines");
	assert.match(String((await ask("new", "data.get", { key: "diet/meals" })).error), /not shared/);
	assert.deepEqual((await ask("new", "remote.files", { root: "live" })).result, { files: files("theme.js", "assets/logos/one.svg", "assets/plain.png", "spaces/jotter/main.js") });
	assert.match(String((await ask("new", "remote.file", { root: "uploads", path: "a.png" })).error), /not shared/);
	assert.match(String((await ask("new", "chat.watch", {})).error), /not shared/);
});

test("a device with some spaces gets the uploads those name, and no other", async () => {
	await ask("host", "spaces.showOn", { space: "jotter", device: "pictures" });
	reading = true;
	try {
		assert.deepEqual((await ask("pictures", "remote.files", { root: "uploads" })).result, { files: files("aaaaaaaa-it's mine.png", "tile/aaaaaaaa-it's mine.png.jpg", "map-1-2.jpg") });
		assert.equal((await ask("pictures", "remote.file", { root: "uploads", path: "map-1-2.jpg" })).result, "Ynl0ZXM=");
		for (const path of ["bbbbbbbb-lunch.png", "cccccccc-nobody.png", "../remote.json"])
			assert.match(String((await ask("pictures", "remote.file", { root: "uploads", path })).error), /not shared/, path);
		HELD["jotter/lines"] = { photo: "uploads/cccccccc-nobody.png" };
		assert.equal((await ask("pictures", "remote.file", { root: "uploads", path: "cccccccc-nobody.png" })).result, "Ynl0ZXM=", "one added since is found");
		// The device may write that data: it cannot name its way to what can be guessed, or to everything.
		HELD["jotter/lines"] = { a: "uploads/run-tile-1-2-3.jpg", b: "uploads/bbbb${", c: "uploads/${x}" };
		for (const path of ["run-tile-1-2-3.jpg", "bbbbbbbb-lunch.png"])
			assert.match(String((await ask("pictures", "remote.file", { root: "uploads", path })).error), /not shared/, path);
		assert.equal(((await ask("old", "remote.files", { root: "uploads" })).result as { files: unknown[] }).files.length, UPLOADS.length, "everything shared: every upload");
		assert.equal(((await ask("old", "remote.files", { root: "live" })).result as { files: unknown[] }).files.length, APP_FILES.length);
		assert.match(String((await ask("pictures", "remote.file", { root: "live", path: "assets/brand/mark.png" })).error), /not shared/);
	} finally {
		HELD["jotter/lines"] = { photo: "uploads/aaaaaaaa-it's mine.png" };
		reading = false;
	}
});

test("a path spelled another way reaches nothing that is not shared", async () => {
	mkdirSync(join(home, "live", "lib"), { recursive: true });
	mkdirSync(join(home, "live", "brain"), { recursive: true });
	writeFileSync(join(home, "live", "brain", "guard.mjs"), "");
	await ask("host", "spaces.showOn", { space: "jotter", device: "spelling" });
	await ask("host", "spaces.shareAll", { device: "most", all: true });
	await ask("host", "spaces.hideFrom", { space: "diet", device: "most" });
	const spelled = ["spaces/diet/main.js", "lib/../spaces/diet/main.js", "gone/../spaces/diet/main.js", "./spaces/diet/main.js", "spaces//diet/main.js", "spaces/./diet/main.js", "spaces/jotter/../diet/main.js", "spaces\\diet\\main.js"];
	// The same file only where the file system does not tell capitals apart.
	if (existsSync(join(home, "live", "SPACES"))) spelled.push("Spaces/diet/main.js", "spaces/DIET/main.js");
	for (const device of ["spelling", "most"])
		for (const path of spelled) assert.match(String((await ask(device, "remote.file", { root: "live", path })).error), /not shared/, `${device} ${path}`);
	for (const path of ["brain/guard.mjs", "lib/../brain/guard.mjs", "prompts/role.md", "skills/x/SKILL.md", "guide/data.md", "DESIGN.md"])
		assert.match(String((await ask("spelling", "remote.file", { root: "live", path })).error), /not shared/, path);
	reading = true;
	for (const path of ["map-x/../bbbbbbbb-lunch.png", "./bbbbbbbb-lunch.png", "tile/../bbbbbbbb-lunch.png"])
		assert.match(String((await ask("spelling", "remote.file", { root: "uploads", path })).error), /not shared/, path);
	const kept = HELD["jotter/lines"]!;
	HELD["jotter/lines"] = { all: "uploads/bbbbbbbb*" };
	assert.match(String((await ask("spelling", "remote.file", { root: "uploads", path: "bbbbbbbb-lunch.png" })).error), /not shared/, "data names no more than one file");
	HELD["jotter/lines"] = kept;
	reading = false;
	assert.equal((await ask("spelling", "remote.file", { root: "live", path: "spaces/jotter/main.js" })).result, "Ynl0ZXM=");
	assert.equal((await ask("most", "remote.file", { root: "live", path: "spaces/jotter/main.js" })).result, "Ynl0ZXM=");
});

test("a hidden space is out of reach by any direct way, deleted or not, and nothing inside an attached folder is given", async () => {
	const { rmSync, symlinkSync } = await import("node:fs");
	for (const method of ["data.delete", "files.read", "space.export", "commands.run"]) handle(method, () => "ran");
	mkdirSync(join(home, "live", "spaces", "ghost"), { recursive: true });
	writeFileSync(join(home, "live", "spaces", "ghost", "notes.js"), "");
	mkdirSync(join(home, "project"));
	writeFileSync(join(home, "project", "notes.txt"), "");
	mkdirSync(join(home, "uploads"), { recursive: true });
	symlinkSync(join(home, "project"), join(home, "uploads", "eeeeeeee-project"));
	await ask("host", "spaces.shareAll", { device: "less", all: true });
	await ask("host", "spaces.hideFrom", { space: "diet", device: "less" });
	await ask("host", "spaces.showOn", { space: "jotter", device: "one" });
	const no = async (device: string, method: string, params: object) => assert.match(String((await ask(device, method, params)).error), /not shared/, `${device} ${method} ${JSON.stringify(params)}`);
	await no("less", "data.delete", { key: "diet/meals" });
	await no("less", "space.export", { space: "diet" });
	await no("less", "commands.run", { space: "diet", name: "x" });
	await no("less", "files.read", { path: join(home, "live", "spaces", "diet", "main.js") });
	await no("less", "files.read", { path: join(home, "live", "lib", "..", "spaces", "diet", "main.js") });
	await no("less", "remote.file", { root: "live", path: "assets/diet/plate.png" });
	await no("one", "remote.file", { root: "live", path: "spaces/ghost/notes.js" });
	for (const device of ["old", "one", "less"]) await no(device, "remote.file", { root: "uploads", path: "eeeeeeee-project/notes.txt" });
	assert.equal((await ask("less", "files.read", { path: join(home, "live", "spaces", "jotter", "main.js") })).result, "ran");
	assert.equal((await ask("less", "space.export", { space: "jotter" })).result, "ran");
	reading = true;
	await no("less", "remote.file", { root: "uploads", path: "bbbbbbbb-lunch.png" });
	assert.equal((await ask("less", "remote.file", { root: "uploads", path: "cccccccc-nobody.png" })).result, "Ynl0ZXM=", "one no hidden space names");
	const listed = ((await ask("less", "remote.files", { root: "uploads" })).result as { files: [string][] }).files.map(([name]) => name);
	assert.ok(listed.includes("cccccccc-nobody.png") && !listed.includes("bbbbbbbb-lunch.png"));
	reading = false;
	const main = join(home, "live", "spaces", "diet", "main.js");
	const { readFileSync } = await import("node:fs");
	const was = readFileSync(main, "utf8");
	rmSync(main);
	try {
		await no("less", "data.get", { key: "diet/meals" });
	} finally {
		writeFileSync(main, was);
	}
});

test("a space taken back is refused even with everything shared", async () => {
	await ask("host", "spaces.shareAll", { device: "new", all: true });
	assert.equal((await ask("new", "chat.watch", {})).result, "a conversation");
	await ask("host", "spaces.hideFrom", { space: "diet", device: "new" });
	assert.match(String((await ask("new", "data.get", { key: "diet/meals" })).error), /not shared/);
	assert.equal((await ask("new", "data.get", { key: "jotter/lines" })).result, "value of jotter/lines");
});

test("a commit is refused whole when any key it names, written or only compared, is not shared", async () => {
	await ask("host", "spaces.showOn", { space: "jotter", device: "saver" });
	await ask("host", "spaces.shareAll", { device: "most", all: true });
	await ask("host", "spaces.hideFrom", { space: "diet", device: "most" });
	const mine = { key: "jotter/lines", set: 1 }, theirs = { key: "diet/meals", set: 1 };
	for (const device of ["saver", "most"]) {
		const before = commits;
		for (const params of [{ writes: [mine, theirs] }, { expect: [{ key: "diet/meals", value: 0 }], writes: [mine] }, { writes: { key: "diet/meals", set: 1 } }])
			assert.match(String((await ask(device, "data.commit", params)).error), /not shared/, `${device} ${JSON.stringify(params)}`);
		if (device === "saver") assert.match(String((await ask(device, "data.commit", { writes: [mine, null] })).error), /not shared/);
		assert.equal(commits, before);
		assert.deepEqual((await ask(device, "data.commit", { expect: [{ key: "jotter/lines", value: 0 }], writes: [mine] })).result, { ok: true, changed: [] });
	}
	// Taken back while it was compared: what is there now is not told.
	const conflict = { ok: false, conflicts: [{ key: "jotter/lines", now: "secret" }] };
	committing = () => conflict;
	assert.deepEqual((await ask("saver", "data.commit", { writes: [mine] })).result, conflict);
	let compared = () => {};
	committing = () => new Promise((resolve) => (compared = () => resolve(conflict)));
	const asked = ask("saver", "data.commit", { writes: [mine] });
	assert.equal((await ask("host", "spaces.hideFrom", { space: "jotter", device: "saver" })).error, undefined);
	compared();
	assert.match(String((await asked).error), /not shared/);
	committing = () => ({ ok: true, changed: [] });
});

test("this computer itself is never refused", async () => {
	assert.equal((await ask("host", "data.get", { key: "diet/meals" })).result, "value of diet/meals");
});

test("a device's page is refused what its window is (invoke, the pages' path)", async () => {
	const { allowed, allowedOnceRead, as, invoke } = await import("../src/rpc.ts");
	const { fromDevice } = await import("../src/device.ts");
	await ask("host", "spaces.shareAll", { device: "page", all: false });
	await ask("host", "spaces.showOn", { space: "jotter", device: "page" });
	const asDevice = <T>(work: () => T): T => fromDevice("page", () => as("page", work));
	assert.equal(await asDevice(() => invoke("data.get", { key: "jotter/lines" })), "value of jotter/lines");
	await assert.rejects(asDevice(() => invoke("data.get", { key: "diet/meals" })), /not shared/);
	assert.equal(asDevice(() => allowed("chat.send")), false);
	assert.equal(asDevice(() => allowed("remote.file", { root: "live", path: "spaces/diet/web/index.html" })), false);
	assert.equal(asDevice(() => allowed("remote.file", { root: "live", path: "spaces/jotter/web/index.html" })), true);
	assert.equal(asDevice(() => allowed("remote.file", { root: "live", path: "brain/guard.mjs" })), false);
	assert.equal(asDevice(() => allowed("remote.file", { root: "uploads", path: "aaaaaaaa-it's mine.png" })), false, "not known before the spaces are read");
	reading = true;
	await ask("page", "remote.files", { root: "uploads" });
	assert.equal(await asDevice(() => allowedOnceRead("remote.file", { root: "uploads", path: "aaaaaaaa-it's mine.png" })), true);
	assert.equal(await asDevice(() => allowedOnceRead("remote.file", { root: "uploads", path: "bbbbbbbb-lunch.png" })), false);
	reading = false;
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
