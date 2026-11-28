// What a space's web page may ask the app (`pages.ts`): the data and who changed it, the device it is on, work for the
// space's conversation marked as the page's, and keeping what it made as an upload; never a command, a secret or
// opening a file. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "page-bridge-"));
process.env.SPACES_HOME = home;
mkdirSync(join(home, "live", "spaces", "rec", "web"), { recursive: true });
writeFileSync(join(home, "live", "spaces", "rec", "main.js"), "export default class Rec extends View {}\n");

const { handle } = await import("../src/rpc.ts");
const { seed, publish } = await import("../src/topics.ts");
const { pagesRoot } = await import("../src/pages.ts");
after(() => rmSync(home, { recursive: true, force: true }));

const sent: Record<string, unknown>[] = [];
const used: unknown[] = [];
handle("chat.send", (params) => (sent.push(params), 41));
handle("chat.use", (params) => (used.push(params.space), null));
handle("data.about", (params) => ({ by: "device-1", at: 5, key: params.key ?? null }));
handle("remote.me", () => ({ id: "host", name: "Mac", profile: {} }));
for (const refused of ["commands.run", "secrets.set", "files.open", "agent.run", "agent.here", "app.history", "data.delete"])
	handle(refused, () => "ran");
seed("changes", { n: 0, recent: [] });
// The brain's own `watch` (main.ts) is not loaded here: a stand-in answers with the topic, so what is tried is the gate.
const { current } = await import("../src/topics.ts");
handle("watch", (params) => current(String(params.topic)) as never);

const root = await pagesRoot();
async function post(path: string, body: unknown, raw = false): Promise<{ status: number; result?: any; error?: string }> {
	const response = await fetch(`${root}/${path}`, { method: "POST", body: raw ? (body as BodyInit) : JSON.stringify(body) });
	return { status: response.status, ...((await response.json()) as object) };
}

test("a page reads who changed a key and which device it is on, and follows the changes", async () => {
	assert.deepEqual((await post("call/data.about", { key: "rec/items" })).result, { by: "device-1", at: 5, key: "rec/items" });
	assert.equal((await post("call/remote.me", {})).result.id, "host");
	publish("changes", { n: 1, recent: [{ n: 1, key: "rec/items", by: "host", at: 1 }] });
	const watched = await post("call/watch", { topic: "changes", rev: 0 });
	assert.equal(watched.result.value.n, 1);
	assert.equal((await post("call/watch", { topic: "settings", rev: 0 })).status, 403);
});

test("a page still cannot run a command, read a secret, open a file or start the agent another way", async () => {
	for (const method of ["commands.run", "secrets.set", "files.open", "agent.run", "agent.here", "app.history", "data.delete"]) {
		const answer = await post(`call/${method}`, {});
		assert.equal(answer.status, 403, method);
		assert.match(answer.error ?? "", /cannot call/);
	}
});

test("a page sends work to its space's conversation, marked as the page's and not the person's", async () => {
	const answer = await post("here", { space: "rec", prompt: "Summarise this recording", files: ["uploads/a.webm", 3], fresh: true });
	assert.equal(answer.result, 41);
	assert.deepEqual(used, ["rec"]);
	const asked = sent.at(-1) as { text: string; space: string; files: string[]; shown: string };
	assert.equal(asked.space, "rec");
	assert.deepEqual(asked.files, ["uploads/a.webm"]);
	assert.equal(asked.shown, "Summarise this recording");
	assert.match(asked.text, /^\[Sent by the web page of the space "rec".*not typed by the person/);
	assert.ok(asked.text.endsWith("Summarise this recording"));
	assert.equal((await post("here", { space: "nope", prompt: "x" })).status, 400);
	assert.equal((await post("here", { space: "rec", prompt: "" })).status, 400);
	assert.equal((await post("here", { space: "rec", prompt: "x".repeat(100_001) })).status, 400);
});

test("a page keeps what it made as an upload, by a plain name", async () => {
	const kept = await post("keep?name=take%201.webm", "sound bytes", true);
	assert.equal(kept.status, 200);
	assert.match(kept.result.src, /^uploads\/[0-9a-f]{8}-take 1\.webm$/);
	assert.equal(readFileSync(kept.result.path, "utf8"), "sound bytes");
	assert.equal(kept.result.from, undefined, "no file of the person's is behind it");
	for (const name of ["", "../x.txt", ".hidden", "a/b.txt"]) assert.equal((await post(`keep?name=${encodeURIComponent(name)}`, "x", true)).status, 400, name);
});

test("the bridge offers it to the page", () => {
	const bridge = readFileSync(new URL("../../seed/lib/spaces.js", import.meta.url), "utf8");
	for (const part of ["about: (key)", "changes: (onValue)", "me: () =>", 'post(\n          "here"', "async keep(name, data)"]) assert.ok(bridge.includes(part), part);
});
