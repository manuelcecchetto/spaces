// The same tree at both ends: published SPACE.md → a device's list → the viewer's local moves.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "sidebar-"));
process.env.SPACES_HOME = home;
function space(id: string, fields: string) {
	const dir = join(home, "live", "spaces", id);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "main.js"), `export const name = "${id}";\n`);
	writeFileSync(join(dir, "SPACE.md"), `---\n${fields}\n---\n`);
}
space("studio", "folder: ~/work");
space("tools", "folder: ~/work/tools");
writeFileSync(join(home, "remote.json"), JSON.stringify({ devices: [{ id: "viewer" }, { id: "other" }] }));
writeFileSync(join(home, "shown.json"), "{}");
const { fromDevice } = await import("../src/device.ts");
const { invoke, as } = await import("../src/rpc.ts");
const { startShown } = await import("../src/shown.ts");
const { current } = await import("../src/topics.ts");
startShown();

test("current and new children follow only visible ancestors, including folder containment", async () => {
	const device = "viewer";
	const list = () => current("shown/viewer").value as { space: string; within?: string }[];
	const refresh = () => invoke("spaces.shareAll", { device, all: true });
	await refresh();
	assert.equal(list().find((r) => r.space === "tools")?.within, "studio");
	space("build", "within: tools");
	await refresh();
	assert.equal(list().find((r) => r.space === "build")?.within, "tools");
	await invoke("spaces.hideFrom", { device, space: "tools" });
	assert.deepEqual(list().find((r) => r.space === "build"), { space: "build", name: "build", icon: null, within: "studio" });
	assert.doesNotMatch(JSON.stringify(list()), /tools|folder|work/);
	await invoke("spaces.showOn", { device: "other", space: "build" });
	assert.deepEqual(current("shown/other").value, [{ space: "build", name: "build", icon: null }]);
	await invoke("spaces.showOn", { device, space: "tools" });
	assert.equal(list().find((r) => r.space === "build")?.within, "tools");
	space("build", "within: studio");
	await refresh();
	assert.equal(list().find((r) => r.space === "build")?.within, "studio");
});

test("source suggestions change only one device's placement, never its access", async () => {
	space("build", "within: studio");
	const device = "viewer";
	const set = (space: string, within: string | null) => invoke("spaces.placeOn", { device, space, within });
	const parent = () => (current("shown/viewer").value as { space: string; within?: string }[]).find((row) => row.space === "build")?.within;
	await invoke("spaces.shareAll", { device, all: true });
	await invoke("spaces.showOn", { device: "other", space: "build" });
	await set("build", "tools");
	assert.equal(parent(), "tools");
	assert.deepEqual(current("shown/other").value, [{ space: "build", name: "build", icon: null }]);
	await assert.rejects(invoke("spaces.placeOn", { device: "other", space: "build", within: "tools" }), /shared/);
	await assert.rejects(set("studio", "build"), /branch/);
	await assert.rejects(fromDevice(device, () => as(device, () => set("build", null))));
	await invoke("spaces.hideFrom", { device, space: "tools" });
	assert.equal(parent(), "studio");
	await invoke("spaces.showOn", { device, space: "tools" });
	assert.equal(parent(), "tools");
	await set("build", null);
	assert.equal(parent(), undefined);
	await invoke("spaces.placeOn", { device, space: "build", reset: true });
	assert.equal(parent(), "studio");
});

// Link the actual module: stripping imports for the layout tests below would
// miss a named import that prevents an older iPhone from starting altogether.
test("shown spaces are optional on clients without the desktop constructors", async () => {
	const source = readFileSync(new URL("../../seed/shown.js", import.meta.url), "utf8");
	const url = (js: string) => "data:text/javascript;base64," + Buffer.from(js).toString("base64");
	for (const present of [[], ["SpaceFrom"], ["SpaceFromState"], ["SpaceFrom", "SpaceFromState"]]) {
		const modules: Record<string, string> = {
			"gpui-kit": "export class View {} export const div = null;",
			"gpui-base": "export const v_flex = null;",
			"gpui-component": present.map(name => `export function ${name}() { return 'ready'; }`).join("\n"),
			host: "export const shown = () => [{ space: 'chart', fill: true }];",
			"./lib/brain.js": "export const local = null;",
			"./lib/bus.js": "export const on = () => {};",
			"./theme.js": "export const space = null, tone = null, type = null;",
		};
		const script = source.replace(/from "([^"]+)";/g, (_, key: string) => `from "${url(modules[key])}";`);
		const { shownList, ShownSpace } = await import(url(script));
		assert.deepEqual(shownList(), present.length === 2 ? [{ space: "chart", fill: true }] : []);
		const view = new ShownSpace();
		view.init({ side: "source", space: "chart" });
		assert.equal(view.state, present.length === 2 ? "ready" : undefined);
	}
});

function viewer() {
	const script = readFileSync(new URL("../../seed/shown.js", import.meta.url), "utf8")
		.replace(/^import .*;$/gm, "").replace(/^export /gm, "");
	const store = new Map<string, unknown>();
	return Function("View", "local", script + "\nreturn { shownPlacement, placeShown, bindShownPlaces };")(class {}, store);
}
const row = (space: string, sharedParent?: string, side = "one") => ({ remote: true, id: `~${side}~${space}`, side, sharedParent });
const root = row("studio"), middle = row("tools", "studio"), child = row("build", "tools");
const rows = [{ id: "local" }, { id: "tools" }, row("tools", undefined, "two"), child, middle, root];

test("individual moves, explicit root and computer groups survive arrivals and temporary absences", () => {
	const { shownPlacement, placeShown } = viewer();
	const tree = () => shownPlacement(rows);
	placeShown("side:one", "local");
	assert.deepEqual(tree(), {
		[root.id]: { within: "local" }, [middle.id]: { within: root.id }, [child.id]: { within: middle.id },
	});
	assert.equal(shownPlacement(rows.filter((item) => item !== middle))[child.id].within, "local");
	placeShown(middle.id, "");
	assert.equal(tree()[middle.id], undefined);
	assert.equal(tree()[child.id].within, middle.id);
	placeShown(child.id, "tools");
	assert.equal(shownPlacement(rows.filter((item) => item.id !== "tools"))[child.id].within, middle.id);
	assert.equal(tree()[child.id].within, "tools");
	placeShown(child.id, null);
	assert.equal(tree()[child.id].within, middle.id);
});

test("inverted hierarchy cannot bury a branch, and reusing a slot cannot transfer saved moves", () => {
	const { shownPlacement, placeShown, bindShownPlaces } = viewer();
	placeShown(root.id, middle.id);
	bindShownPlaces([{ side: "one", source: "first" }]);
	assert.deepEqual(shownPlacement(rows), { [root.id]: { within: middle.id }, [child.id]: { within: middle.id } });
	placeShown("side:one", "local");
	placeShown("~two~tools", child.id);
	bindShownPlaces([{ side: "one", source: "replacement" }]);
	assert.deepEqual(shownPlacement(rows), { [middle.id]: { within: root.id }, [child.id]: { within: middle.id } });
});
