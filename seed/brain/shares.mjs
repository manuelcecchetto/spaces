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
//     each visitor's change comes in, is checked against the share's rules, and kept in the space (`data.commit` or one gesture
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
//   shares/<id>/receipt: { incarnation?, seq, digest, result?, gesture?, earlier: [...] }   up to 32 Co-edit decisions, never shared
// Secrets, both optional: share_relay (another relay's address, https://…; without it share.usespaces.app), share_token
// (a private relay's OWNER_TOKEN, which it asks before it makes a room).
// Topic shares/state: { relay: boolean, live: { [id]: "on" | "off" | "error" }, error?: string }

import { readFile, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, normalize, dirname, extname, relative } from "node:path";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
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
  const sockets = new Map();
  const changing = new Set(); // no reconnect, even from the periodic check, while replacing a snapshot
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
    if (!Array.isArray(list) || (list.length === 0 && keep === null)) return null;
    // A link made already keeps the record it was made with.
    const named = keep ?? (how.pick.current ? await get(how.pick.current) : null);
    const found = list.find((r) => r?.id === named);
    // Never another in its place: the link was given to people for that one.
    if (keep !== null && found === undefined) throw new Error("What this link was made for is no longer there. Take the link back, or bring the record back.");
    const one = found ?? [...list].sort((a, b) => (b?.at ?? 0) - (a?.at ?? 0))[0];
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
  async function take(share, body, { seq, by: visitor, at }, digest, incarnation) {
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
    if (body.op !== "data" && body.op !== "commit") return false;
    const batch = body.op === "commit";
    const writes = batch ? body.writes : [body];
    const expect = batch ? body.expect ?? [] : [];
    const picked = (key) => key === share.pick?.list;
    // Check the whole request before reading even one value. A comparison can disclose as much as a read.
    if (!Array.isArray(writes) || !writes.length || !Array.isArray(expect) || (batch && share.mode !== "coedit")) return false;
    for (const { key, change } of writes) {
      if (!change || !allowed(share, key, change)) return false;
      if (picked(key) && !(change.op === "set" || (change.op === "edit" && change.edits.every(e => e.id === share.pick.id && !e.remove)))) return false;
    }
    for (const e of expect) if (!visible(share, e.key) || (picked(e.key) && "id" in e && e.id !== share.pick.id)) return false;
    const record = (one) => plain(one) ? { ...one, id: typeof one.id === "string" ? one.id.slice(0, 64) : randomUUID(), from: "share", by: who } : one;
    if (share.mode === "collect") {
      const records = body.change.records.map(record);
      if (!await brain.call("data.deliver", { key: body.key, records, stream: `collect:${share.id}`, seq, digest })) return "replay";
      await log("sent an answer", body.key);
      return true;
    }

    const receipt = `shares/${share.id}/receipt`;
    let last;
    try { last = await get(receipt); } catch { return "pending"; }
    // Keep the newest decision at the top: data.commit fills in its exact result in the same transaction.
    // Older relays have no room stamp. Only a *later admission* can restart their sequence.
    const restarted = last && (incarnation && last.incarnation ? incarnation !== last.incarnation
      : seq <= last.seq && last.at != null && at > last.at);
    const { earlier = [], ...latest } = last ?? {};
    const recent = last && !restarted ? [latest, ...earlier] : [];
    const matching = recent.find(r => r.seq === seq && r.digest === digest);
    if (matching?.result) return { replay: true, result: matching.result };
    const unknown = { replay: true, result: { unknown: true } };
    if (!matching && recent.length && seq <= latest.seq) return unknown;
    const stamp = { seq, digest, incarnation: incarnation ?? null, at: at ?? null,
      earlier: matching ? earlier : recent.slice(0, 31) };
    const readBoard = key => brain.call("multiplayer.read", { key, contentOnly: true }, { visitor });
    const save = result => brain.call("data.set", { key: receipt, value: { ...stamp, result } });
    // The intent binds a gesture id to this body even if the process died before recording the answer.
    const firstKey = writes[0].key;
    const confirmed = (board, id) => board?.mine?.some(g => g.id === id);
    if (matching?.gesture) {
      const board = await readBoard(firstKey).catch(() => null);
      if (!board?.mine) return "pending";
      if (confirmed(board, matching.gesture)) return { replay: true, result: { ok: true, changed: [firstKey] } };
      // An interruption before the edit is safe to resume only on the original revision.
      if (seq < latest.seq || board.rev !== matching.base || (board.generation ?? null) !== matching.generation) return unknown;
    }
    for (let attempt = 0; ; attempt++) {
      const guards = [];
      const actions = [];
      const conflicts = [];
      const snapshots = new Map();
      // Only whole replacements, path edits and removals need a snapshot. Fence that very snapshot in the
      // commit, never a later one. Ordinary field edits use the store's record comparison directly.
      async function snapshot(key) {
        if (!snapshots.has(key)) {
          const value = await get(key);
          guards.push({ key, value });
          snapshots.set(key, value);
        }
        return snapshots.get(key);
      }
      for (const e of expect) {
        if (picked(e.key) && "value" in e) {
          if (!same(narrowFor(share, e.key, await snapshot(e.key)), e.value)) conflicts.push({ key: e.key });
        } else guards.push(e);
      }
      for (const { key, change } of writes) {
        if (change.op === "add") actions.push({ key, add: change.records.map(record) });
        else if (change.op === "insert") {
          if (typeof change.record?.id !== "string" || !change.record.id || change.record.id.length > 64) return false;
          actions.push({ key, insert: record(change.record) });
        } else if (change.op === "edit") {
          for (const e of change.edits) {
            if (!("was" in e || "wasDigest" in e)) continue; // older page
            if (e.remove || e.was === null || "wasDigest" in e) {
              const list = await snapshot(key);
              const rows = Array.isArray(list) ? list.filter(r => r?.id === e.id) : [];
              const row = rows[0];
              const before = !row || e.remove ? row ?? null : Object.fromEntries(Object.keys(e.set ?? {}).map(k => [k, Object.hasOwn(row, k) ? row[k] : null]));
              if (rows.length > 1 || !matches(before, e)) conflicts.push({ key, id: e.id });
            } else guards.push({ key, id: e.id, fields: e.was });
          }
          actions.push({ key, edit: change.edits });
        } else if (change.op === "set") {
          const before = await snapshot(key);
          const seen = narrowFor(share, key, before);
          const next = replacement(seen, change);
          if (!next) { conflicts.push({ key }); continue; }
          let { value } = next;
          if (picked(key)) {
            if (!Array.isArray(before) || seen.length !== 1 || !Array.isArray(value)) return false;
            const theirs = value.find(r => r?.id === share.pick.id);
            if (!theirs) return false;
            value = before.map(r => r?.id === share.pick.id ? theirs : r);
          }
          actions.push({ key, set: value });
        } else return false;
      }
      let result = { ok: false, conflicts };
      let committed = false, gesture;
      if (!conflicts.length) {
        try {
          // The relay can lose 'took' across a restart. Record the sequence with the effect, not in the visitor's data.
          result = await brain.call("data.commit", {
            expect: [...guards, { key: receipt, value: last }],
            writes: [...actions, { key: receipt, set: stamp, withResult: true }],
          });
          if (result.ok) {
            committed = true;
            result.changed = result.changed.filter(key => key !== receipt);
          } else if (result.conflicts.some(c => c.key === receipt)) return "pending";
          // Retry only our snapshot fence. Re-run every visitor comparison against the next snapshot.
          else if (attempt < 3 && result.conflicts.every(c => c.id === undefined && snapshots.has(c.key) &&
            !expect.some(e => e.key === c.key && "value" in e && !picked(e.key)))) continue;
        } catch (error) {
          if (actions.length !== 1 || !("set" in actions[0]) || !/multiplayer/i.test(String(error?.message ?? error))) throw error;
          const { key, set } = actions[0];
          if (guards.some(g => g.key !== key || !("value" in g))) return false;
          const { value, rev, token, generation, mine } = await readBoard(key);
          if (!same(value, snapshots.get(key))) conflicts.push({ key });
          else {
            const changes = changesOf(value, set);
            try {
              if (changes.length) {
                const usual = `link-${share.id}-${seq}`;
                const id = mine?.some(g => g.id === usual) ? `link-${digest}-${seq}` : usual;
                await brain.call("data.set", { key: receipt, value: { ...stamp, gesture: id, base: rev, generation: generation ?? null } });
                await brain.call("multiplayer.edit", { key, token, generation, base: rev, id, changes }, { visitor });
                gesture = id;
              }
              result = { ok: true, changed: changes.length ? [key] : [] };
            } catch (error) {
              if (!/conflict|changed|expired/i.test(String(error?.message ?? error))) throw error;
              conflicts.push({ key }); // never retry with another revision
            }
          }
        }
      }
      // The corresponding fresh, narrowed topics carry 'now'. Never broadcast a raw store conflict (or the rest
      // of a picked list), and don't multiply a large value by the number of fields that conflicted.
      if (!result.ok) result.conflicts = result.conflicts.map(({ key, id }) => ({ key, ...(id !== undefined ? { id } : {}) }));
      if (!committed) {
        try { await save(result); }
        catch {
          // The gesture itself is durable even if saving our copy of its result failed.
          if (!gesture || !confirmed(await readBoard(firstKey).catch(() => null), gesture)) return "pending";
        }
      }
      if (result.ok) {
        const what = batch ? "saved changes" : body.change.op === "edit" ? "changed a record" : body.change.op === "add" ? "added records" : "changed it";
        await log(what, firstKey).catch(() => {}); // an activity log failure cannot turn a committed change into a refusal
      }
      return { result };
    }
  }

  /** Opens a share's socket, sends what changed, takes visitors' changes, and comes back when it drops. */
  async function connect(share) {
    const at = relay(share);
    if (!at.key || share.revoked || stopped || changing.has(share.id)) return;
    const old = sockets.get(share.id);
    if (old && (old.opening || (old.socket && old.socket.readyState <= 1))) return;
    // Taken before the first await: two calls at once (the start and the secrets' first value) open one socket.
    const entry = { socket: null, retry: null, opening: true };
    sockets.set(share.id, entry);
    const keys = await keysOf(share.secret);
    const active = () => !stopped && sockets.get(share.id) === entry;
    if (!active() || changing.has(share.id)) return;
    entry.opening = false;
    const socket = new WebSocket(`${at.url.replace(/^http/, "ws")}/r/${share.room}?drain=1`);
    entry.socket = socket;
    let seqTaken = 0, incarnation;
    let sending = Promise.resolve();
    const maySend = topic => active() && !share.paused && !(share.expires && Date.now() >= share.expires) && (
      topic.startsWith("data/") ? visible(share, topic.slice(5)) : topic === "share/result" ? share.mode === "coedit" : share.mode === "review");
    const sendTopic = (topic, value, upTo) => {
      if (!maySend(topic)) return;
      const text = JSON.stringify(value ?? null);
      const sent = sentAt.get(share.id) ?? new Map();
      sentAt.set(share.id, sent);
      if (sent.get(topic) === text && upTo === undefined) return;
      sent.set(topic, text);
      // Sealing can finish out of order. An older topic must not land after a newer decision.
      sending = sending.then(async () => {
        if (socket.readyState !== 1) return;
        const id = await topicId(keys, topic);
        const body = await sealJson(keys.box, { topic, value: value ?? null });
        if (socket.readyState === 1 && maySend(topic)) socket.send(JSON.stringify({ t: "topic", mode: share.mode, id, body, ...(upTo !== undefined ? { upTo } : {}) }));
      });
      return sending;
    };
    socket.onopen = () => {
      if (!active() || changing.has(share.id)) return socket.close();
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
      if (!active() || changing.has(share.id)) return;
      if (message.t === "meta" && message.meta) {
        void edit(share.id, { visitors: message.meta.visitors ?? 0 });
        return;
      }
      if (message.t === "welcome") {
        incarnation = message.incarnation;
        // All of them in line before any is waited for: a change sent meanwhile would go ahead of the later ones, and
        // taking it tells the relay to drop everything before it.
        for (const one of message.pending ?? []) void takeOne(one);
        void edit(share.id, { visitors: message.meta?.visitors ?? 0 });
        return;
      }
      if (message.t === "write") return takeOne(message);
    };
    // Visitors' changes are taken one at a time, in order.
    let queue = Promise.resolve();
    const takeOne = (message) =>
      (queue = queue.then(async () => {
        if (!active() || socket.readyState !== 1 || message.seq <= seqTaken || share.paused) return;
        let ok = false, unknown = false;
        let replay = false;
        try {
          const body = await openJson(keys.box, message.body);
          const fresh = (await list()).find((one) => one.id === share.id);
          if (!active() || !fresh || fresh.revoked || fresh.paused) return;
          // Expiry closes admission, not delivery. The relay stamped the queued write when it admitted it.
          if ((message.mode && message.mode !== fresh.mode) || (fresh.expires && message.at > fresh.expires)) throw Error("Link unavailable");
          const digest = hash(JSON.stringify(body));
          const decision = await take(fresh, body, message, digest, incarnation);
          // 'took' is cumulative. Close before the next write can acknowledge an unresolved one.
          if (decision === "pending") return socket.close();
          replay = decision === "replay" || decision?.replay === true;
          ok = decision === true || decision === "replay" || decision?.result?.ok === true;
          unknown = decision?.result?.unknown === true;
          if (decision?.result) {
            const writes = body.op === "commit" ? body.writes : [body];
            const touched = new Set([...writes, ...(decision.result.conflicts ?? [])].map(w => w.key));
            for (const key of touched) if (visible(fresh, key)) await sendTopic(`data/${key}`, narrowFor(fresh, key, await get(key)), ok ? message.seq : null);
            if (body.op === "commit" || !ok) await sendTopic("share/result", { seq: message.seq, digest, result: decision.result });
          }
        } catch (error) {
          if (ok || unknown) return socket.close(); // lost delivery of a decision, not a refusal
        }
        seqTaken = message.seq;
        socket.readyState === 1 && socket.send(JSON.stringify({ t: "took", seq: message.seq, refused: ok || unknown ? [] : [message.seq], ...(unknown ? { unknown } : {}) }));
        if (!replay) void edit(share.id, { writes: ((await list()).find((one) => one.id === share.id)?.writes ?? 0) + (ok ? 1 : 0), lastWrite: Date.now() });
      }));
    socket.onclose = (event) => {
      // A socket replaced by a newer one says nothing about the share.
      if (!active() || changing.has(share.id) || entry.socket !== socket) return;
      setLive(share.id, "off");
      if (event.code === 4410 || event.code === 4401) {
        if (event.code === 4401) setLive(share.id, "error", "The relay did not take this link's owner key.");
        return;
      }
      entry.retry = setTimeout(() => void list().then((all) => all.find((one) => one.id === share.id && !one.revoked) && connect(all.find((one) => one.id === share.id))), 5000);
    };
    socket.onerror = () => {};
    entry.send = sendTopic;
    entry.drain = async () => { await queue; await sending; };
  }

  const setLive = (id, value, error) => {
    const now = state.get() ?? {};
    state.set({ ...now, live: { ...(now.live ?? {}), [id]: value }, ...(error ? { error } : {}) });
  };
  const edit = (id, set) => brain.call("data.edit", { key: "shares/list", edits: [{ id, set }] });

  // Each change of a shared key goes to every live share that carries it.
  // `recent` holds the newest few: when more than that changed since the last look (one commit can change many keys),
  // which ones is not known, so every key of the share is sent.
  let last = 0;
  brain.follow("changes", (changes) => {
    const recent = Array.isArray(changes?.recent) ? changes.recent : [];
    const n = changes?.n ?? 0;
    const missed = last > 0 && n - last > recent.length;
    last = n;
    for (const [id, entry] of sockets) {
      if (!entry.send) continue;
      void list().then(async (all) => {
        const share = all.find((one) => one.id === id);
        if (!share) return;
        const comments = `shares/${id}/comments`, votes = `shares/${id}/votes`;
        for (const key of missed ? [...share.keys, ...(share.mode === "review" ? [comments, votes] : [])] : new Set(recent.map((change) => change.key))) {
          if (visible(share, key)) await entry.send(`data/${key}`, narrowFor(share, key, await get(key)));
          if (key === comments) await entry.send("share/comments", (await get(key)) ?? []);
          if (key === votes) await entry.send("share/votes", (await get(key)) ?? []);
        }
      });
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

  // Retire the sender before the relay clears old topics. Late reads and seals check their socket identity too.
  async function changeLink(id, change) {
    if (changing.has(id)) throw Error("This link is already changing.");
    changing.add(id);
    const old = sockets.get(id);
    clearTimeout(old?.retry);
    try {
      await old?.drain?.();
      sockets.delete(id);
      old?.socket?.close();
      return await change();
    } finally {
      changing.delete(id);
      const latest = (await list()).find(one => one.id === id);
      if (latest) await connect(latest);
    }
  }

  brain.method("update", ({ id, mode, paused, expires }) => changeLink(id, async () => {
    const share = (await list()).find((one) => one.id === id);
    if (!share || share.revoked) throw new Error("No such share.");
    const set = {};
    if (mode !== undefined) {
      if (!MODES.includes(mode)) throw new Error(`mode is one of ${MODES.join(", ")}`);
      set.mode = mode;
    }
    if (paused !== undefined) set.paused = Boolean(paused);
    if (expires !== undefined) set.expires = typeof expires === "number" ? expires : null;
    const made = set.mode && set.mode !== share.mode ? await exportOf(share.space, set.mode, share.pick?.id ?? null) : null;
    await relayFetch(share, `/r/${share.room}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(set) });
    if (made) {
      set.version = (share.version ?? 1) + 1;
      set.keys = made.keys;
      set.local = made.local;
      set.pick = made.pick;
    }
    await edit(id, set);
    if (made) await upload({ ...share, ...set }, made);
    return { ok: true };
  }), "Changes a share: { id, mode?, paused?, expires? }.", { hostOnly: true });

  brain.method("refresh", ({ id }) => changeLink(id, async () => {
    const share = (await list()).find((one) => one.id === id);
    if (!share || share.revoked) throw new Error("No such share.");
    const made = await exportOf(share.space, share.mode, share.pick?.id ?? null);
    const sizes = await upload(share, made);
    await edit(id, { version: (share.version ?? 1) + 1, keys: made.keys, local: made.local, pick: made.pick, size: sizes.size });
    return { ok: true };
  }), "Sends a share's scripts and data again, as published now: { id }.", { hostOnly: true });

  brain.method("revoke", ({ id }) => changeLink(id, async () => {
    const share = (await list()).find((one) => one.id === id);
    if (!share) throw new Error("No such share.");
    await relayFetch(share, `/r/${share.room}`, { method: "DELETE" }).catch((error) => {
      if (!/ 404 /.test(String(error))) throw error;
    });
    await edit(id, { revoked: Date.now(), secret: null, url: null, owner: null });
    setLive(id, "off");
    return { ok: true };
  }), "Takes a link back: the room and everything in it are deleted at the relay. { id }.", { hostOnly: true });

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
    for (const share of await list()) if (!share.revoked && (!sockets.has(share.id) || !share.expires || Date.now() <= share.expires)) void connect(share);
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

/** What turns one object into another, as one indivisible `multiplayer.edit`. */
export function changesOf(before, after) {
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
  if (all.length > 100 || JSON.stringify(all).length > 65536) throw Error("Too large for one gesture.");
  return all;
}

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const hash = text => createHash("sha256").update(text).digest("hex");
function matches(value, step) {
  if (!("wasDigest" in step)) return same(value, step.was);
  if (value === undefined) return false;
  const text = JSON.stringify(value, (_, v) => plain(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return hash(text) === step.wasDigest;
}

/** Apply only the paths the visitor touched, or refuse the whole change. A missing ancestor is a conflict,
 * not permission to recreate it. An old page can give only its merge patch or replacement. */
function replacement(now, change) {
  if (change.paths) {
    if (!plain(now)) return null;
    const value = structuredClone(now);
    for (const step of change.paths) {
      if (!Array.isArray(step.path) || !step.path.length || !step.path.every(k => typeof k === "string")) return null;
      let parent = value;
      for (const key of step.path.slice(0, -1)) {
        if (!Object.hasOwn(parent, key) || !plain(parent[key])) return null;
        parent = parent[key];
      }
      const key = step.path.at(-1);
      if (!matches(Object.hasOwn(parent, key) ? parent[key] : undefined, step)) return null;
      if (step.drop) delete parent[key];
      else {
        const next = step.path.reduce((v, k) => plain(v) && Object.hasOwn(v, k) ? v[k] : undefined, change.merge);
        if (next === undefined) return null;
        Object.defineProperty(parent, key, { value: next, enumerable: true, configurable: true, writable: true });
      }
    }
    return { value };
  }
  if ("merge" in change) return { value: mergePatch(now, change.merge) };
  if (("was" in change || "wasDigest" in change) && !matches(now, change)) return null;
  return { value: change.replace ?? null };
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
