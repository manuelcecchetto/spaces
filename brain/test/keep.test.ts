// Files of this computer handed to the app (`keep` in files.ts): a small one is copied, a folder is attached where it is.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const scratch = join(homedir(), "Code", ".worktrees");
mkdirSync(scratch, { recursive: true });
const home = mkdtempSync(join(scratch, "keep-test-"));
const theirs = mkdtempSync(join(scratch, "keep-test-files-"));
process.env.SPACES_HOME = home;
after(() => [home, theirs].forEach((path) => rmSync(path, { recursive: true, force: true })));

const { keep, upload } = await import("../src/files.ts");

test("a file is copied, a folder is attached where it is, and what is not there is left out", async () => {
	const note = join(theirs, "note.txt");
	const project = join(theirs, "My project");
	writeFileSync(note, "hello");
	mkdirSync(project);
	writeFileSync(join(project, "a.txt"), "a");
	const kept = await keep([note, project, join(theirs, "gone.txt")]);
	assert.equal(kept.length, 2);
	const [file, folder] = kept;
	assert.ok(file.path.startsWith(join(home, "uploads")), "a small file is a copy in the uploads");
	assert.ok(!lstatSync(file.path).isSymbolicLink());
	assert.equal(folder.name, "My project");
	assert.equal(folder.folder, true);
	assert.equal(folder.image, false);
	assert.equal(folder.path, realpathSync(project), "the agent is told the person's own path");
	assert.equal(upload(folder.src)?.path, realpathSync(project), "and again when the message is read back");
	rmSync(project, { recursive: true });
	assert.equal(upload(folder.src), undefined, "moved or deleted since, it is no attachment any more");
});

test("a picture that cannot be turned into JPEG is kept as it is, and the files handed over with it are kept too", async () => {
	// Not a HEIC at all: the converter (sips, System.Drawing, ImageMagick) refuses it, as it does a damaged one.
	const broken = join(theirs, "IMG_0001.HEIC");
	const note = join(theirs, "with it.txt");
	writeFileSync(broken, "not a picture");
	writeFileSync(note, "kept");
	const kept = await keep([broken, note]);
	assert.equal(kept.length, 2, "one bad picture does not lose the batch");
	assert.equal(kept[0]?.name, "IMG_0001.heic");
	assert.equal(kept[0]?.image, false, "kept as a plain file");
	assert.equal(kept[1]?.name, "with it.txt");
});
