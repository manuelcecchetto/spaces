// What stays the kernel's, so one bad publish always has a way back, and what a link from outside may do by default.
// Recovery (Undo and Reset from the screen the kernel draws when the app does not start, and the same from the menu
// bar), the swap of a published copy with its ten-second fallback, the stopped screen and the phone's wait are Rust in
// `src/kernel.rs`, not scripts: a script that could replace them could leave a broken app with no undo. This test
// fails if any of them moves out, or if a host module starts offering scripts a way to them.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

test("recovery, the publish swap and the waiting screens stay in the kernel", () => {
	const kernel = read("src/kernel.rs");
	for (const needed of [
		"fn recover(&mut self, method: &'static str",
		'this.recover("app.undo", window, cx)',
		'this.recover("app.reset", window, cx)',
		"fn way_back(&self, problem: &SharedString",
		"fn stopped_screen(&self",
		"fn take_over(&mut self, n: u64",
		// A copy that never says it is ready is shown anyway, after ten seconds.
		"timer(std::time::Duration::from_secs(10)).await;\n                    let _ = cx.update(|window, cx| this.update(cx, |this, cx| this.take_over(n, window, cx)));",
		// The ways back answer the keyboard and the menu whatever the script did.
		"cx.on_action(move |_: &UndoLastChange, cx|",
		"cx.on_action(move |_: &ResetApp, cx|",
		'KeyBinding::new(key!("alt-z"), UndoLastChange, None)',
		'MenuItem::action("Undo Last Change to the App", UndoLastChange)',
		'MenuItem::action("Reset to the Original App", ResetApp)',
	])
		assert.ok(kernel.includes(needed), `the kernel lost: ${needed}`);
	// The fixed menus are laid first, the app's own after them: an added menu never replaces Undo or Reset.
	assert.match(kernel, /let mut all = fixed_menus\(\);[\s\S]*all\.extend\(added\);/);
	assert.ok(read("vendor/gpui-shell/src/keep.rs").includes("pub fn hand_over"), "keep.rs hands what was in sight to the new copy");

	// No host module gives a script the way back, the swap or the waiting screen.
	for (const file of ["src/theme.rs", "src/native.rs", "src/bus.rs", "src/module.rs"]) {
		const source = read(file);
		for (const closed of ["recover(", "take_over(", "way_back(", "stopped_screen(", "fn mount(", "UndoLastChange", "ResetApp"])
			assert.ok(!source.includes(closed), `${file} reaches ${closed}`);
	}
});

test("a link from outside opens a named space by default, and nothing else", async () => {
	const { route } = await import("../../seed/lib/links.js");
	const spaces = ["diet", "groceries"];
	assert.deepEqual(route("spaces://space/diet", spaces), { open: "diet" });
	assert.deepEqual(route("SPACES://space/Diet/?from=raycast", spaces), { open: "diet" });
	for (const nothing of ["spaces://space/missing", "spaces://add?item=milk", "spaces://space/../diet", "spaces://space/diet/page", "https://space/diet", "", undefined])
		assert.equal(route(nothing as string, spaces), null, String(nothing));
});
