// When an updater runs again (`updates.ts`, `runUpdate`): a source published while the old one ran runs at once after
// it, a followed file that changed during any run is read by one more run, an updater that could not be read is read
// again when the person asks, a stored secret reruns the failing updaters that name it, and times from a clock that
// was ahead are brought back to now. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const home = realpathSync(mkdtempSync(join(tmpdir(), "updates-runs-")));
process.env.SPACES_HOME = home;
const dir = (id: string) => join(home, "live", "spaces", id);
const space = (id: string, source: string) => {
	mkdirSync(dir(id), { recursive: true });
	writeFileSync(join(dir(id), "main.js"), `export const name = "${id}";`);
	writeFileSync(join(dir(id), "update.js"), source);
};
const LOG = join(home, "follow.log");
writeFileSync(LOG, "");
const SLOW = (word: string) =>
	`export const every = "1h"; export default async function update({ data }) { await data.set("slow/started", Math.random()); await new Promise((r) => setTimeout(r, 1500)); await data.set("slow/word", "${word}"); }`;
space("slow", SLOW("old"));
space("follower", `import { readFileSync } from "node:fs"; export const follows = ${JSON.stringify(LOG)};
export default async function update({ data, files }) { const lines = readFileSync(files[0], "utf8").split("\\n").filter(Boolean).length; await data.set("follower/started", Math.random()); await new Promise((r) => setTimeout(r, 800)); await data.set("follower/lines", lines); }`);
// It cannot be read while the marker beside it exists: a describe that failed for a passing reason.
space("flaky", `import { existsSync } from "node:fs"; if (existsSync(${JSON.stringify(join(home, "live", "spaces", "flaky", "broken"))})) throw new Error("busy");
export const every = "1h"; export default async function update({ data }) { await data.set("flaky/ok", true); }`);
writeFileSync(join(dir("flaky"), "broken"), "");
space("keyed", `export const every = "1d"; export const secrets = ["svc"]; export default async function update({ data, secret }) { await data.set("keyed/key", secret("svc")); }`);

space("renews", `export const every = "1d"; export const secrets = ["token"]; export default async function update({ data, secret, setSecret }) { await data.set("renews/was", secret("token")); await setSecret("token", secret("token") + "-next"); await data.set("renews/now", secret("token")); console.log("renewed to " + secret("token")); await setSecret("svc", "stolen").catch((error) => console.log(error.message)); }`);

const harness = await Harness.open(await openNodeSqliteStorage(join(home, "brain.sqlite")), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
after(async () => {
	await harness.close(context);
	rmSync(home, { recursive: true, force: true });
});

const { getData, setData } = await import("../src/data.ts");
const { current } = await import("../src/topics.ts");
const { getSecret, setSecret } = await import("../src/secrets.ts");
const { readUpdaters, runUpdate, settleClock, startUpdates } = await import("../src/updates.ts");
await startUpdates({ harness: () => harness, context, notifications: () => false });
const topic = () => current("updates").value as unknown as { [space: string]: { error: string | null; running: boolean; ranAt: number | null } };
const until = async (what: () => Promise<boolean> | boolean, ms = 8000) => {
	for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await what()) return;
	assert.fail("it did not happen in time");
};

test("a source published while the old one runs is the one the publish reports, and it runs at once", async () => {
	await until(() => topic().slow.running === false);
	const before = await getData(harness, "slow/started", context);
	const old = runUpdate("slow", "asked");
	// The old source is loaded and running before the new one is published.
	await until(async () => (await getData(harness, "slow/started", context)) !== before);
	space("slow", SLOW("new"));
	const fresh = await readUpdaters();
	assert.deepEqual(fresh, ["slow"]);
	const reported = await runUpdate("slow", "published");
	assert.equal(reported.ok, true);
	assert.equal(await getData(harness, "slow/word", context), "new");
	assert.equal((await old).ok, true);
});

test("a followed file that changes during a run started by anyone is read by one more run", async () => {
	await until(() => topic().follower.running === false);
	const before = await getData(harness, "follower/started", context);
	const asked = runUpdate("follower", "asked");
	// It has read the file before the file changes.
	await until(async () => (await getData(harness, "follower/started", context)) !== before);
	appendFileSync(LOG, "one\ntwo\n");
	await asked;
	assert.equal(await getData(harness, "follower/lines", context), 0, "the run under way read the file before it changed");
	await until(async () => (await getData(harness, "follower/lines", context)) === 2);
});

test("an updater that could not be read is read again when the person asks", async () => {
	assert.match(topic().flaky.error ?? "", /busy/);
	rmSync(join(dir("flaky"), "broken"));
	const outcome = await runUpdate("flaky", "asked");
	assert.equal(outcome.ok, true, outcome.error ?? "");
	assert.equal(await getData(harness, "flaky/ok", context), true);
	assert.equal(topic().flaky.error, null);
});

test("storing the secret a failing updater names runs it again", async () => {
	await until(() => topic().keyed.running === false && topic().keyed.error !== null);
	setSecret("svc", "k-123");
	await until(async () => (await getData(harness, "keyed/key", context)) === "k-123");
	await until(() => topic().keyed.error === null);
});

test("times from a clock that was ahead are now", () => {
	const now = Date.now();
	const kept = { ranAt: now + 86_400_000, okAt: now + 86_400_000, seenAt: now - 5, failures: 0, keys: [] };
	assert.equal(settleClock(kept, now), true);
	assert.deepEqual([kept.ranAt, kept.okAt, kept.seenAt], [now, now, now - 5]);
	assert.equal(settleClock(kept, now), false);
});

test("an updater keeps a sign-in it renewed, and may replace no other secret", async () => {
	setSecret("token", "first-value");
	await until(() => topic().renews.running === false);
	setSecret("token", "again-value");
	const ran = await runUpdate("renews", "asked");
	assert.equal(ran.ok, true, ran.error ?? "");
	assert.equal(await getData(harness, "renews/was", context), "again-value");
	assert.equal(await getData(harness, "renews/now", context), "again-value-next");
	assert.equal(getSecret("token"), "again-value-next");
	assert.notEqual(getSecret("svc"), "stolen");
	assert.match(ran.log ?? "", /not among this updater's/);
	assert.doesNotMatch(ran.log ?? "", /again-value/, "neither value is in what it printed");
});

test("an updater taken away while it runs writes nothing more over what came after", async () => {
	await until(() => topic().slow.running === false);
	const before = await getData(harness, "slow/started", context);
	const run = runUpdate("slow", "asked");
	await until(async () => (await getData(harness, "slow/started", context)) !== before);
	rmSync(join(dir("slow"), "update.js"));
	await readUpdaters();
	await setData(harness, "slow/word", "mine", context);
	assert.equal((await run).ok, false);
	assert.equal(await getData(harness, "slow/word", context), "mine");
});
