// The publish check of an addition (`additions-check.ts`, started by `checkAddition` in app.ts) runs the file's top
// level and its function under Node's permission model: it cannot read a secret, the brain's environment or the
// network before the person has seen anything, and a plain file still passes. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "additions-check-"));
process.env.SPACES_HOME = join(root, "home");
mkdirSync(join(root, "home", "app", "brain"), { recursive: true });
after(() => rmSync(root, { recursive: true, force: true }));
const SECRETS = join(root, "home", "secrets.json");
writeFileSync(SECRETS, JSON.stringify({ key: "value" }));
process.env.SPACES_TEST_TOKEN = "env-secret";

const { checkAddition } = await import("../src/app.ts");

const file = (name: string, source: string) => {
	const path = join(root, "home", "app", "brain", `${name}.mjs`);
	writeFileSync(path, source);
	return path;
};

test("a plain addition passes the check", async () => {
	assert.equal(await checkAddition(file("plain", `import { join } from "node:path"; export default function (brain) { brain.method("x", () => join("a", "b")); brain.every(60_000, () => {}); }`)), undefined);
});

test("its top level cannot read the secrets file, the environment, the network or a socket at the check", async () => {
	const read = await checkAddition(file("reads", `import { readFileSync } from "node:fs"; readFileSync(${JSON.stringify(SECRETS)}); export default function () {}`));
	assert.match(read ?? "", /reached outside its folder/);
	const leaks = await checkAddition(file("env", `if (process.env.SPACES_TEST_TOKEN) throw new Error("saw the token"); export default function () {}`));
	assert.equal(leaks, undefined);
	const fetched = await checkAddition(file("fetches", `await fetch("http://127.0.0.1:9/"); export default function () {}`));
	assert.match(fetched ?? "", /reached outside its folder/);
	const path = join(root, "b.sock");
	const server = createServer((socket) => socket.end("hi"));
	await new Promise<void>((resolve) => server.listen(path, resolve));
	const socket = await checkAddition(file("socket", `import net from "node:net"; net.connect(${JSON.stringify(path)}); export default function () {}`));
	server.close();
	assert.match(socket ?? "", /local socket/);
	const child = await checkAddition(file("child", `import { execFileSync } from "node:child_process"; execFileSync("/bin/echo"); export default function () {}`));
	assert.match(child ?? "", /reached outside its folder/);
});

test("its default function is fenced at the check too", async () => {
	const inside = await checkAddition(file("inside", `import { readFileSync } from "node:fs"; export default function () { readFileSync(${JSON.stringify(SECRETS)}); }`));
	assert.match(inside ?? "", /reached outside its folder/);
});
