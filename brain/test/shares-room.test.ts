// Exercise the actual room's admission, persistence and delivery rules without Cloudflare or a network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

function room(mode: string) {
	const db = new DatabaseSync(":memory:");
	const sql = { exec(text: string, ...args: any[]) {
		const rows = db.prepare(text).all(...args);
		return { toArray: () => rows, one: () => rows[0] };
	} };
	const sockets: any[] = [];
	const ctx = { storage: { sql, setAlarm() {} }, getWebSockets: () => sockets };
	const source = readFileSync(new URL("../../share/relay/src/index.js", import.meta.url), "utf8");
	const Room = runInNewContext(source.replace(/^import .*|^export \{.*$/gm, "").replace("export default", "const worker =").replaceAll("export class", "class") + "\nRoom", {
		crypto, URL, Response, TextEncoder, DurableObject: class { ctx = ctx; },
	});
	const token = crypto.randomUUID();
	const room = new Room(ctx, { OWNER_TOKEN: token });
	room.setMeta({ mode, created: Date.now() });
	const request = (method: string, body?: any) => room.fetch(new Request("https://room.invalid/r/test", {
		method, headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body),
	}));
	async function connect(role: string) {
		const messages: any[] = [];
		const socket = { attachment: { role: null }, deserializeAttachment() { return this.attachment; },
			serializeAttachment(value: any) { this.attachment = value; }, send(text: string) { messages.push(JSON.parse(text)); },
			close(code: number) { messages.push({ code }); } };
		sockets.push(socket);
		const send = (message: any) => room.webSocketMessage(socket, JSON.stringify(message));
		await send({ t: "hello", role, token: role === "owner" ? token : null });
		return { messages, send };
	}
	return { room, connect, request, close: () => db.close() };
}

test("the owner receives the same room incarnation across reconnects", async () => {
	const r = room("coedit");
	try {
		for (let i = 0; i < 2; i++) assert.equal((await r.connect("owner")).messages[0].incarnation, r.room.meta().created);
	} finally { r.close(); }
});

test("Collect never serves the old snapshot or a late owner topic, even from an older sender", async () => {
	const r = room("coedit");
	try {
		const owner = await r.connect("owner");
		const topic = { t: "topic", id: "list", body: "sealed answers" };
		await owner.send(topic);
		await r.request("PUT", "old snapshot");
		assert.equal((await r.request("POST", { mode: "collect" })).status, 200);
		const visitor = await r.connect("visitor");
		await owner.send(topic);
		assert(!visitor.messages.some(m => m.t === "topic"));
		assert.deepEqual((await r.connect("visitor")).messages[0].topics, []);
		assert.equal((await r.request("GET")).status, 404);
	} finally { r.close(); }
});

test("the room holds accepted writes through pause and expiry; only the owner can drain them", async () => {
	const r = room("collect");
	try {
		await (await r.connect("visitor")).send({ t: "write", body: "answer" });
		await r.request("POST", { paused: true });
		const paused = await r.connect("owner");
		await paused.send({ t: "took", seq: 1 });
		assert.equal(r.room.pending().length, 1);
		await r.request("POST", { paused: false, expires: Date.now() - 1 });
		assert.equal((await r.connect("visitor")).messages[0].code, 4410);
		const back = await r.connect("owner");
		assert.equal(back.messages[0].pending[0].body, "answer");
		await back.send({ t: "took", seq: 1 });
		assert.equal(r.room.pending().length, 0);
	} finally { r.close(); }
});
