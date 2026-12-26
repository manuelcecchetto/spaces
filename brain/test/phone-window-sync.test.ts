// Exercise the seed’s real window subscriptions and device rows without opening a native window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const seed = (file: string) => readFileSync(new URL(`../../seed/${file}.js`, import.meta.url), "utf8");
const same = (v: any) => v;
function view(file: string, imports: Record<string, unknown>, named?: string) {
	const body = seed(file).replace(/^import .*;$/gm, "").replace("export default class", named ? "class" : "return class").replace(/^export const /gm, "const ").replace(/^export function /gm, "function ");
	return Function(...Object.keys(imports), named ? `${body}\nreturn ${named};` : body)(...Object.values(imports));
}
function windowEvents(remote: boolean) {
	const events = new Map<string, (v: unknown) => void>();
	const listen = (_: unknown, key: string, fn: (v: unknown) => void) => events.set(key, fn);
	const Window = view("main", { View: class {}, Phone: same, RowMenus: same, Sidebar: same, frame: {}, WINDOWS: false,
		away: () => remote, follow: listen, on: listen });
	const win = new Window();
	const swaps: unknown[] = [];
	win.spaces = [], win.trail = [];
	win.swap = (ids: string[], commit: string) => swaps.push([ids, commit]);
	win.watchApp({});
	return { swaps, app: (commit: string, ...swap: string[]) => events.get("app")!({ commit, swap, window: false }),
		mirror: (commit: string) => events.get("mirrored")?.({ commit }) };
}

test("a space opened before its files came is made again where it was, once they have", async () => {
	const Window = view("main", { View: class {}, Phone: same, RowMenus: same, Sidebar: same, frame: {}, WINDOWS: false, isShown: () => false });
	const win = new Window();
	const home = { n: 1, home: true }, failed = { n: 2, space: "one", failure: "missing" };
	Object.assign(win, { spaces: [{ id: "one", failure: "missing" }, { id: "two" }], trail: [home, failed], arrange() {} });
	win.load = async (ids: string[]) => { assert.deepEqual(ids, ["one", "two"]); win.spaces = ids.map((id) => ({ id })); };
	win.step = async ({ space }: { space: string }) => ({ n: 9, space, view: "made" });
	await win.recover({ notify() {} });
	assert.deepEqual(win.trail, [home, { n: 2, space: "one", view: "made" }]);
});

test("paired window waits for the matching copy, whichever notice arrives first", () => {
	const w = windowEvents(true);
	w.app("start");
	w.app("a", "one");
	w.mirror("start");
	assert.deepEqual(w.swaps, []);
	w.mirror("a");
	w.mirror("a");
	w.mirror("b");
	w.app("b", "two");
	w.app("b", "two");
	assert.deepEqual(w.swaps, [[["one"], "a"], [["two"], "b"]]);
});
test("a slower mirror can catch up two spaces in one copy", () => {
	const w = windowEvents(true);
	w.app("start");
	w.app("a", "one");
	w.app("b", "two");
	w.mirror("b");
	assert.deepEqual(w.swaps, [[["one", "two"], "b"]]);
});
test("an opening snapshot swaps only if that copy actually finishes after the window opens", () => {
	const loaded = windowEvents(true);
	loaded.app("already-open", "old");
	loaded.app("next", "new");
	loaded.mirror("next");
	assert.deepEqual(loaded.swaps, [[["new"], "next"]]);
	const copying = windowEvents(true);
	copying.app("arriving", "new");
	copying.mirror("arriving");
	assert.deepEqual(copying.swaps, [[["new"], "arriving"]]);
});
test("the brain’s own window skips its starting snapshot and swaps without a mirror", () => {
	const w = windowEvents(false);
	w.app("start", "one");
	w.app("b", "two");
	assert.deepEqual(w.swaps, [[["two"], "b"]]);
});

test("Devices offers a phone one explicit choice, keeping the other computer disconnected", () => {
	const current = { id: "a", kind: "there", paired: true, connected: false };
	const other = { ...current, id: "b" };
	const chosen: string[] = [];
	let choose: (() => void) | undefined;
	const labels: string[] = [];
	const row = { gap: () => row, child: () => row, when: (show: boolean, add: (r: unknown) => unknown) => show ? add(row) : row };
	const Devices = view("settings/phone", { View: class {}, computers: () => ({ showing: "a", list: [current, other], show: (id: string) => chosen.push(id) }),
		away: () => true, phone: () => ({}), host: {}, h_flex: () => row, space: {}, setting: same, settingsGroup: (_: string, rows: unknown[]) => rows,
		button: ({ label, onClick }: { label: string; onClick: () => void }) => {
			labels.push(label);
			if (label === "Use this computer") choose = onClick;
		} });
	const rows = () => new Devices().computers({});
	assert.equal(rows()[0].words, "Reconnecting…");
	assert.deepEqual(chosen, []);
	assert.equal(labels.filter(label => label === "Use this computer").length, 1);
	choose!();
	assert.deepEqual(chosen, ["b"]);
	assert.equal(rows()[1].words, "Not in use");
	current.connected = true;
	assert.equal(rows()[0].words, "In use on this phone");
	current.paired = false;
	assert.match(rows()[0].words, /Pair it again/);
});

test("a personal desktop manages pairings without offering to replace the home", () => {
	for (const personal of [true, undefined]) {
		const labels: string[] = [];
		const row = { gap: () => row, child: () => row, when: (show: boolean, add: (r: unknown) => unknown) => show ? add(row) : row };
		const paired = { id: "paired", kind: "there", paired: true, connected: false };
		const computers = () => ({ personal, showing: "here", list: [
			{ id: "here", kind: "here" }, paired,
		] });
		const Devices = view("settings/phone", { View: class {}, computers, away: () => false, phone: () => null,
			host: { spaces: computers }, h_flex: () => row, space: {}, setting: same, settingsGroup: (_: string, rows: unknown[]) => rows,
			button: ({ label }: { label: string }) => labels.push(label) });
		const rows = new Devices().computers({});
		assert.equal(rows.length, personal ? 2 : 1, "old hosts must not offer to paste a link that replaces the desktop");
		assert.match(rows[0].words, /Not reachable/);
		paired.connected = true;
		assert.match(new Devices().computers({})[0].words, /shared spaces are in your sidebar/);
		assert.ok(labels.includes("Forget"));
		assert.ok(!labels.includes("Show") && !labels.includes("Use this computer"));
	}
});

// Record text handed to the native builders, not screenshots or simulated socket traffic.
function phoneSheet(host = {}, shape = {}) {
	const labels: string[] = [];
	const ids: string[] = [];
	let up = true;
	const el: any = new Proxy({}, { get: (_, method) => (...args: any[]) => {
		if (method === "when" && args[0]) args[1](el);
		if (method === "child" && typeof args[0] === "string") labels.push(args[0]);
		if (method === "id") ids.push(args[0]);
		return el;
	} });
	const box = () => el;
	const Phone = view("phone", { linked: () => up, frame: {}, sheetFoot: () => ({}), dockFoot: () => ({}), host, shape, DOCK: { tall: 60, gap: 6, actionGap: 10 }, HANG: 0, icon: box, navLabel: box, navRow: box, pressed: box, Settings: class {}, app: {}, follow: box, kept: () => ({}), emit: box, on: box, phone: () => null, ROOM: 0, radius: {}, type: {}, space: { lg: 20 },
		tone: () => ({pane: "#ffffff"}), depth: box, motion: {}, paper: box, scrim: 0, SIDE: 1, MENU_BUTTON: {}, enter: box,
		div: box, h_flex: box, v_flex: box, solid: box, iconButton: box, afloat: box }, "Phone");
	const section = { name: "", icon: "" };
	const inSettings = view("settings", { View: class {}, app: section, model: section, agent: section, spacesSection: section,
		sharesSection: section, phoneSection: section, dataSection: section }, "inSettings");
	const Window = view("main", { View: class {}, Phone, RowMenus: same, Sidebar: same, frame: {}, WINDOWS: false, inSettings });
	const win = new (Phone(class {}))();
	Object.defineProperty(win, "navSpaces", Object.getOwnPropertyDescriptor(Window.prototype, "navSpaces")!);
	Object.assign(win, { docked: () => false, spaces: [], chats: [], asked: [], trail: [], sheetChat: () => "conversation",
		parking: box, pinned: box, wayBackTitle: () => null, side: box });
	return { win, labels, ids, draw(connected = true, keyboard = 0) {
		up = connected;
		labels.length = ids.length = 0;
		win.phone({ top: 0, left: 0, right: 0, keyboard }, {});
	} };
}

test("the mounted phone sheet stays in place and names its computer only while its link is down", () => {
	const { labels, draw } = phoneSheet({ spaces: () => ({ showing: "desk", list: [{ id: "other", name: "Other" }, { id: "desk", name: "Studio" }] }) });
	for (const connected of [true, false, true]) {
		draw(connected);
		// The bar of tabs adds its own labels; what matters is the sheet's title and the chosen computer only while down.
		assert.ok(labels.includes("conversation"));
		assert.equal(labels.includes("Studio is asleep or out of reach."), !connected);
	}
});

test("a phone keeps the words and attachments in either field when its computer is away", () => {
	const errors: string[] = [];
	const imports = { phone: () => ({}), linked: () => false, View: class {}, NOTCH: {}, LOCAL_MODEL: "local", photosComing: () => 0,
		emit: (name: string) => errors.push(name) };
	for (const file of ["composer", "notch"]) {
		const Field = view(file, imports);
		const field = new Field();
		const input = { value: () => "still writing", set_value: () => assert.fail("draft was cleared") };
		Object.assign(field, { draft: input, words: input, inForce: () => "provider", space: "note", coming: {}, files: ["note.txt"], linked: false });
		field.send({});
		assert.deepEqual(field.files, ["note.txt"]);
	}
	assert.deepEqual(errors, ["action-error", "action-error"]);
});

test("the native tabs leave the composer clear until the space chat closes", () => {
	const calls: (string | null)[] = [];
	const { win, draw } = phoneSheet({ barActions: () => true, tabBar(bar: { selected: string; hidden?: boolean } | null) {
		calls.push(bar?.hidden ? null : bar?.selected ?? null);
		return true;
	} }, { dock: "native" });
	Object.assign(win, { glassControls: true, spaceId: "notes", spaces: [{ id: "notes", name: "Notes", glyph: "book" }], placed: {}, along: () => undefined });
	draw();
	win.notchOpen = true;
	draw();
	assert.deepEqual(calls, ["space:notes", null]);
	draw(true, 320);
	draw(); // Keyboard dismissed, but the composer still owns the bottom edge.
	assert.deepEqual(calls, ["space:notes", null]);
	win.notchOpen = false;
	draw();
	assert.deepEqual(calls, ["space:notes", null, "space:notes"]);
});

test("Settings views stay addressable without taking phone tabs or hiding children", () => {
	const { win } = phoneSheet();
	win.spaces = ["explore", "shared", "notes"].map(id => ({ id, name: id }));
	win.placed = { notes: { within: "shared" } };
	assert.deepEqual(win.tabs().map((tab: { id: string }) => tab.id), ["chats", "space:notes", "more"]);
	assert.equal(win.topOf("notes"), "notes");
	assert.equal(win.spaces.length, 3);
});

test("glass actions are opt-in, leave the tabs alone and hide with their own surfaces", () => {
	const bars: any[] = [];
	let available = true;
	const { win, draw } = phoneSheet({
		barActions: () => available,
		tabBar(bar: unknown) { bars.push(bar); return true; },
	}, { dock: "native" });
	Object.assign(win, {
		spaceId: "notes", spaces: [{ id: "notes", name: "Notes", glyph: "book" }], placed: {},
		along: () => undefined, chats: [{ id: 1, busy: true, space: "notes" }],
	});
	draw();
	assert.equal(bars.at(-1), null);
	assert.equal(win.tabs().some((tab: any) => tab.id === "new"), false);
	win.glassControls = true;
	draw();
	const separate = bars.at(-1);
	assert.deepEqual(separate.items.map((tab: any) => tab.id), win.tabs().map((tab: any) => tab.id));
	assert.equal(separate.items[1].badge, "1");
	assert.equal(separate.action.id, "new");
	assert.equal(separate.leading.id, "navigation:up");
	assert.equal(separate.trailing.id, "navigation:ask");
	win.notchOpen = true;
	draw();
	assert.equal(bars.at(-1).hidden, true);
	assert.equal(bars.at(-1).trailing, undefined);
	assert.equal(bars.at(-1).leading.id, "navigation:up");
	win.notchOpen = false;
	win.wayBackTitle = () => "Parent";
	draw();
	assert.equal(bars.at(-1).leading.id, "navigation:back");
	win.previewOpen = true;
	draw();
	assert.equal(bars.at(-1), null);
	win.previewOpen = false;
	win.wayBackTitle = () => null;
	available = false;
	draw();
	assert.equal(bars.at(-1), null);
});

test("the notch owns the bottom edge before release and through dismissal", () => {
	const Notch = view("notch", { View: class {}, NOTCH: {} });
	const panel = new Notch();
	assert.equal(panel.panelVisible(false), false);
	panel.held = 0;
	assert.equal(panel.panelVisible(false), true);
	panel.held = undefined;
	assert.equal(panel.panelVisible(true), true);
	panel.leaving = true;
	assert.equal(panel.panelVisible(false), true);
	panel.leaving = false;
	assert.equal(panel.panelVisible(false), false);
});

test("drawn navigation keeps a single New chat action outside the destinations", () => {
	for (const dock of ["drawn", "native"]) {
		const { win, ids, draw } = phoneSheet({ barActions: () => true, tabBar: () => true }, { dock });
		win.glassControls = dock === "drawn";
		draw();
		assert.deepEqual(ids.filter(id => id.startsWith("dock-")), ["dock-chats", "dock-more", "dock-new-chat"]);
		draw(true, 320);
		assert.ok(!ids.includes("dock-new-chat"));
	}
});

test("a passed page fills its phone sheet and keeps parking after a sharing update", () => {
	const row = { side: "other", space: "map", name: "Map", fill: true };
	const Window = view("main", { View: class {}, Phone: same, RowMenus: same, Sidebar: same, frame: {}, WINDOWS: false,
		phone: () => ({}), shownList: () => [row], shownNames: () => ({}), shownId: () => "~other~map", ShownSpace: class {} });
	const win = new Window();
	win.spaces = [];
	win.spaces = win.shownEntries();
	assert.equal(win.spaces[0].fill, true);
	win.trail = [{ space: win.spaces[0].id, fill: true }];
	for (const fill of [false, true]) {
		row.fill = fill;
		win.shownEntries();
		assert.equal(win.trail[0].fill, fill);
	}
});
