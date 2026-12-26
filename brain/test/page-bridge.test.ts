// What a space's web page may ask the app (`pages.ts`): the data and who changed it, the device it is on, work for the
// space's conversation marked as the page's, and keeping what it made as an upload; never a command, a secret or
// opening a file. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Agent, request as httpRequest } from "node:http";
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
handle("data.commit", (params) => ({ ok: true, changed: (params.writes as { key: string }[]).map((one) => one.key) }));
for (const refused of ["commands.run", "secrets.set", "files.open", "agent.run", "agent.here", "app.history", "data.delete"])
	handle(refused, () => "ran");
seed("changes", { n: 0, recent: [] });
// The brain's own `watch` (main.ts) is not loaded here: a stand-in waits on the topic as it does, so what is tried is
// the gate and the socket.
const { wait } = await import("../src/topics.ts");
handle("watch", (params) => wait(String(params.topic), Number(params.rev ?? 0)) as never);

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

test("a page's bridge saves several things as one; an answer that is lost is an unknown outcome, never sent again", async () => {
	const source = readFileSync(new URL("../../seed/lib/spaces.js", import.meta.url), "utf8");
	const asked: { url: string; body: any }[] = [];
	let lost = false;
	const window: any = {};
	const run = new Function("window", "document", "location", "fetch", "WebSocket", "addEventListener", `${source}\nreturn window.spaces ?? spaces;`);
	const spaces = run(window, { currentScript: { src: `${root}/spaces.js` }, documentElement: { style: { setProperty() {} } }, addEventListener() {} }, { pathname: "/x/spaces/rec/web/index.html" },
		async (url: string, options: RequestInit) => {
			if (!url.includes("/call/")) return new Response("{}");
			asked.push({ url, body: JSON.parse(String(options.body)) });
			if (lost) throw new Error("gone");
			return fetch(url, options);
		}, undefined, () => {});
	const request = { expect: [{ key: "rec/items", id: "a", fields: { done: undefined } }], writes: [{ key: "rec/items", set: [] }] };
	assert.deepEqual(await spaces.data.commit(request), { ok: true, changed: ["rec/items"] });
	assert.deepEqual(asked.at(-1)!.body.expect, [{ key: "rec/items", id: "a", fields: { done: null } }]);
	lost = true;
	const count = asked.length;
	await assert.rejects(spaces.data.commit(request), { name: "SaveOutcomeUnknown" });
	assert.equal(asked.length, count + 1);
});

test("a page follows over one socket, so many follows hold no connection a page needs to load", async (t) => {
	const socket = new WebSocket(`${root.replace(/^http/, "ws")}/follow`);
	const got: any[] = [];
	const arrived = (count: number) =>
		new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`only ${got.length} of ${count} messages`)), 3000);
			const check = () => (got.length >= count ? (clearTimeout(timer), resolve()) : setTimeout(check, 10));
			check();
		});
	socket.onmessage = (event) => got.push(JSON.parse(String(event.data)));
	await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)));
	t.after(() => socket.close());
	// Ten follows on one socket: each answers with the value now, then with each change.
	for (let id = 1; id <= 10; id++) socket.send(JSON.stringify({ id, topic: "changes", rev: 0 }));
	await arrived(10);
	assert.deepEqual(new Set(got.map((one) => one.id)).size, 10);
	// A file of a page still loads at once while they wait.
	writeFileSync(join(home, "live", "spaces", "rec", "web", "index.html"), "<p>rec</p>");
	assert.equal((await fetch(`${root}/spaces/rec/web/index.html`)).status, 200);
	socket.send(JSON.stringify({ id: 3, stop: true }));
	await new Promise((resolve) => setTimeout(resolve, 50));
	publish("changes", { n: 2, recent: [] });
	await arrived(19);
	assert.equal(got.filter((one) => one.value?.n === 2).length, 9, "a stopped follow hears nothing more");
	assert.ok(!got.slice(10).some((one) => one.id === 3));
	// A topic a page may not follow is refused, as by a request.
	socket.send(JSON.stringify({ id: 11, topic: "settings", rev: 0 }));
	await arrived(20);
	assert.match(got.at(-1).error, /follows data only/);
	socket.close();
	// Without the token there is no socket.
	const stranger = new WebSocket(`${root.replace(/^http/, "ws").replace(/\/[^/]+$/, "/nope")}/follow`);
	await new Promise<void>((resolve) => ((stranger.onerror = () => resolve()), (stranger.onopen = () => resolve())));
	assert.notEqual(stranger.readyState, WebSocket.OPEN);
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
	const asked = sent.at(-1) as { text: string; space: string; files: string[]; shown: string; fresh?: boolean };
	assert.deepEqual([asked.fresh, used], [true, []], "in one request: a clear before it could be used up by another message");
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

test("a plain request follows a page's subscriptions as a batch", async () => {
	const topics = ["changes", ...Array.from({ length: 6 }, (_, i) => `data/sample/${i}`)];
	const batch = topics.map((topic, id) => ({ topic, id, rev: 0 }));
	const first = await post("follow", batch);
	assert.equal(first.status, 200);
	assert.equal(first.result.length, batch.length);
	for (const one of first.result) batch[one.id].rev = one.rev;
	assert.equal((await post("follow", [...batch, { id: 8, topic: "settings", rev: 0 }])).status, 403);

	const { followers } = await import("../src/topics.ts");
	const before = followers().changes ?? 0;
	const next = post("follow", batch);
	// Wait until the batch is actually held, not just sent: an immediate snapshot wouldn't prove wake-up works.
	const deadline = Date.now() + 2000;
	while ((followers().changes ?? 0) <= before && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
	assert.equal(followers().changes, before + 1);
	writeFileSync(join(home, "live", "spaces", "rec", "web", "index.html"), "<p>ready</p>");
	const file = await fetch(`${root}/spaces/rec/web/index.html`);
	assert.equal(file.status, 200);
	publish(topics[2], "updated");
	publish("changes", { n: 3, recent: [] });
	const result = await next;
	assert.deepEqual(result.result, [
		{ id: 0, value: { n: 3, recent: [] }, rev: batch[0].rev + 1 },
		{ id: 2, value: "updated", rev: batch[2].rev + 1 },
	]);
});


test("even six parked pages yield their HTTP slots without any data changing", async (t) => {
	const pool = new Agent({ maxSockets: 6 }); // WebKit's per-origin limit, shared by every page.
	t.after(() => pool.destroy());
	const send = (path: string, data?: string) => new Promise<number>((resolve, reject) => {
		const request = httpRequest(`${root}/${path}`, {
			agent: pool, method: data ? "POST" : "GET", signal: AbortSignal.timeout(9000),
		}, response => {
			response.resume();
			response.on("end", () => resolve(response.statusCode!));
		});
		request.on("error", reject).end(data);
	});
	const { rev } = (await post("call/watch", { topic: "changes", rev: 0 })).result;
	const batch = JSON.stringify([{ id: 1, topic: "changes", rev }]);
	writeFileSync(join(home, "live", "spaces", "rec", "web", "index.html"), "<p>ready</p>");
	const parked = Array.from({ length: 6 }, () => send("follow", batch));
	const results = await Promise.all([...parked, send("spaces/rec/web/index.html")]);
	assert.deepEqual(results, Array(7).fill(200));
});
