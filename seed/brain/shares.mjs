// shares: a space shared as a link anyone can open, like an artifact, through a share relay (a Cloudflare Worker:
// share/relay/README.md in the Spaces repository): the one Spaces runs for everyone at share.usespaces.app, or the
// person's own, set in Settings › Spaces › Keys. The link draws the space with
// the app's own renderer in the browser; this file keeps it live and takes what visitors do.
//
// How a share works, from here:
//   - `shares.preview { space, mode }` says what a link would carry before anything leaves: the data keys and what
//     visitors may do with each, the pictures, and the words in it that look private (emails, keys, home paths).
//   - `shares.create { space, mode, page?, id?, title?, expires? }` makes a room at the relay, seals the snapshot (the
//     space's scripts, the data its own scripts name, its pictures) with a key made from a new secret, uploads it, and
//     gives the link: https://<relay>/s/<room>#<secret>. The secret is kept here only, in the store as part of the
//     share's record, so the link can be shown again; the relay never has it.
//   - While the Mac is on, one socket per live share stays open: each change of a shared key is sealed and sent, and
//     each visitor's change comes in, is checked against the share's rules, and kept in the space (`data.add/edit/set`
//     as `share:<id>`), so the space's own views, its updater and the agent see it like any other change.
//   - `shares.update { id, mode?, paused?, expires? }`, `shares.revoke { id }` (the room and everything in it are
//     deleted at the relay), `shares.refresh { id }` (a new snapshot: the scripts as published now).
//
// What a visitor may do is the mode, and each key's rule follows from it (`rulesFor`):
//   watch    nothing reaches the space (a change stays in the visitor's browser, "only you see this")
//   collect  records may be added to the space's lists (a form's answers); the visitor never sees anyone else's
//   review   comments pinned on the page and a vote for or against, kept in `shares/<id>/comments` and `/votes`; the data is read-only
//   coedit   every key may be changed by anyone with the link, live, as the space itself would
// A space can say more about its links in `spaces/<id>/share.json` (all optional):
//   { "local": ["design/current"],                     keys each visitor keeps to themselves: their first value is the
//                                                       Mac's, what a visitor sets stays in their browser, and the Mac's
//                                                       own changes to them are not sent (which design is open)
//     "pick": { "list": "design/docs", "record": "design/doc/{id}", "current"?: "design/current" } }
//                                                       a link carries one record of a list: the one `current` names, else
//                                                       the newest by `at`; the list goes out holding only it, the other
//                                                       records' keys stay home, and a visitor's change to the list
//                                                       reaches only that record
//     "mode": "coedit" }                               the mode Share… starts on, and `shares.create` takes when given
//                                                       none: a game says "coedit", so everyone with the link plays
// Every visitor has a name and an animal they chose (or were given at random) in their browser: what they write
// carries it, and the comments, votes and answers list who did it.
//
// Keys (owner: shares):
//   shares/list: [{ id, space, name, mode, room, url, secret, page?, pageId?, title?, keys: [string], created, expires?,
//     paused?, revoked?, version, visitors?, seen?, writes?, lastWrite?, relay?, owner? }]   every share, the link's
//     secret with it; `relay` is the address it was made at, `owner` the key that owns its room there (made with it,
//     the relay keeps only its hash, so nobody else's key can change or take back this link)
//   shares/<id>/comments: [{ id, x, y, words, who: { name, animal, colour }, by, at, resolved? }]   Review's comments
//   shares/<id>/votes: [{ by, vote: "yes" | "no", who, at }]                                     Review's votes
//   shares/<id>/log: [{ id, at, who, what, key? }]   what visitors did, newest last (the last 200)
// Secrets, both optional: share_relay (another relay's address, https://…; without it share.usespaces.app), share_token
// (a private relay's OWNER_TOKEN, which it asks before it makes a room).
// Topic shares/state: { relay: boolean, live: { [id]: "on" | "off" | "error" }, error?: string }

import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, normalize, dirname, extname, relative } from "node:path";
import { randomUUID, webcrypto } from "node:crypto";
import { gzipSync } from "node:zlib";

const subtle = webcrypto.subtle;
const enc = new TextEncoder();
const MODES = ["watch", "collect", "review", "coedit"];
const RELAY = "https://share.usespaces.app";

// ---- Sealing: the same as the page's crypto.js (share/relay/web/crypto.js). Keep the two the same.
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const newSecret = () => b64url(webcrypto.getRandomValues(new Uint8Array(32)));
const newRoom = () => b64url(webcrypto.getRandomValues(new Uint8Array(18)));
async function keysOf(secret) {
  const master = await subtle.importKey("raw", Buffer.from(secret, "base64url"), "HKDF", false, ["deriveKey"]);
  const derive = (info, algorithm, usages) => subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("spaces-share-v1"), info: enc.encode(info) }, master, algorithm, false, usages);
  return { box: await derive("box", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]), names: await derive("names", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]) };
}
async function sealBytes(key, bytes) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(12 + sealed.length);
  out.set(iv);
  out.set(sealed, 12);
  return out;
}
const sealJson = async (key, value) => b64(await sealBytes(key, enc.encode(JSON.stringify(value))));
async function openJson(key, text) {
  const bytes = Buffer.from(text, "base64");
  return JSON.parse(Buffer.from(await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12))).toString("utf8"));
}
const topicId = async (keys, topic) => Buffer.from(await subtle.sign("HMAC", keys.names, enc.encode(topic))).subarray(0, 18).toString("base64url");

// ---- What a share holds: the space's scripts followed by their imports, the data its own scripts name, its pictures.
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"'`]+)["']/g;
const PICTURE = /["'`]((?:assets|uploads)\/[^"'`$\s]+\.(?:png|jpe?g|webp|gif|svg))/g;
const NAMED_KEY = /["'`]([a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9/._-]*)["'`]/g;
const WORD = /["'`]([a-z][a-z0-9-]*)["'`]/g;
// What looks private in the data, said before sharing (not removed: the person decides).
const PRIVATE = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "an email address"],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abpr]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bBearer\s+[A-Za-z0-9._-]{20,}/g, "a key or token"],
  [/\/Users\/[^/\s"']+|\/home\/[^/\s"']+/g, "a path on this computer"],
  [/\+\d{1,3}[ .-]?\(?\d{2,4}\)?(?:[ .-]?\d{2,4}){2,4}\b/g, "a phone number"],
];

/** The rule of one key for a mode: what a visitor may do with it. */
const ruleFor = (mode) => (mode === "coedit" ? "edit" : mode === "collect" ? "collect" : "read");

/**
 * Whether a visitor's change to `key` may be kept, by the share's rules: only a key the link carries, only one of the
 * shared space's own (`<space>/…`), never one each visitor keeps to themselves, and only what the mode lets. A key of
 * another space the link carries for reading (a recipe showing the shopping list) is never written from a link: the
 * person shared one space, not the others its scripts touch.
 */
export const allowed = (share, key, op) => {
  if (typeof key !== "string" || !share.keys.includes(key) || !key.startsWith(`${share.space}/`) || (share.local ?? []).includes(key)) return false;
  if (share.mode === "coedit") return true;
  if (share.mode === "collect") return op?.op === "add";
  return false;
};

/** What a visitor's page is told it may do with each key (it asks again of the Mac, which checks with `allowed`). */
export const rulesOf = (space, mode, keys, local = []) => ({ mode, keys: Object.fromEntries(keys.map((key) => [key, local.includes(key) ? "own" : key.startsWith(`${space}/`) ? ruleFor(mode) : "read"])) });

/** Who a visitor's change says it is, made safe to keep and draw: a name, one of the page's animals, a #rrggbb colour. */
export const whoOf = (by) =>
  by && typeof by.name === "string"
    ? { name: by.name.slice(0, 40), animal: /^[a-z-]{1,20}$/.test(String(by.animal)) ? String(by.animal) : "otter", colour: /^#[0-9a-f]{6}$/i.test(String(by.colour)) ? String(by.colour) : "#888888" }
    : { name: "Someone", animal: "otter", colour: "#888888" };

export default function (brain) {
  const state = brain.topic("state", { relay: false, live: {} });
  const sockets = new Map(); // share id → { socket, keys, ids: Map<topic id, topic>, unfollow, retry }
  const sentAt = new Map(); // share id → last value sent per topic, to send only changes
  let stopped = false;

  const get = async (key) => {
    const value = await brain.call("data.get", { key });
    return value ?? null;
  };
  const list = async () => {
    const value = await get("shares/list");
    return Array.isArray(value) ? value : [];
  };
  /** Where a share's room is (the relay it was made at, else the one set now) and the key that owns it there. */
  const relay = (share) => {
    const token = brain.secret("share_token") || null;
    // A link made before shares kept their relay is at its own address's.
    const made = share?.relay ?? (share?.url ? new URL(share.url).origin : null);
    const url = (made ?? (brain.secret("share_relay") || RELAY)).replace(/\/+$/, "");
    return { url, token, key: share?.owner ?? token };
  };
  const relayFetch = async (share, path, init = {}) => {
    const at = relay(share);
    if (!at.key) throw new Error("This link has no owner key: share it again.");
    const headers = { ...(init.headers ?? {}), authorization: `Bearer ${at.key}`, ...(at.token ? { "x-relay-token": at.token } : {}) };
    const response = await fetch(`${at.url}${path}`, { ...init, headers });
    if (!response.ok) throw new Error(`The relay answered ${response.status} to ${init.method ?? "GET"} ${path.split("/").slice(0, 3).join("/")}: ${(await response.text()).slice(0, 200)}`);
    return response;
  };
  /** Whether a share's relay serves a page that opens a gzipped snapshot; asked once per relay. */
  const packing = new Map();
  const packed = (share) => {
    const at = relay(share).url;
    if (!packing.has(at)) packing.set(at, fetch(`${at}/health`).then((r) => r.json()).then((health) => health?.packed === true, () => (packing.delete(at), false)));
    return packing.get(at);
  };
  const hints = async () => (await brain.call("watch", { topic: "space-hints", rev: 0 }))?.value ?? {};

  /** The scripts a space needs, from the published copy: its folder, its looks' spaces, and every relative import. */
  async function scriptsOf(space) {
    const live = brain.app;
    const files = {};
    const todo = [];
    const want = async (rel) => {
      rel = normalize(rel);
      if (rel in files || rel.startsWith("..")) return;
      const path = join(live, rel);
      if (!existsSync(path) || !(await stat(path)).isFile()) return;
      files[rel] = await readFile(path, "utf8");
      if (rel.endsWith(".js")) todo.push(rel);
    };
    const follow = async () => {
      while (todo.length) {
        const rel = todo.pop();
        for (const [, spec] of files[rel].matchAll(IMPORT)) if (spec.startsWith(".")) await want(join(dirname(rel), spec.split("?")[0]));
      }
    };
    // What the page's entry (share/web/src/entry.js, inside the renderer) imports, and the space itself.
    for (const one of ["gpui-shell.json", "theme.js", "ui.js", "lib/bus.js", `spaces/${space}/main.js`]) await want(one);
    const pages = join(live, "spaces", space, "pages");
    if (existsSync(pages)) for (const name of (await readdir(pages)).sort()) if (name.endsWith(".js")) await want(`spaces/${space}/pages/${name}`);
    await follow();
    const own = new Set(Object.keys(files));
    const all = await hints();
    const within = [];
    for (let at = all[space]?.within; at && !within.includes(at) && within.length < 8; at = all[at]?.within) within.unshift(at);
    for (const one of within) await want(`spaces/${one}/main.js`);
    await follow();
    return { files, own, within, hints: all };
  }

  /** What `spaces/<id>/share.json` says of the space's links, checked: { local: [key], pick: { list, record, current? } | null, mode }. */
  async function shareJson(space) {
    let how = {};
    try {
      how = JSON.parse(await readFile(join(brain.app, "spaces", space, "share.json"), "utf8"));
    } catch {}
    const mine = (key) => typeof key === "string" && key.startsWith(`${space}/`);
    const local = Array.isArray(how?.local) ? how.local.filter(mine) : [];
    const p = how?.pick;
    const pick = p && mine(p.list) && mine(p.record) && p.record.includes("{id}") && (p.current === undefined || mine(p.current)) ? { list: p.list, record: p.record, current: p.current ?? null } : null;
    // The mode Share… starts on: a game says "coedit", so every visitor plays.
    const mode = MODES.includes(how?.mode) ? how.mode : "watch";
    return { local, pick, mode };
  }

  /** The record a link carries, when the space picks one: its id, its key, and the keys of every other record. */
  async function pickOf(how, keep) {
    if (!how.pick) return null;
    const list = await get(how.pick.list);
    if (!Array.isArray(list) || list.length === 0) return null;
    // A link made already keeps the record it was made with.
    const named = keep ?? (how.pick.current ? await get(how.pick.current) : null);
    const one = list.find((r) => r?.id === named) ?? [...list].sort((a, b) => (b?.at ?? 0) - (a?.at ?? 0))[0];
    if (!one || typeof one.id !== "string") return null;
    const keyOf = (id) => how.pick.record.replace("{id}", id);
    return { list: how.pick.list, id: one.id, name: one.name ?? null, current: how.pick.current, record: keyOf(one.id), others: new Set(list.filter((r) => r?.id !== one.id && typeof r?.id === "string").map((r) => keyOf(r.id))) };
  }

  /** A key's value as a link with a picked record carries it: the list holding only that record, `current` naming it. */
  function narrow(picked, key, value) {
    if (!picked) return value;
    if (key === picked.list) return Array.isArray(value) ? value.filter((r) => r?.id === picked.id) : value;
    if (key === picked.current) return picked.id;
    return value;
  }

  /** What a share already made carries of a list it picked a record of. */
  const narrowFor = (share, key, value) => (share.pick && key === share.pick.list && Array.isArray(value) ? value.filter((r) => r?.id === share.pick.id) : value);

  /** What a share of `space` would hold, without the secret parts made yet. */
  async function exportOf(space, mode, keep = null) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(space) || !existsSync(join(brain.app, "spaces", space, "main.js"))) throw new Error(`No published space "${space}".`);
    const { files, own, within, hints: all } = await scriptsOf(space);
    const ownText = Object.entries(files).filter(([rel]) => own.has(rel)).map(([, text]) => text).join("\n");
    const stored = new Set(((await brain.call("data.keys", {})) ?? []).map((row) => row.key));
    const named = new Set([...ownText.matchAll(NAMED_KEY)].map((m) => m[1]));
    // A key named by a pattern (`canvas/board/${id}`) is in no string: take the stored keys under the space's own prefix.
    for (const key of stored) if (key.startsWith(`${space}/`)) named.add(key);
    // A key the space's own scripts name goes along even when it holds nothing yet (a form's answers start empty);
    // only keys of other owners must already hold something, so a word that looks like a key brings nothing.
    let keys = [...named].filter((key) => (key.startsWith(`${space}/`) || stored.has(key)) && !key.startsWith("shares/") && !key.includes("${")).sort();
    const how = await shareJson(space);
    const picked = await pickOf(how, keep);
    if (picked) keys = keys.filter((key) => !picked.others.has(key));
    const topics = {};
    // A form's list goes out empty: in Collect nobody sees anybody's answers, the owner's own included.
    for (const key of keys) topics[`data/${key}`] = ruleFor(mode) === "collect" ? [] : narrow(picked, key, await get(key));
    const settings = (await brain.call("watch", { topic: "settings", rev: 0 }))?.value ?? {};
    topics.settings = { appearance: settings.appearance ?? null, model: settings.model ?? null, models: (settings.models ?? []).map((m) => ({ id: m.id, provider: m.provider, name: m.name })) };
    topics.window = (await brain.call("watch", { topic: "window", rev: 0 }))?.value ?? null;
    topics["space-hints"] = Object.fromEntries([...within, space].filter((one) => all[one]).map((one) => [one, { ...all[one], folder: undefined }]));
    const dataText = JSON.stringify(topics);
    const text = Object.values(files).join("\n");
    // Pictures: those named in scripts or data, the folders a pattern names, and the space's own assets folder.
    const pictures = new Map();
    const addPicture = async (rel) => {
      const path = join(rel.startsWith("uploads/") ? brain.home : brain.app, rel);
      if (!existsSync(path)) return;
      if (rel.endsWith(".svg")) files[rel] = await readFile(path, "utf8");
      else pictures.set(`/app/${rel}`, path);
    };
    for (const [, rel] of (text + dataText).matchAll(PICTURE)) await addPicture(rel);
    const folders = new Set([`assets/${space}`, ...[...text.matchAll(/`(assets\/[a-z0-9/-]+)\/\$\{/g)].map((m) => m[1])]);
    for (const folder of folders) {
      const root = join(brain.app, folder);
      if (!existsSync(root)) continue;
      for (const name of await readdir(root, { recursive: true })) if (/\.(png|jpe?g|webp|svg)$/.test(name)) await addPicture(join(folder, name));
    }
    const words = new Set([...(text + dataText).matchAll(WORD)].map((m) => m[1]));
    // Icon names the page fetches from the relay's own set (it keeps the ones it has); fonts travel as pictures do.
    const icons = [...words].filter((word) => word.length > 1 && word.length < 40);
    // A space whose screen is a web page of its own (`spaces/<id>/web/`, Design) sends that page's files too, sealed
    // like pictures; the link's page shows it in a frame and answers its `spaces.data` calls (share/relay/web/frame.js).
    const web = [];
    const webRoot = join(brain.app, "spaces", space, "web");
    if (existsSync(webRoot)) {
      for (const rel of (await readdir(webRoot, { recursive: true })).sort()) {
        const path = join(webRoot, rel);
        if (rel.split("/").some((part) => part.startsWith(".")) || !(await stat(path)).isFile()) continue;
        pictures.set(`/web/${rel}`, path);
        web.push(rel);
      }
    }
    const fonts = existsSync(join(brain.app, "fonts")) ? (await readdir(join(brain.app, "fonts"))).filter((n) => /\.(ttf|otf)$/.test(n)) : [];
    for (const font of fonts) pictures.set(`/fonts/${font}`, join(brain.app, "fonts", font));
    const spaceName = (all[space]?.description ?? "").split(":")[0] || space;
    // A link to one design or board is named after it.
    const name = picked?.name ? `${picked.name} · ${spaceName}` : spaceName;
    // What looks private, by key, so the person sees it before the link exists.
    const flagged = [];
    for (const key of keys) {
      const body = JSON.stringify(topics[`data/${key}`]);
      for (const [pattern, what] of PRIVATE) {
        const found = [...new Set(body.match(pattern) ?? [])];
        if (found.length) flagged.push({ key, what, count: found.length, sample: found[0].replace(/(?<=.{3}).(?=.{2})/g, "•") });
      }
    }
    const kept = new Set(how.local.filter((key) => keys.includes(key)));
    const rules = rulesOf(space, mode, keys, [...kept]);
    return { space, within, name, files, topics, pictures, icons, fonts, keys, rules, flagged, web, local: [...kept], pick: picked ? { list: picked.list, id: picked.id, name: picked.name } : null };
  }

  /** Whether a key's value may go to visitors: never a form's list. */
  const visible = (share, key) => share.keys.includes(key) && share.mode !== "collect" && !(share.local ?? []).includes(key);

  /** A visitor's change taken in: checked, kept in the space as `share:<id>`, logged. False when refused. */
  async function take(share, body, seq, visitor) {
    const who = whoOf(body.by);
    const log = (what, key) => brain.call("data.add", { key: `shares/${share.id}/log`, records: [{ id: randomUUID(), at: Date.now(), who, what, ...(key ? { key } : {}) }] });
    if (body.op === "comment" && share.mode === "review" && body.comment && typeof body.comment.words === "string") {
      const c = body.comment;
      await brain.call("data.add", { key: `shares/${share.id}/comments`, records: [{ id: String(c.id ?? randomUUID()).slice(0, 64), x: Number(c.x) || 0, y: Number(c.y) || 0, words: c.words.slice(0, 2000), who, by: String(c.by ?? "").slice(0, 64), at: Date.now() }] });
      await log(`commented: ${c.words.slice(0, 80)}`);
      return true;
    }
    if (body.op === "vote" && share.mode === "review") {
      // The relay's id of the visitor's connection: the page knows its own, so its button shows its vote.
      const by = String(visitor ?? who.name);
      const votes = ((await get(`shares/${share.id}/votes`)) ?? []).filter((one) => one.by !== by);
      if (body.vote === "yes" || body.vote === "no") votes.push({ by, vote: body.vote, who, at: Date.now() });
      await brain.call("data.set", { key: `shares/${share.id}/votes`, value: votes });
      await log(body.vote ? (body.vote === "yes" ? "voted for" : "voted against") : "took back a vote");
      return true;
    }
    if (body.op !== "data" || typeof body.key !== "string" || !body.change || !allowed(share, body.key, body.change)) return false;
    const change = body.change;
    const key = body.key;
    // A list the link carries one record of takes no new records and no edits of the others.
    if (share.pick && key === share.pick.list && change.op !== "set" && !(change.op === "edit" && change.edits.every((e) => e?.id === share.pick.id && !e.remove))) return false;
    if (change.op === "add" && Array.isArray(change.records)) {
      const records = change.records.slice(0, 50).map((one) => (one && typeof one === "object" && !Array.isArray(one) ? { ...one, id: typeof one.id === "string" ? one.id.slice(0, 64) : randomUUID(), from: "share", by: who } : one));
      if (share.mode === "collect") {
        const inserted = await brain.call("data.deliver", { key, records, stream: `collect:${share.id}`, seq });
        if (!inserted) return "replay";
      } else await brain.call("data.add", { key, records });
      await log(share.mode === "collect" ? "sent an answer" : `added ${records.length === 1 ? "one" : records.length}`, key);
      return true;
    }
    if (change.op === "edit" && Array.isArray(change.edits)) {
      await brain.call("data.edit", { key, edits: change.edits.slice(0, 50) });
      await log("changed a record", key);
      return true;
    }
    if (change.op === "set") {
      const before = await get(key);
      let value = "merge" in change ? mergePatch(before, change.merge) : change.replace ?? null;
      // The visitor saw the list holding only the picked record: theirs replaces that one, the rest stay as they are.
      if (share.pick && key === share.pick.list) {
        if (!Array.isArray(before) || !Array.isArray(value)) return false;
        const theirs = value.find((r) => r?.id === share.pick.id);
        value = theirs ? before.map((r) => (r?.id === share.pick.id ? theirs : r)) : before;
      }
      await brain.call("data.set", { key, value }).catch((error) => {
        // Several devices edit this one at once (guide/data.md, Multiplayer): only what the visitor changed goes in.
        if (!/multiplayer/i.test(String(error?.message ?? error))) throw error;
        return editTogether(key, (now) => ("merge" in change ? mergePatch(now, change.merge) : change.replace ?? null));
      });
      await log("changed it", key);
      return true;
    }
    return false;
  }

  /** Writes a visitor's change to an object several devices edit, fitted again when one of them was first. */
  async function editTogether(key, next) {
    for (let refused = 0; ; ) {
      const { value, rev, token, generation } = await brain.call("multiplayer.read", { key, contentOnly: true });
      const [changes] = changesOf(value, next(value));
      if (changes === undefined) return;
      try {
        await brain.call("multiplayer.edit", { key, token, generation, base: rev, id: randomUUID(), changes });
        refused = 0;
      } catch (error) {
        if (++refused > 5 || !/conflict|changed|expired/i.test(String(error?.message ?? error))) throw error;
      }
    }
  }

  /** Opens a share's socket, sends what changed, takes visitors' changes, and comes back when it drops. */
  async function connect(share) {
    const at = relay(share);
    if (!at.key || share.revoked || stopped) return;
    const old = sockets.get(share.id);
    if (old && (old.opening || (old.socket && old.socket.readyState <= 1))) return;
    // Taken before the first await: two calls at once (the start and the secrets' first value) open one socket.
    const entry = { socket: null, keys: null, retry: null, opening: true };
    sockets.set(share.id, entry);
    const keys = await keysOf(share.secret);
    entry.keys = keys;
    entry.opening = false;
    const socket = new WebSocket(`${at.url.replace(/^http/, "ws")}/r/${share.room}`);
    entry.socket = socket;
    let seqTaken = 0;
    const sendTopic = async (topic, value, upTo) => {
      const text = JSON.stringify(value ?? null);
      const sent = sentAt.get(share.id) ?? new Map();
      sentAt.set(share.id, sent);
      if (sent.get(topic) === text && upTo === undefined) return;
      sent.set(topic, text);
      if (socket.readyState !== 1) return;
      socket.send(JSON.stringify({ t: "topic", id: await topicId(keys, topic), body: await sealJson(keys.box, { topic, value: value ?? null }), ...(upTo !== undefined ? { upTo } : {}) }));
    };
    socket.onopen = () => {
      socket.send(JSON.stringify({ t: "hello", role: "owner", token: at.key }));
      setLive(share.id, "on");
      // Everything now: the keys the link carries, and Review's comments and votes.
      sentAt.delete(share.id);
      for (const key of share.keys) if (visible(share, key)) void get(key).then((value) => sendTopic(`data/${key}`, narrowFor(share, key, value)));
      if (share.mode === "review") {
        void get(`shares/${share.id}/comments`).then((value) => sendTopic("share/comments", value ?? []));
        void get(`shares/${share.id}/votes`).then((value) => sendTopic("share/votes", value ?? []));
      }
    };
    socket.onmessage = async (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.t === "meta" && message.meta) {
        void edit(share.id, { visitors: message.meta.visitors ?? 0 });
        return;
      }
      if (message.t === "welcome") {
        for (const one of message.pending ?? []) await takeOne(one);
        void edit(share.id, { visitors: message.meta?.visitors ?? 0 });
        return;
      }
      if (message.t === "write") return takeOne(message);
    };
    // Visitors' changes are taken one at a time, in order.
    let queue = Promise.resolve();
    const takeOne = (message) =>
      (queue = queue.then(async () => {
        if (message.seq <= seqTaken) return;
        let ok = false;
        let replay = false;
        try {
          const body = await openJson(keys.box, message.body);
          const fresh = (await list()).find((one) => one.id === share.id) ?? share;
          const result = await take(fresh, body, message.seq, message.by);
          replay = result === "replay";
          ok = replay || result === true;
          if (ok && body.op === "data" && visible(fresh, body.key)) await sendTopic(`data/${body.key}`, await get(body.key), message.seq);
        } catch (error) {
          ok = false;
        }
        seqTaken = message.seq;
        socket.readyState === 1 && socket.send(JSON.stringify({ t: "took", seq: message.seq, refused: ok ? [] : [message.seq] }));
        if (!replay) void edit(share.id, { writes: ((await list()).find((one) => one.id === share.id)?.writes ?? 0) + (ok ? 1 : 0), lastWrite: Date.now() });
      }));
    socket.onclose = (event) => {
      // A socket replaced by a newer one says nothing about the share.
      if (sockets.get(share.id) !== entry || entry.socket !== socket) return;
      setLive(share.id, "off");
      if (stopped || event.code === 4410 || event.code === 4401) {
        if (event.code === 4401) setLive(share.id, "error", "The relay did not take this link's owner key.");
        return;
      }
      entry.retry = setTimeout(() => void list().then((all) => all.find((one) => one.id === share.id && !one.revoked) && connect(all.find((one) => one.id === share.id))), 5000);
    };
    socket.onerror = () => {};
    entry.send = sendTopic;
  }

  const setLive = (id, value, error) => {
    const now = state.get() ?? {};
    state.set({ ...now, live: { ...(now.live ?? {}), [id]: value }, ...(error ? { error } : {}) });
  };
  const edit = (id, set) => brain.call("data.edit", { key: "shares/list", edits: [{ id, set }] });

  // Each change of a shared key goes to every live share that carries it.
  brain.follow("changes", (changes) => {
    const recent = Array.isArray(changes?.recent) ? changes.recent : [];
    const seen = new Set();
    for (const change of recent.slice(-16)) {
      if (seen.has(change.key)) continue;
      seen.add(change.key);
      for (const [id, entry] of sockets) {
        if (!entry.send) continue;
        void list().then(async (all) => {
          const share = all.find((one) => one.id === id);
          if (!share) return;
          if (visible(share, change.key)) await entry.send(`data/${change.key}`, narrowFor(share, change.key, await get(change.key)));
          if (change.key === `shares/${id}/comments`) await entry.send("share/comments", (await get(change.key)) ?? []);
          if (change.key === `shares/${id}/votes`) await entry.send("share/votes", (await get(change.key)) ?? []);
        });
      }
    }
  });

  /** Seals and uploads a share's snapshot and pictures; gives the share's version. */
  async function upload(share, made) {
    const keys = await keysOf(share.secret);
    const binary = {};
    let n = 0;
    for (const [path, file] of made.pictures) {
      const bytes = await readFile(file);
      await relayFetch(share, `/r/${share.room}/file/${n}`, { method: "PUT", body: await sealBytes(keys.box, bytes) });
      binary[path] = n++;
    }
    const snapshot = {
      space: made.space,
      within: made.within,
      name: share.title && !share.page ? share.title : made.name,
      page: share.page ?? null,
      id: share.pageId ?? null,
      title: share.title ?? null,
      files: made.files,
      topics: made.topics,
      binary,
      icons: made.icons,
      rules: made.rules,
      web: made.web.includes("index.html") ? made.web : null,
    };
    // Sealed bytes do not compress on the way: a relay whose page unpacks it (its /health says `packed`) is sent the
    // snapshot gzipped first, a fifth of the size, which is most of what a visitor waits for once the renderer is kept.
    const plain = enc.encode(JSON.stringify(snapshot));
    const body = await sealBytes(keys.box, (await packed(share)) ? gzipSync(plain, { level: 9 }) : plain);
    await relayFetch(share, `/r/${share.room}`, { method: "PUT", body });
    return { size: body.byteLength, pictures: n };
  }

  brain.method("preview", async ({ space, mode }) => {
    // Without a mode, the one the space's share.json starts its links on (Watch when it names none).
    mode ??= (await shareJson(String(space))).mode;
    if (!MODES.includes(mode)) throw new Error(`mode is one of ${MODES.join(", ")}`);
    const made = await exportOf(String(space), mode);
    return {
      space: made.space,
      name: made.name,
      mode,
      keys: made.keys.map((key) => ({ key, rule: made.rules.keys[key] })),
      pictures: made.pictures.size,
      scripts: Object.keys(made.files).filter((rel) => rel.endsWith(".js")).length,
      flagged: made.flagged,
      pick: made.pick,
      local: made.local,
      relay: relay().url,
    };
  }, "What a link to a space would carry, before it is made: { space, mode? } (mode left out: the one the space's share.json names, else watch) gives its keys and what visitors may do with each, its pictures, and what looks private.", { hostOnly: true });

  brain.method("create", async ({ space, mode, page, id, title, expires }) => {
    mode ??= (await shareJson(String(space))).mode;
    if (!MODES.includes(mode)) throw new Error(`mode is one of ${MODES.join(", ")}`);
    const made = await exportOf(String(space), mode);
    const share = {
      id: randomUUID(),
      space: made.space,
      name: title ?? made.name,
      mode,
      room: newRoom(),
      secret: newSecret(),
      relay: relay().url,
      owner: newSecret(),
      keys: made.keys,
      ...(made.local.length ? { local: made.local } : {}),
      ...(made.pick ? { pick: made.pick } : {}),
      created: Date.now(),
      ...(typeof page === "string" ? { page, ...(id !== undefined ? { pageId: String(id) } : {}), ...(title ? { title } : {}) } : {}),
      ...(typeof expires === "number" ? { expires } : {}),
      version: 1,
      visitors: 0,
      writes: 0,
    };
    await relayFetch(share, `/r/${share.room}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode, ...(share.expires ? { expires: share.expires } : {}) }) });
    const sizes = await upload(share, made);
    share.url = `${share.relay}/s/${share.room}#${share.secret}`;
    share.size = sizes.size;
    await brain.call("data.add", { key: "shares/list", records: [share] });
    void connect(share);
    return { id: share.id, url: share.url, mode, keys: share.keys, size: sizes.size, pictures: sizes.pictures };
  }, "Shares a space as a link: { space, mode: watch | collect | review | coedit, page?, id?, title?, expires? (ms) } gives { id, url }.", { hostOnly: true });

  brain.method("update", async ({ id, mode, paused, expires }) => {
    const share = (await list()).find((one) => one.id === id);
    if (!share || share.revoked) throw new Error("No such share.");
    const set = {};
    if (mode !== undefined) {
      if (!MODES.includes(mode)) throw new Error(`mode is one of ${MODES.join(", ")}`);
      set.mode = mode;
    }
    if (paused !== undefined) set.paused = Boolean(paused);
    if (expires !== undefined) set.expires = typeof expires === "number" ? expires : null;
    await relayFetch(share, `/r/${share.room}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(set) });
    // A new mode changes what visitors may do with each key: the snapshot carries the rules, so it goes again.
    if (set.mode && set.mode !== share.mode) {
      const made = await exportOf(share.space, set.mode, share.pick?.id ?? null);
      await upload({ ...share, ...set }, made);
      set.version = (share.version ?? 1) + 1;
      set.keys = made.keys;
      set.local = made.local;
      set.pick = made.pick;
    }
    await edit(id, set);
    sockets.get(id)?.socket?.close();
    void list().then((all) => connect(all.find((one) => one.id === id)));
    return { ok: true };
  }, "Changes a share: { id, mode?, paused?, expires? }.", { hostOnly: true });

  brain.method("refresh", async ({ id }) => {
    const share = (await list()).find((one) => one.id === id);
    if (!share || share.revoked) throw new Error("No such share.");
    const made = await exportOf(share.space, share.mode, share.pick?.id ?? null);
    const sizes = await upload(share, made);
    await edit(id, { version: (share.version ?? 1) + 1, keys: made.keys, local: made.local, pick: made.pick, size: sizes.size });
    return { ok: true };
  }, "Sends a share's scripts and data again, as published now: { id }.", { hostOnly: true });

  brain.method("revoke", async ({ id }) => {
    const share = (await list()).find((one) => one.id === id);
    if (!share) throw new Error("No such share.");
    await relayFetch(share, `/r/${share.room}`, { method: "DELETE" }).catch((error) => {
      if (!/ 404 /.test(String(error))) throw error;
    });
    const entry = sockets.get(id);
    clearTimeout(entry?.retry);
    entry?.socket?.close();
    sockets.delete(id);
    await edit(id, { revoked: Date.now(), secret: null, url: null, owner: null });
    setLive(id, "off");
    return { ok: true };
  }, "Takes a link back: the room and everything in it are deleted at the relay. { id }.", { hostOnly: true });

  brain.method("check", async () => {
    const at = relay();
    try {
      const health = await (await fetch(`${at.url}/health`)).json();
      if (!health.ok) return { ok: false, why: "The relay did not answer as a share relay." };
      if (!health.open && !at.token) return { ok: false, why: "This relay is private: add its owner token as share_token." };
      return { ok: true, url: at.url, open: Boolean(health.open) };
    } catch (error) {
      return { ok: false, why: `The relay could not be reached: ${error?.message ?? error}` };
    }
  }, "Says whether the share relay answers: {} gives { ok, why? }.", { hostOnly: true });

  // The live shares open their sockets now and whenever the relay's secrets change.
  const start = async () => {
    state.set({ ...(state.get() ?? {}), relay: true });
    for (const share of await list()) if (!share.revoked && !(share.expires && Date.now() > share.expires)) void connect(share);
  };
  void start();
  brain.follow("secrets", () => void start());
  brain.every(60_000, () => void start());
  brain.onStop(() => {
    stopped = true;
    for (const entry of sockets.values()) (clearTimeout(entry.retry), entry.socket?.close());
  });

  brain.instructions(
    "To share a space as a link (Watch: a live page others follow; Collect: a form whose answers land in the space; Review: comments and votes; Co-edit: everyone edits it together), call the window's `shares.preview` then `shares.create` through `node \"$SPACES_CALL\"` or tell the person to use the space's menu › Share…; the list and the visitors' comments, votes and activity are in shares/list and shares/<id>/*.",
  );
}

/** What turns one object into another, as the changes of `multiplayer.edit`, in groups small enough for one edit each. */
export function changesOf(before, after) {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!plain(before) || !plain(after)) throw new Error("An object several devices edit cannot be replaced or deleted from a link.");
  const all = [];
  const walk = (a, b, path) => {
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const at = [...path, name];
      if (!Object.hasOwn(b, name)) all.push({ path: at, drop: true });
      else if (plain(a[name]) && plain(b[name])) walk(a[name], b[name], at);
      else if (JSON.stringify(a[name]) !== JSON.stringify(b[name])) all.push({ path: at, set: b[name] });
    }
  };
  walk(before, after, []);
  const groups = [];
  let size = 0;
  for (const one of all) {
    const length = JSON.stringify(one).length + 1;
    if (groups.length === 0 || groups.at(-1).length === 100 || size + length > 60000) (groups.push([]), (size = 0));
    groups.at(-1).push(one);
    size += length;
  }
  return groups;
}

/** RFC 7386 merge patch. */
function mergePatch(target, patch) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out = target !== null && typeof target === "object" && !Array.isArray(target) ? { ...target } : {};
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) delete out[name];
    else out[name] = mergePatch(out[name], value);
  }
  return out;
}
