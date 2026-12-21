// Exercise the real Page and browser bridge with only their native/WebKit boundaries replaced.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate as tick } from "node:timers/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = (name: string) => readFileSync(new URL(`../../seed/lib/${name}.js`, import.meta.url), "utf8");
function view(call: (method: string, params?: object) => Promise<object>, away = false) {
	const events = new Map<string, Function>();
	const wakes: Function[] = [], urls: string[] = [], closed: string[] = [];
	const cx = { spawn: (fn: Function) => fn(cx), notify() {}, theme: () => ({}),
		sleep: () => new Promise(resolve => wakes.push(resolve)), timer: { after: (_ms: number, fn: Function) => wakes.push(fn) } };
	const box: any = new Proxy({}, { get: () => () => box });
	const Page = runInNewContext(source("page").replace(/^import .*;$/gm, "").replace(/^export /gm, "") + "\nPage", {
		View: class {}, div: () => box, call, phone: () => ({}), away: () => away, button: () => box,
		on: (_: unknown, name: string, fn: Function) => events.set(name, fn), follow: () => {},
		MENU_BUTTON: { inset: 0, box: 0 }, space: { xs: 0 }, sans: "system", mono: "mono", radius: {},
		tone: () => ({ pane: "#ffffff" }), WebViewState: (url: string) => { urls.push(url); return { load_url: (u: string) => urls.push(u), reload: () => urls.push(url), release: () => closed.push(url) }; },
	});
	const page = new Page();
	page.init({ space: "sample" }, cx);
	async function draw() { await tick(); page.render(cx); }
	return { urls, closed, draw, page, wake: () => wakes.splice(0).forEach(fn => fn(cx)), link: (up: boolean) => events.get("link")?.({ up }, cx) };
}

test("an interrupted first page lookup retries without another open or link event", async () => {
	let tries = 0;
	const page = view(async method => {
		if (method === "pages.stamp") return { stamp: "a" };
		if (++tries === 1) throw Error("lost");
		return { root: "http://localhost/token" };
	});
	await page.draw();
	assert.equal(page.urls.length, 0);
	page.wake();
	await page.draw();
	assert.equal(page.urls.length, 1);
});

test("reconnect preserves a page unless its root or its own web revision changed", async () => {
	let root = "http://localhost/one", stamp = "a", roots = 0;
	const page = view(async m => m === "pages.root" ? (++roots, { root }) : { stamp });
	await page.draw();
	page.link(false);
	page.link(true);
	await page.draw();
	assert.ok(roots >= 2); assert.equal(page.urls.length, 1);
	root = "http://localhost/two";
	page.link(true);
	await page.draw();
	assert.equal(page.urls.length, 2);
	assert.match(page.urls[1], /localhost\/two\//);
	stamp = "b";
	page.link(true);
	await page.draw();
	assert.equal(page.urls.length, 3);
});

test("a page published anew closes the one it replaces, and only that one", async () => {
	let stamp = "a";
	const page = view(async m => m === "pages.root" ? { root: "http://localhost/one" } : { stamp });
	await page.draw();
	page.link(true);
	await page.draw();
	assert.equal(page.closed.length, 0, "the same page stays open");
	stamp = "b";
	page.link(true);
	await page.draw();
	assert.equal(page.urls.length, 2);
	assert.deepEqual(page.closed, [page.urls[0]]);
});

function bridge(fetch: Function, web: object = {}, src = "http://localhost/token/spaces/sample/web/spaces.js") {
	const window: any = {};
	runInNewContext(source("spaces"), { window, fetch, URL, URLSearchParams, Blob, AbortController, setTimeout, queueMicrotask, ...web,
		document: { currentScript: { src } },
		location: { pathname: "/token/spaces/sample/web/index.html", hash: "" }, addEventListener() {}, console: { error() {} } });
	return window.spaces;
}

test("six quiet subscriptions leave a connection for another request", async () => {
	let held = 0;
	const api = bridge(async (url: string) => {
		if (url.endsWith("/call/data.get")) { assert.ok(held < 6); return Response.json({ result: "read" }); }
		held++; return new Promise(() => {});
	});
	for (let i = 0; i < 6; i++) api.data.follow(`sample/key${i}`, () => {});
	await tick();
	assert.equal(await api.data.get("sample/next"), "read");
	assert.equal(held, 1);
});

test("a lost append receipt is not a refusal or a reason to append again", async () => {
	for (const response of [
		() => Promise.reject(Error("lost")),
		() => Response.json({ error: "the connection was lost" }, { status: 502 }),
		() => new Response("", { status: 200 }),
	]) {
		let writes = 0;
		const api = bridge((url: string) => {
			if (url.endsWith("/call/data.get")) return Response.json({ result: null });
			writes++;
			return response();
		});
		await assert.rejects(api.data.add("sample/items", { id: "a" }), { name: "SaveOutcomeUnknown" });
		assert.equal(writes, 1);
	}
	const api = bridge(() => Response.json({ error: "not a list" }, { status: 400 }));
	await assert.rejects(api.data.add("sample/items", { id: "a" }), { name: "Error", message: "not a list" });
});

test("a missing append receipt checks the stable ids without claiming the commit or repeating it", async () => {
	const calls: string[] = [];
	const api = bridge((url: string) => {
		const method = url.split("/").at(-1)!; calls.push(method);
		return method === "data.get" ? Response.json({ result: [{ id: "a" }, { id: "b" }] }) : Response.json({ error: "lost" }, { status: 502 });
	});
	await assert.rejects(api.data.add("sample/items", { id: "b" }), { name: "SaveOutcomeUnknown", message: /already present/ });
	assert.deepEqual(calls, ["data.add", "data.get"]);
});

test("an old connection's late root cannot overwrite the new page", async () => {
	let finish: ((value: object) => void) | undefined, first = true;
	const page = view(async method => {
		if (method === "pages.stamp") return { stamp: "a" };
		if (!first) return { root: "http://localhost/new" };
		first = false; return new Promise<object>(resolve => { finish = resolve; });
	});
	page.link(true);
	await page.draw();
	assert.match(page.urls[0], /localhost\/new\//);
	finish!({ root: "http://localhost/old" });
	await page.draw();
	assert.equal(page.urls.length, 1);
});


test("a refused socket falls back to one batch and keeps cursors when subscriptions change", async () => {
	let refused: Function;
	class NoUpgrade { constructor() { refused = () => (this as any).onclose(); } }
	const batches: any[][] = [], values: string[] = [];
	const api = bridge(async (_url: string, options: RequestInit) => {
		const batch = JSON.parse(String(options.body)); batches.push(batch);
		const initial = batch.filter((row: any) => row.rev === 0);
		if (initial.length) return Response.json({ result: initial.map((row: any) => ({ id: row.id, rev: 1, value: row.topic })) });
		return new Promise((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(Error("aborted")), { once: true }));
	}, { WebSocket: NoUpgrade });
	const first = api.changes((value: string) => values.push(value));
	refused!();
	await tick();
	const second = api.data.follow("sample/value", (value: string) => values.push(value)); await tick();
	assert.deepEqual(values, ["changes", "data/sample/value"]);
	assert.deepEqual(batches.at(-1)?.map(row => row.rev), [1, 1]);
	first();
	await tick();
	assert.deepEqual(batches.at(-1)?.map(row => row.topic), ["data/sample/value"]);
	second();
	await tick();
});

test("a page loaded from the window's own scheme asks under that address and opens no socket", async () => {
	const asked: string[] = [];
	class Socket { constructor() { throw Error("a scheme is no place a socket opens to"); } }
	const api = bridge(async (url: string, options: RequestInit) => {
		asked.push(url);
		if (url.endsWith("/follow")) {
			const fresh = JSON.parse(String(options.body)).filter((row: any) => row.rev === 0);
			if (fresh.length) return Response.json({ result: fresh.map((row: any) => ({ id: row.id, rev: 1, value: "v" })) });
			return new Promise((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(Error("aborted")), { once: true }));
		}
		return Response.json({ result: "read" });
	}, { WebSocket: Socket }, "spaces-page://b1/token/spaces/sample/web/spaces.js");
	assert.equal(await api.data.get("sample/x"), "read");
	const values: string[] = [];
	const stop = api.data.follow("sample/x", (value: string) => values.push(value));
	await tick(); await tick();
	stop();
	assert.deepEqual(values, ["v"]);
	assert.deepEqual([...new Set(asked)], ["spaces-page://b1/token/call/data.get", "spaces-page://b1/token/follow"]);
	assert.equal(api.files.url("uploads/a.png"), "spaces-page://b1/token/uploads/a.png");
});

test("a page of another computer that never says its bridge loaded is said so, and asked for again when the link is back", async () => {
	const asks: (object | undefined)[] = [];
	const shown = view(async (method, params) => (method === "pages.root" ? (asks.push(params), { root: "spaces-page://b1/token" }) : { stamp: "a" }), true);
	await shown.draw();
	assert.equal(JSON.stringify(asks[0]), '{"schemes":true}', "the window is told this copy's bridge knows schemes");
	assert.equal(shown.urls.length, 1);
	assert.equal(shown.page.unreached, false);
	shown.wake(); // the wait for the bridge runs out
	assert.equal(shown.page.unreached, true);
	shown.link(true);
	await shown.draw();
	assert.equal(shown.urls.length, 2, "the page is loaded again");
	assert.equal(shown.page.unreached, false);
	shown.page.ready = true; // the bridge said so
	shown.wake();
	assert.equal(shown.page.unreached, false);
});

test("a page of this computer is never said to be unreachable", async () => {
	const shown = view(async method => (method === "pages.root" ? { root: "http://localhost/token" } : { stamp: "a" }));
	await shown.draw();
	shown.wake();
	assert.equal(shown.page.unreached, false);
});
