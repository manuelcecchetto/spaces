// Three independent pairings against one temporary source. No provider or user home.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { Json } from "../src/rpc.ts";
import { gesture, type Fields, type Journal } from "../src/gestures.ts";

const splice = (at: number, remove: string, insert: string) => ({ path: ["note"], splice: { at, remove, insert } });
test("text, stable paths and the history horizon", () => {
	const value = { note: "🙂abcd", shapes: { a: 2 } };
	const journal: Journal = { rev: 0, history: [] };
	const edit = (id: string, base: number, ...changes: Json[]) => gesture(value, journal, "a", id, { base, changes });
	assert.throws(() => edit("split", 0, splice(1, "", "!")), /boundary/);
	assert.throws(() => edit("unsafe", 0, { path: ["__proto__"], set: 3 }));
	assert.throws(() => edit("double", 0, { path: ["shapes"], drop: true }, { path: ["shapes", "a"], set: 1 }), /Overlapping/);
	edit("a", 0, splice(2, "", "A"));
	edit("b", 0, splice(2, "", "B"));
	edit("c", 0, splice(4, "cd", "xy"));
	assert.equal(value.note, "🙂ABabxy");
	assert.throws(() => edit("bad", 0, splice(3, "bc", "")), /Conflict/);
	assert.throws(() => edit("bad", 0, splice(2, "wrong", "")), /Conflict/);
	gesture(value, journal, "a", "undo", { base: 3, undo: "a" });
	assert.equal(value.note, "🙂Babxy");
	for (let n = 0; n < 129; n++) edit("p" + n, journal.rev, { path: ["shapes","a"], set: n });
	assert.throws(() => edit("a", 0, splice(2, "", "A")), /expired/);
	assert.equal(journal.history.length, 128);
});

test("several undos in a row on one field, unless someone else changed it", () => {
	const value: Fields = { shapes: { a: { x: 0 } } };
	const journal: Journal = { rev: 0, history: [] };
	const x = () => ((value.shapes as Fields).a as Fields).x;
	const set = (by: string, id: string, to: number) => gesture(value, journal, by, id, { base: journal.rev, changes: [{ path: ["shapes", "a", "x"], set: to }] });
	const undo = (by: string, id: string) => gesture(value, journal, by, "undo-" + id, { base: journal.rev, undo: id });
	set("me", "1", 1); set("me", "2", 2); set("me", "3", 3);
	undo("me", "3"); undo("me", "2"); undo("me", "1");
	assert.equal(x(), 0);
	set("me", "4", 4); set("you", "5", 5); set("me", "6", 6);
	undo("me", "6");
	assert.equal(x(), 5);
	assert.throws(() => undo("me", "4"), /Conflict/);
	assert.equal(x(), 5);
	// Undoing an undo brings the step back, so an older one is in conflict again.
	set("me", "7", 7); set("me", "8", 8);
	undo("me", "8"); undo("me", "undo-8");
	assert.equal(x(), 8);
	assert.throws(() => undo("me", "7"), /Conflict/);
});

test("taking back your own last edits of a text, newest first, brings it back as it was", () => {
	const value: Fields = { note: "abcd" };
	const journal: Journal = { rev: 0, history: [] };
	const type = (by: string, id: string, at: number, remove: string, insert: string) => gesture(value, journal, by, id, { base: journal.rev, changes: [splice(at, remove, insert)] });
	const undo = (by: string, id: string) => gesture(value, journal, by, "undo-" + id, { base: journal.rev, undo: id });
	type("me", "1", 0, "", "X"); type("me", "2", 0, "X", "Y"); type("me", "3", 1, "ab", "");
	undo("me", "3"); undo("me", "2"); undo("me", "1");
	assert.equal(value.note, "abcd");
	// What someone else typed meanwhile still counts: it is kept, or the undo is refused.
	type("me", "4", 0, "", "X"); type("you", "5", 5, "", "!"); type("me", "6", 0, "X", "Y");
	undo("me", "6");
	assert.throws(() => undo("me", "4"), /Conflict/);
	assert.equal(value.note, "Xabcd!");
});

test("shown object, simultaneous gestures, restart, grants and isolated public questions", { timeout: 20000 }, async t => {
	const root = mkdtempSync(join(tmpdir(), "multiplayer-"));
	const home = process.env.SPACES_HOME = join(root, "Spaces");
	process.env.SPACES_REMOTE_PORT = String(40000 + Math.floor(Math.random() * 20000));
	const dir = join(home, "live", "spaces", "board");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "main.js"), 'export const name = "Board";');
	writeFileSync(join(home, "shown.json"), "{}");
	const { invoke, handle, settled } = await import("../src/rpc.ts");
	const { startShown } = await import("../src/shown.ts");
	const { startRemote } = await import("../src/remote.ts");
	const { startMultiplayer } = await import("../src/multiplayer.ts");
	const { setData, getData } = await import("../src/data.ts");
	const { current, follow, provideStore, followers } = await import("../src/topics.ts");
	const { askPaired, closePaired } = await import("../src/paired.ts");
	const open = async () => Harness.open(await openNodeSqliteStorage(join(root, "store.sqlite")),
		{ registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
	let harness = await open();
	const prompts: string[] = [];
	const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const serve = () => startMultiplayer(harness, context, async (_model, input, authorize) => {
		await authorize();
		prompts.push(input);
		if (input.includes("late")) { started.resolve(); await finish.promise; }
		if (input.includes("uncertain")) throw Error("not for the room");
		return "public reply";
	}, 250);
	const key = "board/sheet";
	const topic = "multiplayer/" + key;
	startRemote();
	startShown();
	let stop = serve();
	handle("watch", p => follow(String(p.topic), Number(p.rev)));
	provideStore(async () => {});
	settled();
	const ids: string[] = [];
	t.after(async () => {
		closePaired();
		for (const id of ids) await invoke("remote.unpair", { id });
		stop();
		await harness.close(context);
		rmSync(root, { recursive: true, force: true });
	});
	const sides = ["Spaces Client", "Spaces Client 2", "Spaces Client 3"];
	for (const name of sides) {
		const pairing = await invoke("remote.pair", { name }) as Fields;
		ids.push(String(pairing.id));
		mkdirSync(join(root, name));
		writeFileSync(join(root, name, "pairing.json"), JSON.stringify({ ...pairing, hosts: ["127.0.0.1"] }));
		await invoke("spaces.showOn", { device: pairing.id, space: "board" });
	}
	const rpc = (i: number, method: string, p: Fields = {}) => askPaired(sides[i], "multiplayer." + method, { ...p, key });
	const read = async (i: number) => await rpc(i, "read") as Fields;
	const stamp = ({ token, generation }: Fields) => ({ token, generation });
	const doc = { a: 1, b: 2, note: "abcd" };
	await setData(harness, key, doc, context);
	const writers = ids.slice(0, 2);
	const model = "test/only";
	await invoke("multiplayer.configure", { key, writers, model, turns: 4 });
	await t.test("one author per chat, not per device; explicit agent undo", async () => {
		const { as } = await import("../src/rpc.ts");
		const { fromDevice } = await import("../src/device.ts");
		const { aboutData } = await import("../src/data.ts");
		const key = "board/authors";
		await setData(harness, key, {}, context);
		await invoke("multiplayer.configure", { key, writers });
		const call = async (method: string, p: Fields = {}) => await invoke("multiplayer." + method, { ...p, key }) as Fields;
		const agent = <T>(fn: () => T) => as("agent:7", fn);
		const paired = <T>(fn: () => T) => fromDevice(ids[0], () => as(ids[0], fn));
		const human = await call("read");
		const move = (path: string) => ({ id: "same", base: 0, changes: [{ path: [path], set: true }] });
		const write = async (path: string) => call("edit", { ...stamp(await call("read")), ...move(path), by: "host", via: "host" });
		await write("host");
		assert.equal((await agent(() => call("read"))).by, "agent:7");
		await agent(() => write("agent"));
		assert.equal((await aboutData(harness, key, context))?.by, "agent:7");
		await paired(() => agent(() => write("paired")));
		await as("addition:shares", () => write("link"));
		assert.deepEqual((await call("read")).mine, [{ id: "same", rev: 1, undone: false }]);
		assert.deepEqual((await agent(() => call("read"))).mine, [{ id: "same", rev: 2, undone: false }]);
		const list = async () => await invoke("multiplayer.agentGestures", { key, ...stamp(await call("read")) }) as Fields[];
		const [own] = await list();
		assert.deepEqual(own, { by: "agent:7", id: "same", rev: 2, undone: false, paths: [["agent"]] });
		assert.deepEqual(await paired(list), [{ ...own, rev: 3, paths: [["paired"]] }]);
		await assert.rejects(agent(list), /window/);
		const undo = (undo: Json) => call("edit", { ...stamp(human), id: "take", base: 4, undo });
		await assert.rejects(undo({ ...own, by: "agent:8" }), /yours/);
		await assert.rejects(undo({ ...own, id: "other" }), /yours/);
		await assert.rejects(undo({ ...own, rev: 3 }), /yours/);
		await assert.rejects(undo({ ...own, by: "addition:shares", rev: 4 }), /yours/);
		await assert.rejects(agent(() => undo(own)), /yours/);
		await undo(own);
		await assert.rejects(undo("same"), /already used/);
		assert.deepEqual((await call("read")).value, { host: true, paired: true, link: true });
		assert.deepEqual(await list(), [{ ...own, undone: true }]);
		await call("edit", { ...stamp(human), id: "back", base: 5, undo: "same" });
		assert.deepEqual((await call("read")).value, { paired: true, link: true });
	});
	await t.test("public messages, presence, cache and revocation follow the right writer", async () => {
		const { as } = await import("../src/rpc.ts");
		const { fromDevice } = await import("../src/device.ts");
		const key = "board/public";
		await setData(harness, key, {}, context);
		await invoke("multiplayer.configure", { key, writers });
		const call = async (method: string, p: Fields = {}) => await invoke("multiplayer." + method, { ...p, key }) as Fields;
		const post = async () => {
			const session = stamp(await call("read"));
			await call("message", { ...session, base: 0, id: "one", text: "hi" });
			await call("presence", { ...session, rev: 0, view: "one", state: {} });
		};
		await post();
		await as("addition:notes", post);
		for (const id of writers) await fromDevice(id, () => as("agent:2", post));
		const snapshot = await call("read");
		for (const rows of [snapshot.messages, snapshot.presence]) {
			assert.deepEqual((rows as Fields[]).map(r => [r.by, r.via]), [["host", undefined], ["addition:notes", "host"], ...writers.map(id => ["agent:2", id])]);
		}
		assert.equal((await as("agent:1", () => call("read", { known: snapshot.version }))).by, "agent:1");
		await invoke("spaces.hideFrom", { device: ids[0], space: "board" });
		assert.deepEqual(((await call("read")).presence as Fields[]).map(p => p.via), [undefined, "host", ids[1]]);
		await invoke("spaces.showOn", { device: ids[0], space: "board" });
	});
	await t.test("a board method relays its window, not work detached from the method", async () => {
		const { addition } = await import("../src/additions.ts");
		const { brain, stops } = addition("drawing", true);
		const key = "board/drawing";
		await setData(harness, key, {}, context);
		await invoke("multiplayer.configure", { key, writers });
		const read = async () => await brain.call("multiplayer.read", { key }) as Fields;
		assert.equal((await read()).by, "addition:drawing");
		const later = Promise.withResolvers<void>();
		const followed = Promise.withResolvers<Fields>();
		brain.topic("wake", true);
		brain.method("listen", async () => {
			brain.follow("drawing/wake", () => followed.resolve(read()));
			return followed.promise;
		});
		assert.equal((await invoke("drawing.listen", {}) as Fields).by, "addition:drawing");
		const detached: Promise<Fields>[] = [];
		brain.method("draw", async ({ field }) => {
			detached.push(later.promise.then(read));
			await Promise.resolve();
			const session = stamp(await read());
			await brain.call("multiplayer.edit", { key, ...session, base: 0, id: "draw", changes: [{ path: [field], set: true }] });
			await brain.call("multiplayer.presence", { key, ...session, rev: 0, view: "one", state: {} });
			return read();
		});
		await invoke("spaces.shareAll", { device: ids[0], all: true });
		try {
			const local = await invoke("drawing.draw", { field: "here" }) as Fields;
			assert.equal(local.by, "host");
			const remote = await askPaired(sides[0], "drawing.draw", { field: "there" }) as Fields;
			assert.equal(remote.by, ids[0]);
			assert.deepEqual((remote.presence as Fields[]).map(p => p.by), ["host", ids[0]]);
			assert.deepEqual((await invoke("multiplayer.read", { key }) as Fields).mine, local.mine);
			assert.deepEqual((await askPaired(sides[0], "multiplayer.read", { key }) as Fields).mine, remote.mine);
			later.resolve();
			assert.deepEqual((await Promise.all(detached)).map(r => [r.by, r.via]), [["addition:drawing", "host"], ["addition:drawing", ids[0]]]);
		} finally {
			for (const stop of stops) stop();
			await invoke("spaces.shareAll", { device: ids[0], all: false });
			await invoke("spaces.showOn", { device: ids[0], space: "board" });
		}
	});
	await t.test("link delivery uses the relay visitor, not a claimed writer", async () => {
		const { addition } = await import("../src/additions.ts");
		const { brain } = addition("shares", true);
		const key = "board/link";
		await setData(harness, key, {}, context);
		await invoke("multiplayer.configure", { key, writers: [] });
		for (const visitor of ["first", "second"]) {
			const read = await brain.call("multiplayer.read", { key }, { visitor }) as Fields;
			assert.equal(read.by, `addition:shares:visitor:${visitor}`);
			assert.deepEqual(read.mine, []);
			await brain.call("multiplayer.edit", { key, ...stamp(read), id: "same", base: 0, by: "host",
				changes: [{ path: [visitor], set: true }] }, { visitor });
		}
		const source = await invoke("multiplayer.read", { key }) as Fields;
		assert.deepEqual(source.value, { first: true, second: true });
		assert.deepEqual(source.mine, []);
	});
	await t.test("an older page can hold the device that started a long turn", async () => {
		const { ChatStore } = await import("../src/chats.ts");
		const conversation = { entries: async (_query: unknown, _size: number, cursor: unknown) => cursor
			? { items: [{ kind: "app.said", data: { by: ids[2] } }] } : { items: [], next: "older" } };
		const chats = new ChatStore({ conversation: async () => conversation } as never, async () => { throw Error(); }, context);
		assert.equal(await chats.lastWriter(1), ids[2]);
	});
	await t.test("the agent tool preserves local and paired authors without granting device writers host access", async () => {
		const { unhandle } = await import("../src/rpc.ts");
		const { createAgentRegistry } = await import("../src/agent.ts");
		const { RunStore } = await import("../src/runs.ts");
		const { asThisComputer, fromDevice, writerDevice } = await import("../src/device.ts");
		const store = new RunStore(harness, context);
		const child = { name: null, parent: 8, by: "agent:8", space: null, model: null, startedAt: Date.now(), submission: 1 };
		await store.start({ ...child, chat: 9, via: ids[2] });
		await store.start({ ...child, chat: 10 }); // Before device stamps: the parent's current rights prove nothing.
		let writer: string | undefined = "host";
		const { registry } = createAgentRegistry({ harness: () => harness, guide: "", ask: async () => "", writer: async () => writer,
			agentDevice: async chat => store.has(chat) ? store.deviceOf(chat) : writerDevice({ by: writer }) });
		const tool = registry.snapshot().tools().find(t => t.tool.name === "multiplayer")!.tool;
		const key = "board/tool";
		await setData(harness, key, {}, context);
		await invoke("multiplayer.configure", { key, writers });
		const run = async (args: Fields = {}, conversationId = 7) => {
			const result = await tool.execute!({ ...args, key } as never, { conversationId } as never, context) as { output: { text: string }[]; isError?: boolean };
			if (result.isError) throw Error(result.output[0].text);
			return JSON.parse(result.output[0].text) as Fields;
		};
		const local = await run();
		assert.equal(local.by, "agent:7");
		assert.equal(local.messages, undefined);
		assert.equal((await run({}, 9)).writable, false);
		assert.equal((await fromDevice(ids[2], () => run())).writable, true, "local work resumed in a device request");
		await assert.rejects(run({}, 10), /which device/);
		await invoke("spaces.hideFrom", { device: ids[2], space: "board" });
		await assert.rejects(run({}, 9), /not shared/);
		await invoke("spaces.showOn", { device: ids[2], space: "board" });
		writer = "addition:old";
		await assert.rejects(run(), /which device/);
		writer = undefined;
		await assert.rejects(run(), /which device/);
		writer = ids[2];
		const locked = await run();
		assert.equal(locked.writable, false);
		assert.equal(locked.via, ids[2]);
		const edit = (from: Fields) => ({ ...stamp(from), id: "move", base: 0, changes: [{ path: ["x"], set: 2 }] });
		await assert.rejects(run({ edit: edit(locked) }), /Read-only/);
		writer = ids[0];
		const device = await run();
		assert.equal(device.writable, true);
		assert.equal(device.by, "agent:7");
		const computer = sides[0];
		// A phone's agent reaches other computers only while the phone has their spaces passed on.
		const tools = registry.snapshot().tools();
		const said = async (name: string, args: Fields, conversationId = 7) => {
			const answer = await tools.find(t => t.tool.name === name)!.tool.execute!(args as never, { conversationId } as never, context) as { output: { text: string }[]; isError?: boolean };
			return `${answer.isError ? "refused" : "ok"} ${answer.output[0].text}`;
		};
		const reaches: [string, Fields][] = [["paired_spaces", {}], ["data_keys", { computer }], ["data_get", { computer, key }], ["data_set", { computer, key: "board/away", value: 1 }],
			["data_add", { computer, key: "board/list", records: [{ id: "a" }] }], ["data_edit", { computer, key: "board/list", edits: [{ id: "a", set: { done: true } }] }],
			["data_commit", { computer, writes: [{ key: "board/away", set: 2 }] }], ["multiplayer", { computer, key }], ["paired_desktop", { computer, destination: "x", space: "board", op: "offers" }]];
		for (const [name, args] of reaches) assert.match(await said(name, args), /^refused .*may not use other computers/, name);
		assert.match(await said("data_get", { computer: "Nowhere", key }), /may not use/, "names of paired computers stay unsaid");
		assert.equal(await getData(harness, "board/away", context), null);
		writer = undefined;
		assert.match(await said("data_keys", { computer }), /^refused .*which device/);
		writer = "host";
		assert.match(await said("paired_spaces", {}), /^ok .*Spaces Client/s);
		writer = ids[0];
		await invoke("spaces.shareAll", { device: ids[0], all: true });
		const pass = (on: boolean) => asThisComputer(() => invoke("spaces.passOn", { device: ids[0], on }));
		await pass(true);
		handle("data.get", async () => (await pass(false), "read before it ended"));
		assert.match(await said("data_get", { computer, key }), /^refused .*ended meanwhile/);
		unhandle("data.get");
		await pass(true);
		const remote = await run({ computer });
		assert.equal(remote.by, `agent:${ids[0]}/7`);
		assert.equal(remote.messages, undefined);
		await run({ computer, edit: edit(remote) });
		assert.deepEqual((await run({ computer })).mine, [{ id: "move", rev: 1, undone: false }]);
		assert.deepEqual((await run()).mine, []);
		const human = await askPaired(computer, "multiplayer.read", { key }) as Fields;
		assert.deepEqual(human.mine, []);
		const [receipt] = await askPaired(computer, "multiplayer.agentGestures", { key, ...stamp(human) }) as Fields[];
		assert.equal(receipt.by, remote.by);
		const undo = { key, ...stamp(human), base: 1, id: "back", undo: receipt };
		await assert.rejects(askPaired(computer, "multiplayer.edit", { ...undo, undo: "move" }), /yours/);
		await askPaired(computer, "multiplayer.edit", undo);
		assert.deepEqual((await run({ computer })).value, {});
		await assert.rejects(run({ computer: sides[2], edit: edit(await run({ computer: sides[2] })) }), /Read-only/);
		unhandle("multiplayer.agent");
		await assert.rejects(run({ computer }), /unknown method multiplayer.agent/);
		await assert.rejects(run({ computer, edit: edit(remote) }), /unknown method multiplayer.agent/);
		assert.deepEqual((await askPaired(computer, "multiplayer.read", { key }) as Fields).value, {});
	});
	const [a,b,v] = await Promise.all([0,1,2].map(read));
	assert.equal(v.writable, false);
	assert.equal(v.writers, undefined);
	assert.deepEqual((await invoke("multiplayer.read", { key }) as Fields).writers, writers);
	await assert.rejects(rpc(2, "configure", { writers }));
	const move = { base: 0, id: "move", changes: [{ path: ["a"], set: 10 }, splice(0,"","*")] };
	await assert.rejects(rpc(2, "edit", { ...stamp(v), ...move }), /Read-only/);
	await assert.rejects(setData(harness, key, doc, context), /multiplayer/);
	await Promise.all([
		rpc(0, "edit", { ...stamp(a), ...move }),
		rpc(1, "edit", { ...stamp(b), base: 0, id: "move", changes: [{ path: ["b"], set: 20 }, splice(2, "c", "C")] }),
	]);
	assert.deepEqual((await read(2)).value, { a: 10, b: 20, note: "*abCd" });
	await assert.rejects(rpc(1,"edit",{ ...stamp(b), base: 0, id: "bad", changes: [{ path: ["a"], set: 3 }] }), /Conflict/);
	closePaired();
	stop();
	await harness.close(context);
	harness = await open();
	stop = serve();
	await t.test("a window's old-format receipt stays undoable across restart, not by its agent", async () => {
		const { as } = await import("../src/rpc.ts");
		const key = "board/authors";
		const snapshot = await invoke("multiplayer.read", { key }) as Fields;
		const undo = { key, ...stamp(snapshot), id: "restore", base: snapshot.rev, undo: "back" };
		await assert.rejects(as("agent:7", () => invoke("multiplayer.edit", undo)), /yours/);
		await invoke("multiplayer.edit", undo);
		assert.deepEqual(await getData(harness, key, context), { host: true, paired: true, link: true });
	});
	const again = await read(0);
	assert.equal(again.generation, a.generation);
	assert.notEqual(again.token, a.token);
	await assert.rejects(rpc(0, "edit", { ...stamp(a), ...move }), /Session/);
	await rpc(0, "edit", { ...stamp(again), ...move });
	assert.equal((await read(0)).rev, 2);
	await assert.rejects(rpc(0, "edit", { ...stamp(again), ...move, base: 1 }), /already used/);
	await rpc(0, "edit", { ...stamp(again), base: 2, id: "back", undo: "move" });
	assert.deepEqual(await getData(harness, key, context), { a: 1, b: 20, note: "abCd" });
	assert.deepEqual(current("data/" + key).value, (await read(1)).value);
	const now = stamp(await read(1));
	await assert.rejects(rpc(1, "edit", { ...now, base: 3, id: "partial", changes: [
		{ path: ["b"], set: 999 }, splice(0, "missing", "")] }), /Conflict/);
	assert.equal(((await read(1)).value as Fields).b, 20);
	await assert.rejects(rpc(1, "edit", { ...now, base: 3, id: "wrong", undo: "back" }), /yours/);
	await rpc(1,"edit",{ ...now, base: 3, id: "other", changes: [{ path: ["a"], set: 99 }] });
	await assert.rejects(rpc(0,"edit",{ ...stamp(again), base: 4, id: "redo", undo: "back" }), /Conflict/);
	const known = (await read(0)).version;
	for (const view of ["one","two"]) await rpc(1, "presence", { ...now, view, state: { x: 1 }, rev: 4 });
	const delta = await rpc(0, "read", { known }) as Fields;
	assert.deepEqual(Object.keys(delta).sort(), ["presence", "version"]);
	assert.equal((delta.presence as Json[]).length, 2);
	await sleep(300);
	assert.deepEqual((await read(0)).presence, []);
	const say = (id: string, text: string, base: number, ask = true) => rpc(1,"message",{ ...now, id, text, base, ask, model });
	await say("human","ordinary discussion",0,false);
	assert.deepEqual(prompts, []);
	await say("one","first",1);
	await say("two","second",2);
	await say("two","second",2);
	assert.equal(prompts.length, 2);
	assert.deepEqual(JSON.parse(prompts[1]), { previous: [{ question:"first", answer:"public reply" }], question:"second" });
	await say("three","uncertain",3);
	await say("three","uncertain",3);
	assert.equal(prompts.length, 3);
	assert.equal((await read(0)).rev, 4);
	assert.equal((await rpc(2,"read",{ contentOnly:true }) as Fields).messages, undefined);
	await rpc(1,"presence",{ ...now, view:"late", state:{ x:1 }, rev:4 });
	const late = say("four","late",4);
	await started.promise;
	const rev = current(topic).rev;
	const waiting = askPaired(sides[1],"watch",{topic,rev});
	const ordinary = "data/" + key;
	const pendingData = assert.rejects(askPaired(sides[1], "watch", { topic: ordinary, rev: current(ordinary).rev }), /not shared/);
	for (let i=0; i<100 && (!followers()[topic] || !followers()[ordinary]); i++) await sleep(5);
	assert.ok(followers()[topic] && followers()[ordinary]);
	await invoke("spaces.hideFrom",{ device:ids[1], space:"board" });
	assert.equal((await waiting as Fields).value, null);
	await rpc(0, "edit", { ...stamp(again), base: 4, id: "after", changes: [{ path: ["a"], set: 100 }] });
	await pendingData;
	assert.equal((await askPaired(sides[1], "watch", { topic: ordinary, rev: 0 }) as Fields).value, null);
	await assert.rejects(read(1), /not shared/);
	assert.deepEqual((await read(0)).presence, []);
	await invoke("spaces.showOn",{ device:ids[1], space:"board" });
	finish.resolve();
	await assert.rejects(late, /Access changed/);
	await assert.rejects(say("no","no",5), /Session/);
	const last = await read(1);
	assert.equal(last.turns,0);
	assert.equal((last.messages as Fields[]).at(-1)?.status, "unconfirmed");
	await assert.rejects(rpc(1,"message",{ ...stamp(last), id:"over", text:"over", base:5, ask:true, model }), /unavailable/);
	await invoke("multiplayer.configure",{ key, generation: last.generation, writers: [] });
	const locked = await read(1);
	assert.equal(locked.writable, false);
	assert.equal(locked.model, null);
	await assert.rejects(rpc(1,"edit",{ ...stamp(last), ...move }), /Session/);
	await invoke("multiplayer.configure",{ key, generation: locked.generation, disable:true });
	await setData(harness,key,doc,context);
	await assert.rejects(read(0), /not enabled/);
});
