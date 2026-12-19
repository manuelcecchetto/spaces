// The app's history and taking back one change of it (`history` and `revert` in app.ts), in an app of its own with a
// stand-in for the host's check of the views. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "history-"));
const host = join(home, "host.sh");
// Every view it is asked about draws: the gate's own checks are what is tried here, not the runtime.
writeFileSync(host, '#!/bin/sh\nshift 2\nfor entry in "$@"; do printf \'{"entry":"%s","error":null}\\n\' "$entry"; done\n');
chmodSync(host, 0o755);
process.env.SPACES_HOME = home;
process.env.SPACES_HOST_EXE = host;
const app = join(home, "app");
mkdirSync(app, { recursive: true });
writeFileSync(join(app, "gpui-shell.json"), "{}\n");
writeFileSync(join(app, "main.js"), "export default class Main extends View {}\n");
writeFileSync(join(app, "theme.js"), "export const accent = 'blue';\nexport const radius = 10;\n");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: app, encoding: "utf8" }).trim();
git("init", "--quiet");
git("add", "-A");
git("commit", "--quiet", "-m", "Start");

const { unpublished, history, publish, revert, undo } = await import("../src/app.ts");
const { as } = await import("../src/rpc.ts");

test("history lists each publish with its files and who made it, and revert takes back one that is not the last", async () => {
	try {
		writeFileSync(join(app, "theme.js"), "export const accent = 'pink';\nexport const radius = 10;\n");
		assert.deepEqual(await unpublished(), ["theme.js"]);
		const themed = await as("agent:7", () => publish("Make it pink", ["theme.js"]));
		writeFileSync(join(app, "notes.md"), "a note\n");
		await as("device-1", () => publish("Add a note", ["notes.md"]));
		const listed = await history();
		assert.deepEqual(listed.map(({ message, files, by }) => [message, files, by]), [
			["Add a note", ["notes.md"], "device-1"],
			["Make it pink", ["theme.js"], "agent:7"],
			["Start", ["gpui-shell.json", "main.js", "theme.js"], null],
		]);
		assert.equal(listed[1]?.short, themed);
		assert.ok((listed[0]?.at ?? 0) > Date.now() - 60_000);
		assert.deepEqual((await history({ limit: 1, before: listed[0]?.id })).map(({ message }) => message), ["Make it pink"]);
		assert.deepEqual(await history({ before: listed[2]?.id }), []);

		// An edit in progress elsewhere stays as it is.
		writeFileSync(join(app, "draft.js"), "// half written\n");
		await as("host", () => revert(listed[1]?.id ?? ""));
		assert.match(readFileSync(join(app, "theme.js"), "utf8"), /blue/);
		assert.match(readFileSync(join(home, "live", "theme.js"), "utf8"), /blue/, "the published copy follows");
		assert.ok(existsSync(join(home, "live", "notes.md")), "the later change stays");
		assert.ok(existsSync(join(app, "draft.js")));
		assert.deepEqual((await history({ limit: 1 })).map(({ message, by }) => [message, by]), [['Take back "Make it pink"', "host"]]);
		await assert.rejects(revert(listed[1]?.id ?? ""), /already taken back/);
		await assert.rejects(revert("nothing"), /not a commit/);
		await assert.rejects(revert(listed[2]?.id ?? ""), /first commit/);

		// A later change to the same lines: taking back the earlier one alone is refused, and nothing moves.
		writeFileSync(join(app, "theme.js"), "export const accent = 'green';\nexport const radius = 10;\n");
		const green = await publish("Make it green", ["theme.js"]);
		writeFileSync(join(app, "theme.js"), "export const accent = 'red';\nexport const radius = 10;\n");
		await publish("Make it red", ["theme.js"]);
		const greenId = (await history()).find(({ short }) => short === green)?.id ?? "";
		const tip = git("rev-parse", "HEAD");
		await assert.rejects(revert(greenId), /later change touched the same lines/);
		assert.equal(git("rev-parse", "HEAD"), tip);
		// The working tree is changing a file it would take back: refused.
		writeFileSync(join(app, "notes.md"), "being edited\n");
		const noteId = (await history()).find(({ message }) => message === "Add a note")?.id ?? "";
		await assert.rejects(revert(noteId), /changing files/);
		rmSync(join(app, "draft.js"));
		writeFileSync(join(app, "notes.md"), "a note\n");
		await revert(noteId);
		assert.ok(!existsSync(join(app, "notes.md")) && !existsSync(join(home, "live", "notes.md")), "an added file is taken away");
		// Undo takes the revert back.
		await undo();
		assert.ok(existsSync(join(home, "live", "notes.md")));
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});
