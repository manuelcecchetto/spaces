// The phone's capabilities as the app's files hold them: a space's web page steps aside for exactly what covers it
// on a phone (the drawer and the open Ask panel say so on the bus), a phone opens a file instead of refusing, and the
// iPhone's Info.plist allows what `src/phone.rs` asks for while the app stays portrait unless a script says otherwise.
// The native side (QuickLook, the share sheet, haptics, location, orientations) has no test that runs here: it was
// tried in the simulator. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("a page steps aside for every message that says something covers it, and those are sent", () => {
	const page = read("seed/lib/page.js");
	const covers = /export const COVERS = (\[[^\]]*\])/.exec(page)?.[1];
	assert.ok(covers, "page.js names what covers it");
	const names = JSON.parse(covers) as string[];
	assert.deepEqual(names.sort(), ["drawer-shown", "notch-shown"]);
	const senders = read("seed/main.js") + read("seed/phone.js") + read("seed/notch.js");
	for (const name of names) assert.match(senders, new RegExp(`emit\\("${name}"`), `${name} is emitted`);
	assert.doesNotMatch(page, /shows on your Mac|open only on the Mac/, "a phone shows the page itself now");
});

test("a phone opens a file of the Mac, as another computer does, and can share one", () => {
	const bus = read("seed/lib/bus.js");
	assert.doesNotMatch(bus, /A phone cannot open files yet/);
	assert.match(bus, /export async function shareHere\(/);
});

test("the iPhone's Info.plist allows rotating, location while in use, the Files folder and the local page server", () => {
	const plist = read("ios/Info.plist");
	// Without it, Save Image and Save Video of the share sheet need the whole library, and do nothing once that was refused.
	assert.match(plist, /<key>NSPhotoLibraryAddUsageDescription<\/key>\s*<string>[^<]+/);
	assert.match(plist, /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+/);
	for (const key of ["UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight", "NSLocationWhenInUseUsageDescription", "UIFileSharingEnabled", "NSAllowsLocalNetworking"])
		assert.ok(plist.includes(key), `${key} is declared`);
	assert.ok(!plist.includes("NSLocationAlwaysAndWhenInUseUsageDescription"), "no location in the background");
	// What the app turns to is the window's controller's: portrait, as before, until a script asks.
	const ios = read("vendor/gpui-ios/src/ios/window.rs");
	assert.match(ios, /static ORIENTATIONS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new\(1 << 1\);/);
});
