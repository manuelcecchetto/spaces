import assert from "node:assert/strict";
import { createHash, randomInt } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import type { Pairing } from "../src/paired.ts";
import type { Json } from "../src/rpc.ts";

async function until(check: () => Promise<boolean>) {
	const end = Date.now() + 8000;
	while (!await check()) {
		assert.ok(Date.now() < end, `Timed out: ${check}`);
		await pause(40);
	}
}

test("a phone uses only the spaces passed on by its computer", { timeout: 50000 }, async t => {
	const dir = mkdtempSync(join(tmpdir(), "through-"));
	process.env.SPACES_HOME = join(dir, "Phone");
	const { askPaired, closePaired, computerId } = await import("../src/paired.ts");
	const workers = new Set<Worker>();
	t.after(async () => {
		closePaired();
		await Promise.all([...workers].map(worker => worker.terminate()));
		rmSync(dir, { recursive: true, force: true });
	});
	const port = randomInt(40000, 59000);
	function brain(name: string, port: number) {
		const home = join(dir, name);
		for (const space of ["board", "private"]) {
			const path = join(home, "live", "spaces", space);
			mkdirSync(join(path, "web"), { recursive: true });
			writeFileSync(join(path, "main.js"), `export const name = "${space}";\n`);
			writeFileSync(join(path, "web", "index.html"), space);
		}
		const worker = new Worker(new URL("./through-peer.ts", import.meta.url), {
			env: { ...process.env, SPACES_HOME: home, SPACES_REMOTE_PORT: String(port) },
		});
		workers.add(worker);
		async function call(method: string, params = {}) {
			worker.postMessage({ method, params });
			const [{ error, result }] = await once(worker, "message");
			if (error) throw Error(error);
			return result;
		}
		return { call, stop: () => worker.terminate() };
	}
	const link = (side: string, pairing: Pairing) => {
		mkdirSync(join(dir, side), { recursive: true });
		const { id, key, host, port } = pairing;
		writeFileSync(join(dir, side, "pairing.json"), JSON.stringify({ host, port, id, key, hosts: ["127.0.0.1"], name: "Desk" }));
	};
	let b = brain("Source", port);
	const desk = await b.call("remote.pair");
	link("Desk Client", desk);
	const share = { device: desk.id, space: "board" };
	await b.call("spaces.showOn", share);
	const a = brain("Desk", port + 1);
	const phone = await a.call("remote.pair", { name: "Phone" });
	const other = await a.call("remote.pair", { name: "Other" });
	link("Phone Client", phone);
	link("Phone Client 2", other);
	const computer = createHash("sha256").update(desk.host).digest("hex");
	assert.equal(computerId({ ...desk, id: "another-pairing" }), computer);
	const device = phone.id;
	const grant = (on: boolean) => a.call("spaces.passOn", { device, on });
	const call = (method: string, params: Record<string, Json> = {}, side = "Phone Client") => askPaired(side, "through.call", { computer, method, params });
	const topic = `through/${device}`;
	const list = async () => (await askPaired("Phone Client", "watch", { topic }) as { value: any[] }).value;
	await assert.rejects(grant(true), /Share everything/);
	await a.call("spaces.shareAll", { device, all: true });
	await a.call("spaces.shareAll", { device: other.id, all: true });
	assert.deepEqual(await list(), []);
	await assert.rejects(call("remote.me"), /not enabled/);
	await assert.rejects(askPaired("Phone Client", "spaces.passOn", { device, on: true }), /another device/);
	await grant(true);
	await assert.rejects(askPaired("Phone Client", "watch.cancel", { id: 0 }), /unknown method watch.cancel/);
	assert.equal((await a.call("spaces.sharing"))[0].through, true);
	await until(async () => (await list())[0]?.online);
	assert.deepEqual(await list(), [{ computer, name: "Desk", online: true, spaces: [{ space: "board", name: "board", icon: null }] }]);
	assert.equal((await askPaired("Phone Client 2", "watch", { topic }) as any).value, null);
	await assert.rejects(call("remote.me", {}, "Phone Client 2"), /not enabled/);
	await assert.rejects(askPaired("Phone Client", "through.call", { computer: "elsewhere", method: "remote.me" }), /Unknown computer/);
	await until(async () => (await b.call("followers"))[`shown/${desk.id}`] === 1);
	await t.test("refused spellings send no frames, even to a source that would refuse them too", async () => {
		const before = await b.call("frames");
		const refused = async (method: string, params: Record<string, Json> = {}) => {
			await assert.rejects(call(method, params), /Cannot pass on/, `${method} ${JSON.stringify(params)}`);
		};
		for (const method of ["remote.pair", "commands.run", "files.read", "chat.send", "multiplayer.configure", "Watch", "DATA.get", "pages.Request", "remote.file ", "watch.cancel"])
			await refused(method);
		await refused("through.call", { computer, method: "remote.me" });
		for (const topic of ["chats", "chat/1", "runs", "stage", `stage/${desk.id}`, `look/${desk.id}`, `through/${desk.id}`, `shown/${device}`, "Data/board/count"])
			await refused("watch", { topic });
		for (const method of ["remote.file", "remote.files"]) for (const root of ["home", "LIVE", "live/..", "", null, ["uploads"]])
			await refused(method, { root, path: "main.js" });
		for (const method of ["PUT", "PATCH", "DELETE", "get", "post", "OPTIONS"])
			await refused("pages.request", { path: "/token/call/data.get", method });
		for (const method of ["GET", "HEAD", "POST"]) for (const path of ["here", "%68ere", "call/through.call", "call/watch", "call/data%2Eget", "call/../here", "spaces/board/web/../here", "uploads/%2e%2e/here", "uploads/a%2fb", "uploads/./item", "uploads/a\\b"])
			await refused("pages.request", { path: `/token/${path}`, method });
		await refused("pages.request", { path: "/token/here" });
		assert.equal(await b.call("frames"), before);
	});
	assert.equal((await call("remote.me") as any).id, desk.id);
	const key = "board/count";
	await call("data.set", { key, value: 3 });
	assert.equal(await b.call("data.get", { key }), 3);
	assert.equal(await call("data.get", { key }), 3);
	assert.deepEqual(await call("data.commit", { expect: [{ key, value: 2 }], writes: [{ key, set: 0 }] }),
		{ ok: false, conflicts: [{ key, now: 3 }] });
	await assert.rejects(call("data.get", { key: "private/count" }), { message: '"private/count" is not shared with this device.' });
	assert.equal((await call("data.keys") as any[])[0].by, desk.id);
	await t.test("agent receipts pass through with the source’s visibility and session checks", async () => {
		const key = "board/drawing";
		await b.call("data.set", { key, value: {} });
		await b.call("multiplayer.configure", { key, writers: [desk.id] });
		const { token, generation } = await call("multiplayer.read", { key }) as any;
		assert.deepEqual(await call("multiplayer.agentGestures", { key, token, generation }), []);
		await assert.rejects(call("multiplayer.agentGestures", { key, generation }), /Session changed/);
		await assert.rejects(call("multiplayer.agentGestures", { key: "private/drawing", token, generation }), /not shared/);
		await assert.rejects(call("multiplayer.agent", { key, chat: 1 }), /Cannot pass on/);
	});
	const base = new URL(String(await askPaired("Phone Client", "through.call", { computer, method: "pages.root", params: null }))).pathname;
	const page = await call("pages.request", { path: `${base}/spaces/board/web/index.html`, method: "GET" }) as any;
	assert.equal(Buffer.from(page.body, "base64").toString(), "board");
	await assert.rejects(call("pages.request", { path: `${base}/here`, method: "POST" }), /Cannot pass on/);
	const pageRead = await call("pages.request", { path: `${base}/call/data.get`, method: "POST", body: Buffer.from(JSON.stringify({ key })).toString("base64") }) as any;
	assert.equal(JSON.parse(Buffer.from(pageRead.body, "base64").toString()).result, 3);
	assert.ok(await call("remote.files", { root: "live" }));
	await assert.rejects(call("remote.files"), /no files named/);
	const picture = "abcdef12-photo.jpg";
	mkdirSync(join(dir, "Source", "uploads"));
	writeFileSync(join(dir, "Source", "uploads", picture), Buffer.alloc(25 * 1024 * 1024, 17));
	await b.call("data.set", { key: "board/photo", value: `uploads/${picture}` });
	const bytes = Buffer.from(String(await call("remote.file", { root: "uploads", path: picture })), "base64");
	assert.equal(bytes.length, 25 * 1024 * 1024);
	assert.equal(bytes.at(-1), 17);
	const image = await call("pages.request", { path: `${base}/uploads/${picture}`, method: "GET" }) as { body: string };
	assert.ok(bytes.equals(Buffer.from(image.body, "base64")));
	const data = `data/${key}`;
	const watch = (rev = 0) => call("watch", { topic: data, rev }) as Promise<{ rev: number; value: number }>;
	const waiting = (n: number) => until(async () => ((await b.call("followers"))[data] ?? 0) === n);
	let { rev } = await watch();
	await a.call("clock");
	const live = watch(rev);
	void live.catch(() => undefined);
	await waiting(1);
	assert.equal((await b.call("remote.devices"))[0].connections.length, 1);
	await a.call("advance"); // A quiet watch outlives the ordinary 20-second request timer.
	assert.deepEqual(await call("data.commit", { expect: [{ key, value: 3 }], writes: [{ key, set: 4 }] }), { ok: true, changed: [key] });
	assert.equal((await live).value, 4);
	rev = (await watch()).rev;
	await a.call("spaces.passOn", { device: other.id, on: true });
	const survivor = call("watch", { topic: data, rev }, "Phone Client 2");
	const revoked = assert.rejects(watch(rev), /not enabled/);
	// Round trips on both links fence the watches before counting source waiters.
	await call("remote.me");
	await call("remote.me", {}, "Phone Client 2");
	assert.equal((await b.call("followers"))[data], 1);
	assert.equal((await call("watch", { topic: data, rev, epoch: "previous" }) as any).value, 4);
	await grant(false);
	await revoked;
	await waiting(1);
	await b.call("data.set", { key, value: 5 });
	assert.equal((await survivor as any).value, 5);
	await a.call("spaces.passOn", { device: other.id, on: false });
	assert.deepEqual(await list(), []);
	await grant(true);
	await until(async () => (await list())[0]?.online);
	rev = (await watch()).rev;
	const gone = assert.rejects(watch(rev), /closed/);
	await waiting(1);
	closePaired();
	await gone;
	// The abandoned wait stays at the source. Reconnecting joins it, without a cancel or another watch.
	await until(async () => !(await a.call("remote.devices"))[0].connected);
	const before = await b.call("frames");
	const hidden = assert.rejects(watch(rev), /not shared/);
	await waiting(1);
	await call("remote.me");
	assert.equal(await b.call("frames"), before + 1);
	await b.call("spaces.hideFrom", share);
	await hidden;
	await waiting(0);
	await until(async () => (await list())[0].spaces.length === 0);
	await assert.rejects(call("data.set", { key, value: 0 }), /not shared/);
	await b.call("spaces.showOn", share);
	const holdWrite = async () => {
		await b.call("hold");
		const answer = call("data.set", { key: "board/held", value: true }).catch(error => error.message);
		await until(async () => await b.call("writes") === 1);
		return { answer };
	};
	await t.test("a reply gets twenty seconds of silence, not twenty seconds in total", async () => {
		await a.call("clock");
		const slow = await holdWrite();
		await a.call("tick", { ms: 15_000 });
		await call("remote.me"); // More bytes on this session, while the first answer is outstanding.
		await a.call("tick", { ms: 6_000 });
		await b.call("release");
		const result = await slow.answer;
		const silent = await holdWrite();
		await a.call("advance");
		assert.match(await silent.answer, /did not answer in time/);
		await b.call("release");
		assert.equal(result, null);
	});
	await t.test("grant withdrawal after sending is not a refusal or permission to replay", async () => {
		const { answer } = await holdWrite();
		await grant(false);
		await assert.rejects(call("data.set", { key, value: 0 }), /not enabled/);
		await grant(true);
		await until(async () => (await list())[0]?.online);
		await b.call("release");
		await call("remote.me");
		assert.equal(await b.call("writes"), 1);
		assert.match(await answer, /not known whether.*saved/);
	});
	await b.stop();
	await until(async () => !(await list())[0].online);
	await assert.rejects(call("remote.me"), /offline/);
	b = brain("Source", port);
	await b.call("older");
	link("Phone Client 3", desk);
	await assert.rejects(askPaired("Phone Client 3", "remote.me"), { message: "unknown method remote.me" });
	closePaired();
	await until(async () => (await list())[0].online);
	await assert.rejects(call("remote.me"), { message: "unknown method remote.me" });
	await assert.rejects(call("data.commit", { writes: [{ key, set: 99 }] }), { message: "unknown method data.commit" });
	assert.equal(await call("data.get", { key }), 5);
	await a.call("spaces.hideFrom", { device, space: "private" });
	assert.deepEqual(await list(), []);
	await assert.rejects(grant(true), /Share everything/);
	await a.call("spaces.showOn", { device, space: "private" });
	await assert.rejects(call("remote.me"), /not enabled/);
	await grant(true);
	await until(async () => (await list())[0]?.online);
	const { answer } = await holdWrite();
	rmSync(join(dir, "Desk Client", "pairing.json"));
	await until(async () => !(await list()).length);
	assert.match(await answer, /not known whether.*saved/);
	await until(async () => !(await b.call("remote.devices"))[0].connected);
	await b.call("release");
	link("Desk Client", desk);
	await until(async () => (await list())[0]?.online);
	const replacement = await holdWrite();
	link("Desk Client", { ...desk, host: "different" });
	await b.call("release"); // Delivery can beat the next pairing poll.
	assert.match(await replacement.answer, /not known whether.*saved/);
	await until(async () => (await list())[0]?.online && (await list())[0].computer !== computer);
	await assert.rejects(call("remote.me"), /Unknown computer/);
	// Same slot and device credentials, but a different host identity. Don't send even before the next poll.
	const stale = (await list())[0].computer;
	link("Desk Client", desk);
	await assert.rejects(askPaired("Phone Client", "through.call", { computer: stale, method: "data.set", params: { key, value: 77 } }), /Pairing changed|Unknown computer/);
	assert.equal(await b.call("data.get", { key }), 5);
});
