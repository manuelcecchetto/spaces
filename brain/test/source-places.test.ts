// Native handlers with synthetic controls and a private in-memory clipboard. No brain or network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PIN_KEY, humanRead, pinRecord, pinsOf, sharedPage, validName } from "../../seed/lib/source-pins.js";

const source = { kind: "brain", anchor: "first", name: "Archive", model: true };
const only = { ...source, kind: "space" };
const card = { kind: "space", id: "opaque/7", title: "Archive" };

test("pin records never cache credentials, content or model grants; names and destinations are independent", () => {
	const pin = pinRecord("p", { ...source, invite: "secret", text: "private", item: card.id }, "  Logs ", "desk");
	assert.deepEqual(pin, { id: "p", anchor: "first", name: "Logs", within: "desk", item: card.id, kind: "brain" });
	assert.deepEqual(pinsOf([pin, null, {}, { ...pin, kind: "unknown" }]), [pin]);
	assert.deepEqual(pinsOf({}), []);
	assert.ok(!validName("a\nb") && !validName(" ") && !validName("a".repeat(61)) && validName("a".repeat(60)));
});

test("fresh whole catalogue; a single original resolves the opaque id and a specific pin goes straight to read", async () => {
	const calls: unknown[] = [];
	let items = [card];
	const rpc = async (command: any) => {
		calls.push(command);
		if (command.op === "browse") return { items };
		return { item: card, blocks: [{ title: "Record", text: "plain" }] };
	};
	assert.equal((await humanRead(rpc, source, null)).items.length, 1);
	items = [...items, { ...card, id: "added" }];
	assert.equal((await humanRead(rpc, source, null)).items.length, 2);
	await assert.rejects(humanRead(rpc, only, null), /unavailable/);
	items = [card];
	calls.length = 0;
	assert.equal((await humanRead(rpc, only, null)).blocks[0].text, "plain");
	await humanRead(rpc, { ...source, item: card.id }, null);
	const read = { op: "read", anchor: "first", id: card.id };
	assert.deepEqual(calls, [{ op: "browse", anchor: "first" }, read, read]);
	await assert.rejects(humanRead(rpc, source, "other"), /changed/);
	await assert.rejects(
		humanRead(() => Promise.reject(Error("offline")), source, null),
		/offline/,
	);
});

test("shared pins follow an exact room, anchor and page, not cached content after disconnection or rejoin", () => {
	const ref = pinRecord("s", { kind: "shared", room: "a", anchor: "b", space: "c" }, "Log", "");
	const page = { id: "c", document: { title: "Report" } };
	const link = { id: "a", anchor: "b", room: { spaces: [page] } };
	assert.equal(sharedPage([link], ref)?.page, page);
	for (const missing of [{ id: "x" }, { anchor: "new" }, { room: null }, { paused: true }, { error: "offline" }])
		assert.equal(sharedPage([{ ...link, ...missing }], ref), null);
});

// Exercise the real methods, as in phone-window-sync.test.ts, without loading any native modules.
function view(file: string, imports: Record<string, unknown>, named?: string) {
	const seed = readFileSync(new URL(`../../seed/${file}.js`, import.meta.url), "utf8");
	const body = seed
		.replace(/^import .*;$/gm, "")
		.replace("export default class", "return class")
		.replace(/export (const|function) /g, "$1 ");
	return Function("View", ...Object.keys(imports), named ? `${body}\nreturn ${named};` : body)(class {}, ...Object.values(imports));
}
function harness(paired = false) {
	const ops: any[] = [],
		changes: unknown[] = [],
		tasks: Promise<void>[] = [];
	const sources = async (c: any) => {
		ops.push(c);
		if (c.op === "inspect") return { kind: "brain", host: "127.0.0.1", port: 1, model: true };
		if (c.op === "connect") return source;
		if (c.op === "offer") return "private";
		if (c.op === "list") return [source];
		if (c.op === "manage") return { grants: [], spaces: [], host: "" };
		throw Error("Unexpected request");
	};
	const field = () => ({ value: () => "", set_value() {}, on() {} });
	const data = { follow() {}, add: (...args: unknown[]) => changes.push(args), edit: (...args: unknown[]) => changes.push(args) };
	const inputs = {
		linked: () => true,
		away: () => paired,
		data,
		sources,
		PIN_KEY,
		pinsOf,
		pinRecord,
		validName,
		randomUUID: () => "new",
		on() {},
		follow() {},
		pickerState: () => ({}),
		InputState: { new: field },
	};
	let copied = "";
	const cx = {
		timer: { every() {} },
		notify() {},
		spawn(fn: (c: unknown) => Promise<void>) {
			tasks.push(fn(cx));
		},
		write_to_clipboard(v: string) {
			copied = v;
		},
	};
	const Manager = view("sources", inputs);
	const manager = new Manager();
	manager.init({}, cx);
	const settle = async () => {
		while (tasks.length) await tasks.shift();
	};
	return { manager, cx, settle, changes, ops, copied: () => copied };
}

test("inspection is not acceptance, and connecting is not placement; edits and removal never send a source command", async () => {
	const { manager, cx, settle, changes, ops } = harness();
	await settle();
	manager.run({ op: "inspect", invite: "opaque" }, cx);
	await settle();
	assert.equal(manager.mode, "connect");
	assert.equal(manager.model, false);
	assert.deepEqual(
		ops.map((o) => o.op),
		["list", "manage", "inspect"],
	);
	manager.run({ op: "connect", invite: manager.invite, model: false, name: "Archive" }, cx);
	await settle();
	assert.equal(manager.invite, null);
	assert.equal(manager.mode, "place");
	assert.deepEqual(changes, []);
	manager.run({ op: "save", name: "Notes", within: "desk" }, cx);
	await settle();
	manager.place({ ...source, id: "new" }, cx);
	manager.run({ op: "save", name: "Index", within: "" }, cx);
	await settle();
	manager.run({ op: "unpin", id: "new" }, cx);
	await settle();
	assert.deepEqual(changes, [
		[PIN_KEY, pinRecord("new", source, "Notes", "desk")],
		[PIN_KEY, { id: "new", set: { name: "Index", within: null } }],
		[PIN_KEY, { id: "new", remove: true }],
	]);
	assert.deepEqual(
		ops.filter((o) => !["list", "manage"].includes(o.op)).map((o) => o.op),
		["inspect", "connect"],
	);
});

test("review does not start hosting; the returned invitation goes only to the clipboard", async () => {
	const { manager, cx, settle, ops, copied, changes } = harness();
	await settle();
	const command = { op: "offer", host: "127.0.0.1", kind: "space", space: "logs", label: "Host", model: false };
	manager.confirm(command, "Review", "", "Confirm", cx);
	assert.ok(!ops.includes(command));
	manager.run(manager.review.command, cx);
	await settle();
	assert.equal(ops.filter((c) => c === command).length, 1);
	assert.equal(copied(), "private");
	assert.deepEqual(changes, []);
	assert.ok(!manager.notice.includes(copied()));
});

test("paired mode never requests management or writes, even through stale handlers", async () => {
	const { manager, cx, settle, ops, changes } = harness(true);
	for (const op of ["inspect", "offer", "connect", "forget", "revoke", "save", "unpin"]) manager.run({ op }, cx);
	await settle();
	assert.deepEqual(ops, [{ op: "list" }]);
	assert.deepEqual(changes, []);
});

test("a reader clears on failure and discards a late success after disconnect", async () => {
	let resolve!: (value: unknown) => void;
	let task!: Promise<void>;
	const cx = {
		notify() {},
		spawn(fn: (v: unknown) => Promise<void>) {
			task = fn(cx);
		},
	};
	const Reader = view("source-reader", {
		linked: () => true,
		sources: () => {},
		humanRead: () =>
			new Promise((r) => {
				resolve = r;
			}),
	});
	const reader = new Reader();
	Object.assign(reader, { ref: source, request: 0, result: { items: [card] } });
	reader.refresh(cx, true);
	reader.clear();
	resolve({ items: [card] });
	await task;
	assert.equal(reader.result, null);
	reader.result = { items: [card] };
	reader.refresh(cx, true);
	resolve(Promise.reject(Error("revoked")));
	await task;
	assert.equal(reader.result, null);
	assert.equal(reader.pending, false);
});

test("sidebar pins are independent rows; inline pins mount the real reader and leave the parent's identity alone", () => {
	const same = (v: any) => v;
	const Sidebar = view("sidebar", { frame: {}, ROW: 32, navRow: same, sourceIcon: same }, "Sidebar");
	const Reader = class {};
	const Window = view("main", { frame: {}, WINDOWS: false, Phone: same, RowMenus: same, Sidebar, SourceReader: Reader });
	const win = new Window();
	const side = pinRecord("side", source, "Logs", "");
	const inline = pinRecord("inside", only, "Journal", "desk");
	Object.assign(win, { sourcePins: [side, inline], trail: [{ space: "desk" }] });
	const rows = win.sourceRows({});
	assert.equal(rows.length, 1);
	assert.equal(rows[0].draw().label, "Logs");
	let released = false;
	win.toggleInset(inline, {
		notify() {},
		new(reader: unknown, props: unknown) {
			assert.equal(reader, Reader);
			assert.deepEqual(props, { ref: inline });
			return {
				release() {
					released = true;
				},
			};
		},
	});
	assert.ok(win.inset.view);
	assert.equal(win.spaceId, "desk");
	win.checkInset();
	assert.equal(released, false);
	win.trail.push({ space: "desk", page: "detail" });
	win.checkInset();
	assert.equal(released, true);
	assert.equal(win.inset, undefined);
});
