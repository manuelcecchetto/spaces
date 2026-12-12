// Exercise the seed’s real window subscriptions and device rows without opening a native window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const seed = (file: string) => readFileSync(new URL(`../../seed/${file}.js`, import.meta.url), "utf8");
const same = (v: any) => v;
function view(file: string, imports: Record<string, unknown>, named?: string) {
	const body = seed(file).replace(/^import .*;$/gm, "").replace("export default class", "return class").replace(/^export const /gm, "const ");
	return Function(...Object.keys(imports), named ? `${body}\nreturn ${named};` : body)(...Object.values(imports));
}
function windowEvents(remote: boolean) {
	const events = new Map<string, (v: unknown) => void>();
	const listen = (_: unknown, key: string, fn: (v: unknown) => void) => events.set(key, fn);
	const Window = view("main", { View: class {}, Phone: same, RowMenus: same, Sidebar: same, frame: {}, WINDOWS: false,
		away: () => remote, follow: listen, on: listen });
	const win = new Window();
	const swaps: unknown[] = [];
	win.swap = (ids: string[], commit: string) => swaps.push([ids, commit]);
	win.watchApp({});
	return { swaps, app: (commit: string, ...swap: string[]) => events.get("app")!({ commit, swap, window: false }),
		mirror: (commit: string) => events.get("mirrored")?.({ commit }) };
}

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

test("Devices shows the current computer’s connection, without disabling the other computers", () => {
	const current = { id: "a", kind: "there", paired: true, connected: false };
	const other = { ...current, id: "b", connected: true };
	const labels: string[] = [];
	const row = { gap: () => row, child: () => row, when: (show: boolean, add: (r: unknown) => unknown) => show ? add(row) : row };
	const Devices = view("settings/phone", { View: class {}, computers: () => ({ showing: "a", list: [current, other] }),
		away: () => true, phone: () => ({}), host: {}, h_flex: () => row, space: {}, setting: same, settingsGroup: (_: string, rows: unknown[]) => rows,
		button: ({ label }: { label: string }) => labels.push(label) });
	const rows = () => new Devices().computers({});
	assert.equal(rows()[0].words, "Reconnecting…");
	assert.ok(labels.includes("Show"));
	current.connected = true;
	assert.match(rows()[0].words, /Shown in this window now/);
	current.paired = false;
	assert.match(rows()[0].words, /Pair it again/);
});

test("a personal desktop manages pairings without offering to replace the home", () => {
	for (const personal of [true, undefined]) {
		const labels: string[] = [];
		const row = { gap: () => row, child: () => row, when: (show: boolean, add: (r: unknown) => unknown) => show ? add(row) : row };
		const computers = () => ({ personal, showing: "here", list: [
			{ id: "here", kind: "here" }, { id: "paired", kind: "there", paired: true, connected: false },
		] });
		const Devices = view("settings/phone", { View: class {}, computers, away: () => false, phone: () => null,
			host: { spaces: computers }, h_flex: () => row, space: {}, setting: same, settingsGroup: (_: string, rows: unknown[]) => rows,
			button: ({ label }: { label: string }) => labels.push(label) });
		const rows = new Devices().computers({});
		assert.equal(rows.length, personal ? 2 : 1, "old hosts must not offer to paste a link that replaces the desktop");
		assert.ok(labels.includes("Forget"));
		assert.ok(!labels.includes("Show"));
	}
});

// Record text handed to the native builders, not screenshots or simulated socket traffic.
test("the mounted phone sheet stays in place and says Reconnecting only while its link is down", () => {
	const labels: string[] = [];
	let up = true;
	const el: any = new Proxy({}, { get: (_, method) => (...args: any[]) => {
		if (method === "when" && args[0]) args[1](el);
		if (method === "child" && typeof args[0] === "string") labels.push(args[0]);
		return el;
	} });
	const box = () => el;
	const Phone = view("phone", { linked: () => up, frame: {}, sheetFoot: () => ({}), dockFoot: () => ({}), host: {}, shape: {}, DOCK: { height: 56, gap: 8, button: 48 }, HANG: 0, icon: box, navLabel: box, navRow: box, pressed: box, Settings: class {}, app: {}, follow: box, kept: () => ({}), emit: box, on: box, phone: () => null, ROOM: 0, radius: {}, type: {}, space: { lg: 20 },
		tone: box, depth: box, motion: {}, paper: box, scrim: 0, SIDE: 1, MENU_BUTTON: {}, enter: box,
		div: box, h_flex: box, v_flex: box, solid: box, iconButton: box, afloat: box }, "Phone");
	const win = new (Phone(class {}))();
	Object.assign(win, { docked: () => false, spaces: [], chats: [], asked: [], trail: [], sheetChat: () => "conversation",
		parking: box, pinned: box, wayBackTitle: () => null, side: box });
	for (const connected of [true, false, true]) {
		up = connected;
		labels.length = 0;
		win.phone({ top: 0, left: 0, right: 0, keyboard: 0 }, {});
		// The bar of tabs adds its own labels; what matters is the sheet's title and Reconnecting only while down.
		assert.ok(labels.includes("conversation"));
		assert.equal(labels.includes("Reconnecting…"), !connected);
	}
});
