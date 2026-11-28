import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runs, where } from "../src/open.ts";

const dir = mkdtempSync(join(tmpdir(), "spaces-open-test-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test("a link's path is made full", () => {
	assert.equal(where("~/Notes/a.md"), join(homedir(), "Notes/a.md"));
	assert.equal(where("file:///tmp/a%20b.md"), "/tmp/a b.md");
	assert.equal(where("/x/../y/z.md"), "/y/z.md");
	assert.ok(where("uploads/shown-1.png").endsWith("/uploads/shown-1.png"));
	assert.throws(() => where("notes/a.md"), /not a full path/);
	assert.throws(() => where(""), /missing/);
});

test("what would run is only revealed, never opened", () => {
	writeFileSync(join(dir, "script"), "#!/bin/sh\n");
	chmodSync(join(dir, "script"), 0o755);
	writeFileSync(join(dir, "doc.md"), "");
	writeFileSync(join(dir, "run.command"), "");
	writeFileSync(join(dir, "report.pdf"), "");
	chmodSync(join(dir, "report.pdf"), 0o755);
	assert.equal(runs(join(dir, "script"), statSync(join(dir, "script"))), true);
	assert.equal(runs(join(dir, "run.command"), statSync(join(dir, "run.command"))), true);
	assert.equal(runs(join(dir, "doc.md"), statSync(join(dir, "doc.md"))), false);
	assert.equal(runs(join(dir, "report.pdf"), statSync(join(dir, "report.pdf"))), false);
});
