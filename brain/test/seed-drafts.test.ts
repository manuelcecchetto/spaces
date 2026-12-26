// Exercise the real window coordinator with a controllable host, bus and native input.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";

const stubs: Record<string, string> = {
	"gpui-kit": "export class View {}; export const div = () => ({flex_none(){return this}, child(v){return v}})",
	"gpui-base": `export const h_flex = () => globalThis.row, v_flex={}, Button={}, Popup={}, TextView={}, Input={}, Textarea={},
		InputState={new:()=>globalThis.makeInput(false)}, TextareaState={new:options=>globalThis.makeInput(true, options)}`,
	"gpui-component": "export const ShimmerText={}, Spinner={}",
	host: "export const phone=()=>null",
	"./layout.js": "export const NOTCH={}",
	"./chat.js": "export default class Chat {}; export const summary={}",
	"./question.js": "export default class Question {}",
	"./steps.js": "export const OTHER={}, toolOf={}",
	"./lib/pictures.js": "export const prose={}, picture={}",
	"./lib/format.js": "export const ago={}, clock={}, span={}",
	"./motion.js": "export const arrived={}, enter={}, motion={}",
	"./ring.js": "export const ringMark={}, ring={}",
	"./theme.js": "export const space={}, clear={}, depth={}, dim={}, frame={}, mono={}, paper={}, radius={}, tone={}, type={}",
	"./ui.js": "export class Pan {}; export const button = options => options, MENU_BUTTON={}, afloat={}, fieldInset={}, attachments={}, icon={}, iconButton={}, photoMenu={}, followPhotos=() => {}, photosComing=() => 0, stopPhotos={}, pressed={}, sheetFoot={}, solid={}",
	"./lib/bus.js": "export const away = () => globalThis.remoteDevice, on = (cx,n,f) => globalThis.listen(n,f), emit = (...args) => globalThis.emit(...args)",
	"./lib/brain.js": `export const drafts = {read:()=>globalThis.read(), save:p=>globalThis.save(p)}, SAME = 0,
		follow = (cx,n,f) => globalThis.listen(n,f), chats = {same:(a,b)=>a===-1 && b===21, takeBack:()=>globalThis.back, send:(...args)=>globalThis.send(...args)}, kept=(_,v)=>v, agent={}, files={}`,
};
const hooks = registerHooks({ resolve(name, context, next) {
	return stubs[name] ? { url: `data:text/javascript,${encodeURIComponent(stubs[name])}`, shortCircuit: true } : next(name, context);
} });
const { DraftField, startDrafts } = await import(new URL("../../seed/draft-field.js", import.meta.url).href);
const { DraftBook, empty } = await import(new URL("../../seed/lib/drafts.js", import.meta.url).href);
const { default: Notch } = await import(new URL("../../seed/notch.js", import.meta.url).href);
hooks.deregister();
const host = globalThis as any;
class Store extends Map<string, string> {
	get length() { return this.size; }
	key(i: number) { return [...this.keys()][i]; }
	getItem(k: string) { return this.get(k) ?? null; }
	setItem(k: string, v: string) { this.set(k, v); }
	removeItem(k: string) { this.delete(k); }
}
const file = { src: "uploads/picture.jpg", name: "picture.jpg" };
const remote = { id: "other", text: "other device", files: [file], at: 4 };
const words = (text: string) => ({ text, files: [] });
const texts = (copies: any[]) => copies.map(d => d.text);

test("ordered offline saves survive restart and lost replies, even while typing over an in-flight write", async () => {
	const store = new Store();
	const attempts: any[] = [];
	let release!: () => void;
	const pending = new Promise<void>(resolve => { release = resolve; });
	const rpc = { read: async () => ({ slots: {home:[remote]} }), save: async (edit: any) => {
		attempts.push(structuredClone(edit));
		if (attempts.length === 1) { await pending; throw Error("lost reply"); }
	} };
	const book = new DraftBook(store, rpc, () => {}, assert.fail);
	const a = book.edit("home", "old", words("a"));
	const ab = book.edit("home", a.id, words("ab"));
	const syncing = book.sync();
	await turn();
	book.edit("home", ab.id, words("abc"));
	release();
	await assert.rejects(syncing, /lost reply/);
	const restarted = new DraftBook(store, rpc, () => {}, assert.fail);
	assert.deepEqual(texts(restarted.copies("home")), ["abc"]);
	await restarted.sync();
	assert.deepEqual(texts(attempts), ["ab", "ab", "abc"]);
	assert.deepEqual(attempts[0], attempts[1]);
	assert.equal(attempts[0].base, "old");
	assert.equal(attempts[2].base, ab.id);
});

test("a private client never uploads old drafts on grant; revocation forgets the shared snapshot", async () => {
	let shared = false;
	const store = new Store();
	const rpc = { read: async () => shared ? { slots: {home:[remote]} } : null, save: assert.fail };
	const book = new DraftBook(store, rpc, () => {}, assert.fail);
	book.edit("home", "", words("before first read"));
	await book.sync();
	book.edit("home", "", words("private"));
	const next = new DraftBook(store, rpc, () => {}, assert.fail);
	shared = true;
	await next.sync();
	assert.deepEqual(texts(next.copies("home")), [remote.text, "private", "before first read"]);
	shared = false;
	await next.sync();
	assert.deepEqual(texts(next.copies("home")), ["private", "before first read"]);
});

test("upgrade preserves both old fields and attachments, a quick send does not replay them", () => {
	const session = new Store([["draft:chat:2", "one"], ["files:notch-chat:2", JSON.stringify([file])]]);
	const store = new Store([["draft:chat:2", "side answer"]]);
	const book = new DraftBook(store, {}, () => {}, assert.fail);
	for (const name of ["chat:2", "notch-chat:2", "chat:2"]) book.migrate("chat:2", name, session);
	const copies = book.copies("chat:2");
	assert.deepEqual(texts(copies), ["", "one", "side answer"]);
	assert.deepEqual(copies[0].files, [file]);
	assert.equal(session.size, 0);
	book.edit("chat:2", copies[0].id, empty, { sent: copies.map((d: any) => d.id) });
	assert.deepEqual(new DraftBook(store, {}, () => {}, assert.fail).copies("chat:2"), []);
	assert.ok(!store.getItem("prompt-outbox")?.includes("side answer"));
});

test("a restart while the conversation is being created recovers the follow-up in its space", () => {
	const store = new Store();
	const book = new DraftBook(store, {}, () => {}, assert.fail);
	book.starting.set(-1, "space:notes");
	book.edit("chat:-1", "", remote);
	const recovered = new DraftBook(store, {}, () => {}, assert.fail);
	assert.deepEqual(recovered.copies("chat:-1"), []);
	assert.deepEqual(recovered.copies("space:notes")[0].files, remote.files);
	assert.equal(recovered.out.queue.length, 0);
});

test("temporary chat ids never leave the window; follow-up resolves or returns to the right space", () => {
	const book = new DraftBook(new Store(), {}, () => {}, assert.fail);
	book.edit("chat:-1", "", words("follow"));
	assert.equal(book.out.queue.length, 0);
	book.resolve(-1, 21);
	assert.equal(book.copies("chat:21")[0].text, "follow");
	book.starting.set(-2, "space:notes");
	book.edit("chat:-2", "", words("another"));
	book.restore(-2, remote);
	assert.deepEqual(texts(book.copies("space:notes")), [remote.text, "another"]);
	assert.deepEqual(book.copies("chat:-2")[0].files, [file]);
	assert.deepEqual(book.copies("home"), []);
});

const accepted = (chat: number) => Object.assign(Promise.resolve(chat), { chat });
function windowField(localStorage = new Store(), sessionStorage = new Store(), remoteDevice = false) {
	const timers: (() => void)[] = [], writes: any[] = [], buttons: any[] = [];
	const cx = { notify() {}, spawn(fn: any) { void fn(cx); }, timer: { after(ms: number, fn: () => void) { assert.equal(ms, 350); timers.push(fn); } } };
	const listeners = new Map<string, Function[]>();
	host.listen = (name: string, fn: Function) => listeners.set(name, [...(listeners.get(name) ?? []), fn]);
	host.emit = (name: string, value: any) => { for (const fn of listeners.get(name) ?? []) fn(value, cx); };
	host.remoteDevice = remoteDevice;
	host.window = { localStorage, sessionStorage, is_window_active: () => false };
	host.row = new Proxy({}, { get: (_, k) => (v: any) => { if (k === "child") buttons.push(v); return host.row; } });
	const slots: Record<string, any[]> = {};
	host.read = async () => ({slots: structuredClone(slots)});
	host.save = async (edit: any) => {
		writes.push(edit);
		const copies = slots[edit.slot] ?? [];
		slots[edit.slot] = edit.sent ? copies.filter(d => !edit.sent.includes(d.id)) : [edit, ...copies.filter(d => d.id !== (edit.take ?? edit.base))];
	};
	startDrafts(cx);
	const input = { text: "", puts: 0, value() { return this.text; }, set_value(v: string) { this.puts++; this.text = v; } };
	const view = { place: "chat", focused: false, files: [] as any[] };
	const field = new DraftField(view, input, cx);
	field.open(7);
	return { field, input, view, cx, slots, timers, writes, buttons };
}

test("refresh never touches focused input, composition, or a caret between keystrokes; choose the other copy once", async () => {
	const { field, input, view, cx, slots, timers, writes, buttons } = windowField();
	view.focused = true;
	slots["chat:7"] = [remote];
	host.emit("drafts"); await turn();
	assert.equal(input.puts, 0);
	view.focused = false;
	input.text = "composing";
	field.refresh();
	assert.equal(input.puts, 0);
	for (const text of ["a", "ab"]) { input.text = text; field.change(cx); }
	host.emit("drafts"); await turn();
	assert.equal(writes.length, 0);
	timers.forEach(fn => fn()); await turn();
	assert.deepEqual(texts(writes), ["ab"]);
	assert.equal(writes[0].base, "");
	slots["chat:7"].reverse();
	host.emit("drafts"); await turn();
	assert.equal(input.puts, 0);
	field.choices(cx);
	buttons[0].onClick(null, cx); await turn();
	assert.equal(input.text, remote.text);
	assert.deepEqual(view.files, remote.files);
	assert.deepEqual(texts(field.alternatives()), ["ab"]);
	field.clear(accepted(7)); await turn();
	assert.deepEqual(texts(slots["chat:7"]!), ["ab"], "the unchosen version survives");
});

test("blur, navigation and background flush before timeout; returned send and side answer target the original", async () => {
	const { field, input, cx, slots, writes } = windowField();
	input.text = "one"; field.change(cx); field.leave(); await turn();
	input.text = "two"; field.change(cx); host.emit("here/devices"); await turn();
	input.text = "three"; field.change(cx); field.open(8); await turn();
	assert.deepEqual(texts(writes), ["one", "two", "three"]);
	host.back = remote;
	host.emit("unsent", {chat:7, place:"notch"}); await turn();
	assert.equal(input.text, "");
	host.window.sessionStorage.setItem("return:7", "answer");
	field.open(7); await turn();
	assert.equal(input.text, remote.text + "\n\nanswer");
	assert.deepEqual(slots["chat:7"][0].files, [file]);
	assert.deepEqual(texts(field.alternatives()), ["three"]);
});

test("offline Send and quit recover the draft and files without a clear or automatic send", async () => {
	const store = new Store();
	const { field, input, view, cx, writes } = windowField(store);
	input.text = "still here"; view.files = [file]; field.change(cx);
	field.clear(Object.assign(new Promise(() => {}), { chat: 7 }));
	assert.equal(input.text, "");
	await turn();
	assert.ok(!writes.some(w => w.sent));
	const restarted = windowField(store);
	assert.equal(restarted.input.text, "still here");
	assert.deepEqual(restarted.view.files, [file]);
	await turn();
	assert.ok(!restarted.writes.some(w => w.sent));
});

test("refusal restores the exact held version once, even after the field has moved", async () => {
	const { field, input, view, slots } = windowField();
	slots["chat:7"] = [remote]; host.emit("drafts"); await turn();
	const sent = Object.assign(Promise.reject(Error("refused")), { chat: 7 });
	void sent.catch(() => {});
	field.clear(sent); field.open(8); await turn();
	assert.equal(input.text, "");
	field.open(7);
	assert.equal(field.current.id, remote.id);
	assert.deepEqual(view.files, [file]);
	assert.deepEqual(field.alternatives(), []);
});

test("sending before a choice flushes consumes its lineage, not the field it displaced", () => {
	const book = new DraftBook(new Store(), {}, () => {}, assert.fail);
	const initial = { ...remote, id: "initial" };
	book.slots.home = [initial, remote];
	const chosen = book.edit("home", initial.id, remote, { take: remote.id });
	const typed = book.edit("home", chosen.id, words("edited"));
	book.edit("home", typed.id, empty, { sent: [typed.id] });
	assert.deepEqual(book.copies("home"), [initial]);
});

test("migration on a device stays private before and after the first grant until chosen or edited", async () => {
	const store = new Store(), session = new Store([["draft:chat:7", "private"], ["draft:notch:notes", "old"]]);
	const { field, input, cx, writes } = windowField(store, session, true);
	host.emit("drafts"); await turn();
	assert.deepEqual(writes, []);
	field.open(8, "notes", "notch:notes"); await turn();
	assert.equal(input.text, "old");
	assert.deepEqual(writes, []);
	field.open(7); input.text += " edited"; field.change(cx); field.leave(); await turn();
	assert.deepEqual(texts(writes), ["private edited"]);
});

test("typing before the device knows permission survives restart but never uploads on grant", async () => {
	const store = new Store();
	const { input, field, cx } = windowField(store, new Store(), true);
	input.text = "local words"; field.change(cx);
	const next = windowField(store, new Store(), true);
	host.emit("drafts"); await turn();
	assert.equal(next.input.text, "local words");
	assert.deepEqual(next.writes, []);
});

test("publish before the first snapshot: immediate Send uses the shown id and files, not a text match", async () => {
	const session = new Store(), store = new Store();
	const first = windowField(store, session, true);
	first.slots["chat:7"] = [remote]; host.emit("drafts"); await turn();
	const next = windowField(store, session, true);
	next.slots["chat:7"] = [{ ...remote, id: "another", files: [] }, remote];
	next.input.text = first.input.text; next.field.change(next.cx);
	assert.deepEqual(next.view.files, [file]);
	next.field.clear(accepted(7)); await turn();
	assert.deepEqual(next.writes.map(w => w.sent), [[remote.id]]);
	assert.deepEqual(next.slots["chat:7"].map(d => d.id), ["another"]);
});

test("resolving a chat rebinds without writing the native input, even during composition", async () => {
	const { field, input, cx, slots } = windowField();
	field.open(-1); input.text = "first"; field.change(cx);
	const id = field.current.id;
	input.text += " composing";
	host.emit("chat-resolved", { before: -1, chat: 21 }); field.open(21);
	assert.equal(input.puts, 0);
	assert.equal(field.current.id, id);
	field.change(cx); field.leave(); await turn();
	assert.deepEqual(texts(slots["chat:21"]!), ["first composing"]);
});

test("returning to a computer reuses the queued Send only for the unchanged draft", async () => {
	const { ChatActions } = await import(new URL("../../seed/lib/chat-actions.js", import.meta.url).href);
	const { ChatOperations } = await import("../src/chats.ts");
	for (const change of ["none", "words", "files"]) {
		const ops = new ChatOperations(), store = new Store();
		const requests: any[] = [];
		let accepted = 0;
		const deliver = (p: any) => ops.run(p.chat, "send", p.op, () => { accepted++; return p.chat; });
		function open() {
			const { cx } = windowField(store, new Store(), true);
			const actions = new ChatActions((_method: string, p: any) => {
				requests.push(p);
				return requests.length < 3 ? new Promise(() => {}) : deliver(p);
			}, () => {}, () => {});
			host.send = (...args: any[]) => actions.send(...args);
			host.makeInput = () => ({ text: "", value() { return this.text; }, set_value(v: string) { this.text = v; }, on() {}, set_submit_on_enter() {} });
			const notch = new Notch();
			notch.init({ space: "notes", chat: 7 }, { ...cx, focus_handle: () => ({}), timer: { every() {} }, new: () => ({ set_props() {} }) });
			return { notch, cx };
		}
		const first = open();
		first.notch.words.text = "held words";
		first.notch.files = [file];
		first.notch.prompt.change(first.cx);
		first.notch.send(first.cx);
		await turn();
		assert.equal(requests.length, 1);
		// The old runtime is gone. Its transport still delivers the request to the original brain.
		await deliver(requests[0]);
		const { notch, cx } = open();
		assert.equal(notch.words.value(), "held words");
		if (change === "words") notch.words.text += " now edited";
		if (change === "files") notch.files = [];
		notch.send(cx);
		await turn();
		assert.equal(requests.length, 2);
		assert.equal(requests[1].op === requests[0].op, change === "none");
		await deliver(requests[1]);
		const back = open();
		assert.equal(back.notch.words.value(), requests[1].text);
		assert.deepEqual(back.notch.files.map((f: any) => f.src), requests[1].files);
		back.notch.send(back.cx);
		await turn();
		assert.equal(requests[2].op, requests[1].op);
		assert.equal(accepted, change === "none" ? 1 : 2);
	}
});

test("the short notch edits and sends a multi-line draft without joining lines", async () => {
	const { cx, slots } = windowField();
	const events: Record<string, Function> = {};
	let sent = "";
	host.send = (chat: number, message: string) => { sent = message; return accepted(chat); };
	host.makeInput = (multi: boolean, options: any) => ({
		text: "", value() { return this.text; }, set_value(v: string) { this.text = multi ? v : v.replace(/[\r\n]/g, ""); },
		on(n: string, f: Function) { events[n] = f; }, set_submit_on_enter(v: boolean) { assert.ok(v); assert.equal(options.rows, 1); },
	});
	const notch = new Notch();
	notch.init({ space: "notes", chat: 7 }, { ...cx, focus_handle: () => ({}), timer: { every() {} }, new: () => ({ set_props() {} }) });
	slots["chat:7"] = [{ ...remote, text: "one\n\ntwo" }]; host.emit("drafts"); await turn();
	assert.equal(notch.words.value(), "one\n\ntwo");
	notch.words.text += "!"; events.change!({}, cx);
	events.submit!({ shift: true }, cx); assert.equal(sent, "");
	events.submit!({ shift: false }, cx); assert.equal(sent, "one\n\ntwo!");
	await turn();
});

test("delete also forgets the private copy and its attachments on this device", async () => {
	const store = new Store();
	const { field, input, view, cx } = windowField(store, new Store(), true);
	input.text = "local words"; view.files = [file]; field.change(cx);
	host.emit("chat-removed", 7);
	const restarted = windowField(store, new Store(), true);
	assert.equal(restarted.input.text, "");
	assert.deepEqual(restarted.view.files, []);
});

test("an unconfirmed follow-up recovers at the real chat once the first send is accepted", async () => {
	const store = new Store();
	const { field, input, cx } = windowField(store);
	field.open(undefined, "notes"); input.text = "start"; field.change(cx);
	field.clear(Object.assign(Promise.resolve(21), { chat: -1 }));
	field.open(-1); input.text = "follow-up"; field.change(cx);
	field.clear(Object.assign(new Promise(() => {}), { chat: -1 }));
	host.emit("chat-resolved", { before: -1, chat: 21 }); field.open(21); await turn();
	const next = windowField(store);
	next.field.open(21); assert.equal(next.input.text, "follow-up");
	next.field.open(undefined, "notes"); assert.equal(next.input.text, "");
});
