// Undo and Start over in an app made from the real original (`undo`, `revert` and `reset` in app.ts), with a
// stand-in for the host's check of the views: a view whose path holds $FAIL_ENTRY fails, every other draws.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "undo-reset-"));
const host = join(home, "host.sh");
writeFileSync(
	host,
	'#!/bin/sh\n[ "$1" = check-views ] || exit 0\nshift 2\nfor entry in "$@"; do\n  case "$entry" in\n    *"${FAIL_ENTRY:-//}"*) printf \'{"entry":"%s","error":"it imports what is gone"}\\n\' "$entry" ;;\n    *) printf \'{"entry":"%s","error":null}\\n\' "$entry" ;;\n  esac\ndone\n',
);
chmodSync(host, 0o755);
process.env.SPACES_HOME = home;
process.env.SPACES_HOST_EXE = host;
const app = join(home, "app");
const live = join(home, "live");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: app, encoding: "utf8" }).trim();

const { ensureApp, publish, reset, revert, undo, SEED } = await import("../src/app.ts");

test("Undo is not held back by an untracked file, Start over keeps what the original does not ship, and an update is not undone", async () => {
	try {
		await ensureApp();
		const shipped = readFileSync(join(SEED, "theme.js"), "utf8");

		// An untracked file elsewhere (a thumbnail a space wrote) does not stop Undo.
		writeFileSync(join(app, "notes.md"), "a note\n");
		await publish("Add a note", ["notes.md"]);
		mkdirSync(join(app, "spaces", "pics"), { recursive: true });
		writeFileSync(join(app, "spaces", "pics", "thumb.png"), "not published");
		await undo();
		assert.ok(!existsSync(join(live, "notes.md")), "the note is taken back");
		assert.ok(existsSync(join(app, "spaces", "pics", "thumb.png")), "the stray file stays");
		// A tracked file being edited still stops it.
		writeFileSync(join(app, "theme.js"), `${shipped}// half written\n`);
		await assert.rejects(undo(), /unpublished edits/);
		writeFileSync(join(app, "theme.js"), shipped);

		// The person's own files beside the original's: a picture, an addition, a changed theme.
		mkdirSync(join(app, "assets", "mine"), { recursive: true });
		writeFileSync(join(app, "assets", "mine", "cover.png"), "a picture");
		writeFileSync(join(app, "brain", "mine.mjs"), "export default function () {}\n");
		writeFileSync(join(app, "theme.js"), `${shipped}export const mine = 1;\n`);
		await publish("Mine", ["assets/mine", "brain/mine.mjs", "theme.js"]);
		const before = git("rev-parse", "HEAD");

		// A view that would break with the original's files: nothing changes, and it says so.
		process.env.FAIL_ENTRY = "main.js";
		await assert.rejects(reset(), /Nothing was changed/);
		delete process.env.FAIL_ENTRY;
		assert.equal(git("rev-parse", "HEAD"), before);
		assert.match(readFileSync(join(live, "theme.js"), "utf8"), /mine = 1/);

		await reset();
		assert.equal(readFileSync(join(live, "theme.js"), "utf8"), shipped, "the original's files are put back");
		assert.equal(readFileSync(join(app, "theme.js"), "utf8"), shipped, "in the working tree too");
		assert.ok(existsSync(join(live, "assets", "mine", "cover.png")), "a picture it does not ship stays");
		assert.ok(existsSync(join(live, "brain", "mine.mjs")), "an addition it does not ship stays");
		assert.equal(git("status", "--porcelain", "--untracked-files=no"), "");
		// Start over is taken back by Undo, as its dialog says.
		await undo();
		assert.match(readFileSync(join(live, "theme.js"), "utf8"), /mine = 1/);

		// A new original taken in at start: Undo and revert refuse to take it back.
		const tip = git("rev-parse", "original");
		writeFileSync(join(home, "shipped.js"), "export const added = true;\n");
		const blob = git("hash-object", "-w", join(home, "shipped.js"));
		const index = join(home, "original-index");
		execFileSync("git", ["read-tree", tip], { cwd: app, env: { ...process.env, GIT_INDEX_FILE: index } });
		execFileSync("git", ["update-index", "--add", "--cacheinfo", `100644,${blob},shipped.js`], { cwd: app, env: { ...process.env, GIT_INDEX_FILE: index } });
		const tree = execFileSync("git", ["write-tree"], { cwd: app, env: { ...process.env, GIT_INDEX_FILE: index }, encoding: "utf8" }).trim();
		git("update-ref", "refs/heads/original", git("commit-tree", tree, "-p", tip, "-m", "The original app, as it ships now"));
		git("merge", "--quiet", "--no-edit", "-m", "Take in what changed in the original app", "original");
		const merged = git("rev-parse", "HEAD");
		await assert.rejects(undo(), /Spaces' own update/);
		await assert.rejects(revert(merged), /Spaces' own update/);
		assert.equal(git("rev-parse", "HEAD"), merged);
		assert.ok(existsSync(join(app, "shipped.js")));
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});
