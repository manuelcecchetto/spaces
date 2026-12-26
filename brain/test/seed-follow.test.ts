// Exercise the actual seed module with controllable host calls. Releasing a view in QuickJS can
// leave its host promise unsettled; deliberately never settle that call in the Back test.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { setImmediate as turn } from "node:timers/promises";
import { test } from "node:test";

const stubs: Record<string, string> = {
	brain: "export const call = (...args) => globalThis.testCall(...args)",
	host: "export const phone = () => ({}), photos = (s) => globalThis.testPhotos(s), menu = (...a) => globalThis.testMenu(...a), share = (...a) => globalThis.testShare(...a), save = (...a) => globalThis.testSave(...a), open = () => {}",
	"./bus.js": "export const on = () => ({ cancel() {} }), emit = () => {}, away = () => true, openFile = () => {}, windowHere = undefined",
};
const hooks = registerHooks({ resolve(specifier, context, next) {
	const stub = stubs[specifier];
	return stub ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true } : next(specifier, context);
} });
const seed = await import(new URL("../../seed/lib/brain.js", import.meta.url).href);
// Only record control ids, labels and presses; this is a behaviour test, not a layout test.
Object.assign(stubs, {
	"gpui-kit": "export const div = (...a) => globalThis.element(...a), image = div, svg = div",
	"gpui-base": "export const h_flex = () => globalThis.element(), v_flex = h_flex, Button = { new: id => globalThis.element(id) }, Popover = Button",
	"gpui-component": "export const ShimmerText = {}, Spinner = { new: () => globalThis.element() }",
	"./theme.js": "export const tone = () => ({}), depth = tone, space = {}, dim = {}, frame = {}, radius = {}, sans = '', shade = {}, shape = {}, type = {}",
	"./motion.js": "export const arrived = () => true, enter = () => el => el, motion = {}",
	"./lib/bus.js": "export const back = () => {}, on = () => ({ cancel() {} }), emit = (...args) => globalThis.testEmit(...args)",
});
const ui = await import(new URL("../../seed/ui.js", import.meta.url).href);
hooks.deregister();
const host = globalThis as any;
function context() {
	const cx = { notify() {}, spawn(fn: (cx: any) => Promise<void>) { void fn(cx); return { cancel() {} }; }, sleep: () => turn() };
	return cx;
}
function requests() {
	const calls: { method: string; args: any; resolve(value: any): void; reject(error: Error): void }[] = [];
	host.testCall = (method: string, args: any) => new Promise((resolve, reject) => calls.push({ method, args, resolve, reject }));
	return calls;
}

test("Back before the first answer does not strand a surviving follower or a reopened page", async () => {
	const calls = requests();
	const seen: string[] = [];
	const first = seed.follow(context(), "data/test", () => assert.fail("released follower"));
	const other = seed.follow(context(), "data/test", (value: string) => seen.push(value));
	// Native release does NOT run the JS cancel method or settle calls[0].
	const reopened = seed.follow(context(), "data/test", (value: string) => seen.push(value));
	assert.equal(calls.length, 3);
	calls[1].resolve({ value: "current", rev: 1, epoch: "start" });
	calls[2].resolve({ value: "current", rev: 1, epoch: "start" });
	await turn();
	assert.deepEqual(seen, ["current", "current"]);
	first.cancel(); other.cancel(); reopened.cancel();
	calls.at(-1)!.resolve({ value: "late", rev: 2, epoch: "start" });
	await turn();
	assert.equal(seen.length, 2);
});

test("a watch carries the process epoch, even if the restarted brain reuses the revision", async () => {
	const calls = requests();
	const seen: string[] = [];
	const stop = seed.follow(context(), "spaces", (value: string) => seen.push(value));
	assert.deepEqual(calls[0].args, { topic: "spaces", rev: 0 });
	calls[0].resolve({ value: "old", rev: 1, epoch: "old-process" });
	await turn();
	assert.deepEqual(calls[1].args, { topic: "spaces", rev: 1, epoch: "old-process" });
	calls[1].resolve({ value: "new", rev: 1, epoch: "new-process" });
	await turn();
	assert.deepEqual(seen, ["old", "new"]);
	assert.equal(calls[2].args.epoch, "new-process");
	stop.cancel();
});

test("a lost watch retries; only the reopened view's first read clears its loading indicator", async () => {
	const calls = requests();
	const note = seed.noting();
	const old = seed.follow(context(), "data/list", () => {});
	note();
	const again = seed.noting();
	const current = seed.follow(context(), "data/list", () => {});
	const keys = again();
	old.cancel();
	assert.equal(seed.answered(keys), false);
	calls[1].reject(new Error("the connection was lost"));
	await turn(); await turn();
	assert.equal(calls[2].args.rev, 0);
	calls[2].resolve({ value: [], rev: 1 }); // older brain, no epoch
	await turn();
	assert.deepEqual(calls[3].args, { topic: "data/list", rev: 1 });
	assert.equal(seed.answered(keys), true);
	current.cancel();
});

for (const choice of [false, true]) test(`initial local import retries a lost reply; local choice: ${choice}`, async () => {
	const calls = requests();
	const values = new Map<string, string>();
	host.window = { localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) } };
	const migration = seed.local.follow(context(), "list/filter", () => {});
	calls[0].reject(new Error("the connection was lost"));
	await turn(); await turn();
	assert.equal(calls.length, 2);
	if (choice) seed.local.set("list/filter", "phone");
	calls[1].resolve("shared");
	await turn();
	assert.equal(seed.local.get("list/filter"), choice ? "phone" : "shared");
	migration.cancel();
});

test("retry uploads the same camera bytes and operation without opening the picker again", async () => {
	const calls = requests();
	let picks = 0;
	host.testPhotos = () => (++picks, [{ name: "shot.jpg", data: "YQ==" }]);
	const upload = await seed.files.photoUpload("camera");
	const failed = assert.rejects(upload(), /lost/);
	calls[0].reject(new Error("the connection was lost"));
	await failed;
	const second = upload();
	assert.equal(picks, 1);
	assert.ok(calls[0].args.op);
	assert.equal(calls[0].method, "files.receive");
	assert.deepEqual(calls[1].args, calls[0].args);
	calls[1].resolve([{ src: "uploads/shot.jpg" }]);
	assert.deepEqual(await second, [{ src: "uploads/shot.jpg" }]);
	host.testPhotos = () => [];
	assert.deepEqual(await seed.files.photos("library"), []);
	assert.equal(calls.length, 2, "cancel does not upload");
});


test("the phone attachment menu distinguishes cancel from a lost reply and offers a working Retry", async () => {
	const calls = requests();
	const presses = new Map<string, (event: unknown, cx: unknown) => void>();
	const labels: string[] = [];
	const errors: unknown[] = [];
	host.testEmit = (...args: unknown[]) => errors.push(args);
	host.element = (id?: string) => {
		const el: any = new Proxy({}, { get: (_, method) => (...args: any[]) => {
			if (method === "on_click" && id) presses.set(id, args[0]);
			if (method === "child" && typeof args[0] === "string") labels.push(args[0]);
			return el;
		} });
		return el;
	};
	const state = { open: false, picks: [] };
	const picked: unknown[] = [];
	const cx = context();
	const draw = () => { presses.clear(); labels.length = 0; ui.photoMenu("field", state, host.element(), (items: unknown[]) => picked.push(...items), cx); };
	host.testPhotos = () => [];
	draw(); presses.get("field-camera")!(null, cx); await turn();
	assert.equal(calls.length, 0);
	assert.deepEqual(errors, []);
	let picks = 0;
	host.testPhotos = () => (++picks, [{ name: "camera.jpg", data: "YQ==" }]);
	draw(); presses.get("field-camera")!(null, cx); await turn();
	calls[0].reject(new Error("the connection was lost")); await turn();
	draw(); assert.equal(state.open, true); assert.ok(labels.includes("Attachment not added"));
	assert.ok(labels.includes("Retry upload"));
	const retry = presses.get("field-retry")!;
	retry(null, cx); retry(null, cx); await turn();
	assert.equal(calls.length, 2, "double tap starts only one retry");
	calls[1].resolve([{ src: "uploads/kept.jpg" }]); await turn();
	draw(); assert.equal(picks, 1); assert.deepEqual(picked, [{ src: "uploads/kept.jpg" }]);
	assert.equal(presses.has("field-retry"), false);
});


test("the phone's + is never held by a picker that says nothing, and an upload can be given up", async () => {
	const calls = requests();
	const presses = new Map<string, (event: unknown, cx: unknown) => void>();
	host.testEmit = () => {};
	host.element = (id?: string) => {
		const el: any = new Proxy({}, { get: (_, method) => (...args: any[]) => (method === "on_click" && id && presses.set(id, args[0]), el) });
		return el;
	};
	const state: { open: boolean; picks: { count: number }[] } = { open: false, picks: [] };
	const picked: unknown[] = [];
	const cx = context();
	const press = async (id: string) => { presses.clear(); ui.photoMenu("field", state, host.element(), (items: unknown[]) => picked.push(...items), cx); presses.get(id)!(null, cx); await turn(); };
	// Swiped away without a word: nothing shows as coming, and the next press opens a picker.
	let late!: (files: unknown[]) => void;
	host.testPhotos = () => new Promise((resolve) => (late = resolve));
	await press("field-library");
	assert.equal(ui.photosComing(state), 0);
	host.testPhotos = () => [{ name: "a.jpg", data: "YQ==" }];
	await press("field-camera");
	assert.equal(ui.photosComing(state), 1);
	// Another while the first is on its way: neither waits for the other.
	host.testPhotos = () => [{ name: "b.jpg", data: "Yg==" }];
	await press("field-camera");
	assert.equal(ui.photosComing(state), 2);
	late([{ name: "late.jpg", data: "YQ==" }]); await turn();
	assert.equal(calls.length, 2, "the picker that was replaced sends nothing");
	ui.stopPhotos(state, 0, cx);
	assert.equal(ui.photosComing(state), 1);
	calls[0].resolve([{ src: "uploads/a.jpg" }]); calls[1].resolve([{ src: "uploads/b.jpg" }]); await turn();
	assert.deepEqual(picked, [{ src: "uploads/b.jpg" }], "what was given up is not attached");
	assert.equal(state.picks.length, 0);
});

test("a large file goes in pieces, goes on from what arrived, and stops when given up", async () => {
	const calls = requests();
	const data = "QUJD".repeat(700_000); // 2.8 MB of base64: three pieces
	host.testPhotos = () => [{ name: "film.mov", data }];
	const upload = await seed.files.photoUpload("library");
	const lost = assert.rejects(upload(), /lost/);
	calls[0].resolve(0); await turn();
	assert.equal(calls[1].method, "files.piece");
	calls[1].resolve(calls[1].args.data.length); await turn();
	calls[2].reject(new Error("the connection was lost")); await lost;
	const again = upload();
	const have = calls[1].args.data.length + calls[2].args.data.length; // its answer was lost, not the piece
	calls[3].resolve(have); await turn();
	assert.equal(calls[4].args.at, have);
	calls[4].resolve(data.length); await turn();
	assert.deepEqual(calls[5].args, { op: calls[0].args.op, files: [{ name: "film.mov", length: data.length }] });
	calls[5].resolve([{ src: "uploads/film.mov" }]);
	assert.deepEqual(await again, [{ src: "uploads/film.mov" }]);
	let wanted = true;
	const given = upload(() => wanted);
	calls[6].resolve(0); await turn();
	wanted = false;
	calls[7].resolve(calls[7].args.data.length);
	assert.deepEqual(await given, []);
	assert.equal(calls.length, 8, "nothing more is sent");
});

test("files.pick on a phone asks where from, and Files reaches a document; closing the menu picks nothing", async () => {
	const calls = requests();
	const asked: string[] = [];
	host.testPhotos = (source: string) => (asked.push(source), [{ name: "contract.pdf", data: "JVBERi0=" }]);
	host.testMenu = async (_at: unknown, items: { id: string }[]) => (assert.deepEqual(items.map((i) => i.id), ["library", "camera", "files"]), "files");
	const picked = seed.files.pick();
	await turn();
	assert.deepEqual(asked, ["files"]);
	assert.equal(calls[0].method, "files.receive");
	assert.equal(calls[0].args.files[0].name, "contract.pdf");
	calls[0].resolve([{ src: "uploads/contract.pdf" }]);
	assert.deepEqual(await picked, [{ src: "uploads/contract.pdf" }]);
	host.testMenu = async () => null;
	assert.deepEqual(await seed.files.pick(), []);
	assert.deepEqual(asked, ["files"], "a closed menu opens no picker");
	// A phone app without the system's menu keeps the old behaviour: the photo library.
	host.testMenu = () => { throw new Error("the system's menu needs iOS 17.4"); };
	host.testPhotos = (source: string) => (asked.push(source), []);
	assert.deepEqual(await seed.files.pick(), []);
	assert.deepEqual(asked, ["files", "library"]);
});

test("app.exportPdf on a phone offers the PDF in the share sheet instead of Downloads", async () => {
	const calls = requests();
	const saved: unknown[][] = [];
	const shared: unknown[] = [];
	host.testSave = async (...args: unknown[]) => (saved.push(args), "/phone/opened/1/Reading.pdf");
	host.testShare = async (what: unknown) => (shared.push(what), { done: true, activity: null });
	const made = seed.app.exportPdf({ space: "reading", title: "Reading" });
	calls[0].resolve({ name: "Reading.pdf", data: "JVBERi0=", pages: 2, cut: false });
	assert.deepEqual(await made, { path: "/phone/opened/1/Reading.pdf", pages: 2, cut: false });
	assert.deepEqual(saved, [["Reading.pdf", "JVBERi0=", "opened"]], "a copy to share, not a file left in Downloads");
	assert.deepEqual(shared, [{ files: ["/phone/opened/1/Reading.pdf"] }]);
});


test("views resolve the writer separately from the device and explicitly target agent undo", async () => {
	const { multiplayer } = seed;
	assert.equal(multiplayer.author({ by: "host" }), "host");
	assert.equal(multiplayer.author({ by: "addition:shares:visitor:one", via: "host" }), "Link visitor");
	assert.equal(multiplayer.author({ by: "phone" }, new Map([["phone", { name: "Phone" }]])), "Phone");
	assert.equal(multiplayer.author({ by: "agent:3", via: "phone" }, new Map([["phone", { name: "Phone" }]])), "Phone’s agent");
	assert.equal(multiplayer.author({ by: "addition:notes", via: "host" }), "Addition: notes");
	const calls = requests();
	const live = multiplayer.open({ spawn: () => ({ cancel() {} }) }, "board/sheet", () => {});
	const from = { generation: "one", rev: 4, token: "token" };
	const receipt = { by: "agent:3", id: "move", rev: 3, undone: false };
	void live.agentGestures(from);
	void live.undoAgent(from, "take", receipt);
	assert.equal(calls[0].method, "multiplayer.agentGestures");
	assert.deepEqual(calls[1].args.undo, { by: receipt.by, id: "move", rev: 3 });
});
