// A web page on a paired desktop, using the same methods as the window and HTTP proxy.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "shown-pages-"));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));
for (const space of ["chart", "notes"]) {
	const dir = join(home, "live", "spaces", space);
	mkdirSync(join(dir, "web"), { recursive: true });
	writeFileSync(join(dir, "main.js"), "export const fill = true;\n");
	writeFileSync(join(dir, "web", "index.html"), space);
}
writeFileSync(join(home, "remote.json"), JSON.stringify({ devices: [{ id: "desk" }] }));
writeFileSync(join(home, "shown.json"), "{}");
const { answer, handle, invoke, caller } = await import("../src/rpc.ts");
const { pagesRoot, forward } = await import("../src/pages.ts");
const { startShown } = await import("../src/shown.ts");
const { current, publish } = await import("../src/topics.ts");
handle("pages.root", pagesRoot);
handle("pages.stamp", () => "stamp");
handle("pages.request", forward);
handle("data.set", () => caller());
const { promise: waiting, resolve: started } = Promise.withResolvers<void>();
const { promise: next, resolve: changed } = Promise.withResolvers<number>();
handle("watch", () => { started(); return next; });
startShown();

const ask = (method: string, params = {}) => new Promise<any>((resolve, reject) =>
	answer(JSON.stringify({ id: 1, method, params }), (reply: any) => reply.error ? reject(new Error(reply.error)) : resolve(reply.result), "desk"));

test("a selective desktop loads a full sheet and follows only shared data, even after a sharing change", { timeout: 8000 }, async () => {
	const share = { space: "chart", device: "desk" };
	await invoke("spaces.showOn", share);
	assert.equal((await ask("spaces.shown"))[0].fill, true);
	assert.equal(await ask("pages.stamp", share), "stamp");
	await assert.rejects(ask("pages.stamp", { space: "notes" }), /not shared/);
	const base = new URL(await ask("pages.root"));
	assert.notEqual(base.pathname, new URL(await pagesRoot()).pathname);
	const page = async (path: string, post?: unknown) => {
		const response = await ask("pages.request", { path: base.pathname + "/" + path, method: post ? "POST" : "GET",
			body: post ? Buffer.from(JSON.stringify(post)).toString("base64") : "" });
		const text = Buffer.from(response.body, "base64").toString();
		return { status: response.status, text, result: post ? JSON.parse(text).result : null };
	};
	assert.equal((await page("spaces/chart/web/index.html")).text, "chart");
	assert.equal((await page("spaces/notes/web/index.html")).status, 404);
	assert.equal((await page("call/data.set", { key: "chart/value" })).result, "desk");
	assert.equal((await page("call/data.set", { key: "notes/value" })).status, 400);
	assert.equal((await page("here", {})).status, 403);
	const topic = "data/chart/value";
	publish(topic, 7);
	publish("data/notes/value", 11);
	publish("changes", { n: 1 });
	const mixed = await page("follow", [topic, "data/notes/value", "changes"].map((topic, id) => ({ topic, id, rev: 0 })));
	assert.equal(mixed.result[0].value, 7);
	for (const i of [1, 2]) assert.match(mixed.result[i].error, /not shared/);
	await invoke("spaces.showOn", { ...share, space: "notes" });
	const held = page("follow", [{ topic, id: 1, rev: current(topic).rev }]);
	const legacy = page("call/watch", { topic: "changes", rev: 1 });
	assert.equal((await legacy).status, 403);
	const single = page("call/watch", { topic, rev: current(topic).rev });
	await waiting;
	await invoke("spaces.hideFrom", share);
	changed(9);
	assert.equal((await single).status, 400);
	publish(topic, 9);
	publish("changes", { n: 2 });
	const delivered = (await held).result[0];
	assert.match(delivered.error, /not shared/);
	assert.equal(delivered.value, undefined);
	assert.equal((await page("spaces/chart/web/index.html")).status, 404);
});
