// What a live link takes from its visitors when the owner's computer comes back (`seed/brain/shares.mjs`), against a
// stand-in for the relay's socket: every waiting change is taken, in order, whole. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { commitData, deliverData, getData, setData } from "../src/data.ts";
import { after, test } from "node:test";
// @ts-ignore: a seed addition, plain JavaScript
import shares from "../../seed/brain/shares.mjs";
// @ts-ignore: the relay's page, plain JavaScript
import { decryptJson, encryptJson, keysOf, newSecret } from "../../share/relay/web/crypto.js";

const root = mkdtempSync(join(tmpdir(), "shares-back-"));
const store = await Harness.open(await openNodeSqliteStorage(join(root, "test.sqlite")), {
	registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined,
} as never, context);
after(async () => { await store.close(context); rmSync(root, { recursive: true, force: true }); });
type Sent = { body: string; t: string; seq: number; refused?: number[] };
class Socket {
	static last: Socket | undefined;
	readyState = 1; sent: Sent[] = [];
	onopen?: () => void; onmessage?: (event: { data: string }) => void; onclose?: (event: object) => void;
	constructor() { Socket.last = this; setImmediate(() => this.onopen?.()); }
	send(text: string) { this.sent.push(JSON.parse(text)); }
	close() { this.readyState = 3; }
	give(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
}
const until = async (what: () => boolean) => {
	for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (what()) return;
	assert.fail("it did not happen in time");
};

async function open(mode: string, extra: object = {}, data: Record<string, any> = {}, intercept?: (name: string, args: any, writer: any) => any) {
	const saved = globalThis.WebSocket;
	(globalThis as any).WebSocket = Socket;
	Socket.last = undefined;
	const secret = newSecret();
	const values: Record<string, any> = { "shares/list": [{ id: "s", space: "harbor", room: "r", mode, keys: ["harbor/list"], owner: "o", secret, relay: "http://relay.invalid", ...extra }], ...data };
	const methods: Record<string, (args: any) => Promise<any>> = {};
	const stops: (() => void)[] = [];
	const follows: Record<string, (value: any) => void> = {};
	const state = { value: {} as any, get: () => state.value, set: (v: any) => (state.value = v) };
	const slow = () => new Promise((r) => setTimeout(r, intercept ? 0 : 15));
	const brain: any = {
		app: root, home: root, topic: () => state, secret: () => undefined, follow: (topic: string, on: (value: any) => void) => void (follows[topic] = on), every() {}, instructions() {}, onStop: (f: () => void) => stops.push(f),
		method: (name: string, run: any) => (methods[name] = run),
		async call(name: string, args: any, writer: any) {
			await slow();
			const answer = intercept?.(name, args, writer);
			if (answer !== undefined) return answer;
			// Run the real comparison, delivery journal and all-or-nothing writes on the fixture's current values.
			if (name === "data.commit" || name === "data.deliver") {
				const keys = new Set<string>(args.key ? [args.key] : [...args.expect, ...args.writes].map(w => w.key));
				for (const key of keys) await setData(store, key, values[key] ?? null, context);
				const result = name === "data.commit" ? await commitData(store, args, context)
					: await deliverData(store, args.key, args.records, args.stream, args.seq, context, args.digest);
				for (const key of keys) values[key] = await getData(store, key, context);
				return result;
			}
			if (name === "data.get") return values[args.key] ?? null;
			if (name === "data.set") return void (values[args.key] = args.value);
			if (name === "data.add") return (values[args.key] = [...(values[args.key] ?? []), ...args.records]), true;
			if (name === "data.edit") return void (values[args.key] = values[args.key].map((row: any) => ({ ...row, ...args.edits.find((e: any) => e.id === row.id)?.set })));
			if (name === "data.keys") return Object.keys(values).map((key) => ({ key }));
			return null;
		},
	};
	shares(brain);
	await until(() => Socket.last?.sent.some((one) => one.t === "hello") === true);
	const box = (await keysOf(values["shares/list"][0].secret)).box;
	return { box, socket: Socket.last as unknown as Socket, values, methods, follows, seal: (body: object) => encryptJson(box, body), done: () => { stops.forEach((f) => f()); globalThis.WebSocket = saved; } };
}

test("a change sent while the waiting ones are being taken does not push any of them out", async () => {
	const link = await open("review");
	try {
		const comment = async (id: string) => ({ by: "v", body: await link.seal({ op: "comment", comment: { id, words: id } }) });
		const [a, b, c] = [await comment("a"), await comment("b"), await comment("c")];
		link.socket.give({ t: "welcome", meta: {}, pending: [{ seq: 1, ...a }, { seq: 2, ...b }] });
		link.socket.give({ t: "write", seq: 3, ...c });
		await until(() => link.socket.sent.some((one) => one.t === "took" && one.seq === 3));
		assert.deepEqual(link.values["shares/s/comments"].map((one: { words: string }) => one.words), ["a", "b", "c"]);
		assert.deepEqual(link.socket.sent.filter((one) => one.t === "took").map((one) => one.seq), [1, 2, 3]);
	} finally { link.done(); }
});

test("a visitor's change of many records is taken whole", async () => {
	const link = await open("coedit");
	try {
		const records = Array.from({ length: 70 }, (_, n) => ({ id: `n${n}`, done: false }));
		link.socket.give({ t: "write", seq: 1, by: "v", body: await link.seal({ op: "data", key: "harbor/list", change: { op: "add", records } }) });
		await until(() => link.socket.sent.some((one) => one.t === "took" && one.seq === 1));
		assert.equal(link.values["harbor/list"].length, 70);
		link.socket.give({ t: "write", seq: 2, by: "v", body: await link.seal({ op: "data", key: "harbor/list", change: { op: "edit", edits: records.map(({ id }) => ({ id, set: { done: true } })) } }) });
		await until(() => link.socket.sent.some((one) => one.t === "took" && one.seq === 2));
		assert.ok(link.values["harbor/list"].every((row: { done: boolean }) => row.done));
	} finally { link.done(); }
});

test("a link made for one record is never sent again with another in its place", async () => {
	mkdirSync(join(root, "spaces", "harbor"), { recursive: true });
	writeFileSync(join(root, "spaces", "harbor", "main.js"), 'export const name = "Harbor";');
	writeFileSync(join(root, "spaces", "harbor", "share.json"), JSON.stringify({ pick: { list: "harbor/boards", record: "harbor/board/{id}" } }));
	const link = await open("coedit", { pick: { list: "harbor/boards", id: "a" } }, { "harbor/boards": [{ id: "b", name: "Another", at: 9 }], "harbor/board/b": { secret: 1 } });
	try {
		await assert.rejects(link.methods.refresh({ id: "s" }), /no longer there/);
		assert.deepEqual(link.values["shares/list"][0].pick, { list: "harbor/boards", id: "a" });
	} finally { link.done(); }
});

test("a link gets every key it carries when more changed at once than the record of changes holds", async () => {
	const link = await open("coedit");
	try {
		await until(() => link.socket.sent.some((one) => one.t === "topic"));
		const topics = () => link.socket.sent.filter((one) => one.t === "topic").length;
		const settled = () => new Promise((r) => setTimeout(r, 150));
		const others = (from: number) => Array.from({ length: 32 }, (_, n) => ({ n: from + n, key: `other/k${n}` }));
		link.follows.changes!({ n: 1, recent: [{ n: 1, key: "other/x" }] });
		link.values["harbor/list"] = [{ id: "new" }];
		// Changes 2 to 40, of which the record holds 9 to 40: the list was changed among the ones it dropped.
		link.follows.changes!({ n: 40, recent: others(9) });
		await until(() => topics() === 2);
		await settled();
		assert.equal(topics(), 2, "nothing the link does not carry");
		// Twenty kept ones ago is still in the record.
		link.values["harbor/list"] = [{ id: "newer" }];
		link.follows.changes!({ n: 60, recent: [{ n: 41, key: "harbor/list" }, ...others(42).slice(0, 19)] });
		await until(() => topics() === 3);
		await settled();
		assert.equal(topics(), 3);
	} finally { link.done(); }
});

// Run the actual visitor code without starting a browser renderer. The relay sees only sealed bodies, refs and
// sequence numbers. Each page has its own globals; no pending state is shared between the two.
type Link = Awaited<ReturnType<typeof open>>;
const client = readFileSync(new URL("../../share/relay/web/client.js", import.meta.url), "utf8")
	.replace(/^import .*$/gm, "").replaceAll("import.meta.url", '""').split("void start().catch")[0]!;
const list = "harbor/list", board = "harbor/board";
const row = { id: "a", title: "First", done: false };
const initial = () => ({ [list]: [row, { id: "b", title: "Second" }], [board]: { node: { x: 1, y: 2 } } });
const coedit = (intercept = (_name: string, _args: any): any => undefined) => open("coedit", { keys: [list, board] }, initial(), intercept);
function page(link: Link, storage = new Map<string, string>(), room = "test", mode = "coedit") {
	const sent: any[] = [], drafts: any[] = [], waiting = { textContent: "" };
	const ui = { set innerHTML(_: string) { delete dom.drafts; }, append: (el: any) => { dom.drafts = el; } };
	const dom: Record<string, any> = { ui, waiting, drafts: { append: (row: any) => drafts.push(row) } };
	const copy: string[] = [];
	const visitor = runInNewContext(client + `
		keys = { box }; socket = { send: text => sendText(JSON.parse(text)), close() {} };
		share = { rules: { keys: rules } }; meta = { mode, owner: false };
		mounted = true;
		for (const [key, value] of Object.entries(values)) { base.set('data/' + key, value); redraw(key); }
		({ call, receive, shown, gone, frame: () => { framed = true; return { call, get: typeof deliver === "function" ? deliver : null,
			follow: (key, fn) => fn ? followers.set(key, [fn]) : followers.delete(key) }; }, start: () => receive({ t: 'welcome', meta }) });`, {
		window: {}, crypto, TextEncoder, push() {}, location: { pathname: "/s/" + room, hash: "" }, performance, setInterval() {}, addEventListener() {},
		sessionStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, text: string) => storage.set(key, text) },
		localStorage: { getItem() {}, setItem() {} }, document: { body: { classList: { add() {} } }, querySelector() {}, addEventListener() {}, getElementById: (id: string) => dom[id],
			createElement: () => { const button = {}; return { button, remove() {}, querySelector: () => button, lastElementChild: {} }; } },
		navigator: { clipboard: { writeText: (s: string) => copy.push(s) } },
		box: link.box, encryptJson, decryptJson, sendText: (m: any) => sent.push(m),
		mode, rules: { [list]: mode === "collect" ? "collect" : "edit", [board]: "edit", "harbor/current": "own" }, values: initial(),
	});
	return { ...visitor, sent, drafts, waiting, copy, dom };
}
async function relay(link: Link, visitor: ReturnType<typeof page>, seq: number) {
	await until(() => visitor.sent.length > 0);
	const { ref, body } = visitor.sent.shift();
	await visitor.receive({ t: "sent", seq, ref });
	const start = link.socket.sent.length;
	link.socket.give({ t: "write", seq, body });
	await until(() => link.socket.sent.some(m => m.t === "took" && m.seq === seq));
	for (const m of link.socket.sent.slice(start)) await visitor.receive(m);
	return body;
}

test("two visitors: combine fields and records, but keep a refused draft and show the winner", async () => {
	const link = await coedit();
	try {
		const a = page(link), b = page(link);
		await Promise.all([a.start(), b.start()]);
		const edit = (title: string) => ({ key: list, edits: { id: "a", set: { title } } });
		await a.call("data.edit", edit("First save"));
		await b.call("data.edit", edit("My version"));
		await b.call("data.edit", { key: list, edits: [{ id: "a", set: { done: true } }, { id: "b", set: { title: "Other" } }] });
		await relay(link, a, 1);
		await relay(link, b, 2);
		assert.equal(b.shown(list)[0].title, "First save");
		assert.equal(b.drafts.length, 1);
		await b.drafts[0].button.onclick({ currentTarget: {} });
		assert.match(b.copy[0], /My version/);
		await relay(link, b, 3);
		assert.deepEqual(link.values[list], [{ ...row, title: "First save", done: true }, { id: "b", title: "Other" }]);
	} finally { link.done(); }
});

test("offline queue freezes each path at the gesture, including preceding pending changes, not at send", async () => {
	const link = await coedit();
	try {
		const v = page(link);
		const set = (x: number) => v.call("data.set", { key: board, value: { node: { x, y: 2 } } });
		await set(3);
		await set(4);
		await set(5);
		assert.equal(v.sent.length, 0);
		link.values[board].node.y = 7;
		await v.receive({ t: "topic", body: await link.seal({ topic: `data/${board}`, value: link.values[board] }) });
		await v.start();
		await relay(link, v, 1);
		await relay(link, v, 2);
		assert.deepEqual(link.values[board], { node: { x: 4, y: 7 } });
		link.values[board].node.x = 9;
		await relay(link, v, 3);
		assert.equal(v.shown(board).node.x, 9);
		assert.equal(v.drafts.length, 1);
	} finally { link.done(); }
});

test("commit waits for the source, not sent; owner conflict refuses both keys, insert and replay have one effect", async () => {
	const link = await coedit();
	let again: Link | undefined;
	try {
		const v = page(link);
		await v.start();
		let settled = false;
		const result = v.call("data.commit", { writes: [{ key: list, edit: [{ id: "a", set: { title: "Mine" } }] },
			{ key: board, set: { node: { x: 8, y: 2 } } }] }).then((r: any) => (settled = true, r));
		await until(() => v.sent.length === 1);
		await v.receive({ t: "sent", ref: 1, seq: 1 });
		assert.equal(settled, false);
		assert.match(v.waiting.textContent, /Waiting/);
		link.values[list][0] = { ...row, title: "Owner" };
		await relay(link, v, 1);
		assert.deepEqual(structuredClone(await result), { ok: false, conflicts: [{ key: list, id: "a", now: { ...row, title: "Owner" } }] });
		assert.equal(link.values[board].node.x, 1);
		const insert = () => v.call("data.insert", { key: list, record: { id: "c" } });
		const yes = insert();
		const body = await relay(link, v, 2);
		assert.equal(await yes, true);
		link.done();
		again = await open("coedit", {}, link.values, () => undefined);
		again.socket.give({ t: "welcome", pending: [{ seq: 2, body }] });
		await until(() => again!.socket.sent.some(m => m.t === "took"));
		assert.deepEqual(again.socket.sent.find(m => m.t === "took")?.refused, []);
		const no = insert();
		await relay(again, v, 3);
		assert.equal(await no, false);
		assert.equal(again.values[list].length, 3);
		const saved = v.call("data.commit", { expect: [{ key: list, id: "a", fields: { title: "Owner" } }], writes: [
			{ key: list, edit: { id: "a", set: { title: "New" } } }, { key: board, set: { node: { x: 0, y: 2 } } }] });
		await relay(again, v, 4);
		assert.deepEqual(structuredClone(await saved), { ok: true, changed: [list, board] });
	} finally { (again ?? link).done(); }
});

async function deliver(link: Link, seq: number, body: object) {
	link.socket.give({ t: "write", seq, body: await link.seal(body) });
	await until(() => link.socket.sent.some(m => m.t === "took" && m.seq === seq));
	return link.socket.sent.find(m => m.t === "took" && m.seq === seq)?.refused;
}

test("lost add and edit acknowledgements replay both decisions without adding a duplicate", async () => {
	const first = await coedit();
	const pending = [
		{ seq: 1, body: await first.seal({ op: "data", key: list, change: { op: "add", records: [{ id: "c", title: "new" }] } }) },
		{ seq: 2, body: await first.seal({ op: "data", key: list, change: { op: "edit", edits: [{ id: "c", was: { title: "new" }, set: { title: "edited" } }] } }) },
	];
	let data = first.values;
	for (const attempt of [first, null]) {
		const link = attempt ?? await open("coedit", {}, data, () => undefined);
		try {
			link.socket.give({ t: "welcome", pending });
			await until(() => link.socket.sent.some(m => m.t === "took" && m.seq === 2));
			data = link.values;
			assert.deepEqual(data[list].map((r: any) => r.title), ["First", "Second", "edited"]);
			assert.deepEqual(link.socket.sent.filter(m => m.t === "took").map(m => m.refused), [[], []]);
		} finally { link.done(); }
	}
});

test("every key checked at the owner; picked list guards and replies never include another row", async () => {
	const own = "harbor/current", foreign = "other/info";
	const link = await open("coedit", { keys: [list, board, own, foreign], local: [own], pick: { list, id: "a" } }, initial(), () => undefined);
	try {
		const write = { key: board, change: { op: "set", replace: 9 } };
		let seq = 0;
		for (const extra of [
			...[own, foreign, "harbor/missing"].map(key => ({ writes: [write, { ...write, key }] })),
			...[own, "private/hidden"].map(key => ({ expect: [{ key, value: null }] })),
			{ expect: [{ key: list, id: "b" }] }, { writes: [write, { key: list, change: { op: "insert", record: { id: "c" } } }] },
			{ writes: [write, { key: list, change: { op: "edit", edits: [{ id: "b", set: { done: true } }] } }] },
		]) assert.deepEqual(await deliver(link, ++seq, { op: "commit", writes: [write], ...extra }), [seq]);
		assert.deepEqual(link.values[board], initial()[board]);
		assert.deepEqual(await deliver(link, ++seq, { op: "commit", expect: [{ key: list, value: [row] }], writes: [
			{ key: list, change: { op: "set", was: [row], replace: [{ ...row, done: true }] } }] }), []);
		assert.deepEqual(await deliver(link, ++seq, { op: "commit", expect: [{ key: list, value: [row] }], writes: [write] }), [seq]);
		assert.deepEqual(link.values[list], [{ ...row, done: true }, { id: "b", title: "Second" }]);
		for (const m of link.socket.sent.filter(m => m.t === "topic")) assert.doesNotMatch(JSON.stringify(await decryptJson(link.box, m.body)), /Second/);
	} finally { link.done(); }
});

test("a managed object has one gesture, no retry after a competing device, no partial large edit", async () => {
	const attempts: any[] = [];
	const link = await coedit((name, args) => {
		if (name === "data.commit") throw Error("Use multiplayer.edit for this key");
		if (name === "multiplayer.read") return { value: initial()[board], rev: 3 };
		if (name === "multiplayer.edit") { attempts.push(args); throw Error("Conflict"); }
	});
	try {
		const v = page(link);
		await v.start();
		await v.call("data.set", { key: board, value: { node: { x: 8, y: 2 } } });
		await relay(link, v, 1);
		assert.equal(attempts.length, 1);
		assert.deepEqual(attempts[0].changes, [{ path: ["node", "x"], set: 8 }]);
		assert.equal(v.drafts.length, 1);
		await v.call("data.set", { key: board, value: Object.fromEntries(Array.from({ length: 130 }, (_, i) => ["k" + i, true])) });
		await relay(link, v, 2);
		assert.equal(v.drafts.length, 2);
		assert.equal(attempts.length, 1, "not even the first part was sent");
	} finally { link.done(); }
});

test("old merge patches remain readable, old owners refuse new calls by name, Collect still delivers just once", async () => {
	const link = await coedit();
	try {
		assert.deepEqual(await deliver(link, 1, { op: "data", key: board, change: { op: "set", merge: { node: { x: 6 } } } }), []);
		assert.deepEqual(link.values[board], { node: { x: 6, y: 2 } });
		const v = page(link);
		await v.start();
		const fail = assert.rejects(v.call("data.insert", { key: list, record: { id: "c" } }), /data.insert/);
		await until(() => v.sent.length === 1);
		await v.receive({ t: "sent", ref: 1, seq: 2 });
		await v.receive({ t: "took", seq: 2, refused: [2] });
		await fail;
	} finally { link.done(); }
	const data = { op: "data", key: list, change: { op: "add", records: [{ answer: "yes" }] } };
	const values = {};
	for (let i = 0; i < 2; i++) {
		const form = await open("collect", {}, values, () => undefined);
		try {
			assert.deepEqual(await deliver(form, 1, data), []);
			assert.deepEqual(await deliver(form, 2, { op: "commit", writes: [data] }), [2]);
			assert.equal(form.values[list].length, 1);
			assert(!form.socket.sent.some(m => m.t === "topic"));
			Object.assign(values, form.values);
		} finally { form.done(); }
	}
});

test("list sets compare only edited fields, removal compares the complete row, null and absent paths differ", async () => {
	const link = await coedit();
	try {
		const v = page(link);
		await v.start();
		await v.call("data.set", { key: list, value: [{ ...row, done: true }, initial()[list][1]] });
		link.values[list][0] = { ...row, title: "Owner" };
		await relay(link, v, 1);
		assert.deepEqual(link.values[list][0], { ...row, title: "Owner", done: true });
		await v.call("data.edit", { key: list, edits: { id: "a", remove: true } });
		link.values[list] = [{ ...link.values[list][0], note: "keep" }, link.values[list][1]];
		await relay(link, v, 2);
		assert.equal(v.shown(list)[0].note, "keep");
		await v.call("data.set", { key: board, value: { node: { x: null, z: true } } });
		link.values[board].node.z = null;
		await relay(link, v, 3);
		assert.deepEqual(link.values[board].node, { x: 1, y: 2, z: null });
		await v.call("data.set", { key: board, value: { node: { x: null, z: true } } });
		await relay(link, v, 4);
		assert.deepEqual(link.values[board].node, { x: null, z: true });
		assert.equal(v.drafts.length, 2);
	} finally { link.done(); }
});

test("own stays in this browser, a relay refusal keeps my draft, a new page still sends old-style patches", async () => {
	const link = await coedit();
	try {
		const v = page(link);
		await v.start();
		const key = "harbor/current";
		await v.call("data.set", { key, value: "mine" });
		assert.equal(v.shown(key), "mine");
		await assert.rejects(v.call("data.commit", { writes: [{ key, set: "not shared" }] }), /not allowed/);
		await v.call("data.set", { key: board, value: { node: { x: 4, y: 2 } } });
		await until(() => v.sent.length === 1);
		assert.deepEqual((await decryptJson(link.box, v.sent[0].body)).change.merge, { node: { x: 4 } });
		await v.receive({ t: "refused", ref: 1, why: "Link paused" });
		assert.equal(v.shown(board).node.x, 1);
		assert.equal(v.drafts.length, 1);
	} finally { link.done(); }
});

test("an earlier pending addition is the basis for removing that row", async () => {
	const link = await coedit();
	try {
		const v = page(link);
		await v.start();
		await v.call("data.add", { key: list, records: [{ id: "c", title: "Third" }] });
		await v.call("data.edit", { key: list, edits: { id: "c", remove: true } });
		await relay(link, v, 1);
		assert.equal(link.values[list].length, 3);
		await relay(link, v, 2);
		assert.deepEqual(link.values[list], initial()[list]);
		assert.equal(v.drafts.length, 0);
	} finally { link.done(); }
});

// Run both sides of postMessage, withholding a follow delivery until after the frame writes.
function framed(v: ReturnType<typeof page>) {
	const source = readFileSync(new URL("../../share/relay/web/frame.js", import.meta.url), "utf8");
	let parentListener: any, childListener: any, hold = false;
	const parent = { postMessage: (data: any) => parentListener({ data, source: child }) };
	const child = { postMessage: (data: any) => { if (!hold || data.spacesFrame === "answer") childListener({ data: structuredClone(data), source: parent }); } };
	const frame = { contentWindow: child, setAttribute() {}, srcdoc: "" };
	const show = runInNewContext(source.replace("export function", "function") + "\nshowPage", {
		TextDecoder, matchMedia: () => ({}), document: { createElement: () => frame, body: { append() {}, classList: { add() {} } } },
		addEventListener: (_: string, f: any) => parentListener = f,
	});
	show("harbor", { "index.html": new TextEncoder().encode('<script src="spaces.js"></script>') }, v.frame());
	const data = runInNewContext(frame.srcdoc.replace(/<\/?script>/g, "") + "\nwindow.spaces.data", {
		window: {}, parent, document: { documentElement: { style: { setProperty() {} } } },
		addEventListener: (type: string, f: any) => { if (type === "message") childListener = f; },
	});
	return { data, hold: () => hold = true };
}

for (const read of ["get", "follow"]) test(`frame ${read}: a later parent value is not the basis for removing a row`, async () => {
	const link = await coedit();
	try {
		const v = page(link);
		await v.start();
		const frame = framed(v);
		const rows = read === "get" ? await frame.data.get(list) : await new Promise(resolve => frame.data.follow(list, resolve));
		frame.hold();
		link.values[list].push({ id: "c" });
		await v.receive({ t: "topic", body: await link.seal({ topic: `data/${list}`, value: link.values[list] }) });
		rows[0].done = true;
		await frame.data.set(list, rows);
		await relay(link, v, 1);
		assert.deepEqual(link.values[list], [{ ...row, done: true }, initial()[list][1], { id: "c" }]);
	} finally { link.done(); }
});

test("mode transition drains the in-flight decision before POST and stops all old topics", async () => {
	mkdirSync(join(root, "spaces", "harbor"), { recursive: true });
	writeFileSync(join(root, "spaces", "harbor", "main.js"), 'export const name = "Harbor";');
	const original = globalThis.fetch;
	const gate = Promise.withResolvers<void>();
	let deciding = false, switched = false;
	const link = await coedit(name => {
		if (name === "data.commit") {
			deciding = true;
			return gate.promise.then(() => ({ ok: true, changed: [list] }));
		}
	});
	const leaked: string[] = [];
	const send = link.socket.send.bind(link.socket);
	link.socket.send = text => { if (switched && JSON.parse(text).t === "topic") leaked.push(text); send(text); };
	globalThis.fetch = async (_, init) => {
		if (init?.method === "POST") {
			switched = true;
			// Hold the HTTP reply open so an old sender still alive can publish into the cleared room.
			gate.resolve();
			await until(() => link.socket.sent.some(m => m.t === "took"));
		}
		return Response.json({});
	};
	try {
		const body = await link.seal({ op: "commit", writes: [{ key: list, change: { op: "add", records: [{ answer: "private" }] } }] });
		link.socket.give({ t: "write", seq: 1, body });
		await until(() => deciding);
		const change = link.methods.update({ id: "s", mode: "collect" });
		await new Promise(r => setTimeout(r, 40));
		const early = switched;
		gate.resolve();
		await change;
		await until(() => link.socket.sent.some(m => m.t === "took"));
		link.follows.changes({ n: 1, recent: [{ key: "shares/s/comments" }, { key: list }] });
		await new Promise(r => setTimeout(r, 40));
		assert.equal(leaked.length, 0, "old sender published into Collect");
		assert.equal(early, false, "relay mode changed before the decision settled");
		assert(switched);
		assert(!Socket.last!.sent.some(m => m.t === "topic"));
	} finally { gate.resolve(); globalThis.fetch = original; link.done(); }
});

const answer = { op: "data", key: list, change: { op: "add", records: [{ answer: "kept" }] } };
test("paused on arrival: a queued answer waits without took and is delivered after resume", async () => {
	const link = await open("collect", { paused: true }, {}, () => undefined);
	const original = globalThis.fetch;
	try {
		const pending = [{ seq: 14, body: await link.seal(answer) }];
		link.socket.give({ t: "welcome", pending });
		await new Promise(r => setTimeout(r, 50));
		assert(!link.socket.sent.some(m => m.t === "took"));
		assert(!link.values[list]);
		globalThis.fetch = async () => Response.json({});
		await link.methods.update({ id: "s", paused: false });
		Socket.last!.give({ t: "welcome", pending });
		await until(() => Socket.last!.sent.some(m => m.t === "took"));
		assert.equal(link.values[list][0].answer, "kept");
	} finally { globalThis.fetch = original; link.done(); }
});

test("an answer accepted before expiry still reaches a returning owner", async () => {
	const expires = Date.now() - 10;
	const link = await open("collect", { expires }, {}, () => undefined);
	try {
		link.socket.give({ t: "welcome", pending: [{ seq: 15, at: expires - 1, body: await link.seal(answer) }] });
		await until(() => link.socket.sent.some(m => m.t === "took"));
		assert.equal(link.values[list][0].answer, "kept");
		assert(!link.socket.sent.some(m => m.t === "topic"));
	} finally { link.done(); }
});

test("Collect reconnect before sent offers the original answer to copy, never retransmits", async () => {
	const link = await open("collect");
	try {
		const v = page(link, new Map(), "form", "collect");
		await v.start();
		await v.call("data.add", { key: list, records: [{ answer: "my words" }] });
		await until(() => v.sent.length === 1);
		await v.start();
		await v.start();
		assert.equal(v.drafts.length, 1);
		assert.match(v.drafts[0].innerHTML, /not confirmed/i);
		await v.drafts[0].button.onclick({ currentTarget: {} });
		assert.equal(JSON.parse(v.copy[0]!)[0].answer, "my words");
		assert.equal(v.sent.length, 1);
	} finally { link.done(); }
});

test("tab reload restores unsent, uncertain and refused words without resending; pause retains copy controls", async () => {
	const link = await coedit();
	try {
		const storage = new Map<string, string>();
		const v = page(link, storage);
		const type = (title: string) => v.call("data.edit", { key: list, edits: { id: "a", set: { title } } });
		await type("offline");
		assert.equal(page(link, storage).drafts.length, 1);
		await v.start();
		await until(() => v.sent.length === 1);
		await v.receive({ t: "refused", ref: 1, why: "paused" });
		await type("uncertain");
		await until(() => v.sent.length === 2);
		assert.equal(page(link, storage, "other").drafts.length, 0);
		const back = page(link, storage);
		await back.start();
		back.gone("Paused");
		assert(back.dom.drafts);
		for (const draft of back.drafts) await draft.button.onclick({ currentTarget: {} });
		assert.deepEqual(back.copy, ["offline", "uncertain"]);
		assert.equal(back.sent.length, 0);
		back.drafts[0].lastElementChild.onclick();
		assert.equal(page(link, storage).drafts.length, 1);
	} finally { link.done(); }
});

test("expired Co-edit receipts are unknown, not another admission; a new room can start at one", async () => {
	const first = await coedit();
	// No visitor id on these rows: every actual append creates a new row, even for the same body.
	const body = await first.seal(answer);
	const pending = Array.from({ length: 34 }, (_, i) => ({ seq: i + 1, body }));
	let data = first.values;
	for (const [index, incarnation] of [10, 10, 11].entries()) {
		const initial = index === 0;
		const link = initial ? first : await open("coedit", {}, data, () => undefined);
		try {
			link.socket.give({ t: "welcome", incarnation, pending: initial ? pending : pending.slice(0, 1) });
			await until(() => link.socket.sent.some(m => m.t === "took" && m.seq === (initial ? 34 : 1)));
			data = link.values;
			assert.equal(data[list].length, incarnation === 10 ? 36 : 37);
			if (!initial && incarnation === 10) {
				const messages = await Promise.all(link.socket.sent.filter(m => m.t === "topic").map(m => decryptJson(link.box, m.body)));
				assert.equal(messages.find(m => m.topic === "share/result")?.value.result.unknown, true);
			}
		} finally { link.done(); }
	}
});

test("the commit itself saves the exact successful decision, including unchanged keys", async () => {
	const link = await coedit((name, args) => {
		if (name === "data.set" && args.key.endsWith("/receipt")) throw Error("interrupted after commit");
	});
	const body = { op: "commit", writes: [
		{ key: list, change: { op: "insert", record: { id: "c" } } },
		{ key: board, change: { op: "set", replace: initial()[board] } },
	] };
	try { await deliver(link, 6, body); } finally { link.done(); }
	const back = await open("coedit", {}, link.values, () => undefined);
	try {
		assert.deepEqual(await deliver(back, 6, body), []);
		assert.deepEqual(back.values["shares/s/receipt"].result, { ok: true, changed: [list] });
		assert.equal(back.values[list].length, 3);
	} finally { back.done(); }
});

test("a committed gesture with an unreadable receipt leaves this and later admissions pending", async () => {
	const mine: any[] = [];
	const data = initial();
	let unreadable = true;
	const intercept = (name: string, args: any) => {
		if (name === "data.commit" && args.writes[0].key === board) throw Error("Use multiplayer.edit");
		if (name === "multiplayer.read") {
			if (mine.length && unreadable) throw Error("cannot read");
			return { value: data[board], mine, rev: 1 };
		}
		if (name === "multiplayer.edit") { mine.push({ id: args.id }); data[board].node.x = 8; return {}; }
		if (unreadable && name === "data.set" && args.value.result) throw Error("cannot save");
	};
	const link = await open("coedit", { keys: [board, list] }, data, intercept);
	const pending = [
		{ seq: 1, by: "guest", body: await link.seal({ op: "data", key: board, change: { op: "set", merge: { node: { x: 8 } } } }) },
		{ seq: 2, by: "guest", body: await link.seal(answer) },
	];
	try {
		link.socket.give({ t: "welcome", pending });
		await until(() => link.socket.readyState === 3 || link.socket.sent.some(m => m.t === "took"));
		assert(!link.socket.sent.some(m => m.t === "took"));
		assert.equal(link.values[list].length, 2);
	} finally { link.done(); }
	unreadable = false;
	const back = await open("coedit", {}, link.values, intercept);
	try {
		back.socket.give({ t: "welcome", pending });
		await until(() => back.socket.sent.some(m => m.t === "took" && m.seq === 2));
		assert.deepEqual(back.socket.sent.filter(m => m.t === "took").map(m => m.refused), [[], []]);
		assert.equal(mine.length, 1);
		assert.equal(back.values[list].length, 3);
	} finally { back.done(); }
});

test("a managed gesture survives interruption before the result, with the original visitor on read and edit", async () => {
	const mine: any[] = [], writers: any[] = [];
	const data: Record<string, any> = initial();
	for (const crash of [true, false]) {
		const link = await open("coedit", { keys: [board] }, data, (name, args, writer) => {
			if (name === "data.commit") throw Error("Use multiplayer.edit for this key");
			if (name.startsWith("multiplayer.")) writers.push(writer);
			if (name === "multiplayer.read") return { value: data[board], mine, rev: 1 };
			if (name === "multiplayer.edit") { mine.push({ id: args.id }); data[board].node.x = 8; return {}; }
			if (crash && name === "data.set" && args.value.result) throw Error("interrupted");
		});
		try {
			const change = { op: "set", merge: { node: { x: 8 } }, paths: [{ path: ["node", "x"], was: 1, set: 8 }] };
			link.socket.give({ t: "write", by: "guest", seq: 8, body: await link.seal({ op: "data", key: board, change }) });
			await until(() => link.socket.sent.some(m => m.t === "took"));
			assert.deepEqual(link.socket.sent.find(m => m.t === "took")?.refused, []);
			Object.assign(data, link.values);
		} finally { link.done(); }
	}
	assert.deepEqual(mine, [{ id: "link-s-8" }]);
	assert.deepEqual(writers, Array(4).fill({ visitor: "guest" }));
});

for (const mode of ["coedit", "collect"]) test(`${mode}: a restarted room can reuse a lower sequence and the same sequence for new work`, async () => {
	const data: Record<string, any> = {};
	for (const [seq, word] of [[22, "a"], [22, "b"], [1, "c"], [1, "c"]] as const) {
		const link = await open(mode, {}, data, () => undefined);
		try {
			// The room's creation stamp changes on recreation, not on ordinary reconnect.
			link.socket.give({ t: "welcome", incarnation: word.charCodeAt(0) });
			assert.deepEqual(await deliver(link, seq, { ...answer, change: { op: "add", records: [{ word }] } }), []);
			Object.assign(data, link.values);
		} finally { link.done(); }
	}
	assert.deepEqual(data[list].map((r: any) => r.word), ["a", "b", "c"]);
});

test("retry a removal only across an unrelated race; keep the visitor comparison", async () => {
	let attempts = 0;
	const link = await coedit(name => {
		if (name !== "data.commit") return;
		if (++attempts === 1) link.values[list] = [row, { id: "b", title: "New" }];
		if (attempts === 3) link.values[list] = [{ id: "b", title: "Changed again" }];
	});
	try {
		const v = page(link);
		await v.start();
		await v.call("data.set", { key: list, value: [initial()[list][1]] });
		await relay(link, v, 1);
		assert.deepEqual(link.values[list], [{ id: "b", title: "New" }]);
		await v.call("data.edit", { key: list, edits: { id: "b", remove: true } });
		await relay(link, v, 2);
		assert.deepEqual(link.values[list], [{ id: "b", title: "Changed again" }]);
		assert.equal(attempts, 3);
		assert.equal(v.drafts.length, 1);
	} finally { link.done(); }
});

test("large boards send the new text once and compare the old text by digest within the sealed relay limit", async () => {
	const link = await coedit();
	try {
		const v = page(link);
		await v.start();
		const old = "a".repeat(150000), next = "b".repeat(150000);
		link.values[board] = { node: { text: old } };
		await v.receive({ t: "topic", body: await link.seal({ topic: `data/${board}`, value: link.values[board] }) });
		await v.call("data.set", { key: board, value: { node: { text: next } } });
		await until(() => v.sent.length === 1);
		assert(v.sent[0].body.length < 256 * 1024);
		const { change } = await decryptJson(link.box, v.sent[0].body);
		assert.equal(change.merge.node.text === next, true);
		assert.deepEqual(Object.keys(change.paths[0]), ["path", "wasDigest"]);
		await relay(link, v, 1);
		assert(link.values[board].node.text === next);
		await v.call("data.set", { key: board, value: { node: { text: old } } });
		link.values[board].node.text = "newer";
		await relay(link, v, 2);
		assert(link.values[board].node.text === "newer");
		assert.equal(v.drafts.length, 1);
	} finally { link.done(); }
});
