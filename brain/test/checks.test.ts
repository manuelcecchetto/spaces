// The app's own publish rules (`checks.json`, `hazards.ts`), and the gate's own checks, which no app file or addition
// can turn off (`check` in app.ts). Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "checks-"));
const host = join(home, "host.sh");
// A stand-in for the host's check of the views: a view whose file says BROKEN fails to draw.
writeFileSync(
	host,
	'#!/bin/sh\ndir=$2; shift 2\nfor entry in "$@"; do if grep -q BROKEN "$dir/$entry"; then printf \'{"entry":"%s","error":"it threw"}\\n\' "$entry"; else printf \'{"entry":"%s","error":null}\\n\' "$entry"; fi; done\n',
);
chmodSync(host, 0o755);
process.env.SPACES_HOME = home;
process.env.SPACES_HOST_EXE = host;
const app = join(home, "app");
mkdirSync(join(app, "spaces", "list"), { recursive: true });
writeFileSync(join(app, "gpui-shell.json"), "{}\n");
writeFileSync(join(app, "main.js"), "export default class Main extends View {}\n");
writeFileSync(join(app, "theme.js"), "export const accent = '#ff0000';\n");
writeFileSync(join(app, "spaces", "list", "main.js"), 'export const name = "List";\nexport const icon = "list";\nexport default class List extends View {}\n');
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: app, encoding: "utf8" }).trim();
git("init", "--quiet");
git("add", "-A");
git("commit", "--quiet", "-m", "Start");

const { publish, installSpace } = await import("../src/app.ts");
const { readChecks, ruleProblems } = await import("../src/hazards.ts");
after(() => rmSync(home, { recursive: true, force: true }));

const view = (body: string) => `export const name = "List";\nexport const icon = "list";\nexport default class List extends View {\n${body}\n}\n`;
const STATE = "  render() { return div().group_hover(\"row\", (s) => s.flex()); }";

test("with no checks.json, publishing is as before: the brain's rule holds and there are no others", async () => {
	assert.deepEqual(readChecks(app), { off: [], rules: [], problems: [] });
	writeFileSync(join(app, "spaces", "list", "main.js"), view(STATE));
	await assert.rejects(publish("Show on hover", ["spaces/list"]), /must not change display/);
	writeFileSync(join(app, "spaces", "list", "main.js"), view("  render() { return div().bg('#00ff00'); }"));
	assert.ok(await publish("A colour", ["spaces/list"]));
});

test("checks.json adds a rule on the lines a publish adds, and turns the brain's rule off", async () => {
	writeFileSync(
		join(app, "checks.json"),
		JSON.stringify({
			off: ["display-in-state"],
			rules: [{ name: "colours", files: "**/*.js", except: ["theme.js"], pattern: "#[0-9a-f]{6}\\b", flags: "i", message: "Colours come from theme.js." }],
		}),
	);
	assert.ok(await publish("Rules of my own", ["checks.json"]), "the colour already there is not held against it");
	writeFileSync(join(app, "spaces", "list", "main.js"), view("  render() { return div().bg('#00ff00'); }\n  other() { return '#ABCDEF'; }"));
	await assert.rejects(publish("Another colour", ["spaces/list"]), /spaces\/list\/main\.js:5: Colours come from theme\.js\. \(colours, checks\.json\)/);
	writeFileSync(join(app, "theme.js"), "export const accent = '#00ff00';\n");
	assert.ok(await publish("Theme colour", ["theme.js"]), "except keeps theme.js out");
	writeFileSync(join(app, "spaces", "list", "main.js"), view(STATE));
	assert.ok(await publish("Show on hover", ["spaces/list"]), "the brain's rule is off");
});

test("a checks.json that is wrong says so, and nothing in it turns off the gate's own checks", async () => {
	writeFileSync(join(app, "checks.json"), JSON.stringify({ off: ["views", "hints", "display-in-state"], rules: [{ pattern: "(" , message: "x" }] }));
	await assert.rejects(publish("Turn the gate off", ["checks.json"]), (error: Error) => {
		assert.match(error.message, /"views" is not a rule that can be turned off/);
		assert.match(error.message, /"hints" is not a rule/);
		assert.match(error.message, /rule 1: Invalid regular expression/);
		return true;
	});
	writeFileSync(join(app, "checks.json"), JSON.stringify({ off: ["display-in-state"] }));
	assert.ok(await publish("Only the hover rule off", ["checks.json"]));
	// The views must still load and draw, and where a space works must exist.
	writeFileSync(join(app, "spaces", "list", "main.js"), view("  // BROKEN"));
	await assert.rejects(publish("A view that throws", ["spaces/list"]), /it threw/);
	writeFileSync(join(app, "spaces", "list", "main.js"), view(""));
	writeFileSync(join(app, "spaces", "list", "SPACE.md"), "---\ndescription: x\nfolder: ~/no-such-folder-anywhere-7f3a\n---\n");
	await assert.rejects(publish("A folder that is not there", ["spaces/list"]), /no-such-folder/);
	rmSync(join(app, "spaces", "list", "SPACE.md"));
	assert.equal(ruleProblems(app, new Map([["x.js", new Set([1])]]), { off: [], rules: [], problems: [] }).length, 0);
});

test("the default app ships rules it keeps itself: every line of seed/ passes seed/checks.json", () => {
	const seed = fileURLToPath(new URL("../../seed", import.meta.url));
	const checks = readChecks(seed);
	assert.deepEqual(checks.problems, []);
	assert.deepEqual(checks.rules.map((rule) => rule.name), ["colours", "fonts", "line-height"]);
	const every = new Map<string, Set<number>>();
	for (const path of readdirSync(seed, { recursive: true, encoding: "utf8" })) {
		if (!path.endsWith(".js") || path.includes("node_modules")) continue;
		const lines = readFileSync(join(seed, path), "utf8").split("\n").length;
		every.set(path.split("\\").join("/"), new Set(Array.from({ length: lines }, (_, at) => at + 1)));
	}
	assert.ok(every.has("main.js") && every.has("settings/phone.js"), "the seed's files were found");
	assert.deepEqual(ruleProblems(seed, every, checks), []);
	// The rules say where a value lives, never which value: each is refused in a space and passes once it is the theme's.
	const lines = (text: string) => {
		writeFileSync(join(app, "probe.js"), text);
		return ruleProblems(app, new Map([["probe.js", new Set([1])]]), checks).length;
	};
	assert.equal(lines('div().bg("#ff0000")'), 1);
	assert.equal(lines("div().bg(`#ff0000`)"), 1);
	assert.equal(lines('div().shadow([{ spread: 1, color: "#ff000033" }])'), 1);
	assert.equal(lines('div().bg("#ffffff") // fixed colour: a code is read black on white'), 0);
	assert.equal(lines("div().bg(tone(cx).accent)"), 0);
	assert.equal(lines('export const theme = { dark: { accent: "#e5709b" }, radius: { card: 24 } };'), 0);
	assert.equal(lines('div().font_family("Impact")'), 1);
	assert.equal(lines("div().font_family(mono)"), 0);
	assert.equal(lines("div().line_height(22)"), 1);
	assert.equal(lines('div().line_height("22px").line_height(1.5).line_height(lineHeight.prose)'), 0);
	assert.equal(lines("div().text_size(17).p(7).rounded(9).gap(3)"), 0, "sizes, distances and corners are never refused");
	rmSync(join(app, "probe.js"));
});

test("an addition has no way to the gate: the brain it is given offers nothing that checks or skips a publish", () => {
	const additions = readFileSync(new URL("../src/additions.ts", import.meta.url), "utf8");
	const given = /export type Addition = \{([\s\S]*?)\n\};/.exec(additions)?.[1] ?? "";
	assert.ok(given.includes("method("), "the type was found");
	for (const word of ["publish", "check", "gate", "hazard", "skip"]) assert.ok(!new RegExp(`^\\s*${word}\\w*\\(`, "m").test(given), word);
	// The checks run in check() in app.ts, for every publish, in this order, none behind a setting.
	const gate = readFileSync(new URL("../src/app.ts", import.meta.url), "utf8");
	const body = /async function check\([\s\S]*?\n\}\n/.exec(gate)?.[0] ?? "";
	for (const call of ["checkViews(directory", "hintProblems(directory", "commandProblems(directory", "checkAddition(join", "describe(updater)"])
		assert.ok(body.includes(call), call);
});

test("install checks a new space without clobbering a space or publishing other work; a refusal leaves no files", async () => {
	const file = join(app, "spaces", "garden");
	const pending = join(app, "spaces", "list", "draft.js");
	writeFileSync(pending, "another conversation");
	const files = { "main.js": view(""), "pages/day.js": view("") };
	await assert.rejects(installSpace("../outside", files));
	for (const path of ["../escape.js", "pages/../a.js", "update.js", "commands.json", "SPACE.md", ".git/config", "pages\\a.js"])
		await assert.rejects(installSpace("garden", { ...files, [path]: "" }), /Only view scripts/);
	await assert.rejects(installSpace("garden", { ...files, "main.js": view("BROKEN") }), /it threw/);
	assert.equal(existsSync(file), false);
	assert.ok(await installSpace("garden", files));
	assert.equal(readFileSync(join(home, "live", "spaces", "garden", "main.js"), "utf8"), files["main.js"]);
	assert.equal(existsSync(join(home, "live", "spaces", "list", "draft.js")), false);
	assert.equal(readFileSync(pending, "utf8"), "another conversation");
	await assert.rejects(installSpace("garden", files), /already exists/);
});

test("layout revisions cannot overwrite concurrent edits and roll back failed view checks", async () => {
	const { replaceView } = await import("../src/app.ts");
	const file = join(app, "spaces", "revision", "main.js");
	const original = view("");
	await installSpace("revision", { "main.js": original });
	await assert.rejects(replaceView("revision", original, view("BROKEN")), /it threw/);
	assert.equal(readFileSync(file, "utf8"), original);
	writeFileSync(file, view("// draft"));
	await assert.rejects(replaceView("revision", original, view("// new")), /changing/);
	assert.equal(readFileSync(file, "utf8"), view("// draft"));
	writeFileSync(file, original);
	await replaceView("revision", original, view("// new"));
	await assert.rejects(replaceView("revision", original, view("// stale")), /changed/);
	assert.equal(readFileSync(file, "utf8"), view("// new"));
});

test("a view is checked however its export is written, and a folder already gone holds up nothing else", async () => {
	const main = join(app, "spaces", "list", "main.js");
	writeFileSync(join(app, "checks.json"), "{}");
	for (const source of ['  export default class List extends View { /* BROKEN */ }', "export default listSpace({ /* BROKEN */ });"]) {
		writeFileSync(main, `export const name = "List";\nexport const icon = "list";\n${source}\n`);
		await assert.rejects(publish("A view that throws", ["spaces/list"]), /it threw/);
	}
	writeFileSync(main, view(""));
	const work = join(home, "work");
	mkdirSync(work);
	writeFileSync(join(app, "spaces", "list", "SPACE.md"), `---\ndescription: x\nfolder: ${work}\n---\n`);
	assert.ok(await publish("A folder", ["spaces/list", "checks.json"]));
	rmSync(work, { recursive: true });
	writeFileSync(join(app, "theme.js"), "export const accent = '#123456';\n");
	assert.ok(await publish("Something else", ["theme.js"]));
	writeFileSync(join(app, "spaces", "list", "SPACE.md"), `---\ndescription: x\nfolder: ${work}-2\n---\n`);
	await assert.rejects(publish("Another that is not there", ["spaces/list"]), /does not exist/);
});
