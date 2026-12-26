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
const { ensureApp, behindOriginal, publish, SEED, undo } = await import("../src/app.ts");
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

test("a newer version whose files equal an earlier one's is taken in, and an older build is not", async () => {
	const was = process.env.SPACES_VERSION;
	try {
		process.env.SPACES_VERSION = "9.0.1";
		for (const path of [app, live]) rmSync(path, { recursive: true, force: true });
		await ensureApp();
		const shipped = git("rev-parse", "original^{tree}");
		// 9.0.2 changed the theme, and the app took it in.
		writeFileSync(join(app, "theme.js"), read("theme.js") + "\n// nine two\n");
		git("add", "-A");
		git("commit", "-qm", "The original app, as it ships now", "-m", "Spaces-Version: 9.0.2");
		git("update-ref", "refs/heads/original", git("commit-tree", git("rev-parse", "HEAD^{tree}"), "-p", "original", "-m", "The original app, as it ships now", "-m", "Spaces-Version: 9.0.2"));
		git("merge", "-q", "-s", "ours", "original", "-m", "taken in");
		const tip = git("rev-parse", "original");

		process.env.SPACES_VERSION = "9.0.1";
		await ensureApp();
		assert.equal(git("rev-parse", "original"), tip, "an older build opened again");
		assert.match(read("theme.js"), /nine two/);

		process.env.SPACES_VERSION = "9.0.3";
		await ensureApp();
		assert.equal(git("rev-parse", "original^{tree}"), shipped);
		assert.equal(git("log", "-1", "--format=%(trailers:key=Spaces-Version,valueonly)", "original"), "9.0.3");
		assert.doesNotMatch(read("theme.js"), /nine two/, "9.0.3 put the theme back");

		// A version this home skipped, opened after a newer one: its files are in no earlier original.
		const newest = git("rev-parse", "original");
		git("update-ref", "refs/heads/original", git("commit-tree", git("rev-parse", `${tip}^{tree}`), "-m", "The original app, as it ships now", "-m", "Spaces-Version: 9.0.4"));
		const skipped = git("rev-parse", "original");
		await ensureApp();
		assert.equal(git("rev-parse", "original"), skipped, "9.0.3 after 9.0.4");
		git("update-ref", "refs/heads/original", newest);

		// The same over an original recorded before versions were.
		git("update-ref", "refs/heads/original", git("commit-tree", git("rev-parse", `${tip}^{tree}`), "-p", "original", "-m", "The original app, as it ships now"));
		await ensureApp();
		assert.equal(git("rev-parse", "original^{tree}"), shipped);
	} finally {
		if (was === undefined) delete process.env.SPACES_VERSION;
		else process.env.SPACES_VERSION = was;
	}
});

test("an update merged by hand keeps its second parent, and a part published first leaves the merge open", async () => {
	for (const path of [app, live]) rmSync(path, { recursive: true, force: true });
	await ensureApp();
	git("checkout", "-qb", "release");
	writeFileSync(join(app, "theme.js"), read("theme.js") + "\n// theirs\n");
	writeFileSync(join(app, "motion.js"), read("motion.js") + "\n// theirs too\n");
	git("commit", "-qam", "release");
	git("checkout", "-q", "-");
	writeFileSync(join(app, "theme.js"), read("theme.js") + "\n// mine\n");
	git("commit", "-qam", "mine");
	const release = git("rev-parse", "release");
	assert.throws(() => git("merge", "--no-commit", "release"));
	writeFileSync(join(app, "theme.js"), read("theme.js").replace(/^(<{7}|={7}|>{7}).*\n/gm, ""));
	await publish("The other file first", ["motion.js"]);
	assert.equal(git("rev-parse", "MERGE_HEAD"), release, "still open");
	assert.match(git("ls-files", "--unmerged"), /theme\.js/, "with its conflict");
	assert.throws(() => git("merge-base", "--is-ancestor", release, "HEAD"));
	await publish("Take in the release", ["theme.js"]);
	assert.equal(git("rev-parse", "HEAD^2"), release);
	assert.throws(() => git("rev-parse", "--verify", "--quiet", "MERGE_HEAD"));
	assert.match(read("theme.js"), /mine[\s\S]*theirs/);
});

test("an update settled by keeping the app as it is is taken in too", async () => {
	for (const path of [app, live]) rmSync(path, { recursive: true, force: true });
	await ensureApp();
	git("checkout", "-qb", "release");
	writeFileSync(join(app, "theme.js"), read("theme.js") + "\n// theirs\n");
	git("commit", "-qam", "release");
	git("checkout", "-q", "-");
	writeFileSync(join(app, "theme.js"), read("theme.js") + "\n// mine\n");
	git("commit", "-qam", "mine");
	const mine = read("theme.js");
	assert.throws(() => git("merge", "--no-commit", "release"));
	writeFileSync(join(app, "theme.js"), mine);
	await publish("Keep mine", ["theme.js"]);
	assert.equal(git("rev-parse", "HEAD^2"), git("rev-parse", "release"));
	assert.equal(git("status", "--porcelain", "--untracked-files=no"), "");
});
