// The app's link to the brain: the process that holds the conversations, the app's data and the agent.
//
// Everything goes through one host function, `call(method, params)`. The wrappers below are the whole vocabulary;
// add one here when the brain learns a new method.

import { call } from "brain";
import { randomUUID } from "crypto";
import * as host from "host";
import { phone, photos } from "host";

import { away, emit, on, openFile, windowHere } from "./bus.js";
import { applyPatch } from "./turns.js";
import { ChatActions, connectionLost } from "./chat-actions.js";

// Returned drafts survive navigation and a publish, including files. A visible field takes each return once.
function actionEvent(name, value) {
  if (name === "unsent") {
    // Hidden chat and notch views can follow the same conversation. One must not consume the other's draft.
    const key = `unsent:${value.chat}:${value.place ?? "chat"}`;
    const kept = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    window.sessionStorage.setItem(key, JSON.stringify([...kept, value]));
  }
  emit(name, value);
}
const actions = new ChatActions(call, () => emit("chat-actions"), actionEvent, () => windowHere,
  () => typeof host.linked === "function" ? host.linked() : true);

/** Host-only page citations, never a browsing log. @param {string} url */
export const webReferences = (url) => call("web.references", { url });

/**
 * The current value of a topic, as `{ value, rev, epoch }`. Resolves at once when the revision or brain epoch differs, and
 * with its next change otherwise, so calling it in a loop follows the topic.
 *
 * Topics: `chats` (every conversation, newest first: `{ id, title, createdAt, updatedAt, busy, space? }`, with
 * `space` on a conversation of a space), `chat/<id>` (one conversation), `spaces` (ids of the published
 * spaces), `settings` (the model in force and the ones to choose from), `app` (the commit the window runs),
 * `assistants` (the conversation each space uses, for the spaces that have one), `questions` (what the agent asked and waits for),
 * `window` (`{ width, height, fullscreen }`, after every resize: follow it when the layout depends on the size),
 * `updates` (for each space with an updater: `{ name, cadence, paused, secrets, running, ranAt, okAt, error, changedAt,
 * seenAt, next }`), `providers` (the services models run on: `{ id, name, connected, how, models, canSignIn,
 * canAddKey, canSignOut, canAddAccount, account }`, where `account` is `{ name, folder }` for one more login to a provider),
 * `login` (the sign-in under way, or null), `secrets` (the names of the stored secrets,
 * never their values), `space-settings` (the spaces with a `settings.js`),
 * `data/<key>` (one data value).
 *
 * @param {string} topic @param {number} [rev] @param {string} [epoch]
 * @returns {Promise<{ value: any, rev: number, epoch?: string }>}
 */
export const watch = (topic, rev = 0, epoch) => call("watch", { topic, rev, ...(epoch === undefined ? {} : { epoch }) });

/** How long a view waits before it follows a topic again after the connection to the brain went, in milliseconds. */
const RETRY = 1000;

/** First reads the loading indicator is waiting on. No pending promise or topic value is shared between views. */
const firstReads = new Map();

/** The topics followed since `noting` began, while a view is being made. @type {Set<string> | null} */
let noted = null;

/**
 * Starts noting which topics are followed, and gives the way to end it, which answers them: for the window to know
 * what a view it just made follows. A view's `init` runs after `cx.new` has returned, in the same turn's queue, so
 * the window notes from before it makes the view until its next turn (`step` in main.js). What another view starts
 * to follow in that moment is noted too, which only makes the wait a little more careful.
 * @returns {() => string[]}
 */
export function noting() {
  const outer = noted;
  const mine = (noted = new Set());
  return () => {
    if (noted === mine) noted = outer;
    if (outer !== null) for (const topic of mine) outer.add(topic);
    return [...mine];
  };
}

/** Whether the first reads of a newly made view have arrived. @param {string[]} topics */
export const answered = (topics) => topics.every((topic) => !firstReads.has(topic));

/** What `onValue` answers when nothing the view draws changed, so `follow` does not draw it again. */
export const SAME = Symbol("same");

/**
 * Follows a topic for as long as the view lives. Calls `onValue(value, cx)` with the current value and again after
 * every change, then re-renders the view, unless `onValue` answers `SAME`. Call it from `init`.
 *
 * @param {import("gpui-kit").Context} cx
 * @param {string} topic
 * @param {(value: any, cx: import("gpui-kit").Context) => unknown} onValue
 */
export function follow(cx, topic, onValue) {
  // Cancelling the task does not abandon a watch already waiting on the brain: its answer would still reach `onValue`,
  // and the loop would go on following. A view that switches what it follows (a conversation) got the old one's
  // changes over the new one's, so the loop stops itself after every wait.
  let stopped = false;
  const first = Symbol();
  if (noted !== null) {
    noted.add(topic);
    firstReads.set(topic, first);
  }
  const ready = () => { if (firstReads.get(topic) === first) firstReads.delete(topic); };
  let raw;
  // Sending must not replay the window's unrelated settings, navigation or space-data callbacks.
  const projected = topic === "chats" || topic === "assistants" || topic === "questions";
  const listening = projected ? on(cx, "chat-actions", (_value, cx) => {
    if (!stopped && raw !== undefined) onValue(actions.topic(topic, raw), cx);
  }) : undefined;
  const task = cx.spawn(async (cx) => {
    let rev = 0;
    let epoch;
    while (!stopped) {
      let next;
      try {
        // Each host call belongs to this view: if Back releases it, no other view waits for its promise.
        next = await watch(topic, rev, epoch);
      } catch {
        // The connection to the brain went (a phone that slept, or changed networks) and the wait with it. Once it
        // is back, the topic is read afresh: what changed meanwhile arrives, and the view does not stay as it was.
        if (stopped) return;
        await cx.sleep(RETRY);
        rev = 0;
        continue;
      }
      if (stopped) return;
      ready();
      rev = next.rev;
      epoch = next.epoch;
      raw = next.value;
      if (onValue(projected ? actions.topic(topic, raw) : raw, cx) !== SAME) cx.notify();
    }
  });
  return {
    /** Stops following: nothing more reaches `onValue`. */
    cancel() {
      if (stopped) return;
      stopped = true;
      task.cancel();
      listening?.cancel();
      ready();
    },
  };
}

/** Opt in per existing object. Keep the snapshot at gesture start: using a
 * later revision for an older draft would hide a conflict. See guide/data.md. */
export const multiplayer = {
  configure: (key, options) => call("multiplayer.configure", { ...options, key }),
  read: (key) => call("multiplayer.read", { key }),
  id: () => randomUUID(),
  // Use the device map from lib/players.js when names are available.
  author({ by, via }, devices) {
    const name = devices?.get(via ?? by)?.name ?? via ?? by;
    if (by.startsWith("agent:")) return via ? `${name}’s agent` : "Agent";
    if (by.includes(":visitor:")) return "Link visitor";
    if (by.startsWith("addition:")) return `Addition: ${by.slice(9)}`;
    return name;
  },
  open(cx, key, receive) {
    const view = randomUUID();
    let stopped = false, snapshot = null, cursor = null;
    const session = (from) => ({ key, token: from.token, generation: from.generation });
    const moves = (from, id) => ({ ...session(from), id, base: from.rev });
    const send = (from, state) => call("multiplayer.presence", { ...session(from), rev: from.rev, view, state });
    const updates = cx.spawn(async (cx) => {
      let rev = 0, epoch;
      while (!stopped) {
        try {
          const next = await watch("multiplayer/" + key, rev, epoch);
          if (stopped) return;
          const update = await call("multiplayer.read", { key, known: snapshot?.version ?? null });
          if (stopped) return;
          const fresh = update.version === snapshot?.version ? { ...snapshot, ...update } : update;
          if (!fresh.writable || fresh.rev !== cursor?.rev || fresh.token !== snapshot?.token) cursor = null;
          snapshot = fresh;
          rev = next.rev;
          epoch = next.epoch;
        } catch (error) {
          if (stopped) return;
          snapshot = cursor = null;
          receive(null, cx, String(error));
          cx.notify();
          rev = 0;
          await cx.sleep(RETRY);
          continue;
        }
        receive(snapshot, cx, null);
        cx.notify();
      }
    });
    const heartbeat = cx.spawn(async (cx) => {
      while (!stopped) {
        await cx.sleep(5000);
        if (!stopped && snapshot?.writable && cursor) await send(snapshot, cursor.state).catch(() => {});
      }
    });
    return {
      view,
      edit: (from, id, changes) => call("multiplayer.edit", { ...moves(from, id), changes }),
      undo: (from, id, undo) => call("multiplayer.edit", { ...moves(from, id), undo }),
      agentGestures: (from) => call("multiplayer.agentGestures", session(from)),
      undoAgent: (from, id, { by, id: target, rev }) => call("multiplayer.edit", { ...moves(from, id), undo: { by, id: target, rev } }),
      say: (from, id, text) => call("multiplayer.message", { ...session(from), base: from.seq, id, text }),
      ask: (from, id, text) => call("multiplayer.message", { ...session(from), base: from.seq, id, text, ask: true, model: from.model }),
      presence(from, state) {
        cursor = state === null || from.rev !== snapshot?.rev ? null : { rev: from.rev, state };
        return send(from, state);
      },
      cancel() {
        stopped = true;
        updates.cancel();
        heartbeat.cancel();
        if (snapshot?.writable) void send(snapshot, null).catch(() => {});
        snapshot = cursor = null;
      },
    };
  },
};

// JSON leaves out a field that is undefined, and with it what was expected of it: that it is not set.
const expected = (request) => ({ ...request, expect: JSON.parse(JSON.stringify(request.expect ?? [], (_, value) => (value === undefined ? null : value))) });

/** The app's data: JSON values under keys such as `groceries/items`, kept in the brain's durable store. */
export const data = {
  /** Host only. See guide/data.md for opt-in, search and reviewed restore. */
  recovery: (request) => call("data.recovery", request),
  /** @param {string} key @returns {Promise<any>} The value, or null when it was never written. */
  get: (key) => call("data.get", { key }),
  /** Replaces the whole value. Every view following the key gets it. @param {string} key @param {any} value */
  set: (key, value) => call("data.set", { key, value }),
  /**
   * Adds records to the end of the list the key holds, starting the list when it holds nothing: `data.add(key,
   * record)`, or several at once with `data.add(key, ...records)`. Records added at the same time elsewhere, by the
   * agent for one, are kept. @param {string} key @param {...any} records
   * @returns {Promise<number>} The list's length.
   */
  add: (key, ...records) => call("data.add", { key, records }),
  /** Insert a single record unless its id already exists. @param {string} key @param {{ id: string }} record */
  insert: (key, record) => call("data.insert", { key, record }),
  /**
   * Changes records of the list the key holds, found by their `id`, in one commit: `data.edit(key, { id, set: { done:
   * true } })`, `{ id, remove: true }`, or a list of them. A field set to null is taken off. Use it, never a `get` then
   * a `set`, to tick, rename or remove records: two writes close together (two taps on a phone) then both stay.
   * @param {string} key @param {{ id: string, set?: Record<string, any>, remove?: boolean } | { id: string, set?: Record<string, any>, remove?: boolean }[]} edits
   * @returns {Promise<number>} How many records changed.
   */
  edit: (key, edits) => call("data.edit", { key, edits }),
  /**
   * Several writes as one, made only if what you read is still so: all of them, or none. `expect` names a whole value
   * (`{ key, value }`) or a record that must be there with these fields (`{ key, id, fields? }`; null means the field is
   * not set). A write is `{ key }` with one of `set`, `add` (records), `edit` (as in `edit`) or `insert` (a record whose
   * id must not be there). When something changed meanwhile nothing is written, and `conflicts` says what is there now.
   * @param {{ expect?: ({ key: string, value: any } | { key: string, id: string, fields?: Record<string, any> })[], writes: { key: string, set?: any, add?: any[], edit?: any, insert?: { id: string } }[] }} request
   * @returns {Promise<{ ok: true, changed: string[] } | { ok: false, conflicts: { key: string, id?: string, now: any }[] }>}
   */
  commit: (request) => call("data.commit", expected(request)),
  /**
   * Every key that holds a value, with the bytes of its value as JSON and who changed it last, sorted by key. It reads
   * every value it lists. @param {string} [prefix] only the keys that start with it, such as "analytics/"
   * @returns {Promise<{ key: string, size: number, by: string | null, at: number | null }[]>}
   */
  keys: (prefix) => call("data.keys", prefix ? { prefix } : {}),
  /** Takes a key away: it holds null, is no longer listed, and every view following it gets null. @param {string} key */
  delete: (key) => call("data.delete", { key }),
  /**
   * Follows one value: `onValue(value, cx)` now and after every change, whoever made it.
   * @param {import("gpui-kit").Context} cx @param {string} key
   * @param {(value: any, cx: import("gpui-kit").Context) => void} onValue
   */
  follow: (cx, key, onValue) => follow(cx, `data/${key}`, onValue),
};

/**
 * What one window is looking at: the period picked, a filter, the sort, a tab. The same calls as `data`, but kept in
 * this window alone (its own storage on this Mac or phone), so another person or device on the same brain picking 7d
 * does not move this window off 24h. Choose per key: what the space is about (items, messages, tasks, options that
 * apply to everyone) is `data`; how this window shows it is `local`.
 *
 * A key read here for the first time starts from the shared value under the same key, when there is one, so a space
 * moved from `data` to `local` opens as it was left.
 */
/**
 * What a view is doing now that a publish must not undo: the notch pulled tall, a step opened, the tab picked, a row
 * expanded. A publish loads a new copy of the whole app, whose views start from `init`; a value read with `kept`
 * comes back as the old copy left it. It lasts until the app quits (sessionStorage), in this window only: what
 * should outlive a restart is `local`, what everyone shares is `data`.
 *
 *   this.ui = kept(`notch:${space}`, { open: false, size: null });   // in init: the object, with what was kept
 *   this.ui.open = true; kept.save(`notch:${space}`, this.ui);        // after a change
 *
 * Fields the kept value lacks take the defaults, so a field added later just starts at its default.
 * @template T @param {string} key @param {T} defaults @returns {T}
 */
export function kept(key, defaults) {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(`kept:${key}`) ?? "null");
    if (value !== null && typeof value === "object" && !Array.isArray(value) && defaults !== null && typeof defaults === "object")
      return /** @type {T} */ ({ ...defaults, ...value });
    return value ?? defaults;
  } catch {
    return defaults;
  }
}
/** Keeps `value` under `key` for the next copy of the app (`kept`). @param {string} key @param {unknown} value */
kept.save = (key, value) => {
  if (value === undefined || value === null) window.sessionStorage.removeItem(`kept:${key}`);
  else window.sessionStorage.setItem(`kept:${key}`, JSON.stringify(value));
};

export const local = {
  /** @param {string} key @returns {any} The value, or null. */
  get: (key) => readLocal(key),
  /** Keeps the value in this window and tells this window's followers. @param {string} key @param {any} value */
  set: (key, value) => {
    window.localStorage.setItem(`local:${key}`, JSON.stringify(value ?? null));
    emit(`local:${key}`, value ?? null);
  },
  /**
   * `onValue(value, cx)` now, and after every `local.set` of the key in this window.
   * @param {import("gpui-kit").Context} cx @param {string} key
   * @param {(value: any, cx: import("gpui-kit").Context) => void} onValue
   */
  follow: (cx, key, onValue) => {
    const missing = () => window.localStorage.getItem(`local:${key}`) === null;
    onValue(readLocal(key), cx);
    const listening = on(cx, `local:${key}`, (value, cx) => onValue(value ?? null, cx));
    if (!missing()) return listening;
    let stopped = false;
    const migration = cx.spawn(async (cx) => {
      while (!stopped && missing()) {
        let shared;
        try {
          shared = await data.get(key);
        } catch (error) {
          if (stopped || !connectionLost(error)) return;
          await cx.sleep(RETRY);
          continue;
        }
        if (!stopped && missing() && shared !== null) local.set(key, shared);
        return;
      }
    });
    return { cancel() { stopped = true; migration.cancel(); listening.cancel(); } };
  },
};

/** @param {string} key */
function readLocal(key) {
  try {
    return JSON.parse(window.localStorage.getItem(`local:${key}`) ?? "null");
  } catch {
    return null;
  }
}

/**
 * A file the person handed over, kept by the app. `src` is its name in the app: show a picture with
 * `image(file.src)` from "gpui-kit", and keep `src` in the data to show it again later.
 * @typedef {{ src: string, name: string, path: string, image: boolean, tile?: string, size: number, folder?: true }} Upload
 * A folder, or a file over 100 MB, of this computer is attached where it is: `path` is the person's own, nothing is copied.
 */

/** @param {Upload[] | undefined} files */
const srcs = (files) => (files ?? []).map((file) => file.src);

/** Whether a sign-in was started from this window, and the page of it already opened here (`providers.openPage`). */
let signingHere = false;
let pageOpened = "";

/** Where a phone's attachment can come from, each the system's own picker (`host.photos`): as (id, words, SF Symbol). */
export const SOURCES = [
  { id: "library", title: "Photo library", symbol: "photo.on.rectangle" },
  { id: "camera", title: "Camera", symbol: "camera" },
  { id: "files", title: "Files", symbol: "folder" },
];

/**
 * On a phone, where `files.pick` takes its files from: the system's menu of `SOURCES` at the finger, so a space's
 * "add a file" reaches a PDF in Files as well as a photo. A phone app without that menu (before iOS 17.4, or an older
 * build) gets the photo library, as before. Null when the person closed the menu.
 * @returns {Promise<"library" | "camera" | "files" | null>}
 */
async function phoneSource() {
  if (typeof host.menu !== "function") return "library";
  /** @type {{ x: number, y: number }} */
  let at = { x: 0, y: 0 };
  try {
    at = window.mouse_position();
  } catch {}
  try {
    const chosen = await host.menu({ x: at.x - 18, y: at.y - 18, width: 36, height: 36 }, SOURCES);
    return chosen === "library" || chosen === "camera" || chosen === "files" ? chosen : null;
  } catch {
    return "library";
  }
}

/** How much base64 goes in one message of a large file: whole groups of four. */
const PIECE = 1024 * 1024;

/** Files from the person. Never ask them to type a path: open the dialog, or take what they drop on the window. */
export const files = {
  /**
   * Opens the system's dialog for choosing files and resolves with what the person chose, already kept by the
   * app; with an empty list when they closed it. The dialog is the one of the device the person is at: on a window
   * of another computer its own, the files chosen sent to the brain; on a phone the system's menu at the finger, of
   * its photo library, its camera and Files (`files.photos`), so a space's "add a file" takes a PDF there too.
   * @param {{ multiple?: boolean, prompt?: string }} [options] `prompt` is the word on the dialog's button.
   * @returns {Promise<Upload[]>}
   */
  pick: async (options) => {
    if (phone() !== null) {
      const source = await phoneSource();
      return source === null ? [] : files.photos(source);
    }
    if (!away() || typeof host.pick !== "function") return call("files.pick", options ?? {});
    const sent = await host.pick(options ?? {});
    return sent.length === 0 ? [] : call("files.receive", { files: sent });
  },
  /**
   * On a phone: pictures from its photo library (several at once), one taken with its camera, or files from Files,
   * in the phone's own pickers, sent to the Mac and kept there as `pick` keeps a file; an empty list when the person
   * closed the picker. `pick` on a phone is the library; this is for the camera or Files, or a choice of them
   * (`photoMenu` in `ui.js`).
   * @param {"library" | "camera" | "files"} source
   * @returns {Promise<Upload[]>}
   */
  photos: async (source) => {
    const upload = await files.photoUpload(source);
    return upload ? upload() : [];
  },
  /** Pick once; the field can keep this upload until acknowledged, including camera bytes not saved in Photos. A large
   * one goes in pieces, so what the person does meanwhile does not wait behind a video; once `wanted` says no, the
   * rest stays here. Called again it goes on from what the computer has.
   * @param {"library" | "camera" | "files"} source @returns {Promise<null | ((wanted?: () => boolean) => Promise<Upload[]>)>}
   */
  photoUpload: async (source) => {
    const sent = await photos(source);
    if (!sent.length) return null;
    const op = randomUUID();
    if (sent.reduce((sum, file) => sum + file.data.length, 0) <= PIECE) return () => call("files.receive", { files: sent, op });
    return async (wanted = () => true) => {
      for (const [file, { data }] of sent.entries()) {
        let at = await call("files.piece", { op, file, at: 0, data: "" });
        while (at < data.length) {
          if (!wanted()) return [];
          at = await call("files.piece", { op, file, at, data: data.slice(at, at + PIECE) });
        }
      }
      return wanted() ? call("files.receive", { files: sent.map(({ name, data }) => ({ name, length: data.length })), op }) : [];
    };
  },
  /** Opens a kept file (`uploads/<file>`) in its app on the device the person is at: a picture in Preview. @param {string} src */
  show: (src) => (away() ? openFile(src) : call("files.show", { src })),
};

/**
 * The conversations this copy of the app wrote to. Every window of the brain (this Mac's, another Mac's, a phone's)
 * hears the agent's `show`, but only the one the person talks to the agent from should follow it: the others are
 * someone's own work. Kept in sessionStorage so a publish, which loads the app anew, does not forget them.
 * @returns {Set<number>}
 */
export function writtenHere() {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem("written-here") ?? "[]");
    return new Set(Array.isArray(kept) ? kept : []);
  } catch {
    return new Set();
  }
}

/** Notes the conversation a send went to as this copy's. @param {Promise<number>} sent */
function sentHere(sent) {
  return sent.then((id) => {
    if (typeof id === "number") {
      const ids = [...writtenHere().add(id)].slice(-200);
      window.sessionStorage.setItem("written-here", JSON.stringify(ids));
    }
    return id;
  });
}

export const drafts = {
  read: () => call("drafts.read", {}),
  save: change => call("drafts.save", change),
  allow: (device, on) => call("drafts.allow", { device, on }),
};

/**
 * The conversations with the agent. Each is the topic `chat/<id>`: `{ busy, turns, context, question }`. A turn is
 * `{ id, text, files, at, endedAt, steps, answer, error, live, usage, model, stopReason }`, where `usage` is what its
 * replies took, added up (`{ input, output, cacheRead, cacheWrite, reasoning, cost, replies }`, `cost` in US dollars),
 * and `model` the last reply's as `provider/id`. `context` is how full the model's context was after the last reply:
 * `{ used, window, model }` in tokens, `window` null when the model is not known.
 */
export const chats = {
  /** @param {number} chat @param {string} answer @param {string} quote @returns {Promise<number>} */
  side: (chat, answer, quote) => call("chat.side", { chat, answer, quote }),
  /** Borrow a turn for a personal transcript, never automatic conversation context. See guide/connections.md. */
  borrow: (request) => call("chat.borrow", request),
  /**
   * Sends a message to a conversation, or starts a new one when `chat` is undefined. While the agent is working the
   * message steers the work instead of waiting for it.
   * @param {number | undefined} chat @param {string} text
   * @param {{ files?: Upload[], model?: string, thinkingLevel?: string, space?: string, shown?: string, held?: boolean, op?: string, returnTo?: string, whenBusy?: "steer" | "followUp" | "reject", whenIdle?: "reject", onAbort?: "keep" }} [more] Files to attach, from `files.pick` or a
   * drop; for a new conversation, the model and level of thinking picked for it. `whenBusy` is how it meets work under
   * way: `steer` (the default) is read by that work, `followUp` waits for it to end and starts the next run as a turn of
   * its own, `reject` refuses it; `whenIdle: "reject"` refuses it while nothing works; `onAbort: "keep"` keeps it queued
   * when Stop is pressed.
   * @returns {Promise<number> & { chat: number, op: string }} The confirmed id; `chat` is available immediately (local until confirmed).
   */
  send: (chat, text, more) => {
    const sent = actions.send(chat, text, more);
    void sentHere(sent).catch(() => {});
    return sent;
  },
  /**
   * Stops the work. Messages sent to steer it that the agent had not read yet come back: the prompt field showing
   * that conversation (`Composer`, the notch) hears `unsent` and puts their words and files back in itself.
   * @param {number} chat @param {string} [place] @param {string} [run] Run observed at the press.
   */
  stop: (chat, place, run) => actions.stop(chat, place, run),
  /** The window (or standalone tray) owns this listener for its lifetime. @param {import("gpui-kit").Context} cx */
  followLink: (cx) => on(cx, "link", (value) => { if (typeof value?.up === "boolean") actions.link(value.up); }),
  /** Is this the same chat, before and after creation? */
  same: (one, other) => actions.resolve(one) === actions.resolve(other),
  /** Returned drafts, taken once by the field they were sent from. */
  takeBack: (chat, place) => {
    const key = `unsent:${chat}:${place}`;
    const returns = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    window.sessionStorage.removeItem(key);
    return { text: returns.map((one) => one.text).join("\n\n"), files: returns.flatMap((one) => one.files) };
  },
  /**
   * Picks a model or a level of thinking in a conversation: it runs on it from its next step, also while it works.
   * Only that conversation: the default for new ones is `settings.set`. Its `model` and `thinking` in the topic
   * `chats` follow.
   * @param {number} chat @param {{ model?: string, thinkingLevel?: string }} change
   */
  configure: (chat, change) => actions.ready(chat).then((id) => call("chat.configure", { chat: id, ...change })),
  /**
   * Follows a conversation for as long as the view lives, as `follow` does its topic, but is sent only what changed
   * (`chat.watch`): a long conversation is hundreds of kilobytes, and the agent changes its newest step several times
   * a second. Calls `onView(view, changed, cx)` with `{ busy, turns, context, question }` and the indexes of the
   * turns that changed, all of them the first time; turns that did not change are the objects they were. Then
   * re-renders the view. `cancel()` stops it.
   * @param {import("gpui-kit").Context} cx @param {number} chat
   * @param {(view: { parent?: number, quote?: string, busy: boolean, stopping?: boolean, turns: any[], context: any, question: any }, changed: number[], cx: import("gpui-kit").Context) => void} onView
   */
  follow: (cx, chat, onView) => {
    actions.retain(chat);
    let stopped = false;
    let task;
    let watching;
    let previous = [];
    const deliver = (cx) => {
      if (stopped) return;
      const view = actions.view(chat);
      const changed = view.turns.flatMap((turn, i) => turn !== previous[i] ? [i] : []);
      previous = view.turns;
      onView(view, changed, cx);
      cx.notify();
    };
    const start = (cx) => {
      const id = actions.resolve(chat);
      if (id < 0 || watching === id || stopped) return;
      watching = id;
      task = cx.spawn(async (cx) => {
        let turns = [];
        let rev = 0;
        let epoch;
        while (!stopped) {
          let patch;
          try {
            patch = await call("chat.watch", { chat: id, rev, ...(epoch === undefined ? {} : { epoch }) });
          } catch {
            if (stopped) return;
            await cx.sleep(RETRY);
            continue;
          }
          if (stopped) return;
          const applied = applyPatch(turns, patch);
          if (applied === undefined) {
            // A patch that does not fit asks for the whole conversation again, through the same retries as any
            // other answer, so one bad answer never ends the following for good. A whole one that still does not
            // fit waits before it asks again.
            const whole = rev === 0;
            turns = [];
            rev = 0;
            epoch = undefined;
            if (whole) await cx.sleep(RETRY);
            continue;
          }
          turns = applied.turns;
          rev = patch.rev;
          epoch = patch.epoch;
          actions.receive(id, { ...patch.fields, turns }, { rev, epoch });
          deliver(cx);
        }
      });
    };
    const listening = on(cx, "chat-actions", (_value, cx) => { start(cx); deliver(cx); });
    // The caller may be attaching during render (the notch). Delivery waits until that render ends.
    cx.timer.after(0, (cx) => { start(cx); deliver(cx); });
    return {
      cancel() {
        if (stopped) return;
        stopped = true;
        actions.release(chat);
        task?.cancel();
        listening.cancel();
      },
    };
  },

  /**
   * Chooses the conversation a space uses: the notch of the space shows it, and `agent.here` writes to it.
   * With null, the space's next message starts a new conversation.
   * @param {string} space @param {number | null} chat
   */
  use: (space, chat) => chat === null ? call("chat.use", { space }) : actions.ready(chat).then((id) => call("chat.use", { space, chat: id })),
  /** @param {number} chat @param {string} title */
  rename: (chat, title) => actions.ready(chat).then((id) => call("chat.rename", { chat: id, title })),
  /** Takes a conversation off the list. @param {number} chat */
  remove: (chat) => actions.ready(chat).then(async (id) => {
    await call("chat.remove", { chat: id });
    emit("chat-removed", id);
  }),
  /**
   * Answers the question a conversation is waiting on. The topic `questions` lists the ones waiting.
   * @param {number} chat @param {string} question The question's id. @param {string} text
   */
  answer: (chat, question, text) => actions.answer(chat, question, text),
  /**
   * A page of a conversation's raw history, as pi keeps it: every entry with its `kind`, its `data` and the messages
   * the model was given or gave (`model`), with their usage, stop reasons and times. Pass the page's `next` as
   * `cursor` for the following one; it is null after the last.
   * @param {number} chat @param {{ order?: "ascending" | "descending", limit?: number, cursor?: unknown }} [options]
   * @returns {Promise<{ items: any[], next: unknown }>}
   */
  entries: (chat, options) => call("chat.entries", { chat, ...(options ?? {}) }),
  /**
   * A tool call whole: what it was called with and all it returned. A step of a turn carries the start of each.
   * @param {number} chat @param {string} id The call's id: the step's id without "call:".
   * @returns {Promise<{ input: string, output: string } | null>}
   */
  output: (chat, id) => call("chat.output", { chat, call: id }),
};

/**
 * What the brain can do as it runs now: every method a client can call (`{ name, about }`, `about` null when it says
 * nothing; `lib/brain.js` says what the brain's own do) and every topic there is. What the app adds to the brain
 * (`brain/` of the app) is among them.
 * @returns {Promise<{ methods: { name: string, about: string | null }[], topics: string[] }>}
 */
export const describe = () => call("brain.describe", {});

/**
 * The spaces that keep themselves up to date: a space with an `update.js` beside its `main.js`, which the brain
 * runs at the cadence the file names. The notch of the open space shows when it was last updated and has
 * the button that updates it now, so a space draws neither.
 */
export const updates = {
  /**
   * Follows how every updater is doing: `onValue(bySpace, cx)` now and after every change.
   * @param {import("gpui-kit").Context} cx
   * @param {(bySpace: Record<string, Updating>, cx: import("gpui-kit").Context) => void} onValue
   */
  follow: (cx, onValue) => follow(cx, "updates", (value, cx) => onValue(value ?? {}, cx)),
  /**
   * Runs a space's updater now, and answers how it went: what it printed, the keys it wrote and changed, its time.
   * @param {string} space
   * @returns {Promise<{ ok: boolean, error: string | null, log: string, wrote: string[], changed: string[], ms: number }>}
   */
  run: (space) => call("updates.run", { space }),
  /** The person is looking at the space: what the updater changed is no longer news. @param {string} space */
  seen: (space) => call("updates.seen", { space }),
  /** Stops a space's updater from running by itself, or lets it again. @param {string} space @param {boolean} paused */
  pause: (space, paused) => call("updates.pause", { space, paused }),
};

/**
 * The services models run on. They are pi's own sign-ins, so pi in the terminal shares them. Follow the topics
 * `providers` and `login`.
 */
export const providers = {
  /**
   * Starts signing in: `type` "oauth" with the person's account, "api_key" with a key. A page it needs opens in
   * the browser. Each step is the `login` topic's value; answer what it asks with `answer`.
   * @param {string} provider @param {"oauth" | "api_key"} type
   */
  signIn: (provider, type) => ((signingHere = true), call("providers.login", { provider, type, open: true })),
  /**
   * On a window of another device (`away`), opens the page a sign-in started here sends the person to, in this
   * device's browser, once per page: the brain opens it only for its own computer's window. Call it with each value of
   * the `login` topic. @param {{ n: number, step?: { kind?: string, url?: string | null } | null } | null} login @param {Context} cx
   */
  openPage(login, cx) {
    if (login === null || login === undefined) return void (signingHere = false);
    const step = login.step;
    if (!away() || !signingHere || (step?.kind !== "open" && step?.kind !== "code") || !step.url) return;
    const page = `${login.n}:${step.url}`;
    if (page === pageOpened) return;
    pageOpened = page;
    cx.open_url(step.url);
  },
  /** @param {number} n The sign-in's `n`. @param {string} text */
  answer: (n, text) => call("providers.answer", { n, text }),
  /** Stops the sign-in under way, or puts away how it ended. */
  cancel: () => call("providers.cancel", {}),
  /** @param {string} provider */
  signOut: (provider) => call("providers.logout", { provider }),
  /** Looks again whether a provider can be used now, such as Claude Code signed in to elsewhere. @param {string} provider */
  check: (provider) => call("providers.check", { provider }),
  /**
   * Adds another login to a provider that can have more (`canAddAccount`: Claude Code) and signs it in: Claude Code's
   * page opens in the browser, and the steps are the `login` topic's, as for any sign-in. It is a provider of its own
   * (`claude-code-2`, …), whose models a space chooses with `model:` in its SPACE.md, named after the email signed in
   * with, and taken away again when the sign-in does not end signed in. Resolves with `{ id }` at once.
   * @param {string} provider @returns {Promise<{ id: string }>}
   */
  addAccount: (provider) => ((signingHere = true), call("providers.addAccount", { provider })),
  /** Another name for an account; spaces on it stay on it. @param {string} id @param {string} name */
  renameAccount: (id, name) => call("providers.renameAccount", { id, name }),
  /** Takes an account away, signed out. @param {string} id */
  removeAccount: (id) => call("providers.removeAccount", { id }),
};

/** The secrets spaces sign in to services with, such as an API key. The topic `secrets` has their names only. */
export const secrets = {
  /** @param {string} name @param {string} value */
  set: (name, value) => call("secrets.set", { name, value }),
  /** @param {string} name */
  remove: (name) => call("secrets.remove", { name }),
};

/**
 * How one space's updater is doing. Times are milliseconds since the epoch, or null.
 * `needs` is what it declared it reaches (`reads`, `writes`, `runs`, `env`); `fenced` false and `fence` say when it
 * runs unfenced (`unfenced`: "runs" starts other programs, "before" is from before the fence). `last` is its last run
 * whole: `{ ok, error, log, wrote, changed, ms, why, at }`, `why` one of "schedule", "retry", "follows", "asked",
 * "published".
 * @typedef {{ cadence: string | null, running: boolean, ranAt: number | null, okAt: number | null,
 *   error: string | null, changedAt: number | null, seenAt: number | null, next: number | null,
 *   failures?: number, keys?: string[], days?: number[] | null, retries?: number[] | null, timeout?: number | null,
 *   needs?: { reads: string[], writes: string[], runs: boolean, env: string[] } | null, fenced?: boolean,
 *   unfenced?: "runs" | "before" | null, fence?: string, last?: object | null }} Updating
 */

/** The app itself: the published copy the window runs. The topic `app` holds `{ commit }`, the one it runs now. */
export const app = {
  /** A separate, disposable phone window on this computer. @param {string} space */
  previewPhone: (space) => call("phone.open", { space }),
  /** @param {string} prompt @param {string} [space] */
  designList: (prompt, space) => call("space.design", space ? { prompt, space } : { prompt }),
  /** Takes back the last published change. The window then loads the copy before it. */
  undo: () => call("app.undo", {}),
  /**
   * The app's changes, newest first: what each publish, undo, rename or delete changed and who did it when known.
   * @param {{ limit?: number, before?: string, since?: number }} [options] `before` the `id` of the last of a page
   * @returns {Promise<{ id: string, short: string, message: string, files: string[], at: number, by: string | null }[]>}
   */
  history: (options) => call("app.history", options ?? {}),
  /**
   * Takes back one change of `history`, any of them, as a new change checked like a publish (undo takes it back).
   * Refused when a later change touched the same lines. @param {string} commit @returns {Promise<string>}
   */
  revert: (commit) => call("app.revert", { commit }),
  /** Puts back the app's files as they shipped, keeping the spaces. */
  reset: () => call("app.reset", {}),
  /** Shows the folder the app keeps everything in, in the Finder. */
  reveal: () => call("app.reveal", {}),
  /**
   * Draws a space, or a page of it, whole as a PDF in the Downloads of the device the person is at, named after
   * `title`, and opens it there; on a phone, which has no Downloads, it is offered in the system's share sheet
   * (AirDrop, Mail, Save to Files) instead. Its text is in
   * pictures: it reads and prints, and is not selectable.
   * @param {{ space: string, title: string, page?: string, id?: string }} what
   * @returns {Promise<{ path: string, pages: number, cut: boolean }>}
   */
  exportPdf: async (what) => {
    const made = await call("space.export", what);
    // A window of another device is sent the PDF itself: it goes to this device's Downloads and opens here.
    if (typeof made?.data !== "string") return made;
    if (phone() !== null && typeof host.share === "function") {
      const path = await host.save(made.name, made.data, "opened");
      // Not awaited: the sheet stays open as long as the person likes, and the export is done once it shows.
      void host.share({ files: [path] }).catch((error) => emit("action-error", { text: `The PDF was not shared: ${error?.message ?? error}` }));
      return { path, pages: made.pages, cut: made.cut };
    }
    const path = await host.save(made.name, made.data, "downloads");
    host.open(path);
    return { path, pages: made.pages, cut: made.cut };
  },
  /** Renames a space: the `name` its main.js exports, published. @param {string} space @param {string} name @returns {Promise<string>} */
  renameSpace: (space, name) => call("space.rename", { space, name }),
  /** Runs trusted view scripts after review. @param {string} space @param {Record<string, string>} files */
  installSpace: (space, files) => call("space.install", { space, files }),
  /** Moves a space into another, or to the top with `null`: its SPACE.md's `within`, published. @param {string} space @param {string | null} within */
  moveSpace: (space, within) => call("space.move", { space, within }),
  /** Also show what other paired computers share here. Host only. @param {string} device @param {boolean} on */
  passOn: (device, on) => call("spaces.passOn", { device, on }),
  /** Suggest a parent on a paired desktop. @param {{device:string, space:string, within?:string|null, reset?:boolean}} placement */
  placeOn: (placement) => call("spaces.placeOn", placement),
  /**
   * What a space and the spaces within it run on: a provider (an account, `claude-code-2`) or `provider/model`, or
   * the person's own model with `null`. Its SPACE.md's `model`, published. @param {string} space @param {string | null} model
   */
  setSpaceModel: (space, model) => call("space.model", { space, model }),
  /** Shows the folder a space works in, in the Finder. @param {string} space */
  revealSpace: (space) => call("space.reveal", { space }),
  /**
   * Deletes a space and the spaces within it, as a publish undo can take back. Its data stays.
   * @param {string} space @returns {Promise<string[]>} The spaces deleted.
   */
  deleteSpace: (space) => call("space.delete", { space }),
  /**
   * A picture of the window as it is drawn now, at its own size, to show with `image(src)` or let fall apart with
   * `Dissolve` (from "gpui-component"): what a space being deleted dissolves from. Only the newest is kept.
   * @returns {Promise<{ src: string }>}
   */
  snapshot: () => call("window.snapshot", {}),
};

/**
 * What every conversation runs with, and the brain's own settings. The topic `settings` holds `{ model,
 * thinkingLevel, thinkingLevels, models, notifications, appearance, onboarded, home }`, each of `models` pi's record
 * of the model: `{ id, name, provider, contextWindow, maxTokens, reasoning, input, cost }`, `cost` its price per
 * million tokens in US dollars as pi keeps it (`input`, `output`, `cacheRead`, `cacheWrite`), and what the agent reaches beyond the app:
 * `webSearch`, `exaKey` (the person's own Exa key is kept), `computerUse`, `computer` (`{ installed, version,
 * accessibility, screenRecording, problem }`, a permission `null` when not known), `servers` (the MCP servers of
 * config.json: `{ name, description, enabled, tools, problem }`), `instructions` (`{ path, found }`) and `skills`
 * (`{ path, count }`, `count` null when the folder is not there).
 */
/** Spaces' own new versions (`selfUpdate`, not a space's `updates`): the `update` topic says whether one is ready
 * (brain/src/update.ts). */
export const selfUpdate = {
  /** Looks for a newer version now, and downloads it when there is one. */
  check: () => call("update.check", {}),
  /** Quits Spaces, installs the version that is ready and opens it again. */
  install: () => call("update.install", {}),
};

export const settings = {
  /**
   * Writes config.json; it applies at once.
   * @param {{ model?: string, thinkingLevel?: string, notifications?: boolean, agentNotifications?: boolean, quietSpaces?: string[],
   *   appearance?: "system" | "light" | "dark", webSearch?: boolean, computerUse?: boolean, onboarded?: boolean, crashReports?: boolean,
   *   instructions?: string[], skills?: string[], server?: { name: string, enabled: boolean } }} change
   */
  set: (change) => call("settings.set", change),
  /**
   * The system's dialog, for files (or `directories`) of the person's that stay where they are; resolves with their
   * paths, `~` for the home folder, and an empty list when the dialog was closed.
   * @param {{ directories?: boolean }} [options] @returns {Promise<string[]>}
   */
  choose: (options) => call("settings.choose", options ?? {}),
  /** Opens config.json in the person's text editor. What they save there applies at once. */
  editConfig: () => call("settings.editConfig", {}),
  /** Opens Cua Driver's window that walks the person through switching on its two macOS permissions. */
  grantComputer: () => call("computer.grant", {}),
  /**
   * Starts an MCP server's OAuth sign-in; resolves with `{ url }`, the page to open in this window's browser, or
   * `{ signedIn: true }` when the kept tokens could be refreshed. @param {string} server
   */
  signInServer: (server) => call("mcp.signIn", { server }),
  /** Shows a notification from Spaces, to see how they look; the first one asks macOS whether Spaces may. */
  testNotification: () => call("notifications.test", {}),
  /** Opens Spaces' page of System Settings › Notifications, where the person allows them again. */
  notificationSettings: () => call("notifications.openSettings", {}),
};

/** Agent work started from the app itself, such as by a button. */
/**
 * The commands a space declares in its `commands.json`, which its buttons run in the space's folder: `pnpm test`,
 * `git pull`, a deploy. A button runs one by name and never hands over a command line; what the person typed goes
 * in as an input, which the command gets as an environment variable (`message` as `$INPUT_MESSAGE`). Where a run
 * stands is the data at `key(space, name)`. `lib/command.js` is a button that does all of it.
 */
export const commands = {
  /**
   * Starts a command, with the values of its inputs. Rejects when the space declares no such command, it is
   * already running, or an input is missing or not one of its options.
   * @param {string} space @param {string} name @param {Record<string, unknown>} [inputs]
   * @returns {Promise<{ status: string, startedAt: number, log: string }>}
   */
  run: (space, name, inputs) => call("commands.run", { space, name, inputs: inputs ?? {} }),
  /** Stops a run and everything it started. @param {string} space @param {string} name */
  stop: (space, name) => call("commands.stop", { space, name }),
  /**
   * The data key of a command's state: `{ status: "running" | "ok" | "failed" | "stopped", exit, startedAt,
   * endedAt, tail, log }`, `tail` its last lines and `log` the file with all it printed.
   * @param {string} space @param {string} name
   */
  key: (space, name) => `${space}/commands/${name}`,
};

export const agent = {
  /**
   * Runs a session of its own in the background and resolves with the text of its answer. The session has the
   * agent's tools, so its prompt can also ask for a change to the app's data. With `space`, it runs where that
   * space works (its folder, and what its `SPACE.md` says), as `here` does. `model` (`provider/model`, one of the
   * `settings` topic's `models`) runs it on that model. `id`, a name you pick, lets `agent.stop(id)` end it; its
   * promise then rejects. `parent`, a conversation's id, says which one starts it: the sidebar lists the run under it.
   * @param {string} prompt @param {{ space?: string, model?: string, id?: string, parent?: number }} [more] @returns {Promise<string>}
   */
  run: (prompt, more) =>
    call("agent.run", {
      prompt,
      ...(more?.space ? { space: more.space } : {}),
      ...(more?.model ? { model: more.model } : {}),
      ...(more?.id ? { id: more.id } : {}),
      ...(typeof more?.parent === "number" ? { parent: more.parent } : {}),
    }),
  /** A local run borrowing only model turns. Start and release selected observations separately (guide/connections.md). */
  borrow: (request) => call("agent.borrow", request),
  /** Stops a session `run` started with this `id`. @param {string} id @returns {Promise<{ stopped: boolean }>} */
  stop: (id) => call("agent.stop", { id }),
  /**
   * Starts work the person watches without leaving the space. It runs in the conversation the space uses (a new
   * one when the person started one, or the one they picked from its history), and what the agent does, asks and
   * answers shows in the notch at the top of the space. While it is working, another call steers it.
   * @param {string} space The space's id: its directory name. @param {string} prompt
   * @param {{ files?: Upload[], shown?: string, fresh?: boolean, whenBusy?: "steer" | "followUp" | "reject", whenIdle?: "reject", onAbort?: "keep" }} [more] `files` the agent should have, such as a photo from
   * `files.pick`: it sees a picture itself and gets the path of every file. `shown` is what the conversation
   * shows as the person's words: give it whenever the prompt holds instructions they did not write, as the few
   * words they did ("pasta and a coffee") or what the button said ("Plan my day"). `fresh: true` starts a new
   * conversation of the space for it, for work that stands on its own (investigate this error), so it does not
   * land in whatever the space was last talking about. `whenBusy`, `whenIdle` and `onAbort` as for `chats.send`.
   * @returns {Promise<number>} The conversation's id.
   */
  here: async (space, prompt, more) => {
    const here = windowHere;
    const mode = Object.fromEntries(["whenBusy", "whenIdle", "onAbort"].flatMap((name) => (more?.[name] ? [[name, more[name]]] : [])));
    return sentHere(actions.operation("chat.send", { text: prompt, space, here, files: srcs(more?.files), ...(more?.shown ? { shown: more.shown } : {}), ...(more?.fresh ? { fresh: true } : {}), ...mode }));
  },
  /**
   * Says it in a new conversation of the sidebar instead. Follow it with `emit("select", id)` from `lib/bus.js`
   * to show that conversation, which takes the person out of the space.
   * @param {string} prompt @returns {Promise<number>} The conversation's id.
   */
  ask: (prompt) => sentHere(actions.operation("chat.send", { text: prompt, here: windowHere })),
};

/** Live originals. Administration is host-only. A human read never authorizes model use. */
export const dependencies = (command) => call("connections.dependencies", command);
export const sources = (command) => call("sources", command);

/** An explicit local action in Shared. The connections topic never includes invitations or member secrets. */
export const personalLists = (command) => call("connections.personal", command);
export const connections = (command) => call("connections", command);
/** Published content only. The brain checks the draw and write authority again for a press. */
export const connectionView = (request) => call("connections.view", request);

/** Host-only external record access. See guide/external.md. */
export const externalAccess = (command) => call("external.manage", command);

// On the source, manage only after an explicit owner decision. See guide/desktop.md.
export const desktop = {
  targets: () => call("desktop.targets", {}),
  manage: (options) => call("desktop.manage", options),
  request: (options) => call("desktop.request", options),
};
