// What a stranger with a link can and cannot do at the relay, against the Worker run locally (wrangler's dev engine,
// a fresh store each run; nothing deployed is touched). Run: `npm test` in share/relay (after `npm install`).
// Each test plays an attacker who has what a visitor has: the room id (and the secret, which the relay never sees),
// a socket, and anything they care to send. Bodies are opaque strings here: the relay cannot read them anyway.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { unstable_startWorker } from "wrangler";
import { digest, route, signingBytes, verifyCard } from "../../../seed/brain/explore/wire.mjs";

const RENDERER = Buffer.from("\0asm a renderer of this build");

let worker;
let base;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-test-"));
  mkdirSync(join(dir, "public"));
  writeFileSync(join(dir, "public", "index.html"), "<!doctype html>page<!--room-->end");
  mkdirSync(join(dir, "public", "w"));
  writeFileSync(join(dir, "public", "w", "abcdef0123456789.wasm.br"), brotliCompressSync(RENDERER));
  writeFileSync(join(dir, "public", "w", "abcdef0123456789.wasm.gz"), gzipSync(RENDERER));
  writeFileSync(join(dir, "public", "w", "abcdef0123456789.fonts.br"), brotliCompressSync(Buffer.from("fonts")));
  writeFileSync(join(dir, "public", "w", "abcdef0123456789.fonts.gz"), gzipSync(Buffer.from("fonts")));
  const config = join(dir, "wrangler.json");
  writeFileSync(config, JSON.stringify({
    name: "spaces-share-test",
    main: new URL("../src/index.js", import.meta.url).pathname,
    compatibility_date: "2026-11-01",
    assets: { directory: join(dir, "public"), binding: "ASSETS", run_worker_first: ["/s/*", "/r/*", "/w/*", "/explore/*", "/health"] },
    durable_objects: { bindings: [{ name: "ROOMS", class_name: "Room" }, { name: "LIMITS", class_name: "Limit" }, { name: "CATALOGUES", class_name: "Catalogue" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Room"] }, { tag: "v2", new_sqlite_classes: ["Limit"] }, { tag: "v3", new_sqlite_classes: ["Catalogue"] }],
    vars: { OPEN: "1", EXPLORE: "1" },
  }));
  worker = await unstable_startWorker({ config, dev: { server: { port: 0 }, inspector: false, persist: join(dir, "state"), logLevel: "none" } });
  base = String(await worker.url).replace(/\/$/, "");
});
after(async () => worker?.dispose());

const id = () => randomBytes(18).toString("base64url");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A room made by its owner: { room, key }. */
async function room(mode = "watch") {
  const made = { room: id(), key: randomBytes(32).toString("base64url") };
  const r = await fetch(`${base}/r/${made.room}`, { method: "POST", headers: { authorization: `Bearer ${made.key}`, "content-type": "application/json", "cf-connecting-ip": `10.0.0.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify({ mode }) });
  assert.equal(r.status, 200, await r.text());
  return made;
}
const owner = (made, body) => fetch(`${base}/r/${made.room}`, { method: "POST", headers: { authorization: `Bearer ${made.key}`, "content-type": "application/json" }, body: JSON.stringify(body) });

/** A socket that keeps what it hears: `.got` (messages), `.closed` (a promise of its close code). */
async function socket(made, hello) {
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/r/${made.room}`);
  ws.got = [];
  ws.closed = new Promise((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  ws.addEventListener("message", (e) => ws.got.push(JSON.parse(String(e.data))));
  await new Promise((resolve, reject) => (ws.addEventListener("open", resolve), ws.addEventListener("error", reject)));
  ws.send(JSON.stringify(hello));
  await until(() => ws.got.some((m) => m.t === "welcome") || ws.readyState > 1, `welcome for ${hello.role}`);
  return ws;
}
const visitor = (made) => socket(made, { t: "hello", role: "visitor", profile: "sealed-profile" });
const ownerSocket = (made) => socket(made, { t: "hello", role: "owner", token: made.key });
async function until(check, what, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${what}`);
}
/** Sends a write and waits for the relay's answer to it ("sent" or "refused"). */
async function write(ws, body, ref = Math.random()) {
  ws.send(JSON.stringify({ t: "write", body, ref }));
  await until(() => ws.got.some((m) => (m.t === "sent" || m.t === "refused") && m.ref === ref) || ws.readyState > 1, "an answer to a write");
  return ws.got.find((m) => (m.t === "sent" || m.t === "refused") && m.ref === ref) ?? { t: "closed" };
}

// ---- What already holds: kept so it stays so.

test("a room that was never made says nothing but that it is not there, and has no snapshot", async () => {
  const r = await fetch(`${base}/r/${id()}/meta`);
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { none: true });
  assert.equal((await fetch(`${base}/r/${id()}`)).status, 410);
});

test("a malformed room id is refused before any room is touched", async () => {
  for (const bad of ["short", "a".repeat(65), "has/slash" + "x".repeat(16), "%2e%2e" + "x".repeat(16)]) assert.equal((await fetch(`${base}/r/${bad}/meta`)).status, 404, bad);
});

test("nobody but the room's key can change, fill, or take back a room", async () => {
  const made = await room("coedit");
  const thief = randomBytes(32).toString("base64url");
  const as = (key, init) => fetch(`${base}/r/${made.room}${init.path ?? ""}`, { ...init, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" } });
  assert.equal((await as(thief, { method: "POST", body: JSON.stringify({ mode: "watch" }) })).status, 401);
  assert.equal((await as(thief, { method: "PUT", body: "forged snapshot" })).status, 401);
  assert.equal((await as(thief, { method: "PUT", path: "/file/0", body: "forged picture" })).status, 401);
  assert.equal((await as(thief, { method: "DELETE" })).status, 401);
  assert.equal((await fetch(`${base}/r/${made.room}`, { method: "DELETE" })).status, 401);
  assert.equal((await (await fetch(`${base}/r/${made.room}/meta`)).json()).mode, "coedit");
});

test("a visitor cannot pass as the owner, and its own topic or took messages do nothing", async () => {
  const made = await room("coedit");
  const fake = await socket(made, { t: "hello", role: "owner", token: "x".repeat(40) });
  assert.equal(await fake.closed, 4401);
  const a = await visitor(made);
  const b = await visitor(made);
  a.send(JSON.stringify({ t: "topic", id: "t", body: "forged value" }));
  a.send(JSON.stringify({ t: "took", seq: 1e9 }));
  await sleep(200);
  assert.equal(b.got.filter((m) => m.t === "topic" || m.t === "took").length, 0);
  a.close();
  b.close();
});

test("Watch takes no writes", async () => {
  const made = await room("watch");
  const v = await visitor(made);
  assert.equal((await write(v, "sealed")).t, "refused");
  v.close();
});

test("a taken-back link stays gone: sockets are cut, the snapshot is deleted, and nobody can make it again", async () => {
  const made = await room("coedit");
  await fetch(`${base}/r/${made.room}`, { method: "PUT", headers: { authorization: `Bearer ${made.key}` }, body: "sealed snapshot" });
  const v = await visitor(made);
  assert.equal((await fetch(`${base}/r/${made.room}`, { method: "DELETE", headers: { authorization: `Bearer ${made.key}` } })).status, 200);
  assert.equal(await v.closed, 4410);
  assert.equal((await fetch(`${base}/r/${made.room}`)).status, 410);
  const again = await fetch(`${base}/r/${made.room}`, { method: "POST", headers: { authorization: `Bearer ${randomBytes(32).toString("base64url")}`, "content-type": "application/json" }, body: "{}" });
  assert.equal(again.status, 410);
});

test("an expired link refuses new visitors and its snapshot", async () => {
  const made = await room("watch");
  await owner(made, { expires: Date.now() - 1 });
  assert.equal((await fetch(`${base}/r/${made.room}`)).status, 410);
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/r/${made.room}`);
  const code = await new Promise((resolve) => (ws.addEventListener("close", (e) => resolve(e.code)), ws.addEventListener("error", () => resolve("refused"))));
  assert.notEqual(code, 1000);
});

test("a message over 1 MB cuts the socket", async () => {
  const made = await room("coedit");
  const v = await visitor(made);
  v.send(JSON.stringify({ t: "presence", body: "x".repeat(1024 * 1024 + 10) }));
  assert.equal(await v.closed, 1009);
});

// ---- What was open (2026-12-11): each failed before its fix.

test("pausing a link cuts the visitors already on it: they neither see new values nor write", async () => {
  const made = await room("coedit");
  const mac = await ownerSocket(made);
  const v = await visitor(made);
  assert.equal((await owner(made, { paused: true })).status, 200);
  mac.send(JSON.stringify({ t: "topic", id: "t1", body: "sealed value after pause" }));
  await sleep(300);
  assert.equal(v.got.some((m) => m.t === "topic"), false, "a paused link still sent a value to a visitor");
  if (v.readyState === 1) assert.equal((await write(v, "sealed")).t, "refused", "a paused link still took a write");
  assert.equal(await v.closed, 4423);
  // Resumed, a visitor comes back in.
  await owner(made, { paused: false });
  const back = await visitor(made);
  assert.ok(back.got.some((m) => m.t === "welcome"));
  back.close();
  mac.close();
});

test("answers sent to a Collect link stay private when the owner turns it into Review or Co-edit", async () => {
  const made = await room("collect");
  const a = await visitor(made);
  assert.equal((await write(a, "sealed private answer")).t, "sent");
  a.close();
  for (const mode of ["review", "coedit"]) {
    await owner(made, { mode });
    const b = await visitor(made);
    const welcome = b.got.find((m) => m.t === "welcome");
    assert.deepEqual(welcome.pending.map((one) => one.body), [], `a ${mode} visitor got a Collect answer`);
    b.close();
  }
  // The Mac still gets it.
  const mac = await ownerSocket(made);
  assert.deepEqual(mac.got.find((m) => m.t === "welcome").pending.map((one) => one.body), ["sealed private answer"]);
  mac.close();
});

test("visitors cannot pile up more than the room's budget of changes waiting for the Mac", async () => {
  const made = await room("coedit");
  const v = await visitor(made);
  const big = "x".repeat(250 * 1024);
  let sent = 0;
  for (let i = 0; i < 200; i++) {
    const answer = await write(v, big, i);
    if (answer.t !== "sent") break;
    sent++;
  }
  // 200 writes of 250 KB would be 50 MB; the room keeps at most 16 MB of them.
  assert.ok(sent * big.length <= 16 * 1024 * 1024, `the room kept ${((sent * big.length) / 1024 / 1024).toFixed(1)} MB of pending changes`);
  assert.ok(sent > 0);
  v.close();
});

test("in Collect a visitor is not told who else is on the link", async () => {
  const made = await room("collect");
  const a = await visitor(made);
  const b = await visitor(made);
  b.send(JSON.stringify({ t: "profile", profile: "sealed new name" }));
  await sleep(200);
  assert.deepEqual(b.got.find((m) => m.t === "welcome").people, [], "the welcome listed the other visitors");
  assert.equal(a.got.some((m) => m.t === "join"), false, "a visitor was told another joined");
  a.close();
  b.close();
});

test("values kept for one mode are not handed to visitors after the owner changes the mode", async () => {
  const made = await room("coedit");
  const mac = await ownerSocket(made);
  mac.send(JSON.stringify({ t: "topic", id: "list", body: "sealed list as Co-edit showed it" }));
  await sleep(150);
  mac.close();
  await owner(made, { mode: "collect" });
  const v = await visitor(made);
  assert.deepEqual(v.got.find((m) => m.t === "welcome").topics, [], "a Collect visitor got the Co-edit values");
  v.close();
});

// ---- Opening fast: the page carries its room, the renderer is kept.

test("a link's page carries its room's sealed snapshot and state, and nothing once the link is paused or taken back", async () => {
  const made = await room("watch");
  const page = async () => (await fetch(`${base}/s/${made.room}`)).text();
  assert.match(await page(), /^<!doctype html>page<!--room-->end$/, "no snapshot yet: the page as it is");
  assert.equal((await fetch(`${base}/r/${made.room}`, { method: "PUT", headers: { authorization: `Bearer ${made.key}` }, body: "sealed <script> bytes" })).status, 200);
  const html = await page();
  const inline = JSON.parse(/window\.spacesRoom = (.*);<\/script>/.exec(html)[1]);
  assert.equal(Buffer.from(inline.snapshot, "base64").toString(), "sealed <script> bytes");
  assert.equal(inline.meta.mode, "watch");
  assert.ok(!html.includes("<script> bytes"), "nothing in the snapshot can close the page's script");
  assert.equal((await fetch(`${base}/s/${made.room}`)).headers.get("cache-control"), "no-store");
  assert.equal((await owner(made, { paused: true })).status, 200);
  assert.ok(!(await page()).includes("spacesRoom"), "a paused link's page carries nothing");
  assert.equal((await fetch(`${base}/r/${made.room}`, { method: "DELETE", headers: { authorization: `Bearer ${made.key}` } })).status, 200);
  assert.ok(!(await page()).includes("spacesRoom"), "a taken-back link's page carries nothing");
  assert.ok(!(await fetch(`${base}/s/${"x".repeat(10)}`).then((r) => r.text())).includes("spacesRoom"), "a malformed room touches no room");
});

test("the renderer is sent compressed as application/wasm, kept for a year, and only for a version that looks like one", async () => {
  const r = await fetch(`${base}/w/abcdef0123456789.wasm`);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), RENDERER, "unpacked by the client as it came");
  assert.equal(r.headers.get("content-type"), "application/wasm");
  assert.match(r.headers.get("cache-control"), /max-age=31536000.*immutable/);
  assert.equal((await fetch(`${base}/w/../index.html.wasm`)).status, 404);
  assert.equal((await fetch(`${base}/w/nothere0000000000.wasm`)).status, 404);
});

test("packed fonts use the same immutable compressed route without claiming to be executable", async () => {
  const r = await fetch(`${base}/w/abcdef0123456789.fonts`, { headers: { "accept-encoding": "br, gzip" } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/octet-stream");
  assert.match(r.headers.get("cache-control"), /max-age=31536000.*immutable/);
  assert.equal(r.headers.get("content-encoding"), "br");
  assert.equal(await r.text(), "fonts");
  assert.equal((await fetch(`${base}/w/abcdef0123456789.fonts.br`)).status, 404);
});

test("Explore verifies releases, keeps old sources and cannot promote an old version by replay", async () => {
  const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const author = Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64");
  const release = async (text, space = "garden") => {
    const source = JSON.stringify([["main.js", text]]);
    const card = { author, space, name: "Garden", version: await digest(source), picture: "iVBORw0KGgoAAAANSUhEUgAAAjAAAAEYAAAA" };
    card.signature = Buffer.from(await crypto.subtle.sign("Ed25519", keys.privateKey, signingBytes(card))).toString("base64");
    return { card, source };
  };
  const post = (packet) => fetch(base + route, { method: "POST", body: JSON.stringify(packet) });
  const first = await release("first");
  const second = await release("second");
  assert.equal((await post({ ...first, source: second.source })).status, 400);
  assert.equal((await post({ ...first, card: { ...first.card, name: "Other" } })).status, 400);
  for (const packet of [first, second, first]) assert.equal((await post(packet)).status, 200);
  const { cards } = await (await fetch(base + route)).json();
  assert.equal(cards.length, 1);
  assert.deepEqual(await verifyCard(cards[0]), second.card);
  assert.equal(await (await fetch(`${base}${route}/${first.card.version}`)).text(), first.source);
  assert.equal((await (await fetch(`${base}${route}?versions=all`)).json()).cards.length, 2);
  // Pages don't drop a release between them, and a mirror can recover even the non-head version.
  for (let n = 0; n < 12; n++) assert.equal((await post(await release(`more ${n}`, `garden-${n}`))).status, 200);
  for (const [mode, total] of [["latest", 13], ["all", 14]]) {
    const url = `${base}${route}?versions=${mode}`;
    const page = await (await fetch(url)).json();
    assert.equal(page.cards.length, 12);
    const last = await (await fetch(`${url}&before=${page.before}`)).json();
    assert.equal(last.before, null);
    const versions = new Set([...page.cards, ...last.cards].map((c) => c.version));
    assert.equal(versions.size, total);
    assert.equal(versions.has(first.card.version), mode === "all");
  }
});
