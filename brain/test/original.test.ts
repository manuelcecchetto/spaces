// Start with an older copy of the real app and commit changes on it just as an owner's agent does.
// The unmodified seed is the new release. No test writes to the seed, or needs another checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "original-"));
after(() => rmSync(home, { recursive: true, force: true }));
const host = join(home, "check");
writeFileSync(host, `#!/bin/sh
[ "$1" = check-views ] || exit 0
shift 2
for entry in "$@"; do
  echo "$entry" >> "$SPACES_HOME/checked"
  if [ "$entry" = "$FAIL_ENTRY" ]; then error='"does not draw"'; else error=null; fi
  printf '{"entry":"%s","error":%s}\\n' "$entry" "$error"
done
`, { mode: 0o755 });
process.env.SPACES_HOME = home;
process.env.SPACES_HOST_EXE = host;
const { ensureApp, behindOriginal, SEED, undo } = await import("../src/app.ts");
const app = join(home, "app");
const live = join(home, "live");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: app, encoding: "utf8" }).trim();
const read = (file: string, dir = app) => readFileSync(join(dir, file), "utf8");
const edit = (file: string, from: string, to: string) => {
	const text = read(file);
	assert.equal(text.split(from).length, 2, `one ${from} in ${file}`);
	writeFileSync(join(app, file), text.replace(from, () => to));
};

const extra = "spaces/notes/main.js";
const share = "        // A link anyone can open";
const pdf = "        // The PDF is kept";
function makeHome() {
	for (const path of [app, live, join(home, "checked")]) rmSync(path, { recursive: true, force: true });
	cpSync(SEED, app, { recursive: true });
	git("init", "-q");
	// The older version had a fixed sidebar limit, imported settings separately and lacked Share in the row.
	edit("main.js", 'Math.max(SIDE_LEAST, Math.min(SIDE_MOST, Number(', 'Math.max(180, Math.min(SIDE_MOST, Number(');
	edit("main.js", "noting, settings, updates", "noting, updates");
	edit("main.js", "import Home from", 'import { settings } from "./lib/brain.js";\nimport Home from');
	const menu = read("row-menus.js");
	edit("row-menus.js", menu.slice(menu.indexOf(share), menu.indexOf(pdf)), "");
	edit("theme.js", 'accent: "#5b8def"', 'accent: "#336699"');
	rmSync(join(app, "guide", "watch.md")); // new in the release
	git("add", "-A");
	git("commit", "-qm", "First version");

	edit("main.js", 'getItem("sideWidth")) || SIDE', 'getItem("sideWidth")) || SIDE + 24');
	edit("main.js", "noting, updates", "noting, providers, updates");
	edit("row-menus.js", pdf, '        menuItem({ id: `open-${entry.id}`, glyph: "folder", label: "Open", onClick: then(() => emit("open", entry.id)) }, cx),\n' + pdf);
	edit("theme.js", 'accent: "#336699"', 'accent: "#d07a39"');
	mkdirSync(join(app, "spaces/notes"));
	writeFileSync(join(app, extra), 'import { View, div } from "gpui-kit";\nexport const name = "Notes";\nexport const icon = "book";\nexport default class Notes extends View { render() { return div(); } }\n');
	git("add", "-A");
	git("commit", "-qm", "Widen the sidebar, add Open and Notes and change the accent");
	cpSync(app, live, { recursive: true, filter: (path) => path !== join(app, ".git") });
	return git("rev-parse", "HEAD");
}

test("one start keeps the owner's edits AND the release when both touched the same three files", async () => {
	const before = makeHome();
	await ensureApp();
	assert.equal(behindOriginal(), undefined);
	assert.equal(git("rev-parse", "HEAD^1"), before);
	assert.equal(git("rev-parse", "HEAD^2"), git("rev-parse", "original"));
	assert.equal(git("status", "--porcelain"), "");
	assert.equal(existsSync(join(app, ".git/MERGE_HEAD")), false);
	for (const dir of [app, live]) {
		assert.match(read("main.js", dir), /Math.max\(SIDE_LEAST, .*getItem\("sideWidth"\)\) \|\| SIDE \+ 24/);
		assert.match(read("main.js", dir), /noting, (providers, settings|settings, providers), updates/);
		assert.equal(read("row-menus.js", dir).split('label: "Open"').length, 2);
		assert.equal(read("row-menus.js", dir).split('label: "Share…"').length, 2);
		assert.match(read("theme.js", dir), /accent: "#d07a39"/);
		assert.equal(read(extra, dir).trim(), git("show", `${before}:${extra}`));
		assert.equal(read("guide/watch.md", dir), read("guide/watch.md", SEED));
	}
	assert.ok(read("checked", home).split("\n").includes(extra), "also checked the owner's independent view");
	const updated = git("rev-parse", "HEAD");
	await ensureApp();
	assert.equal(git("rev-parse", "HEAD"), updated, "a restart does not repeat the merge");
	await assert.rejects(undo(), /Spaces' own update/);
});

test("a broken view, a draft or an untracked collision leaves the old app and its working tree in place", async () => {
	const before = makeHome();
	const unchanged = () => {
		assert.equal(git("rev-parse", "HEAD"), before);
		assert.equal(existsSync(join(app, ".git/MERGE_HEAD")), false);
		assert.equal(read("main.js"), read("main.js", live));
		assert.equal(read("main.js").trim(), git("show", `${before}:main.js`));
		assert.equal(existsSync(join(live, "guide/watch.md")), false);
	};
	process.env.FAIL_ENTRY = extra;
	try {
		await ensureApp();
		assert.match(behindOriginal() ?? "", /does not draw/);
		unchanged();
		assert.equal(git("status", "--porcelain"), "");
	} finally {
		delete process.env.FAIL_ENTRY;
	}
	const saved = read(extra);
	writeFileSync(join(app, extra), "a draft");
	await ensureApp();
	assert.match(behindOriginal() ?? "", /unpublished edits/);
	assert.equal(read(extra), "a draft");
	unchanged();
	writeFileSync(join(app, extra), saved);
	writeFileSync(join(app, "guide/watch.md"), "not committed");
	await ensureApp();
	assert.ok(behindOriginal());
	assert.equal(read("guide/watch.md"), "not committed");
	unchanged();
	rmSync(join(app, "guide/watch.md"));
	await ensureApp();
	assert.equal(behindOriginal(), undefined, "the next start can safely retry");
	assert.equal(read("guide/watch.md", live), read("guide/watch.md", SEED));
});

test("an incompatible change does not install even the files that could be combined", async () => {
	makeHome();
	edit("main.js", "Math.max(180, Math.min(SIDE_MOST, Number(", "Math.max(150, Math.min(SIDE_MOST, Number(");
	git("commit", "-qam", "Change the same limit");
	const before = git("rev-parse", "HEAD");
	const oldMenu = read("row-menus.js", live);
	await ensureApp();
	assert.match(behindOriginal() ?? "", /incompatible edits to main.js/);
	assert.equal(git("rev-parse", "HEAD"), before);
	assert.equal(git("status", "--porcelain"), "");
	assert.equal(read("row-menus.js"), oldMenu);
	assert.equal(read("row-menus.js", live), oldMenu);
	assert.equal(existsSync(join(home, "checked")), false);
});

test("restart after commit but before live promotion recovers HEAD without publishing drafts", async () => {
	for (const path of [app, live]) rmSync(path, { recursive: true, force: true });
	await ensureApp();
	const next = read("theme.js") + "\n// checked\n";
	writeFileSync(join(app, "theme.js"), next);
	git("commit", "-am", "checked");
	writeFileSync(join(app, "theme.js"), next + "// draft");
	assert.notEqual(read("theme.js", live), next);
	await ensureApp();
	assert.equal(read("theme.js", live), next);
	assert.equal(read("theme.js"), next + "// draft");
});
