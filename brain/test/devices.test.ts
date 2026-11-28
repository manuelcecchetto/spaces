// What a paired device may do and what the brain tells of devices: a notification aimed at one window, and the methods
// only this computer may call, marked where the brain handles them. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SPACES_HOME = mkdtempSync(join(tmpdir(), "devices-"));
const { notify } = await import("../src/updates.ts");
const { current } = await import("../src/topics.ts");

type Item = { n: number; subtitle: string; device?: string; except?: string[] };
const items = (topic: string) => ((current(topic).value as { items: Item[] }).items ?? []).map((one) => one.subtitle);

test("a notification is for every window unless it names one, or the ones it skips", () => {
	notify("", "everywhere", "");
	notify("", "phone only", "", undefined, undefined, { device: "phone-1" });
	notify("", "not the phone", "", undefined, undefined, { except: ["phone-1"] });
	notify("", "not here", "", undefined, undefined, { except: ["host"] });
	notify("", "here only", "", undefined, undefined, { device: "host" });
	assert.deepEqual(items("host/notify"), ["everywhere", "not the phone", "here only"], "this computer's window shows only its share, as before");
	assert.deepEqual(items("notifications/all"), ["everywhere", "phone only", "not the phone", "not here", "here only"]);
	const all = (current("notifications/all").value as { items: Item[] }).items;
	assert.equal(all.find((one) => one.subtitle === "phone only")?.device, "phone-1");
	assert.deepEqual(all.find((one) => one.subtitle === "not the phone")?.except, ["phone-1"]);
	assert.equal("device" in all[0] || "except" in all[0], false, "one for everyone carries no aim");
});

test("a notification aimed at every window reaches this computer too, and carries the aim a phone posts it by", () => {
	notify("", "every window", "", undefined, undefined, { device: "all" });
	notify("", "every window but this", "", undefined, undefined, { device: "all", except: ["host"] });
	const here = items("host/notify");
	assert.ok(here.includes("every window") && !here.includes("every window but this"));
	const all = (current("notifications/all").value as { items: Item[] }).items;
	assert.equal(all.find((one) => one.subtitle === "every window")?.device, "all", "a phone's kernel posts it by this (`aimed_at` in src/notify.rs)");
});

test("the methods only this computer may call are marked where the brain handles them, dev.input among them", () => {
	const brain = readFileSync(new URL("../src/brain.ts", import.meta.url), "utf8");
	const remote = readFileSync(new URL("../src/remote.ts", import.meta.url), "utf8");
	// A handle(...) call from its name to the next top-level handle: the mark must be inside it.
	const call = (source: string, method: string) => {
		const start = source.indexOf(`"${method}",`) >= 0 && !source.includes(`handle("${method}"`) ? source.indexOf(`"${method}",`) : source.indexOf(`handle("${method}"`);
		assert.ok(start >= 0, `${method} is handled`);
		const next = source.indexOf("\nhandle(", start + 1);
		const nextIndented = source.indexOf("\n\thandle(", start + 1);
		const end = Math.min(...[next, nextIndented, source.length].filter((one) => one > start));
		return source.slice(start, end);
	};
	for (const method of ["secrets.set", "secrets.remove", "app.reset", "dev.input", "providers.logout"])
		assert.match(call(brain, method), /HOST_ONLY/, `${method} must stay host-only`);
	for (const method of ["remote.pair", "remote.unpair"]) assert.match(call(remote, method), /hostOnly: true/, `${method} must stay host-only`);
	// The kernel plays input only when started for development: the switch stays.
	const kernel = readFileSync(new URL("../../src/kernel.rs", import.meta.url), "utf8");
	assert.match(kernel, /if dev_app\(\)\.is_some\(\) \|\| std::env::var_os\("SPACES_DEV_INPUT"\)\.is_some\(\) \{\s*dev::follow_input/);
});

test("pairing, the sealed link and the refusals stay in the brain's and the kernel's own code, never in the app's files", () => {
	// The app's files are what an agent edits by asking. These are the security boundary between devices.
	const seedBrain = join(new URL("../../seed/brain/", import.meta.url).pathname);
	const additions = readFileSync(new URL("../src/additions.ts", import.meta.url), "utf8");
	const remote = readFileSync(new URL("../src/remote.ts", import.meta.url), "utf8");
	assert.match(remote, /chacha20-poly1305/);
	assert.match(remote, /hkdfSync\("sha256"/);
	// An addition cannot take over a method of the brain's (pairing among them), nor drop a host-only mark of one.
	assert.match(additions, /if \(isHandled\(full\)\) throw new Error\(`the method \$\{full\} is the brain's own`\)/);
	assert.match(additions, /const full = `\$\{name\}\.\$\{part\}`/);
	for (const file of ["alerts.mjs", "finish.mjs", "moves.mjs", "project-notes.mjs"]) {
		const source = readFileSync(join(seedBrain, file), "utf8");
		assert.doesNotMatch(source, /remote\.(pair|unpair)|sessionKeys|onlyHere\s*=|fromDevice/, `${file} must not touch pairing or the refusals`);
	}
	// The window's half: the pairing link is read and asked about in Rust, not by a script.
	const pair = readFileSync(new URL("../../src/remote.rs", import.meta.url), "utf8");
	assert.match(pair, /from_link/);
});
