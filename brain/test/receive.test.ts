// Files a phone sends with their bytes (`receive` in files.ts): its photos, kept as a file of the Mac is.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const scratch = join(homedir(), "Code", ".worktrees");
mkdirSync(scratch, { recursive: true });
const home = mkdtempSync(join(scratch, "receive-test-"));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));

const { receive } = await import("../src/files.ts");

/** A white 1x1 PNG. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUhEUgAAAAAAAElFTkSuQmCC";
const received = () => readdirSync(tmpdir()).filter((name) => name.startsWith("spaces-received-"));

test("a picture sent as base64 is kept in the uploads, under its own name and nowhere else", async () => {
	const before = received().length;
	const unique = `Photo ${process.pid}-${Date.now()}.png`;
	// Where a name with folders in it would land, written as given under the folder each file gets.
	const escaped = [join(tmpdir(), unique), join(dirname(tmpdir()), unique)];
	after(() => escaped.forEach((path) => rmSync(path, { force: true })));
	const kept = await receive([
		{ name: `../../${unique}`, data: PIXEL },
		{ name: "broken.png", data: "not base64 at all!" },
	]);
	assert.equal(kept.length, 1, "what is not base64 is left out");
	const [photo] = kept;
	assert.equal(photo.name, unique, "the folders a name gives are not followed");
	assert.ok(photo.image);
	assert.ok(photo.path.startsWith(join(home, "uploads")), photo.path);
	assert.deepEqual(readFileSync(photo.path), Buffer.from(PIXEL, "base64"));
	assert.equal(photo.from, undefined, "nothing of the person's own is where `from` would say");
	for (const path of escaped) assert.ok(!existsSync(path), `nothing is written outside its folder: ${path}`);
	assert.equal(received().length, before, "the folder it was written to first is gone");
});

test("nothing sent keeps nothing", async () => {
	assert.deepEqual(await receive([]), []);
});
