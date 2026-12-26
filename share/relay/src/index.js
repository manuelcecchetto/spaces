// The share relay: every shared link a room (a Durable Object) inside it. Spaces runs one for everyone at
// share.usespaces.app (OPEN=1); anyone may also deploy their own and set its address in Settings (`share_relay`).
//
// It cannot read what it carries. A link is https://<relay>/s/<room>#<secret>: the secret after the # never reaches a
// server, and the Mac and every page encrypt with keys made from it. What the relay sees is a room id, its mode, who
// is connected (as sockets, not names) and sizes. Each room keeps, encrypted:
//   - the snapshot: the space's scripts, its data at sharing time and the list of its pictures (`PUT /r/<room>`)
//   - its pictures, each a blob (`PUT /r/<room>/file/<n>`)
//   - the newest value of each data key the Mac pushed (`topic` messages), under an opaque id
//   - visitors' writes the Mac has not taken yet (`write` messages), in order, so a page that opens while the Mac is
//     asleep still sees what others did, and the Mac takes them all when it is back.
//
// Who may do what is the room's mode, set by the owner:
//   watch   visitors see; their writes are refused
//   collect visitors' writes go to the Mac alone: no visitor sees another's answers
//   review  and
//   coedit  visitors' writes reach everyone at once (the Mac's version replaces them when it has checked them)
// The Mac checks each write against the share's rules before keeping it; the relay only decides who sees it.
// Presence (who is here, cursors) is passed on and never kept.
//
// Who owns a room: the Mac that made it, by a key of the room's own it made then and kept (the room keeps only its
// SHA-256), given as `authorization: Bearer <key>` on HTTP and in the first message of its socket. One person's key
// can do nothing to another's room. Who may make rooms:
//   - an open relay (OPEN=1, the one Spaces runs): anyone, at most ROOMS_PER_HOUR from one address, and a room whose
//     owner has not been back for IDLE_DAYS is emptied;
//   - a private relay: only who has OWNER_TOKEN (a secret of the Worker), which also owns every room on it (and the
//     rooms made before per-room keys).
// A visitor needs only the link.

import { DurableObject } from "cloudflare:workers";
import { route } from "../../../seed/brain/explore/wire.mjs";
export { Catalogue } from "./explore.js";

const ROOM = /^[A-Za-z0-9_-]{16,64}$/;
const MODES = new Set(["watch", "collect", "review", "coedit"]);
const CHUNK = 1_000_000; // SQLite rows hold 2 MB at most: blobs are kept in pieces of 1 MB
const MAX_BLOB = 64 * 1024 * 1024;
const MAX_MESSAGE = 1024 * 1024;
const MAX_PENDING = 5000;
const MAX_PENDING_BYTES = 16 * 1024 * 1024; // what visitors' changes may hold while the Mac is away, all together
const MAX_ROOM = 256 * 1024 * 1024; // everything a room keeps, pictures with it
const ROOMS_PER_HOUR = 30;
const MAX_INLINE = 512 * 1024; // the largest sealed snapshot written into a link's page
const IDLE_DAYS = 60;

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Constant-time comparison of two strings, so the token cannot be guessed a character at a time. */
const same = (a, b) => {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
};

const bearer = (request) => {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
};
const hash = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const isAdmin = (key, env) => Boolean(env.OWNER_TOKEN) && typeof key === "string" && same(key, env.OWNER_TOKEN);
const open = (env) => env.OPEN === "1" || env.OPEN === "true";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Publishing source is not making a link. Existing relays must explicitly opt in to public storage.
    if (env.EXPLORE === "1" && (url.pathname === route || url.pathname.startsWith(`${route}/`))) {
      if (request.method === "POST" && !isAdmin(bearer(request), env)) {
        if (!open(env)) return json(null, 401);
        const from = request.headers.get("cf-connecting-ip") ?? "unknown";
        const limit = env.LIMITS.get(env.LIMITS.idFromName(`explore:${from}`));
        if (!(await limit.take(ROOMS_PER_HOUR))) return json(null, 429);
      }
      return env.CATALOGUES.get(env.CATALOGUES.idFromName("explore-v1")).fetch(request);
    }
    // `packed`: its page opens a snapshot the Mac gzipped before sealing it (smaller to send; sealed bytes do not compress).
    if (url.pathname === "/health") return json({ ok: true, open: open(env), owner: Boolean(env.OWNER_TOKEN), packed: true });
    // The renderer, the preview interpreter and the font pack of this build, sent as they were
    // compressed at build time, brotli when the browser takes it. Serve wasm as such so the browser compiles it
    // while it arrives and keeps the compiled code, and for a year, since a new build has a new address.
    if (url.pathname.startsWith("/w/")) {
      const name = /^\/w\/([a-z0-9]{8,64}\.(?:wasm|fonts))$/.exec(url.pathname)?.[1];
      if (!name) return new Response("Not found", { status: 404 });
      const brotli = /\bbr\b/.test(request.headers.get("accept-encoding") ?? "");
      const file = await env.ASSETS.fetch(new Request(new URL(`/w/${name}.${brotli ? "br" : "gz"}`, url)));
      if (!file.ok) return new Response("Not found", { status: 404 });
      return new Response(file.body, { encodeBody: "manual", headers: { "content-type": name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream", "content-encoding": brotli ? "br" : "gzip", "cache-control": "public, max-age=31536000, immutable, no-transform", vary: "accept-encoding" } });
    }
    // The page of a link: the same for every room, with the room's sealed snapshot and state written in where it has
    // `<!--room-->`, so a visitor's phone waits for no request of its own for them. The room answers as it answers
    // GET /r/<room> (a paused, expired or taken-back room gives nothing, and the page asks and says why).
    if (url.pathname.startsWith("/s/")) {
      const id = url.pathname.split("/")[2] ?? "";
      const stub = ROOM.test(id) ? env.ROOMS.get(env.ROOMS.idFromName(id)) : null;
      const [page, snapshot, meta] = await Promise.all([
        env.ASSETS.fetch(new Request(new URL("/", url), request)),
        stub?.fetch(new Request(new URL(`/r/${id}`, url))).catch(() => null),
        stub?.fetch(new Request(new URL(`/r/${id}/meta`, url))).catch(() => null),
      ]);
      let html = await page.text();
      // A big snapshot (pictures travel apart; this is scripts and data) is left for the page to fetch: written in as
      // base64 it would hold the page's first bytes back longer than a request of its own costs.
      const sealed = snapshot?.ok && meta?.ok ? new Uint8Array(await snapshot.arrayBuffer()) : null;
      if (sealed && sealed.byteLength <= MAX_INLINE && html.includes("<!--room-->")) {
        let text = "";
        for (let i = 0; i < sealed.length; i += 0x8000) text += String.fromCharCode(...sealed.subarray(i, i + 0x8000));
        const room = JSON.stringify({ snapshot: btoa(text), meta: await meta.json() }).replace(/</g, "\\u003c");
        html = html.replace("<!--room-->", () => `<script>window.spacesRoom = ${room};</script>`);
      }
      return new Response(html, { status: page.status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
    }
    const parts = url.pathname.split("/").filter(Boolean); // r, <room>, …
    if (parts[0] !== "r" || !ROOM.test(parts[1] ?? "")) return new Response("Not found", { status: 404 });
    const room = env.ROOMS.get(env.ROOMS.idFromName(parts[1]));
    // Making a room on an open relay: at most ROOMS_PER_HOUR from one address (the room says whether it is new).
    if (request.method === "POST" && parts.length === 2 && open(env) && !isAdmin(bearer(request), env)) {
      const known = await room.fetch(new Request(new URL(`/r/${parts[1]}/meta`, url)));
      if (known.status === 404) {
        const from = request.headers.get("cf-connecting-ip") ?? "unknown";
        const limit = env.LIMITS.get(env.LIMITS.idFromName(`rooms:${from}`));
        if (!(await limit.take(ROOMS_PER_HOUR))) return new Response("Too many new links from here: try again in an hour.", { status: 429 });
      }
    }
    return room.fetch(request, { headers: request.headers });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.tables();
  }

  /** The room's tables; made again after a take-back empties the room (`deleteAll` drops them). */
  tables() {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS blob (name TEXT, part INTEGER, bytes BLOB, PRIMARY KEY (name, part))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS topic (id TEXT PRIMARY KEY, rev INTEGER, body TEXT)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS pending (seq INTEGER PRIMARY KEY, body TEXT, at INTEGER)`);
  }

  meta() {
    const rows = this.ctx.storage.sql.exec(`SELECT k, v FROM meta`).toArray();
    return Object.fromEntries(rows.map((row) => [row.k, JSON.parse(row.v)]));
  }

  setMeta(fields) {
    for (const [k, v] of Object.entries(fields)) this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)`, k, JSON.stringify(v));
  }

  putBlob(name, bytes) {
    const sql = this.ctx.storage.sql;
    sql.exec(`DELETE FROM blob WHERE name = ?`, name);
    for (let at = 0, part = 0; at < bytes.byteLength || part === 0; at += CHUNK, part++) sql.exec(`INSERT INTO blob (name, part, bytes) VALUES (?, ?, ?)`, name, part, bytes.slice(at, at + CHUNK));
  }

  getBlob(name) {
    const rows = this.ctx.storage.sql.exec(`SELECT bytes FROM blob WHERE name = ? ORDER BY part`, name).toArray();
    if (rows.length === 0) return null;
    const pieces = rows.map((row) => new Uint8Array(row.bytes));
    const out = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of pieces) (out.set(p, at), (at += p.byteLength));
    return out;
  }

  /** Who is connected: "owner", "visitor", or "all" proven sockets; the role is in each socket's attachment. */
  sockets(tag) {
    return this.ctx.getWebSockets().filter((socket) => {
      const role = socket.deserializeAttachment()?.role;
      return tag === "all" ? Boolean(role) : role === tag;
    });
  }

  /** Whether a key owns this room: its own key, or the relay's OWNER_TOKEN. */
  async owns(key, meta = this.meta()) {
    if (typeof key !== "string" || key.length < 16) return false;
    if (isAdmin(key, this.env)) return true;
    return typeof meta.keyHash === "string" && same(await hash(key), meta.keyHash);
  }

  /** The owner was here: a room nobody owns any more is emptied IDLE_DAYS later. */
  async touched() {
    await this.ctx.storage.setAlarm(Date.now() + IDLE_DAYS * 86_400_000);
  }

  async alarm() {
    for (const socket of this.ctx.getWebSockets()) socket.close(4410, "This link has expired.");
    await this.ctx.storage.deleteAll();
    this.tables();
    this.setMeta({ revoked: Date.now() });
  }

  size() {
    return this.ctx.storage.sql.exec(`SELECT COALESCE(SUM(LENGTH(bytes)), 0) AS n FROM blob`).one().n;
  }

  live(meta) {
    return meta.created && !meta.revoked && !(meta.expires && Date.now() > meta.expires);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean); // r, <room>, rest…
    const rest = parts.slice(2);
    const meta = this.meta();
    const key = bearer(request);
    const owner = await this.owns(key, meta);

    if (request.headers.get("upgrade") === "websocket") {
      // After expiry only an authenticated owner can drain previously accepted writes.
      if (!this.live(meta) && !(meta.created && !meta.revoked && url.searchParams.has("drain")))
        return new Response("This link was taken back.", { status: 410 });
      const pair = new WebSocketPair();
      // Every socket starts unproven: its first message says whether it is the owner or a visitor.
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ role: null, id: crypto.randomUUID(), at: Date.now() });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    // The owner makes or changes the room: { mode, expires?, paused? }; the snapshot and pictures come after.
    if (request.method === "POST" && rest.length === 0) {
      const body = await request.json().catch(() => ({}));
      const fields = {};
      // A new room is claimed by the key that makes it, on an open relay by anyone, on a private one by who also
      // shows the relay's token (x-relay-token). One taken back stays taken.
      if (meta.revoked) return new Response("This link was taken back.", { status: 410 });
      if (!meta.created) {
        const allowed = open(this.env) || isAdmin(request.headers.get("x-relay-token"), this.env) || isAdmin(key, this.env);
        if (!allowed || typeof key !== "string" || key.length < 32) return new Response("Only the owner", { status: 401 });
        if (!isAdmin(key, this.env)) fields.keyHash = await hash(key);
      } else if (!owner) return new Response("Only the owner", { status: 401 });
      if (body.mode !== undefined) {
        if (!MODES.has(body.mode)) return new Response("No such mode", { status: 400 });
        fields.mode = body.mode;
      }
      if (body.expires !== undefined) fields.expires = typeof body.expires === "number" ? body.expires : null;
      if (body.paused !== undefined) fields.paused = Boolean(body.paused);
      if (!meta.created) Object.assign(fields, { created: Date.now(), mode: fields.mode ?? "watch" });
      // A new mode starts from what the Mac sends for it (it sends again on its next socket): values kept for the
      // mode before are not handed to the next visitor (a Co-edit list must not show in a link now a Collect form).
      if (meta.created && fields.mode && fields.mode !== meta.mode) {
        this.ctx.storage.sql.exec(`DELETE FROM topic`);
        this.ctx.storage.sql.exec(`DELETE FROM blob`); // the old snapshot also contains data and pictures
      }
      this.setMeta(fields);
      await this.touched();
      // A paused link lets nobody stay: the visitors already on it are cut, as a new one is refused.
      if (fields.paused) for (const socket of this.sockets("visitor")) socket.close(4423, "Paused");
      this.broadcast({ t: "meta", meta: this.public() });
      return json(this.public());
    }
    if (request.method === "DELETE" && rest.length === 0) {
      if (!owner) return new Response("Only the owner", { status: 401 });
      this.setMeta({ revoked: Date.now() });
      for (const socket of this.ctx.getWebSockets()) socket.close(4410, "This link was taken back.");
      // Everything the room held goes; only the fact that it was taken back stays, so the link says so.
      await this.ctx.storage.deleteAll();
      this.tables();
      this.setMeta({ revoked: Date.now() });
      return json({ ok: true });
    }
    if (request.method === "GET" && rest.length === 1 && rest[0] === "meta") return this.live(meta) ? json(this.public()) : meta.revoked ? json({ gone: true }, 410) : json({ none: true }, 404);

    // The snapshot and the pictures: written by the owner, read by anyone with the room (and useless without the key).
    const name = rest.length === 0 ? "snapshot" : rest[0] === "file" && /^[0-9]{1,6}$/.test(rest[1] ?? "") ? `file/${rest[1]}` : null;
    if (name && request.method === "PUT") {
      if (!owner) return new Response("Only the owner", { status: 401 });
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.byteLength > MAX_BLOB) return new Response("Too large", { status: 413 });
      const had = this.ctx.storage.sql.exec(`SELECT COALESCE(SUM(LENGTH(bytes)), 0) AS n FROM blob WHERE name = ?`, name).one().n;
      if (this.size() - had + bytes.byteLength > MAX_ROOM) return new Response("This link holds too much", { status: 413 });
      this.putBlob(name, bytes);
      if (name === "snapshot") {
        this.setMeta({ version: (meta.version ?? 0) + 1 });
        this.broadcast({ t: "snapshot", version: (meta.version ?? 0) + 1 });
      }
      return json({ ok: true, size: bytes.byteLength });
    }
    if (name && request.method === "GET") {
      if (!this.live(meta)) return new Response("This link was taken back.", { status: 410 });
      if (meta.paused && !owner) return new Response("Paused", { status: 423 });
      const bytes = this.getBlob(name);
      if (!bytes) return new Response("Not yet", { status: 404 });
      return new Response(bytes, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
    }
    return new Response("Not found", { status: 404 });
  }

  /** What anyone may know of the room: its mode, whether it is paused, whether the Mac is on, how many are here. */
  public() {
    const meta = this.meta();
    return {
      mode: meta.mode ?? "watch",
      paused: Boolean(meta.paused),
      version: meta.version ?? 0,
      expires: meta.expires ?? null,
      owner: this.sockets("owner").length > 0,
      visitors: this.sockets("visitor").length,
    };
  }

  send(socket, message) {
    try {
      socket.send(JSON.stringify(message));
    } catch {}
  }

  broadcast(message, { except, to = "visitor" } = {}) {
    for (const socket of this.sockets(to)) if (socket !== except) this.send(socket, message);
  }

  pending() {
    return this.ctx.storage.sql.exec(`SELECT seq, body FROM pending ORDER BY seq`).toArray().map((row) => ({ seq: row.seq, ...JSON.parse(row.body) }));
  }

  async webSocketMessage(socket, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return socket.close(1009, "Too large");
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const me = socket.deserializeAttachment() ?? {};
    const meta = this.meta();
    const ownerHello = !me.role && message.t === "hello" && message.role === "owner";
    if (!this.live(meta) && (!meta.created || meta.revoked || !(ownerHello || me.role === "owner")))
      return socket.close(4410, "This link was taken back.");

    // The first message: who this is. The owner proves it with the token; a visitor brings its encrypted profile.
    if (me.role === null || me.role === undefined) {
      if (message.t !== "hello") return socket.close(4400, "Say hello first");
      if (message.role === "owner") {
        if (!(await this.owns(message.token, meta))) return socket.close(4401, "Not the owner");
        await this.touched();
        for (const old of this.sockets("owner")) old.close(4409, "Another connection took over");
        me.role = "owner";
      } else {
        if (meta.paused) return socket.close(4423, "Paused");
        me.role = "visitor";
        me.profile = typeof message.profile === "string" ? message.profile.slice(0, 4000) : null;
      }
      socket.serializeAttachment(me);
      const topics = meta.mode === "collect" ? [] : this.ctx.storage.sql.exec(`SELECT id, rev, body FROM topic`).toArray().map((row) => ({ id: row.id, rev: row.rev, body: row.body }));
      // In Collect nobody sees anybody: a visitor is not told who else is here, nor are others told of it.
      const people = me.role === "visitor" && meta.mode === "collect" ? [] : this.people();
      // A visitor sees only the changes made where everyone saw them: an answer sent to a Collect link stays the
      // Mac's alone after the owner turns the link into Review or Co-edit.
      const pending = me.role === "owner" ? this.pending() : meta.mode === "review" || meta.mode === "coedit" ? this.pending().filter((one) => one.mode === "review" || one.mode === "coedit") : [];
      this.send(socket, { t: "welcome", you: me.id, incarnation: me.role === "owner" ? meta.created : undefined, meta: this.public(), topics, pending: meta.paused ? [] : pending, people });
      if (me.role === "visitor") this.broadcast({ t: "join", id: me.id, profile: me.profile }, { except: socket, to: meta.mode === "collect" ? "owner" : "all" });
      else this.broadcast({ t: "meta", meta: this.public() });
      return;
    }

    if (me.role === "owner") {
      if (meta.paused || (!this.live(meta) && message.t !== "took")) return;
      // The Mac's newest value of a data key, under an opaque id: kept, and sent to every visitor.
      if (message.t === "topic" && typeof message.id === "string" && typeof message.body === "string") {
        if (meta.mode === "collect" || (message.mode && message.mode !== meta.mode)) return;
        const row = this.ctx.storage.sql.exec(`SELECT rev FROM topic WHERE id = ?`, message.id).toArray()[0];
        const rev = (row?.rev ?? 0) + 1;
        this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO topic (id, rev, body) VALUES (?, ?, ?)`, message.id, rev, message.body);
        this.broadcast({ t: "topic", id: message.id, rev, body: message.body, upTo: message.upTo ?? null });
        return;
      }
      if (message.t === "forget" && typeof message.id === "string") {
        this.ctx.storage.sql.exec(`DELETE FROM topic WHERE id = ?`, message.id);
        return;
      }
      // The Mac took visitors' writes up to `seq` (kept them or refused them): they are no longer pending.
      if (message.t === "took" && typeof message.seq === "number") {
        this.ctx.storage.sql.exec(`DELETE FROM pending WHERE seq <= ?`, message.seq);
        const refused = Array.isArray(message.refused) ? message.refused.filter((n) => typeof n === "number").slice(0, 1000) : [];
        this.broadcast({ t: "took", seq: message.seq, refused, ...(message.unknown === true ? { unknown: true } : {}) });
        return;
      }
      if (message.t === "presence" && typeof message.body === "string") return this.broadcast({ t: "presence", id: "owner", body: message.body.slice(0, 8000) });
      return;
    }

    // A visitor.
    if (meta.paused) return socket.close(4423, "Paused");
    if (message.t === "presence" && typeof message.body === "string") {
      // Cursors and the like: passed on, never kept. In Collect nobody sees anybody.
      if (meta.mode === "collect") return;
      this.broadcast({ t: "presence", id: me.id, body: message.body.slice(0, 8000) }, { except: socket, to: "all" });
      return;
    }
    if (message.t === "profile" && typeof message.profile === "string") {
      me.profile = message.profile.slice(0, 4000);
      socket.serializeAttachment(me);
      this.broadcast({ t: "join", id: me.id, profile: me.profile }, { except: socket, to: meta.mode === "collect" ? "owner" : "all" });
      return;
    }
    if (message.t === "write" && typeof message.body === "string") {
      if (message.body.length > 256 * 1024) return this.send(socket, { t: "refused", ref: message.ref ?? null, why: "That change is too large." });
      if (meta.mode === "watch") return this.send(socket, { t: "refused", ref: message.ref ?? null, why: "This link is for watching." });
      const count = this.ctx.storage.sql.exec(`SELECT COUNT(*) AS n FROM pending`).one().n;
      const bytes = this.ctx.storage.sql.exec(`SELECT COALESCE(SUM(LENGTH(body)), 0) AS n FROM pending`).one().n;
      if (count >= MAX_PENDING || bytes + message.body.length > MAX_PENDING_BYTES) return this.send(socket, { t: "refused", ref: message.ref ?? null, why: "Too many changes wait for the owner's Mac." });
      const last = this.ctx.storage.sql.exec(`SELECT MAX(seq) AS seq FROM pending`).one().seq ?? (meta.seq ?? 0);
      const seq = Math.max(last, meta.seq ?? 0) + 1;
      this.setMeta({ seq });
      const entry = { by: me.id, body: message.body, at: Date.now(), mode: meta.mode };
      this.ctx.storage.sql.exec(`INSERT INTO pending (seq, body, at) VALUES (?, ?, ?)`, seq, JSON.stringify(entry), entry.at);
      this.send(socket, { t: "sent", ref: message.ref ?? null, seq });
      const out = { t: "write", seq, ...entry };
      for (const owner of this.sockets("owner")) this.send(owner, out);
      if (meta.mode === "review" || meta.mode === "coedit") this.broadcast(out, { except: socket });
      return;
    }
  }

  people() {
    return this.ctx
      .getWebSockets()
      .map((socket) => socket.deserializeAttachment() ?? {})
      .filter((one) => one.role === "visitor")
      .map((one) => ({ id: one.id, profile: one.profile ?? null }));
  }

  webSocketClose(socket) {
    const me = socket.deserializeAttachment() ?? {};
    if (me.role === "visitor") this.broadcast({ t: "leave", id: me.id }, { except: socket, to: "all" });
    if (me.role === "owner") this.broadcast({ t: "meta", meta: { ...this.public(), owner: this.sockets("owner").filter((one) => one !== socket).length > 0 } }, { except: socket });
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}

/** How many of something one address did this hour (new rooms on an open relay). */
export class Limit extends DurableObject {
  async take(most) {
    const hour = Math.floor(Date.now() / 3_600_000);
    const now = (await this.ctx.storage.get("now")) ?? { hour, count: 0 };
    const count = now.hour === hour ? now.count : 0;
    if (count >= most) return false;
    await this.ctx.storage.put("now", { hour, count: count + 1 });
    return true;
  }
}
