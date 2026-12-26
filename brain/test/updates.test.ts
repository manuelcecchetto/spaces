// The updaters as the brain runs them (`updates.ts`): one from before the fence keeps running unfenced until it is
// changed, the `updates` topic carries the whole last run and what each declared, an updater is told why it runs and
// how its last run went, it may call only an addition's methods, and `days` holds its schedule. Run:
// `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const home = mkdtempSync(join(tmpdir(), "updates-test-"));
process.env.SPACES_HOME = home;
const OUTSIDE = join(home, "outside.txt");
writeFileSync(OUTSIDE, "outside");
const space = (id: string, source: string) => {
	mkdirSync(join(home, "live", "spaces", id), { recursive: true });
	writeFileSync(join(home, "live", "spaces", id, "main.js"), `export const name = "${id}";`);
	writeFileSync(join(home, "live", "spaces", id, "update.js"), source);
};
// "old" ran under a brain before the fence: its record has no `fenced`. It reads a file it never declared.
const OLD = `import { readFileSync } from "node:fs"; export const every = "1h";
export default async function update({ data }) { await data.set("old/text", readFileSync(${JSON.stringify(OUTSIDE)}, "utf8")); }`;
space("old", OLD);
space("fresh", OLD.replaceAll("old/", "fresh/"));
space("told", `export const every = "1h"; export default async function update({ data, space, why, last }) { await data.set("told/ctx", { space, why, last: last === null ? null : last.why }); }`);
space("caller", `export const every = "1h"; export default async function update({ data, call }) {
	const out = { added: await call("probe.twice", { n: 21 }) };
	for (const method of ["agent.run", "commands.run", "secrets.set", "data.get", "probe.missing"]) {
		try { await call(method, {}); out[method] = "answered"; } catch (error) { out[method] = /only a method an addition/.test(error.message) ? "refused" : error.message; }
	}
	await data.set("caller/out", out);
}`);
space("saver", `export const every = "1h"; export default async function update({ data }) {
	await data.set("saver/seen", null); // it ran once when the brain started
	const fresh = [await data.insert("saver/seen", { id: "a" }), await data.insert("saver/seen", { id: "a" })];
	const saved = await data.commit({ expect: [{ key: "saver/seen", id: "a", fields: { read: undefined } }, { key: "told/none", value: null }], writes: [{ key: "saver/seen", edit: { id: "a", set: { read: true } } }, { key: "saver/same", set: null }] });
	const late = await data.commit({ expect: [{ key: "saver/seen", id: "a", fields: { read: undefined } }], writes: [{ key: "saver/seen", set: [] }] });
	const other = await data.commit({ writes: [{ key: "saver/seen", set: [] }, { key: "told/none", set: 1 }] }).catch((error) => error.message);
	await data.set("saver/out", { fresh, saved, late, other });
}`);
space("weekdays", `export const at = "09:00"; export const days = ["mon", "tue", "wed", "thu", "fri"]; export const retries = ["3m"]; export const timeout = "30s";
export default async function update() {}`);
writeFileSync(
	join(home, "updates.json"),
	JSON.stringify({ old: { hash: createHash("sha256").update(OLD).digest("hex"), failures: 0, keys: [], ranAt: 0 } }),
);
mkdirSync(join(home, "live", "brain"), { recursive: true });
writeFileSync(join(home, "live", "brain", "probe.mjs"), `export default function (brain) { brain.method("twice", ({ n }) => n * 2); }`);

const harness = await Harness.open(await openNodeSqliteStorage(join(home, "brain.sqlite")), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
after(async () => {
	await harness.close(context);
	rmSync(home, { recursive: true, force: true });
});

const { startAdditions, loadAdditions } = await import("../src/additions.ts");
startAdditions({ install() {}, uninstall() {} } as never, { workOf: () => ({ cwd: "/", instructions: null }), move: async () => undefined, goOn: async () => undefined, spaceOf: () => undefined, windowOf: () => undefined });
await loadAdditions("one");
const { getData } = await import("../src/data.ts");
const { current } = await import("../src/topics.ts");
const { next, runUpdate, startUpdates } = await import("../src/updates.ts");
await startUpdates({ harness: () => harness, context, notifications: () => false });
type Record = { fenced: boolean; unfenced: string | null; fence: string; needs: unknown; last: { ok: boolean; why: string; log: string; wrote: string[]; changed: string[]; ms: number } | null; days: number[] | null; retries: number[] | null; timeout: number | null };
const topic = () => current("updates").value as unknown as { [space: string]: Record };

test("one from before the fence runs as it did; a new one is fenced and told which export to add", async () => {
	const old = await runUpdate("old");
	assert.equal(old.ok, true, old.error ?? "");
	assert.equal(await getData(harness, "old/text", context), "outside");
	assert.equal(topic().old.fenced, false);
	assert.equal(topic().old.unfenced, "before");
	const fresh = await runUpdate("fresh");
	assert.equal(fresh.ok, false);
	assert.match(fresh.error ?? "", /export const reads = \[/);
	assert.equal(topic().fresh.fenced, true);
	assert.equal(topic().fresh.unfenced, null);
	// The mark is kept between starts, and is not given again once taken away.
	assert.equal((JSON.parse(readFileSync(join(home, "updates.json"), "utf8")) as { [space: string]: { before?: boolean; fenced?: boolean } }).old.before, true);
});

test("an updater is told its space, why it runs and how its last run went; the topic carries the whole run", async () => {
	await runUpdate("told");
	const second = await runUpdate("told", "asked");
	assert.equal(second.ok, true, second.error ?? "");
	const ctx = (await getData(harness, "told/ctx", context)) as { space: string; why: string; last: string | null };
	assert.equal(ctx.space, "told");
	assert.equal(ctx.why, "asked");
	assert.ok(ctx.last === "published" || ctx.last === "asked", String(ctx.last));
	const last = topic().told.last;
	assert.equal(last?.why, "asked");
	assert.deepEqual(last?.wrote, ["told/ctx"]);
	assert.equal(typeof last?.ms, "number");
	assert.equal(typeof last?.log, "string");
	assert.deepEqual(topic().told.needs, { reads: [], writes: [], runs: false, env: [] });
	assert.match(topic().told.fence, /reaches only its own folder/);
});

test("it may call an addition's methods and nothing else", async () => {
	const outcome = await runUpdate("caller");
	assert.equal(outcome.ok, true, outcome.error ?? "");
	assert.deepEqual(await getData(harness, "caller/out", context), {
		added: 42,
		"agent.run": "refused",
		"commands.run": "refused",
		"secrets.set": "refused",
		"data.get": "refused",
		"probe.missing": "refused",
	});
});

test("it adds only what is new and saves several of its own keys as one, never another space's", async () => {
	const outcome = await runUpdate("saver");
	assert.equal(outcome.ok, true, outcome.error ?? "");
	const out = (await getData(harness, "saver/out", context)) as { [field: string]: any };
	assert.deepEqual(out.fresh, [true, false]);
	assert.deepEqual(out.saved, { ok: true, changed: ["saver/seen"] });
	assert.deepEqual(out.late, { ok: false, conflicts: [{ key: "saver/seen", id: "a", now: { id: "a", read: true } }] });
	assert.match(out.other, /writes only its own space's keys/);
	assert.deepEqual(await getData(harness, "saver/seen", context), [{ id: "a", read: true }]);
	assert.equal(await getData(harness, "told/none", context), null);
	assert.ok(topic().saver.last!.changed.includes("saver/seen"));
});

test("days, retries and timeout are its own, and the topic says them", () => {
	const record = topic().weekdays;
	assert.deepEqual(record.days, [1, 2, 3, 4, 5]);
	assert.deepEqual(record.retries, [3 * 60_000]);
	assert.equal(record.timeout, 30_000);
	const plan = { at: ["09:00"], days: [1, 2, 3, 4, 5], retries: [3 * 60_000], timeout: 30_000, secrets: [], needs: { reads: [], writes: [], runs: false, env: [] }, label: "" };
	const friday = new Date(2026, 10, 27, 10, 0).getTime();
	assert.equal(new Date(next(plan, { ranAt: friday, failures: 0, keys: [] }).at).getDay(), 1, "Friday after nine waits for Monday");
	assert.equal(new Date(next(plan, { ranAt: friday, failures: 0, keys: [] }).at).getHours(), 9);
	// A retry finishes a run that was due, whatever the day.
	assert.deepEqual(next(plan, { ranAt: friday, failures: 1, keys: [] }), { at: friday + 3 * 60_000, why: "retry" });
	const hourly = { ...plan, at: undefined, every: 60 * 60_000, days: [1] };
	const saturday = new Date(2026, 10, 28, 10, 0).getTime();
	const monday = new Date(next(hourly, { ranAt: saturday, failures: 0, keys: [] }).at);
	assert.deepEqual([monday.getDay(), monday.getHours()], [1, 0]);
	// Without days: as before, every hour; and today's retries.
	assert.equal(next({ ...hourly, days: undefined }, { ranAt: saturday, failures: 0, keys: [] }).at, saturday + 60 * 60_000);
});
