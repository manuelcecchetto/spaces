import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "drafts-"));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
const peers = ["full", "partial", "chosen"];
writeFileSync(join(home, "remote.json"), JSON.stringify({ devices: peers.map(id => ({ id, name: "iPhone" })) }));
writeFileSync(join(home, "shown.json"), JSON.stringify({ full: { hidden: [] }, partial: { only: ["notes"] }, chosen: { hidden: [] } }));
const { startShown } = await import("../src/shown.ts");
const { answer, as, handle, invoke } = await import("../src/rpc.ts");
const { current, names } = await import("../src/topics.ts");
startShown(id => id === 2);
const ask = (by: string, method: string, params = {}) => new Promise<any>((resolve, reject) => {
	void answer(JSON.stringify({ id: 1, method, params }), (reply: any) => reply.error ? reject(new Error(reply.error)) : resolve(reply.result), by);
});
const allow = (device: string) => ask("host", "drafts.allow", { device, on: true });
const attachment = { src: "uploads/plan.pdf", name: "plan.pdf" };
const draft = (seq: number, text: string, changes = {}) => ({ slot: "chat:2", writer: "one", seq, id: `edit-${seq}`, base: "", text, at: seq, files: [], ...changes });
const save = (p: object) => ask("host", "drafts.save", p);
const copies = async () => (await ask("host", "drafts.read")).slots["chat:2"] ?? [];

test("drafts need a separate host grant, including legacy full pairings; hiding revokes it", async () => {
	await save(draft(1, "private", { files: [attachment] }));
	for (const by of peers) {
		assert.equal(await ask(by, "drafts.read"), null);
		await assert.rejects(ask(by, "drafts.save", draft(2, "denied")), /not shared/);
		await assert.rejects(ask(by, "drafts.allow", { device: by, on: true }), /this|another device/);
	}
	await assert.rejects(allow("partial"), /everything/);
	await assert.rejects(allow("missing"), /everything/);
	await allow("chosen");
	assert.deepEqual((await ask("chosen", "drafts.read")).slots["chat:2"][0].files, [attachment]);
	assert.equal(await ask("full", "drafts.read"), null);
	assert.equal(await as("agent:4", () => invoke("drafts.read", {})), null);
	assert.equal(current("drafts").value, null);
	assert.ok(!names().some(n => n.startsWith("data/") || n.startsWith("chat/")));
	const delivery = ask("chosen", "drafts.read");
	await ask("host", "spaces.hideFrom", { device: "chosen", space: "notes" });
	assert.equal(await delivery, null, "recheck on delivery");
	await assert.rejects(allow("chosen"), /everything/);
	await assert.rejects(ask("chosen", "drafts.save", draft(3, "denied")), /not shared/);
	await ask("host", "spaces.shareAll", { device: "chosen", all: true });
	assert.equal(await ask("chosen", "drafts.read"), null);
});

test("draft sharing does not change the uploads mirror, file access or chat attachments", async () => {
	mkdirSync(join(home, "uploads"));
	const path = join(home, attachment.src);
	writeFileSync(path, "private");
	const files = ["plan.pdf", "tile/plan.pdf.jpg", ".tile/plan.pdf.jpg", "ordinary.png"].map(name => [name, 12, 0]);
	handle("remote.files", () => ({ files }));
	for (const method of ["remote.file", "files.read", "files.keep", "chat.send"]) handle(method, () => "bytes");
	assert.deepEqual((await ask("full", "remote.files", { root: "uploads" })).files, files);
	assert.equal(await ask("full", "remote.file", { root: "uploads", path: "plan.pdf" }), "bytes");
	assert.equal(await ask("full", "files.read", { path }), "bytes");
	assert.equal(await ask("full", "files.keep", { paths: [path] }), "bytes");
	assert.equal(await ask("full", "chat.send", { files: [attachment.src] }), "bytes");
	await allow("chosen");
	assert.deepEqual((await ask("chosen", "remote.files", { root: "uploads" })).files, files);
	assert.equal(await ask("chosen", "files.read", { src: attachment.src }), "bytes");
});

test("a later offline delivery keeps both branches, with the most recently edited first; swap and clear survive restart", async () => {
	await allow("chosen");
	await save(draft(2, "desktop", { base: "edit-1", at: 100 }));
	const stale = draft(3, "offline", { base: "edit-1", files: [attachment], at: 30 });
	await ask("chosen", "drafts.save", stale);
	assert.deepEqual((await copies()).map((d: any) => d.text), ["desktop", "offline"]);
	await save(draft(4, "offline", { take: stale.id, files: [attachment] }));
	assert.deepEqual((await copies()).map((d: any) => d.text), ["offline", "desktop"]);
	const sent = (await copies()).map((d: any) => d.id);
	await save(draft(5, "", { sent }));
	startShown(id => id === 2);
	await ask("chosen", "drafts.save", stale);
	assert.deepEqual(await copies(), [], "lost reply cannot resurrect a sent draft");
	await save(draft(6, "not sent", { base: "edit-4" }));
	await save(draft(7, "", { sent }));
	assert.equal((await copies())[0].text, "not sent");
});

test("spaces, new chat and conversations are separate; files need no words", async () => {
	await save(draft(8, "", { slot: "space:notes", files: [attachment] }));
	await save(draft(9, "new", { slot: "home" }));
	await assert.rejects(save(draft(10, "bad", { slot: "chat:-7" })), /address/);
	startShown(id => id === 2);
	const { slots } = await ask("chosen", "drafts.read");
	assert.deepEqual(slots["space:notes"][0].files, [attachment]);
	assert.equal(slots.home[0].text, "new");
	assert.equal(slots["chat:2"][0].text, "not sent");
});

test("same words on an independent branch are not a receipt", async () => {
	await save(draft(11, "not sent"));
	await save(draft(12, "", { sent: ["edit-11"] }));
	assert.deepEqual((await copies()).map((d: any) => d.id), ["edit-6"]);
});

test("deleting a conversation forgets every version and quietly refuses a late save, unlike archiving", async () => {
	const { chatStore, fauxAssistantMessage } = await import("./chat-store.fixture.ts");
	const { store, view, done } = await chatStore([fauxAssistantMessage("Ready")]);
	try {
		const id = await store.send(undefined, "begin");
		await view(id, v => !v.busy && v.turns[0]?.answer);
		const slot = `chat:${id}`;
		const start = () => startShown(chat => store.hasChat(chat));
		start();
		await save(draft(13, "first", { slot, base: "edit-6" }));
		await save(draft(14, "second", { slot }));
		await store.archive(id);
		start();
		assert.equal((await ask("host", "drafts.read")).slots[slot].length, 2);
		await store.restore(id);
		await store.remove(id);
		assert.equal((await ask("host", "drafts.read")).slots[slot], undefined);
		assert.equal(await save(draft(15, "late", { slot })), null);
		start();
		assert.equal((await ask("host", "drafts.read")).slots[slot], undefined);
	} finally { await done(); }
});

test("unpaired and aged receipts are pruned without accepting a replay after restart", async () => {
	const path = join(home, "drafts.json");
	const disk = () => JSON.parse(readFileSync(path, "utf8"));
	const stale = draft(1, "old", { slot: "home", id: "old", writer: "past", since: disk().rev });
	await save(stale);
	await save(draft(16, "", { slot: "home", sent: ["old"] }));
	const before = disk();
	assert.ok(before.seen["chosen/one"]);
	before.seen["host/past"].at = Date.now() - 31 * 86400_000;
	writeFileSync(path, JSON.stringify(before));
	writeFileSync(join(home, "remote.json"), JSON.stringify({ devices: [] }));
	startShown();
	assert.deepEqual(Object.keys(disk().seen), ["host/one"]);
	startShown();
	assert.equal(await save(stale), "expired");
	assert.deepEqual(disk().slots.home.map((d: any) => d.text), ["new"]);
	await save({ ...stale, since: disk().rev, seq: 2, id: "fresh", text: "fresh" });
	assert.ok(disk().slots.home.some((d: any) => d.text === "fresh"));
});
