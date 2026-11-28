// An updater runs fenced (`updater.ts` `forkOptions`, `fence.ts`): it reads its own folder and what it declares, has
// no secret of the brain's environment, cannot reach the brain's socket or open a database it may not read, and is
// told which export lifts a refusal. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "updater-fence-"));
process.env.SPACES_HOME = join(root, "home");
mkdirSync(join(root, "home"), { recursive: true });
after(() => rmSync(root, { recursive: true, force: true }));

const { describe, runUpdater } = await import("../src/updater.ts");

// What lies around an updater: the brain's secrets, a model login, a file it may be given, a database, a socket.
const SECRETS = join(root, "home", "secrets.json");
writeFileSync(SECRETS, JSON.stringify({ openweather: "declared-value", other: "undeclared-value" }));
const AUTH = join(root, "auth.json");
writeFileSync(AUTH, JSON.stringify({ token: "login" }));
const SHARED = join(root, "shared");
mkdirSync(SHARED);
writeFileSync(join(SHARED, "notes.txt"), "shared notes");
const DB = join(root, "store.sqlite");
new DatabaseSync(DB).exec("CREATE TABLE t (x); INSERT INTO t VALUES (42)");
process.env.SPACES_TEST_TOKEN = "env-secret";

let n = 0;
/** An updater in a space folder of its own. */
function updater(source: string): string {
	const folder = join(root, "spaces", `s${++n}`);
	mkdirSync(folder, { recursive: true });
	const file = join(folder, "update.js");
	writeFileSync(file, source);
	return file;
}

/** Runs it as `updates.ts` does, with its plan, answering data calls in memory. */
async function run(file: string, secrets: Record<string, string> = {}) {
	const plan = await describe(file, { fenced: true });
	const written: Record<string, unknown> = {};
	const outcome = await runUpdater(file, {
		secrets,
		files: plan.follows ?? [],
		timeout: plan.timeout,
		needs: plan.needs,
		context: { space: "s", why: "asked", last: null },
		onCall: async (method, params) => {
			if (method === "data.set") written[params.key as string] = params.value;
			return null;
		},
	});
	return { plan, outcome, written };
}

/** An update that tries each thing and writes what happened. */
const probe = (tries: Record<string, string>, head = "") => `
import { readFileSync, existsSync } from "node:fs";
${head}
export const every = "15m";
export default async function update({ data, secret }) {
	const out = {};
	const attempts = { ${Object.entries(tries).map(([name, body]) => `${JSON.stringify(name)}: async () => { ${body} }`).join(",\n")} };
	for (const [name, attempt] of Object.entries(attempts)) {
		try { out[name] = await attempt(); } catch (error) { out[name] = "denied " + (error.code ?? error.message); }
	}
	await data.set("s/out", out);
}`;

test("a plain fetch-and-set updater runs fenced as before, with its declared secret", async () => {
	const server = createServer((socket) => socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok"));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as { port: number }).port;
	const file = updater(`
export const every = "15m";
export const secrets = ["openweather"];
export default async function update({ data, fetch, secret }) {
	const response = await fetch("http://127.0.0.1:${port}/");
	await data.set("s/now", { status: response.status, text: await response.text(), key: secret("openweather") });
}`);
	const { outcome, written } = await run(file, { openweather: "declared-value" });
	server.close();
	assert.equal(outcome.error, undefined, outcome.log);
	assert.deepEqual(written["s/now"], { status: 200, text: "ok", key: "declared-value" });
});

test("it cannot read the secrets file, a model login, the brain's environment or a database outside", async () => {
	const file = updater(
		probe({
			secrets: `return readFileSync(${JSON.stringify(SECRETS)}, "utf8")`,
			auth: `return readFileSync(${JSON.stringify(AUTH)}, "utf8")`,
			exists: `return existsSync(${JSON.stringify(SECRETS)})`,
			env: `return process.env.SPACES_TEST_TOKEN ?? process.env.SPACES_HOME ?? "none"`,
			sqlite: `const { DatabaseSync } = await import("node:sqlite"); return new DatabaseSync(${JSON.stringify(DB)}, { readOnly: true }).prepare("SELECT x FROM t").all().length`,
			attach: `const { DatabaseSync } = await import("node:sqlite"); const db = new DatabaseSync(":memory:"); db.exec("ATTACH '${DB}' AS o"); return db.prepare("SELECT x FROM o.t").all().length`,
			child: `const { execFileSync } = await import("node:child_process"); return String(execFileSync("/bin/echo", ["hi"]))`,
			worker: `const { Worker } = await import("node:worker_threads"); new Worker("1", { eval: true }); return "started"`,
			write: `const { writeFileSync } = await import("node:fs"); writeFileSync(${JSON.stringify(join(SHARED, "w.txt"))}, "x"); return "wrote"`,
			hooks: `const { registerHooks } = await import("node:module"); registerHooks({}); return "registered"`,
		}),
	);
	const { outcome, written } = await run(file);
	assert.equal(outcome.error, undefined, outcome.log);
	const out = written["s/out"] as Record<string, unknown>;
	assert.equal(out.secrets, "denied ERR_ACCESS_DENIED");
	assert.equal(out.auth, "denied ERR_ACCESS_DENIED");
	assert.equal(out.exists, false);
	assert.equal(out.env, "none");
	assert.equal(out.sqlite, "denied ERR_ACCESS_DENIED");
	assert.match(String(out.attach), /^denied /);
	assert.equal(out.child, "denied ERR_ACCESS_DENIED");
	assert.equal(out.worker, "denied ERR_ACCESS_DENIED");
	assert.equal(out.write, "denied ERR_ACCESS_DENIED");
	assert.equal(out.hooks, "denied ERR_SPACES_FENCED");
});

test("it cannot reach the brain's own socket", async () => {
	const path = join(root, "brain.sock");
	const server = createServer((socket) => socket.end("every method\n"));
	await new Promise<void>((resolve) => server.listen(path, resolve));
	const file = updater(
		probe({
			socket: `const net = await import("node:net"); return await new Promise((resolve, reject) => { const s = net.connect(${JSON.stringify(path)}); s.on("data", (d) => resolve(String(d))); s.on("error", reject); })`,
			http: `const http = await import("node:http"); return await new Promise((resolve, reject) => http.get({ socketPath: ${JSON.stringify(path)}, path: "/" }, () => resolve("answered")).on("error", reject))`,
		}),
	);
	const { outcome, written } = await run(file);
	server.close();
	assert.equal(outcome.error, undefined, outcome.log);
	const out = written["s/out"] as Record<string, unknown>;
	assert.equal(out.socket, "denied ERR_SPACES_FENCED");
	assert.equal(out.http, "denied ERR_SPACES_FENCED");
});

test("what it declares it is given: reads, writes, env", async () => {
	process.env.SPACES_TEST_PLAIN = "plain";
	const file = updater(
		probe(
			{
				notes: `return readFileSync(${JSON.stringify(join(SHARED, "notes.txt"))}, "utf8")`,
				auth: `return JSON.parse(readFileSync(${JSON.stringify(AUTH)}, "utf8")).token`,
				sqlite: `const { DatabaseSync } = await import("node:sqlite"); return new DatabaseSync(${JSON.stringify(DB)}, { readOnly: true }).prepare("SELECT x FROM t").all()[0].x`,
				write: `const { writeFileSync } = await import("node:fs"); writeFileSync(${JSON.stringify(join(SHARED, "w.txt"))}, "x"); return "wrote"`,
				env: `return process.env.SPACES_TEST_PLAIN`,
				other: `return process.env.SPACES_TEST_TOKEN ?? "none"`,
				secrets: `return readFileSync(${JSON.stringify(SECRETS)}, "utf8")`,
			},
			`export const reads = [${JSON.stringify(`${SHARED}/`)}, ${JSON.stringify(AUTH)}, ${JSON.stringify(DB)}];
export const writes = [${JSON.stringify(`${SHARED}/`)}];
export const env = ["SPACES_TEST_PLAIN"];`,
		),
	);
	const { plan, outcome, written } = await run(file);
	assert.equal(outcome.error, undefined, outcome.log);
	assert.deepEqual(plan.needs, { reads: [`${SHARED}/`, AUTH, DB], writes: [`${SHARED}/`], runs: false, env: ["SPACES_TEST_PLAIN"] });
	assert.deepEqual(written["s/out"], { notes: "shared notes", auth: "login", sqlite: 42, write: "wrote", env: "plain", other: "none", secrets: "denied ERR_ACCESS_DENIED" });
});

test("one that declares runs is not fenced, and starts programs with the brain's environment", async () => {
	const file = updater(
		probe(
			{ child: `const { execFileSync } = await import("node:child_process"); return String(execFileSync("/bin/echo", ["hi"])).trim()`, env: `return process.env.SPACES_TEST_TOKEN` },
			"export const runs = true;",
		),
	);
	const { plan, outcome, written } = await run(file);
	assert.equal(outcome.error, undefined, outcome.log);
	assert.equal(plan.needs.runs, true);
	assert.deepEqual(written["s/out"], { child: "hi", env: "env-secret" });
});

test("a refusal names the export that lifts it", async () => {
	const read = await run(updater(`export const every = "1h"; import { readFileSync } from "node:fs";
export default async function update() { readFileSync(${JSON.stringify(AUTH)}); }`));
	assert.match(read.outcome.error ?? "", new RegExp(`export const reads = \\[${JSON.stringify(AUTH).replaceAll("/", "\\/").replaceAll(".", "\\.")}\\]`));
	const child = await run(updater(`export const every = "1h";
export default async function update() { const { execFileSync } = await import("node:child_process"); execFileSync("/bin/echo"); }`));
	assert.match(child.outcome.error ?? "", /export const runs = true/);
	const env = await run(updater(`export const every = "1h";
export default async function update() { if (!process.env.SPACES_TEST_PLAIN) throw new Error("no key"); }`));
	assert.match(env.outcome.error ?? "", /export const env = \["SPACES_TEST_PLAIN"\]/);
});

test("loading it to check it is fenced to its folder and has no network", async () => {
	// Top-level code runs at a publish, before anything is committed.
	await assert.rejects(
		describe(updater(`import { readFileSync } from "node:fs"; export const secretsSeen = readFileSync(${JSON.stringify(SECRETS)}, "utf8");
export const every = "1h"; export default async function update() {}`), { fenced: true }),
		/top level reached outside its folder[\s\S]*export const reads/,
	);
	await assert.rejects(
		describe(updater(`await fetch("http://127.0.0.1:9/"); export const every = "1h"; export default async function update() {}`), { fenced: true }),
		/top level reached outside its folder|publish check does not allow/,
	);
	// One from before the fence is loaded as it was.
	const plan = await describe(updater(`import { readFileSync } from "node:fs"; readFileSync(${JSON.stringify(AUTH)});
export const every = "1h"; export default async function update() {}`), { fenced: false });
	assert.equal(plan.label, "every 1h");
});

test("the schedule exports: days, retries, timeout, with today's values by default", async () => {
	const plain = await describe(updater(`export const every = "15m"; export default async function update() {}`), { fenced: true });
	assert.deepEqual(plain.retries, [1, 2, 4, 8, 15].map((minutes) => minutes * 60_000));
	assert.equal(plain.timeout, 5 * 60_000);
	assert.equal(plain.days, undefined);
	assert.deepEqual(plain.needs, { reads: [], writes: [], runs: false, env: [] });
	const own = await describe(
		updater(`export const at = "09:00"; export const days = ["Fri", "mon", "tue", "wed", "thu"]; export const retries = ["5m", "1h"]; export const timeout = "20m";
export default async function update() {}`),
		{ fenced: true },
	);
	assert.deepEqual(own.days, [1, 2, 3, 4, 5]);
	assert.deepEqual(own.retries, [5 * 60_000, 60 * 60_000]);
	assert.equal(own.timeout, 20 * 60_000);
	assert.equal(own.label, "at 09:00 and on mon, tue, wed, thu, fri");
	await assert.rejects(describe(updater(`export const every = "1h"; export const days = ["someday"]; export default async function update() {}`)), /`days` names weekdays/);
	await assert.rejects(describe(updater(`export const every = "1h"; export const retries = ["10s"]; export default async function update() {}`)), /shortest wait/);
	await assert.rejects(describe(updater(`export const every = "1h"; export const reads = ["relative/path"]; export default async function update() {}`)), /`reads` is the full path/);
	await assert.rejects(describe(updater(`export const every = "1h"; export const runs = "yes"; export default async function update() {}`)), /`runs` is true/);
});

test("a run is stopped after its own timeout", async () => {
	const file = updater(`export const every = "1h"; export const timeout = "1s"; export default async function update() { await new Promise(() => setTimeout(() => {}, 60_000)); }`);
	const { outcome } = await run(file);
	assert.match(outcome.error ?? "", /stopped after 1 seconds/);
});

test("it is told its space, why it runs and its last run", async () => {
	const file = updater(`export const every = "1h"; export default async function update({ data, space, why, last }) { await data.set("s/ctx", { space, why, last }); }`);
	const { outcome, written } = await run(file);
	assert.equal(outcome.error, undefined, outcome.log);
	assert.deepEqual(written["s/ctx"], { space: "s", why: "asked", last: null });
});
