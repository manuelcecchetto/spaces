// The page of a shared link: https://<relay>/s/<room>#<secret>. It loads the app's renderer, fetches the room's
// snapshot (the space's scripts and data, encrypted with keys made from the secret, which never leaves the browser),
// draws the space, and keeps it live over the room's socket: the Mac's new values come in, this visitor's changes go
// out, and everyone's cursors, names and comments are drawn over it.
//
// What a visitor may change is the share's `rules` (made by the Mac, enforced by it again when a change arrives):
//   rules.keys: { [data key]: "read" | "add" | "edit" | "collect" | "own" }   "collect": add only, and nobody sees the
//     list; "own": each visitor's own (which design is open), kept in this browser and never sent
//   rules.mode: "watch" | "collect" | "review" | "coedit"
// In Watch a change stays in this browser ("only you see this"): the link feels like an artifact, not a broken page.
import init, { answer, push, put_file, run } from "./spaces_web.js";
import { decryptBytes, decryptJson, encryptJson, keysOf, topicId } from "./crypto.js";
import { showPage } from "./frame.js";
import { preview } from "./preview.js";

/** A file of this build (fonts, icons): beside this script, under /v/<version>/, kept by the browser for a year. */
const asset = (path) => new URL(path, import.meta.url).href;

const times = (window.spacesTimes = {});
const at = (name) => (times[name] = Math.round(performance.now()));
let removePreview;
window.spacesMark = (name) => {
  if (name === "drawn") removePreview?.();
  at(name);
};

const room = location.pathname.split("/")[2] ?? "";
const secret = location.hash.slice(1);
const ui = document.getElementById("ui");

// ---- Who this visitor is: a random name and an animal, kept in this browser for every link of this relay.
const ANIMALS = ["otter", "fox", "panda", "frog", "owl", "axolotl", "red-panda", "capybara", "penguin", "hedgehog", "koala", "sloth", "octopus", "raccoon", "tiger", "narwhal"];
const ANIMAL_NAMES = { "red-panda": "Red Panda" };
const MOODS = ["Sleepy", "Brave", "Curious", "Fancy", "Sneaky", "Jolly", "Cosmic", "Fuzzy", "Zesty", "Mellow", "Bouncy", "Clever", "Dapper", "Groovy", "Plucky", "Witty"];
const COLOURS = ["#ff7a59", "#ffb020", "#2bb673", "#1fa2ff", "#8f6bff", "#ff5fa2", "#00b8a9", "#f25f5c"];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const animalName = (animal) => ANIMAL_NAMES[animal] ?? animal[0].toUpperCase() + animal.slice(1);
const fresh = () => {
  const animal = pick(ANIMALS);
  return { name: `${pick(MOODS)} ${animalName(animal)}`, animal, colour: pick(COLOURS) };
};
let me = (() => {
  try {
    const kept = JSON.parse(localStorage.getItem("spaces-share-me") ?? "null");
    if (kept && typeof kept.name === "string" && ANIMALS.includes(kept.animal)) {
      // Visitors from before ids were kept get one now, and keep it.
      if (typeof kept.id !== "string") localStorage.setItem("spaces-share-me", JSON.stringify(Object.assign(kept, { id: crypto.randomUUID() })));
      return kept;
    }
  } catch {}
  const made = { id: crypto.randomUUID(), ...fresh() };
  localStorage.setItem("spaces-share-me", JSON.stringify(made));
  return made;
})();
const avatar = (animal) => `/people/${ANIMALS.includes(animal) ? animal : "otter"}.png`;

// ---- State: the Mac's values, the changes not yet in them, who is here.
let keys;
let share;
let mounted = false;
let framed = false;
let closed = false;
let socket = null;
let myId = null;
let meta = { mode: "watch", owner: false, visitors: 0 };
let comments = [];
let votes = [];
const people = new Map(); // id → { profile, cursor?: { x, y, at } }
const base = new Map(); // topic → the Mac's value
const pending = []; // { seq: number | null, ref, key, op, mine } changes not yet in `base`, in order
const local = []; // changes this browser keeps for itself (Watch, and its own answers in Collect)
const LOCAL_KEY = `spaces-share-local-${room}`;
let ref = 0;
const requests = new Map(); // ref → original draft and the source answer it is waiting for, even after a topic arrives
let ready = false;
// For a person checking a link from the browser's console (and visitors.mjs): what is waiting, what each key shows.
window.spacesShare = { pending: () => pending.map((p) => ({ seq: p.seq, key: p.key, op: p.op.op, mine: p.mine, size: JSON.stringify(p.op).length })), shown: (key) => shown(key) };

const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
// Keep the old merge patch on the wire for older owners. Paths distinguish a deletion from a literal null,
// and a missing field (no was) from one whose value was null. Never send the rest of a large board.
function diff(a, b, path = [], paths = []) {
  if (!isObject(a) || !isObject(b)) return { replace: b, was: a };
  const patch = [];
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const at = [...path, name];
    const before = Object.hasOwn(a, name) ? a[name] : undefined;
    const value = Object.hasOwn(b, name) ? b[name] : undefined;
    if (JSON.stringify(before) === JSON.stringify(value)) continue;
    if (isObject(before) && isObject(value)) patch.push([name, diff(before, value, at, paths).merge]);
    else {
      paths.push({ path: at, was: before, ...(value === undefined ? { drop: true } : {}) });
      patch.push([name, value ?? null]);
    }
  }
  return { merge: Object.fromEntries(patch), paths };
}
const array = (value) => Array.isArray(value) ? value : [value];
// A set of an id list often just updates a field or removes a record. Send it as edits when that is exact;
// insertions, reordering and literal null (an edit would delete it) still need a whole-list comparison.
function rowEdits(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || new Set(before.map(r => r?.id)).size !== before.length) return null;
  const edits = [];
  let i = 0;
  for (const row of before) {
    const id = row?.id;
    if (typeof id !== "string" || !id) return null;
    if (after[i]?.id !== id) { edits.push({ id, remove: true }); continue; }
    const next = after[i++];
    const fields = [];
    for (const k of new Set([...Object.keys(row), ...Object.keys(next)])) {
      if (JSON.stringify(row[k]) === JSON.stringify(next[k])) continue;
      if (next[k] === null) return null;
      fields.push([k, Object.hasOwn(next, k) ? next[k] : null]);
    }
    if (fields.length) edits.push({ id, set: Object.fromEntries(fields) });
  }
  return i === after.length && edits.length ? edits : null;
}
function based(value, write) {
  if ("set" in write) {
    const edit = rowEdits(value, write.set);
    if (!edit) return { op: "set", ...diff(value, write.set) };
    write = { edit };
  }
  if ("add" in write) return { op: "add", records: array(write.add) };
  if ("insert" in write) return { op: "insert", record: write.insert };
  if (!("edit" in write)) throw Error("Missing change.");
  const edits = array(write.edit).map((edit) => {
    const row = Array.isArray(value) && value.find((one) => one?.id === edit.id);
    const was = !row ? null : edit.remove ? row : Object.fromEntries(Object.keys(edit.set ?? {}).map((k) => [k, Object.hasOwn(row, k) ? row[k] : null]));
    return { ...edit, was };
  });
  return { op: "edit", edits };
}
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const merge = (target, patch) => {
  if (!isObject(patch)) return clone(patch);
  const out = isObject(target) ? { ...target } : {};
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) delete out[name];
    else out[name] = merge(out[name], value);
  }
  return out;
};
/** One change applied to a value: `set` as a merge patch or a whole value, `add` records, `edit` by id. */
const pathValue = (op, step) => step.path.reduce((v, k) => isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined, op.merge) ?? step.set ?? null;
const apply = (value, op) => {
  if (op.op === "set" && op.paths) {
    const out = clone(value);
    for (const step of op.paths) {
      let parent = out;
      for (const name of step.path.slice(0, -1)) parent = isObject(parent) && Object.hasOwn(parent, name) ? parent[name] : null;
      if (!isObject(parent)) continue;
      const field = step.path.at(-1);
      if (step.drop) delete parent[field];
      else Object.defineProperty(parent, field, { value: clone(pathValue(op, step)), enumerable: true, configurable: true, writable: true });
    }
    return out;
  }
  if (op.op === "insert") {
    const list = Array.isArray(value) ? value : [];
    return list.some(one => one?.id === op.record?.id) ? list : [...list, op.record];
  }
  if (op.op === "set") return "merge" in op ? merge(value, op.merge) : clone(op.replace);
  if (op.op === "add") return [...(Array.isArray(value) ? value : []), ...op.records];
  if (op.op === "edit") {
    let list = Array.isArray(value) ? [...value] : [];
    for (const edit of op.edits) {
      if (edit.remove) list = list.filter((one) => one?.id !== edit.id);
      else list = list.map((one) => (one?.id === edit.id ? Object.fromEntries(Object.entries({ ...one, ...edit.set, id: edit.id }).filter(([k, v]) => v !== null || !Object.hasOwn(edit.set ?? {}, k))) : one));
    }
    return list;
  }
  return value;
};
/** What a data key shows: the Mac's value with the changes it has not taken yet, and this browser's own. */
const shown = (key) => {
  let value = clone(base.get(`data/${key}`) ?? null);
  for (const one of pending) if (one.key === key) {
    try { value = apply(value, one.op); }
    catch (error) { if (one.mine) throw error; } // a malformed peer preview must not break everyone’s page
  }
  for (const one of local) if (one.key === key) value = apply(value, one.op);
  return clone(value);
};
const dataKeys = () => new Set([...base.keys()].map(topic => topic.slice(5)).concat(local.map(o => o.key), pending.map(o => o.key)));
/** Who follows a key besides the renderer: a framed web page of the space (frame.js). */
const followers = new Map(); // key → [onValue]
// One renderer or one sandbox per page. A postMessage may still be in flight when the frame writes.
// A numbered delivery that aged out must never silently become a comparison against a newer value.
const delivered = new Map();
function deliver(key) {
  const recent = delivered.get(key) ?? [];
  const item = { n: (recent.at(-1)?.n ?? 0) + 1, value: shown(key) };
  recent.push(item);
  if (recent.length > (framed ? 5 : 1)) recent.shift();
  delivered.set(key, recent);
  return item;
}
function basis(key, seen) {
  const recent = delivered.get(key);
  if (!seen) return recent?.at(-1)?.value ?? null; // renderer: last push, not the current parent state
  const n = seen[key];
  if (n === undefined) return null;
  const item = recent?.find(one => one.n === n);
  if (!item) throw Error("This view changed. Read it again before saving.");
  return item.value;
}
const redraw = (key) => {
  if (mounted && !framed) push(`data/${key}`, JSON.stringify(deliver(key).value));
  for (const onValue of followers.get(key) ?? []) onValue(deliver(key));
};

// ---- The calls the space's scripts make that the renderer hands to the page.
const rule = (key) => share?.rules?.keys?.[key] ?? "read";
window.spacesCall = async (n, method, text) => {
  let result = null;
  try {
    result = await call(method, JSON.parse(text || "null") ?? {});
  } catch (error) {
    if (method === "data.insert" || method === "data.commit") toast(error.message);
    console.error(`spaces: ${method}: ${error}`);
  }
  answer(n, JSON.stringify(result ?? null));
};
async function call(method, params, seen) {
  // The same id on every visit from this browser, so a game keeps a visitor's seat and turn across reloads (the
  // relay's id is the connection's, new each time); `animal` lets a space draw the face from its own copy of the set.
  if (method === "remote.me") return { id: `visitor-${me.id}`, name: me.name, profile: { photo: avatar(me.animal), animal: me.animal, colour: me.colour } };
  if (method === "share.people") return [...people.entries()].map(([id, one]) => ({ id, ...(one.profile ?? {}) }));
  const key = String(params.key ?? "");
  if (method === "data.get") return clone(deliver(key).value);
  if (method === "data.add" || method === "data.edit" || method === "data.set") {
    const write = method === "data.add" ? { add: params.records ?? [] } : method === "data.edit" ? { edit: params.edits } : { set: params.value ?? null };
    const change = based(basis(key, seen), clone(write));
    if (!sendable(key, change)) {
      local.push({ key, op: change });
      saveLocal();
      redraw(key);
      if (rule(key) !== "own") toast(meta.mode === "watch" ? "Only you see this change: this link is for watching." : "Only you see this change.");
    } else queue({ op: "data", key, change });
    return method === "data.add" ? (shown(key)?.length ?? 0) : null;
  }
  if (method === "data.insert" || method === "data.commit") {
    const { expect = [], writes } = clone(method === "data.insert" ? { writes: [{ key, insert: params.record }] } : params);
    if (meta.mode !== "coedit" || meta.paused || !writes?.length || writes.some((w) => rule(w.key) !== "edit") ||
        expect.some((e) => !Object.hasOwn(share.rules.keys, e.key) || rule(e.key) === "own")) throw Error(`${method} is not allowed by this link.`);
    // If a later set replaces an earlier write of this key, it is a replacement, not a patch of the
    // original (which would incorrectly retain part of the preceding write in the preview).
    const written = new Set();
    const changes = writes.map((w) => {
      if (["add", "edit", "insert", "set"].filter((kind) => Object.hasOwn(w, kind)).length !== 1) throw Error("Use one change per write.");
      const change = written.has(w.key) && "set" in w ? { op: "set", replace: w.set, was: basis(w.key, seen) } : based(basis(w.key, seen), w);
      written.add(w.key);
      return { key: w.key, change };
    });
    const result = await new Promise((resolve, reject) => queue({ op: "commit", writes: changes, expect }, { method, resolve, reject }));
    return method === "data.insert" ? result.ok : result;
  }
  return null;
}

const sendable = (key, change) => !meta.paused && (
  (meta.mode === "coedit" && (rule(key) === "edit" || (rule(key) === "add" && change.op === "add"))) ||
  (meta.mode === "collect" && rule(key) === "collect" && change.op === "add"));
const entries = (body) => body.op === "commit" ? body.writes : [body];

// Capture before the first await. Seal and send in that same order, even when the second change is smaller.
function queue(body, answer) {
  const mine = { ref: ++ref, body: { ...body, by: me }, mode: meta.mode, answer, seq: null };
  requests.set(ref, mine);
  for (const { key, change } of entries(body)) {
    // Later removals compare the entire row, including the attribution the owner adds on delivery.
    const { name, colour, animal } = me;
    const marked = (row) => isObject(row) ? { ...row, id: typeof row.id === "string" ? row.id.slice(0, 64) : crypto.randomUUID(), from: "share", by: { name, colour, animal } } : row;
    if (change.op === "add") change.records = change.records.map(marked);
    if (change.op === "insert" && typeof change.record?.id === "string" && change.record.id.length <= 64) change.record = marked(change.record);
    pending.push({ seq: null, ref: mine.ref, key, op: change, mine: true });
  }
  for (const { key } of entries(body)) redraw(key);
  mine.draft = { text: draftText(body), why: "Save not confirmed. Check before entering it again." };
  drafts.add(mine.draft);
  if (!saveDrafts()) return finish(mine, null, "Cannot keep a draft in this tab. Copy it before leaving.");
  flush();
  waiting();
}
// Only compact the wire copy. Optimistic changes and a copyable draft stay synchronous.
async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
async function compact(body) {
  const wire = clone(body);
  for (const { change } of entries(wire)) {
    for (const item of change.paths ?? change.edits ?? [change]) {
      if (!("was" in item) || JSON.stringify(item.was).length < 1024) continue;
      const text = JSON.stringify(item.was, (_, v) => isObject(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
      item.wasDigest = await digest(text);
      delete item.was;
    }
  }
  return wire;
}
let sending = false;
async function flush() {
  if (sending) return;
  sending = true;
  try {
    for (const one of requests.values()) {
      if (!ready) break;
      if (one.sent) continue;
      try {
        const wire = await compact(one.body);
        one.digest = await digest(JSON.stringify(wire));
        const body = await encryptJson(keys.box, wire);
        if (!ready) break;
        if (one.mode !== meta.mode || meta.paused) {
          finish(one, null, "The owner changed what this link allows.");
          continue;
        }
        socket.send(JSON.stringify({ t: "write", ref: one.ref, body }));
        one.sent = true;
      } catch { finish(one, null, "This change could not be sent."); }
    }
  } finally { sending = false; }
}

function waiting() {
  const el = document.getElementById("waiting");
  if (el) el.textContent = !requests.size ? "" : !ready ? "Waiting to reconnect. Keep this page open." : !meta.owner ? "Waiting for the owner’s computer." : "";
}

function finish(one, result, why) {
  requests.delete(one.ref);
  const touched = new Set();
  for (let i = pending.length - 1; i >= 0; i--) if (pending[i].ref === one.ref) {
    const [item] = pending.splice(i, 1);
    if (result?.ok && rule(item.key) === "collect") (local.push({ key: item.key, op: item.op }), saveLocal());
    touched.add(item.key);
  }
  for (const key of touched) redraw(key);
  waiting();
  if (result?.ok) drafts.delete(one.draft);
  else {
    one.draft.why = why ?? "Someone changed this first.";
    keepDraft(one.draft);
  }
  saveDrafts();
  if (result) one.answer?.resolve(result);
  else if (one.answer) one.answer.reject(Error(why.includes(one.answer.method) ? why : `${one.answer.method}: ${why}`));
}

const draftKey = `spaces-share-drafts-${room}`;
const drafts = new Set();
function saveDrafts() {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify([...drafts]));
    return true;
  } catch { return false; }
}
function restoreDrafts() {
  try {
    for (const draft of JSON.parse(sessionStorage.getItem(draftKey) ?? "[]")) {
      drafts.add(draft);
      keepDraft(draft); // never put a possibly accepted write back on the wire
    }
  } catch {}
}
function draftText(body) {
  const changes = entries(body).map(({ key, change }) => ({ key, ...change }));
  const op = changes[0];
  let value = changes;
  if (changes.length === 1) {
    if (op.op === "set") value = "replace" in op ? op.replace : op.merge;
    if (op.op === "add") value = op.records;
    if (op.op === "insert") value = op.record;
    if (op.op === "edit") value = op.edits.map(({ id, set, remove }) => ({ id, set, remove }));
    const fields = op.edits?.length === 1 ? Object.values(op.edits[0].set ?? {}) : [];
    if (fields.length === 1 && typeof fields[0] === "string") value = fields[0];
    if (op.paths?.length === 1 && typeof pathValue(op, op.paths[0]) === "string") value = pathValue(op, op.paths[0]);
  }
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
function keepDraft(draft) {
  const { text, why } = draft;
  const row = document.createElement("div");
  row.innerHTML = `<span>${esc(why)}</span><button>Copy mine</button><button>Dismiss</button>`;
  row.querySelector("button").onclick = async (event) => {
    const button = event.currentTarget;
    try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
    catch {
      const field = document.createElement("textarea");
      field.readOnly = true;
      field.value = text;
      button.replaceWith(field);
      field.select();
    }
  };
  row.lastElementChild.onclick = () => { drafts.delete(draft); saveDrafts(); row.remove(); };
  document.getElementById("drafts").append(row);
}

function saveLocal() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(local.slice(-200)));
  } catch {}
}

async function send(head, body) {
  if (!socket || socket.readyState !== 1) return toast("Not connected: the change will be lost if you leave.");
  socket.send(JSON.stringify({ ...head, body: await encryptJson(keys.box, body) }));
}

// ---- The room's socket.
let inbox = Promise.resolve();
function connect() {
  if (closed) return;
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/r/${room}`;
  socket = new WebSocket(url);
  socket.onopen = async () => socket.send(JSON.stringify({ t: "hello", role: "visitor", profile: await encryptJson(keys.box, me) }));
  // Decryption must not let a small acknowledgement overtake a large value.
  socket.onmessage = (event) => { inbox = inbox.then(() => receive(JSON.parse(event.data))).catch(console.error); };
  socket.onclose = (event) => {
    ready = false;
    socket = null;
    waiting();
    if (closed) return;
    if (event.code === 4410) return gone("This link was taken back by its owner.");
    if (event.code === 4423) return gone("This link is paused by its owner.");
    status();
    setTimeout(connect, 2000);
  };
}

async function receive(message) {
  if (message.t === "welcome") {
    myId = message.you;
    meta = message.meta;
    // A cached result may precede the topics it summarizes in the relay's welcome.
    const receipts = [];
    for (const one of message.topics ?? []) await takeTopic(one, receipts);
    for (const receipt of receipts) decide(receipt);
    for (const one of message.people ?? []) people.set(one.id, { profile: await profileOf(one.profile) });
    const queued = new Set((message.pending ?? []).map(one => one.seq));
    // Collect never exposes its queue. A lost 'sent' is not permission to send another answer.
    for (const one of requests.values()) if (one.sent && !queued.has(one.seq)) finish(one, null, one.draft.why);
    for (let i = pending.length - 1; i >= 0; i--) if (!pending[i].mine && !queued.has(pending[i].seq)) redraw(pending.splice(i, 1)[0].key);
    for (const one of message.pending ?? []) await takeWrite(one);
    ready = true;
    flush();
    status();
    return;
  }
  if (message.t === "meta") return ((meta = message.meta), status());
  if (message.t === "topic") return takeTopic(message);
  if (message.t === "sent") {
    const mine = requests.get(message.ref);
    if (mine) {
      mine.seq = message.seq;
      for (const p of pending) if (p.ref === message.ref) p.seq = message.seq;
    }
    return;
  }
  if (message.t === "refused") {
    const mine = requests.get(message.ref);
    if (mine) return finish(mine, null, message.why ?? "This change was refused.");
    return toast(message.why ?? "That change was not taken.");
  }
  if (message.t === "write") return takeWrite(message);
  if (message.t === "took") {
    const mine = [...requests.values()].find((one) => one.seq === message.seq);
    if (mine) {
      if (message.unknown) finish(mine, null, mine.draft.why);
      else if (mine.answer) finish(mine, null, `The owner’s computer did not confirm ${mine.answer.method}.`);
      else if (message.refused?.includes(mine.seq)) finish(mine, null, "This change wasn’t saved. Your version is here.");
      else finish(mine, { ok: true });
    }
    for (let i = pending.length - 1; i >= 0; i--) if (!pending[i].mine && pending[i].seq <= message.seq) redraw(pending.splice(i, 1)[0].key);
    return;
  }
  if (message.t === "join") {
    people.set(message.id, { ...(people.get(message.id) ?? {}), profile: await profileOf(message.profile) });
    return status();
  }
  if (message.t === "leave") return (people.delete(message.id), status(), cursors());
  if (message.t === "presence") {
    const body = await decryptJson(keys.box, message.body).catch(() => null);
    if (!body) return;
    const one = people.get(message.id) ?? {};
    one.cursor = body.cursor ? { ...body.cursor, at: Date.now() } : null;
    people.set(message.id, one);
    return cursors();
  }
  if (message.t === "snapshot") return toast("The owner shared a newer version: reload to see it.", { action: "Reload", run: () => location.reload() });
}

async function profileOf(sealed) {
  const one = sealed ? await decryptJson(keys.box, sealed).catch(() => null) : null;
  return one && typeof one.name === "string" ? { name: one.name.slice(0, 40), animal: ANIMALS.includes(one.animal) ? one.animal : "otter", colour: typeof one.colour === "string" && /^#[0-9a-f]{6}$/i.test(one.colour) ? one.colour : "#888888" } : null;
}

/** A value of the Mac: the newest of a data key, or the share's comments and votes. */
async function takeTopic(message, receipts) {
  const body = await decryptJson(keys.box, message.body).catch(() => null);
  if (!body || typeof body.topic !== "string") return;
  if (body.topic === "share/comments") return ((comments = Array.isArray(body.value) ? body.value : []), pins());
  if (body.topic === "share/votes") return ((votes = Array.isArray(body.value) ? body.value : []), status());
  if (body.topic === "share/result") return receipts ? receipts.push(body.value) : decide(body.value);
  if (!body.topic.startsWith("data/")) return;
  base.set(body.topic, body.value ?? null);
  const key = body.topic.slice(5);
  // Changes the Mac has taken are in this value now.
  const upTo = typeof message.upTo === "number" ? message.upTo : -1;
  for (let i = pending.length - 1; i >= 0; i--) if (pending[i].key === key && pending[i].seq !== null && pending[i].seq <= upTo) pending.splice(i, 1);
  redraw(key);
}

function decide({ seq, digest, result }) {
  const mine = [...requests.values()].find((one) => one.seq === seq);
  if (!mine || (digest && digest !== mine.digest)) return;
  if (result.unknown) return finish(mine, null, mine.draft.why);
  for (const conflict of result.conflicts ?? []) {
    const value = base.get(`data/${conflict.key}`);
    conflict.now = conflict.id === undefined ? value ?? null : Array.isArray(value) ? value.find(r => r?.id === conflict.id) ?? null : null;
  }
  finish(mine, result);
}

/** Someone's change the Mac has not taken yet: shown at once to everyone (Review and Co-edit). */
async function takeWrite(message) {
  if (pending.some((one) => one.seq === message.seq)) return;
  const body = await decryptJson(keys.box, message.body).catch(() => null);
  if (!body || !["data", "commit"].includes(body.op)) return;
  for (const { key, change } of entries(body)) if (rule(key) === "edit" && isObject(change))
    pending.push({ seq: message.seq, key, op: change, mine: false });
  pending.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity));
  for (const { key } of entries(body)) redraw(key);
}

// ---- Drawn over the space: who is here, the mode, comments and votes, cursors.
const MODE_WORDS = { watch: ["Watching", "eye"], collect: ["Form", "inbox"], review: ["Review", "message-square"], coedit: ["Editing together", "users"] };
let commenting = false;
/** A Lucide icon from the relay's set, drawn in the text's colour (a CSS mask), never an emoji. */
const ic = (name) => `<i class="ic" style="--ic:url(${asset(`icons/${name}.svg`)})"></i>`;

function status() {
  waiting();
  const bar = document.getElementById("bar");
  if (!bar || !share || !mounted) return;
  bubble();
  const words = MODE_WORDS[meta.mode] ?? MODE_WORDS.watch;
  const here = [...people.entries()].filter(([id, one]) => id !== myId && one.profile && meta.mode !== "collect").slice(0, 5);
  const mine = votes.find((one) => one.by === myId);
  const yes = votes.filter((one) => one.vote === "yes").length;
  const no = votes.filter((one) => one.vote === "no").length;
  bar.innerHTML = `
    <span class="live ${meta.owner ? "on" : ""}" title="${meta.owner ? "The owner's Mac is on: changes are live" : "The owner's Mac is away: you see the last values, and changes wait for it"}"></span>
    <span class="mode">${words[0]}</span>
    ${here.map(([, one]) => `<img class="face" src="${avatar(one.profile.animal)}" title="${esc(one.profile.name)}" style="border-color:${one.profile.colour}">`).join("")}
    ${meta.mode === "review" ? `<button id="comment" class="${commenting ? "lit" : ""}" title="Pin a comment">${ic("message-square")}<span class="word">Comment</span></button><button id="yes" class="${mine?.vote === "yes" ? "lit" : ""}" title="Agree">${ic("thumbs-up")}${yes}</button><button id="no" class="${mine?.vote === "no" ? "lit" : ""}" title="Disagree">${ic("thumbs-down")}${no}</button>` : ""}
    ${inApp ? "" : `<button id="app" title="Open this link in the Spaces app, where it stays under Shared">${ic("app-window")}<span class="word">Open in Spaces</span></button>`}
    <button id="me" class="me" title="You are ${esc(me.name)}: press to change"><img class="face" src="${avatar(me.animal)}" style="border-color:${me.colour}"><span>${esc(me.name)}</span></button>`;
  bar.querySelector("#me").onclick = rename;
  bar.querySelector("#app")?.addEventListener("click", () => openInApp(true));
  bar.querySelector("#comment")?.addEventListener("click", () => ((commenting = !commenting), document.body.classList.toggle("commenting", commenting), status()));
  bar.querySelector("#yes")?.addEventListener("click", () => vote("yes"));
  bar.querySelector("#no")?.addEventListener("click", () => vote("no"));
}

// ---- Open in Spaces: the app keeps the link under Shared and draws it in its own window (spaces://share?u=<link>).
// Once a visitor asked for it, this browser hands every later link of this relay to the app as it opens, and says so
// with a way back. Inside the app (its web view has window.ipc) the page tells the app what the link is instead.
const inApp = typeof window.ipc?.postMessage === "function";
const APP_KEY = "spaces-share-open-in-app";
function openInApp(asked) {
  if (asked) localStorage.setItem(APP_KEY, "1");
  location.href = `spaces://share?u=${encodeURIComponent(location.href)}`;
  toast(asked ? "Opening in Spaces. Links will open there from now on." : "Opened in Spaces.", { action: "Stay in the browser", run: () => (localStorage.removeItem(APP_KEY), toast("Links stay in the browser.")) });
}
function toldApp() {
  if (inApp) window.ipc.postMessage(JSON.stringify({ spacesShare: { name: share.title ?? share.name ?? share.space, space: share.space, mode: meta.mode ?? null } }));
  else if (localStorage.getItem(APP_KEY) === "1") openInApp(false);
}

/** The bar opens while the pointer is over it, or on a tap (touch has no hover) until a tap elsewhere. */
function bubble() {
  const bar = document.getElementById("bar");
  if (!bar || bar.dataset.bubble) return;
  bar.dataset.bubble = "1";
  const hover = matchMedia("(hover: hover)").matches;
  const set = (open) => bar.classList.toggle("open", open);
  if (hover) {
    let leave;
    bar.addEventListener("mouseenter", () => (clearTimeout(leave), set(true)));
    bar.addEventListener("mouseleave", () => (leave = setTimeout(() => set(false), 250)));
  }
  // A tap on the closed bubble opens it and does nothing else (not the rename behind your face).
  bar.addEventListener("click", (event) => {
    if (bar.classList.contains("open")) return;
    event.preventDefault();
    event.stopPropagation();
    set(true);
  }, true);
  document.addEventListener("pointerdown", (event) => { if (!hover && !bar.contains(event.target)) set(false); });
}

function vote(choice) {
  const mine = votes.find((one) => one.by === myId);
  const value = mine?.vote === choice ? null : choice;
  votes = [...votes.filter((one) => one.by !== myId), ...(value ? [{ by: myId, vote: value, who: me }] : [])];
  status();
  void send({ t: "write" }, { op: "vote", vote: value, by: me });
}

function rename() {
  const box = dialog(`
    <div class="pick">${ANIMALS.map((a) => `<button data-a="${a}" class="${a === me.animal ? "lit" : ""}"><img src="${avatar(a)}"></button>`).join("")}</div>
    <input id="name" maxlength="40" value="${esc(me.name)}">
    <div class="row"><button id="dice">${ic("dices")}Surprise me</button><span></span><button id="save" class="main">Done</button></div>`);
  let animal = me.animal;
  box.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => {
    box.querySelectorAll("[data-a]").forEach((o) => o.classList.remove("lit"));
    b.classList.add("lit");
    animal = b.dataset.a;
  }));
  box.querySelector("#dice").onclick = () => {
    const made = fresh();
    box.querySelector("#name").value = made.name;
    animal = made.animal;
    box.querySelectorAll("[data-a]").forEach((o) => o.classList.toggle("lit", o.dataset.a === animal));
  };
  box.querySelector("#save").onclick = async () => {
    me = { ...me, name: box.querySelector("#name").value.trim().slice(0, 40) || me.name, animal };
    localStorage.setItem("spaces-share-me", JSON.stringify(me));
    box.parentElement.remove();
    status();
    if (socket?.readyState === 1) socket.send(JSON.stringify({ t: "profile", profile: await encryptJson(keys.box, me) }));
  };
}

function dialog(html) {
  const veil = document.createElement("div");
  veil.className = "veil";
  veil.innerHTML = `<div class="dialog">${html}</div>`;
  veil.onclick = (event) => event.target === veil && veil.remove();
  ui.append(veil);
  return veil.firstElementChild;
}

let toastTimer = 0;
function toast(text, action) {
  let el = document.getElementById("toast");
  if (!el) ((el = document.createElement("div")), (el.id = "toast"), ui.append(el));
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button>${esc(action.action)}</button>` : ""}`;
  if (action) el.querySelector("button").onclick = action.run;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), action ? 15000 : 3500);
}

function gone(text) {
  closed = true;
  removePreview?.();
  socket?.close();
  document.getElementById("page")?.remove();
  document.querySelector("canvas")?.remove();
  document.body.classList.add("bare");
  for (const one of requests.values()) finish(one, null, one.draft.why);
  const controls = document.getElementById("drafts");
  ui.innerHTML = `<div class="gone"><img src="/people/sloth.png"><p>${esc(text)}</p></div>`;
  ui.append(controls);
}

// Cursors: where each visitor's pointer is, in points of the page, sent at most 20 times a second.
let lastCursor = 0;
let cursorTimer = 0;
document.addEventListener("pointermove", (event) => pointerAt(event.clientX, event.clientY));
// A framed web page's pointer comes as a message (frame.js): the frame fills the window from its top left.
addEventListener("message", (event) => {
  const m = event.data;
  if (m?.spacesFrame === "pointer" && event.source === document.getElementById("page")?.contentWindow) pointerAt(Number(m.x) || 0, Number(m.y) || 0);
});
function pointerAt(clientX, clientY) {
  if (!share || meta.mode === "collect" || meta.mode === "watch") return;
  const now = Date.now();
  const cursor = { x: clientX / innerWidth, y: clientY, w: innerWidth };
  clearTimeout(cursorTimer);
  if (now - lastCursor < 50) return void (cursorTimer = setTimeout(() => sendCursor(cursor), 60));
  sendCursor(cursor);
}
document.addEventListener("pointerleave", () => sendCursor(null));
async function sendCursor(cursor) {
  lastCursor = Date.now();
  if (socket?.readyState === 1) socket.send(JSON.stringify({ t: "presence", body: await encryptJson(keys.box, { cursor }) }));
}
// Each visitor's cursor is one element kept across updates, eased toward the last place it was sent every frame:
// updates come at most 20 times a second, so drawing them as they come looks shaky.
const drawn = new Map(); // id → { el, x, y } where it is drawn now, in points of the window
function cursors() {
  const layer = document.getElementById("cursors");
  if (!layer) return;
  const now = Date.now();
  const live = new Set();
  for (const [id, one] of people) {
    if (id === myId || !one.cursor || !one.profile || now - one.cursor.at >= 30_000) continue;
    live.add(id);
    let it = drawn.get(id);
    const key = `${one.profile.colour}|${one.profile.animal}|${one.profile.name}`;
    if (!it || it.key !== key) {
      it?.el.remove();
      const el = document.createElement("div");
      el.className = "cursor";
      el.style.setProperty("--c", one.profile.colour);
      el.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 1l13 7-6 1.5L6 16z" fill="${one.profile.colour}" stroke="white" stroke-width="1.5"/></svg><span><img src="${avatar(one.profile.animal)}">${esc(one.profile.name)}</span>`;
      layer.append(el);
      it = { el, key, x: one.cursor.x * innerWidth, y: one.cursor.y };
      drawn.set(id, it);
    }
  }
  for (const [id, it] of drawn) if (!live.has(id)) (it.el.remove(), drawn.delete(id));
  if (drawn.size && !easing) easing = requestAnimationFrame(ease);
}
let easing = 0;
let lastFrame = 0;
function ease(time) {
  const dt = Math.min(100, lastFrame ? time - lastFrame : 16);
  lastFrame = time;
  const k = 1 - Math.exp(-dt / 45); // most of the way in about a tenth of a second, whatever the display's rate
  let moving = false;
  for (const [id, it] of drawn) {
    const cursor = people.get(id)?.cursor;
    if (!cursor) continue;
    const tx = cursor.x * innerWidth, ty = cursor.y;
    it.x += (tx - it.x) * k;
    it.y += (ty - it.y) * k;
    if (Math.abs(tx - it.x) > 0.3 || Math.abs(ty - it.y) > 0.3) moving = true;
    else (it.x = tx, it.y = ty);
    it.el.style.transform = `translate3d(${it.x - 2}px, ${it.y - 2}px, 0)`;
  }
  easing = moving ? requestAnimationFrame(ease) : 0;
  if (!moving) lastFrame = 0;
}
setInterval(cursors, 5000);

// Comments: pinned where they were made (points of the page), with who made them.
document.addEventListener(
  "pointerdown",
  (event) => {
    if (!commenting || event.target.closest("#bar, .dialog, .pin, #toast, #drafts")) return;
    event.preventDefault();
    event.stopPropagation();
    const x = event.clientX / innerWidth;
    const y = event.clientY;
    const box = dialog(`<textarea id="words" rows="3" placeholder="What do you think?"></textarea><div class="row"><span></span><button id="cancel">Cancel</button><button id="post" class="main">Comment</button></div>`);
    box.querySelector("#words").focus();
    box.querySelector("#cancel").onclick = () => box.parentElement.remove();
    box.querySelector("#post").onclick = () => {
      const words = box.querySelector("#words").value.trim().slice(0, 2000);
      if (!words) return;
      const comment = { id: crypto.randomUUID(), x, y, words, who: me, by: myId, at: Date.now() };
      comments = [...comments, comment];
      pins();
      void send({ t: "write" }, { op: "comment", comment, by: me });
      box.parentElement.remove();
      commenting = false;
      document.body.classList.remove("commenting");
      status();
    };
  },
  true,
);
function pins() {
  const layer = document.getElementById("pins");
  if (!layer || !mounted) return;
  layer.innerHTML = (meta.mode === "review" ? comments.filter((one) => !one.resolved) : [])
    .map((one, i) => `<button class="pin" data-i="${i}" style="left:${one.x * innerWidth}px;top:${one.y}px;border-color:${one.who?.colour ?? "#888"}"><img src="${avatar(one.who?.animal)}"></button>`)
    .join("");
  const open = comments.filter((one) => !one.resolved);
  layer.querySelectorAll(".pin").forEach((pin) => (pin.onclick = () => {
    const one = open[Number(pin.dataset.i)];
    dialog(`<div class="said"><img src="${avatar(one.who?.animal)}"><b>${esc(one.who?.name ?? "Someone")}</b><span>${ago(one.at)}</span></div><p class="words">${esc(one.words)}</p>`);
  }));
}
addEventListener("resize", () => (pins(), cursors()));

const ago = (when) => {
  const minutes = Math.round((Date.now() - when) / 60_000);
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`;
};
const esc = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The opened snapshot: gzipped JSON from a Mac that knows this relay unpacks it (shares.mjs), plain JSON before. */
async function unpack(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  return JSON.parse(new TextDecoder().decode(bytes));
}

// ---- Start: the renderer and the snapshot side by side, then the pictures, then draw.
async function start() {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(room) || secret.length < 20) return gone("This link is not whole: ask for it again.");
  // What index.html started before this script arrived (the renderer, the snapshot, the room's state); fetched here
  // only when the page is older than this script. The renderer comes brotli-compressed as application/wasm, so the
  // browser compiles it while it downloads and keeps the compiled code for the next link.
  const early = window.spacesEarly ?? {};
  const icons = (early.icons ?? fetch(asset("icons.json"))).then((r) => r.json()).catch(() => []);
  const version = new URL(import.meta.url).pathname.split("/")[2];
  const rendererFile = early.renderer ?? fetch(`/w/${version}.wasm`);
  rendererFile.catch(() => {});
  const [sealed, metaNow] = await Promise.all([
    (early.snapshot ?? fetch(`/r/${room}`)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))),
    (early.meta ?? fetch(`/r/${room}/meta`)).then((r) => r.json()).catch(() => ({})),
  ]).catch((status) => [null, { failed: status }]);
  if (!sealed) return gone(metaNow?.failed === 410 ? "This link was taken back by its owner." : metaNow?.failed === 423 ? "This link is paused by its owner." : "This link could not be opened.");
  meta = { ...meta, ...metaNow };
  try {
    keys = await keysOf(secret);
    share = await unpack(await decryptBytes(keys.box, sealed));
  } catch {
    return gone("This link's key does not open it: ask for the link again.");
  }
  at("share");
  document.title = share.title ?? share.name ?? share.space;
  // Subscribe now: the snapshot may be days old. While the renderer starts, updates change only the values
  // the first frame will see; never call a wasm export before init has completed.
  for (const [topic, value] of Object.entries(share.topics ?? {})) if (topic.startsWith("data/")) base.set(topic, value);
  try {
    local.push(...(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") ?? []).filter((one) => typeof one?.key === "string"));
  } catch {}
  connect();
  // A space that brings a web page draws itself. Cancel the speculative download and use only its own files.
  framed = Array.isArray(share.web) && share.web.includes("index.html");
  if (framed) {
    for (const file of [rendererFile, early.preview, early.fonts]) void file?.then(r => r.body?.cancel()).catch(() => {});
    const web = {};
    await Promise.all(share.web.map((rel) => {
      const n = share.binary?.[`/web/${rel}`];
      return n === undefined ? null : fetch(`/r/${room}/file/${n}`).then((r) => r.arrayBuffer()).then((b) => decryptBytes(keys.box, b)).then((b) => (web[rel] = new Uint8Array(b))).catch(() => {});
    }));
    if (closed) return;
    mounted = true;
    status();
    pins();
    toldApp();
    showPage(share.space, web, {
      call, get: deliver,
      follow: (key, onValue) => onValue ? followers.set(key, [onValue]) : followers.delete(key),
    });
    at("drawn");
    return;
  }
  const renderer = init({ module_or_path: rendererFile }).then(() => {
    at("renderer");
    // Don't flash a late preview during a fast, cached start. If already visible, keep it until the canvas draws.
    if (times.preview === undefined) removePreview?.();
  });
  // Give the cached renderer a head start. Sample the current values (including this visitor's local changes
  // and any updates in the welcome) when the small interpreter is ready, not when the share was created.
  setTimeout(() => {
    if (closed || times.renderer !== undefined) return;
    removePreview = preview(() => {
      const topics = { ...share.topics };
      for (const key of dataKeys()) topics[`data/${key}`] = shown(key);
      return { space: share.space, page: share.page, id: share.id, files: share.files, topics };
    }, early.preview ?? fetch(`/w/${version}preview.wasm`), () => at("preview"));
  }, 300);
  // Fetch and decrypt while the renderer streams. Only installing the bytes into its memory needs it.
  const install = async (path, bytes) => {
    await renderer;
    if (!closed) put_file(path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  };
  await Promise.all([
    renderer,
    ...Object.entries(share.binary ?? {}).filter(([path]) => !path.startsWith("/web/")).map(async ([path, n]) => {
      const bytes = await fetch(`/r/${room}/file/${n}`).then(r => r.arrayBuffer()).then(b => decryptBytes(keys.box, b)).catch(() => null);
      if (bytes) await install(path, bytes);
    }),
    (early.fonts ?? fetch(`/w/${version}.fonts`)).then(async (response) => {
      const pack = new DataView(await response.arrayBuffer());
      let offset = 0;
      for (const weight of ["Regular", "Medium", "SemiBold"]) {
        const length = pack.getUint32(offset, true);
        await install(`/fonts/Inter-${weight}.ttf`, new Uint8Array(pack.buffer, offset + 4, length));
        offset += 4 + length;
      }
    }),
    icons.then((have) => {
      const set = new Set(have);
      return Promise.all((share.icons ?? []).filter(name => set.has(name)).map(async name => {
        const path = `icons/${name}.svg`;
        await install(`/app/${path}`, await (await fetch(asset(path))).arrayBuffer());
      }));
    }),
  ]);
  if (closed) return;
  at("files");
  mounted = true;
  for (const [topic, value] of Object.entries(share.topics ?? {})) if (!topic.startsWith("data/")) push(topic, JSON.stringify(value));
  for (const key of dataKeys()) redraw(key);
  for (const [path, text] of Object.entries(share.files)) put_file(`/app/${path}`, new TextEncoder().encode(text));
  share.files = {};
  status();
  pins();
  toldApp();
  run(JSON.stringify({ space: share.space, within: share.within, name: share.name, page: share.page, id: share.id, title: share.title, previewed: times.preview !== undefined }));
}

restoreDrafts();
void start().catch(() => { if (!closed) gone("This link could not be opened."); });
