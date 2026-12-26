// The notch: the way to the agent from a space, hanging from the top of the window over the open space.
//
// It is the window's outer layer reaching into the sheet: the theme's `window` tint over the sheet's `pane`, with
// nothing of its own. Closed, it says what the agent is doing for the space: "Ask anything"; "Working" and the time
// while the agent works; "Done" until the person looked; "Needs your answer" while a question waits. Under the
// pointer it opens downwards: the conversation the space uses, by its name, with its other conversations, a new one,
// and the way to open it in full; what the agent last said and the tool call it is on, or its answer; the prompt
// field. A click on it, or ⌘K, puts the keyboard in the field. How fresh a space that updates itself is stands under
// its title instead (`freshness` in ui.js), since it is about the space, not the conversation.
// It says nothing about ⌘K: a row for a hint was more than the hint is worth.
//
// Props: `space` and `name`, the open space; `chat`, the conversation it shows (the one the space uses, or one of the
// sidebar that came along when its agent showed the space). The bus message `notch` opens it until the pointer leaves it: the sidebar sends "open" when it brings the
// person to a conversation of a space, and ⌘K sends "type", which also puts the keyboard in the field. A file dropped
// on the space opens it with the file attached (`attach` to "notch").
//
// On a phone it rises from the bottom of the sheet instead, where a thumb reaches and the camera's island is not: the
// same states closed, a tab of the glass over the home bar; open, a panel across the sheet's width with the field at
// its bottom, which a tap on the tab opens with the keyboard up, and a tap elsewhere puts away.
//
// In the Mac's menu bar (`tray.js`, the panel under the Spaces icon) it stands alone, with `tray: true`: always open,
// in a window of its own as tall as it is, with no space. It writes to the conversation it was last used with from
// there (kept in this window's storage), and New chat and History are the conversations that are no space's.
//
// A script cannot move the keyboard onto a field by name, so the notch draws an element of its own just before the
// field, which is the next stop in the Tab order after it, puts the keyboard on that, and moves it one stop on (`type`).

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Button, Textarea, TextareaState, Popup, TextView } from "gpui-base";
import { ShimmerText, Spinner } from "gpui-component";
import { DraftField } from "./draft-field.js";
import { summary } from "./chat.js";
import { OTHER, toolOf } from "./steps.js";
import Chat from "./chat.js";
import Question from "./question.js";
import { agent, chats, files, follow, kept } from "./lib/brain.js";
import { emit, on } from "./lib/bus.js";
import { prose, picture } from "./lib/pictures.js";
import { ago, clock, span } from "./lib/format.js";
import { arrived, enter, motion } from "./motion.js";
import { clear, depth, dim, frame, mono, paper, radius, space, tone, type } from "./theme.js";
import { liveRun } from "./lib/chat-actions.js";
import * as host from "host";
import { phone } from "host";
import { NOTCH } from "./layout.js";
/** Closes or leaves the menu bar's panel; a window of an older Spaces (another computer) has no tray. @param {"close" | "open"} what */
const tray = (what) => /** @type {any} */ (host).tray?.(what);
import { ringMark, ring } from "./ring.js";
import { MENU_BUTTON, Pan, afloat, fieldInset, attachments, icon, iconButton, followPhotos, photoMenu, photosComing, stopPhotos, pressed, sheetFoot, solid } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("./chat.js").Turn} Turn */

/** Whether the window's notch is open now, so a file dropped while it is goes to it and not to the space under it. */
let showing = false;
export const notchOpen = () => showing;

/** How far it hangs into the window while closed, and how wide it is then for each state; open, how wide it is. */
export const HANG = NOTCH.hang;
/** The largest a picture is drawn in the small notch: alone in an answer, beside others or from a tool, and while it is short. */
const ALONE = { width: 480, height: 200 };
const BESIDE = { width: 200, height: 130 };
const TIGHT = { width: 120, height: 80 };
const CLOSED = NOTCH.closed;
const WIDE = NOTCH.wide;
/** How long the pointer rests on it before it opens, and how long it stays open after the pointer left. */
const OPEN_DELAY = 110;
/** On a phone: how far down the open notch must be pulled to go away (points), and how tall its grabber and title row are, by which it is pulled. */
const DISMISS = 96;
const GRIP = 56;
/** On a phone: how far up the open notch must be pulled by its grabber to open the conversation in full (points). */
const EXPAND = 72;
/** What follows a finger is drawn where the finger is, at once. */
const HELD = 0;
const CLOSE_DELAY = 260;
/**
 * On a Mac the open notch can be pulled bigger by its bottom edge, its sides and its bottom corners. Grown, it stays
 * open until it is made small again, and past `FULL` tall it holds the whole conversation. Let go shorter than `SNAP`
 * and no wider than it opens, it goes back to its own size. `HEAD` is its title row, over the conversation.
 */
const FULL = NOTCH.full;
const SNAP = NOTCH.snap;
const HEAD = NOTCH.head;
/** How far from the window's sides and bottom a grown notch stops. */
const MARGIN_GROWN = NOTCH.margin;

/** Minutes and seconds: "1:05". @param {number} ms */
const watch = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export default class Notch extends View {
  /** @param {{ space?: string, name?: string, chat?: number } | undefined} props @param {Context} cx */
  init(props, cx) {
    /** The conversations of the list, for the names and the space's history. @type {any[]} */
    this.list = [];
    /** The questions waiting, from any conversation. @type {any[]} */
    this.waiting = [];
    /** @type {Turn[]} */
    this.turns = [];
    this.busy = false;
    this.linked = typeof host.linked === "function" ? host.linked() : true;
    on(cx, "link", (value) => { if (typeof value?.up === "boolean") this.linked = value.up; });
    /** The conversation whose view is followed. @type {number | undefined} */
    this.followed = undefined;
    /** The pointer is on it, as of a moment ago. */
    this.hovered = false;
    /** The pointer is on it now; the delays read this. */
    this.under = false;
    /** Opened by the window, until the pointer has been on it and left, or a press elsewhere. */
    this.revealed = false;
    /** A press elsewhere put it away, with what was typed kept. */
    this.away = false;
    /** The space's conversations are listed in place of the turn. */
    this.history = false;
    /** The keyboard is in the field. */
    this.focused = false;
    /** On a phone, the keyboard is up and the sheet short (`dock`). */
    this.tight = false;
    /** The element just before the field in the Tab order: the keyboard goes there, then one stop on. */
    this.lead = cx.focus_handle();
    /** On a phone, a finger moving the notch: how far below its place it is drawn while the finger holds it. @type {number | undefined} */
    this.held = undefined;
    /** On a phone, the notch is sliding down out of sight after a finger let it go there, and closes when it is. */
    this.leaving = false;
    /** How tall the open notch was when last seen, for pulling it up from closed. */
    this.tall = 220;
    /** On a phone, how much taller than `tall` the open notch is drawn: pulled up by its grabber toward the conversation in full, or coming back down from it. @type {number | undefined} */
    this.lift = undefined;
    /** On a phone, the notch is growing to the sheet's height (or shrinking from it) on its own, after the finger let go. */
    this.expanding = false;
    this.pan = new Pan("y");
    /** On a phone, the "+" menu of where a picture comes from (`photoMenu`). */
    this.photos = { open: false, picks: [] };
    followPhotos(cx, this.photos);
    /** What is attached to the message being written. @type {import("./lib/brain.js").Upload[]} */
    this.files = [];
    /** Files still being kept for this field, by the drop's id: how many waiting tiles it shows. @type {Record<string, number>} */
    this.coming = {};

    /** On a Mac, the size the notch was pulled to; null while it has its own. @type {{ w: number, h: number } | null} */
    this.size = null;
    /**
     * On a Mac, the pull under way: which edge, where the pointer and the notch started.
     * @type {{ edge: "bottom" | "left" | "right" | "bottom-left" | "bottom-right", x: number, y: number, w: number, h: number } | null}
     */
    this.drag = null;
    /** Where the notch was last seen under the pointer, in the window. @type {{ x: number, y: number, width: number, height: number } | null} */
    this.box = null;
    /** The whole conversation, shown while the notch is grown tall. */
    this.full = cx.new(Chat, { bound: true });

    this.words = TextareaState.new({ rows: 1, placeholder: "Ask anything", suggestions: true });
    this.words.set_submit_on_enter(true);
    this.prompt = new DraftField(this, this.words, cx);
    this.words.on("submit", (event, cx) => { if (!event.shift) this.send(cx); });
    this.words.on("change", (_event, cx) => {
      this.saveDraft(cx);
      this.away = false;
      cx.notify();
    });
    this.words.on("focus", (_event, cx) => {
      this.focused = true;
      this.away = false;
      cx.notify();
    });
    this.words.on("blur", (_event, cx) => {
      this.focused = false;
      this.prompt.leave();
      cx.notify();
    });

    /** The question of the conversation in sight, drawn without a surface of its own. */
    this.question = cx.new(Question, { only: -1, bare: true, place: this.questionPlace() });
    on(cx, "chat-resolved", ({ before, chat }) => {
      if (this.chat !== before) return;
      if (this.tray) this.held_(chat);
      else { this.chat = chat; this.openDraft(); }
    });
    follow(cx, "chats", (list) => (this.list = list ?? []));
    follow(cx, "questions", (list) => (this.waiting = list ?? []));
    // The bus is the process's: the menu bar's panel hears what the window's notch is told, and lets it by.
    on(cx, "notch", (what, cx) => {
      if (this.tray) return;
      // Esc closes it: grown, back to its own size too.
      if (what === "close") {
        if (this.size !== null) this.shrink(cx);
        this.putAway(cx);
        return;
      }
      this.revealed = true;
      this.history = false;
      // `{ text }` puts words in its field, after what is typed there, with the keyboard in it.
      if (what !== null && typeof what === "object" && typeof what.text === "string") {
        const typed = this.words.value();
        this.words.set_value(typed === "" ? what.text : `${typed} ${what.text}`);
        // Written by the app, not typed: kept as a draft all the same, as typing would.
        this.saveDraft();
        this.type(cx);
      }
      if (what === "type") this.type(cx);
      if (what === "from-full") this.sinkFromFull(cx);
    });
    // The menu bar's panel opened: the keyboard goes to its field (`tray.js`).
    on(cx, "tray-type", (_value, cx) => this.tray && this.type(cx));
    on(cx, "attaching", (message) => {
      if (message?.count === 0) return void delete this.coming[message.id];
      // The menu bar's panel takes what is pasted or dropped on it as "tray" (`src/tray.rs`), never the window's "notch".
      if (this.tray) return void (message?.to === "tray" && (this.coming[message.id] = message.count));
      if (message?.to !== "notch") return;
      if (this.whole()) return void emit("attaching", { ...message, to: "notch-chat" });
      this.coming[message.id] = message.count;
      this.revealed = true;
    });
    on(cx, "attach", (message) => {
      if (this.tray) return void (message?.to === "tray" && this.files.push(...message.files));
      if (message?.to !== "notch") return;
      // Pulled tall it shows the whole conversation with a field of its own: the files are for that one, the field
      // in sight, not the small notch's, which is hidden.
      if (this.whole()) return void emit("attach", { to: "notch-chat", files: message.files });
      this.files.push(...message.files);
      this.saveDraft();
      this.revealed = true;
      // A question has the notch's place for its answer: the files wait for the message after it, and it says so.
      if (this.state() === "asking") emit("action-error", { text: "Kept for your next message: answer the question first, then the file is in the field." });
    });
    // Stopped before the agent read what was sent to steer it: the words and files come back to the field.
    on(cx, "unsent", (back) => {
      if (back?.chat === undefined || back.chat !== this.chat) return;
      if (this.tray) this.restoreTray();
      this.revealed = true;
    });
    // "Working 1:12" counts while the agent works.
    cx.timer.every(1000, (cx) => {
      if (this.busy && this.linked) cx.notify();
    });
    this.update(props);
    if (this.tray) chats.followLink(cx);
    // In the menu bar, the conversation it was last used with.
    const held = Number(window.localStorage.getItem("tray:chat"));
    if (this.tray && held > 0) this.held_(held);
  }

  /** @param {{ space?: string, name?: string, chat?: number, tray?: boolean } | undefined} props */
  update(props) {
    /** In the menu bar's panel: always open, no space, home's conversations. */
    this.tray = props?.tray === true;
    const moved = props?.space !== this.space || this.loaded !== true;
    // The first copy of the notch after a publish opens as the last one was: open, pulled tall, its History in
    // sight. A publish usually comes from the very conversation the person watches in it.
    // The window tells the notch its space a moment after it starts: the first space it is told is the one to restore.
    const first = this.restored !== true && !this.tray && props?.space !== undefined;
    if (first) this.restored = true;
    if (props?.space !== this.space) {
      this.history = false;
      // Another space opens with its notch closed: what was open was about the space left. A row of the sidebar
      // that opens a space's conversation opens it again right after (`visit` in main.js).
      this.revealed = false;
      this.away = false;
    }
    /** The open space. @type {string | undefined} */
    this.space = props?.space;
    if (first) {
      const was = kept("notch", { space: null, open: false, size: null, history: false });
      if (was.space === (this.space ?? null) && phone() === null) {
        this.revealed = was.open === true;
        this.size = was.size !== null && typeof was.size?.w === "number" && typeof was.size?.h === "number" ? was.size : null;
        this.history = was.history === true;
      }
    }
    this.loaded = true;
    if (this.tray && moved) {
      this.words.set_value(window.sessionStorage.getItem("draft:notch:tray") ?? "");
      this.files = JSON.parse(window.sessionStorage.getItem("files:notch:tray") ?? "[]");
    }
    this.name = this.tray ? "Spaces" : (props?.name ?? props?.space ?? "");
    // A conversation picked in the notch shows at once, until the window hands it back (`pick`).
    if (this.picked !== undefined && (moved || chats.same(props?.chat, this.picked.chat))) this.picked = undefined;
    /** The conversation in sight, if the space has one in use. @type {number | undefined} */
    this.chat = this.picked === undefined ? props?.chat : this.picked.chat;
    if (this.tray) this.restoreTray();
    else this.openDraft();
    this.question.set_props({ only: this.chat ?? -1, bare: true, place: this.questionPlace() });
    this.fit();
  }

  openDraft() {
    if (this.space) this.prompt.open(this.chat, this.space, `notch:${this.space}`);
  }

  saveDraft(cx) {
    if (!this.tray) return this.prompt.change(cx);
    window.sessionStorage.setItem("draft:notch:tray", this.words.value());
    window.sessionStorage.setItem("files:notch:tray", JSON.stringify(this.files));
  }

  /** Whether it holds the whole conversation: grown tall, with one in sight. */
  whole() {
    return this.size !== null && this.size.h >= FULL && this.chat !== undefined;
  }

  /** Tells the whole conversation which one and how tall, while it is shown. */
  fit() {
    const shown = this.whole();
    const want = { bound: true, chat: shown ? this.chat : undefined, height: shown && this.size !== null ? this.size.h - HEAD : undefined };
    if (this.fitted?.chat === want.chat && this.fitted?.height === want.height) return;
    this.fitted = want;
    this.full.set_props(want);
  }

  /**
   * Starts pulling the open notch by `edge`, from the size it has now.
   * @param {"bottom" | "left" | "right" | "bottom-left" | "bottom-right"} edge @param {{ x: number, y: number }} at @param {Context} cx
   */
  grab(edge, at, cx) {
    const now = this.size ?? { w: this.box?.width ?? WIDE, h: this.box?.height ?? 240 };
    this.drag = { edge, x: at.x, y: at.y, w: now.w, h: now.h };
    this.size = { w: now.w, h: now.h };
    cx.notify();
  }

  /** Follows the pointer while it pulls. It stays centred, so a side moves twice as far as the pointer. @param {{ x: number, y: number }} at @param {Context} cx */
  pull(at, cx) {
    const drag = this.drag;
    if (drag === null) return;
    const room = window.viewport_size();
    const dx = at.x - drag.x;
    const dy = at.y - drag.y;
    const wider = drag.edge.endsWith("right") ? 2 * dx : drag.edge.endsWith("left") ? -2 * dx : 0;
    const taller = drag.edge.startsWith("bottom") ? dy : 0;
    const w = Math.round(Math.min(room.width - 2 * MARGIN_GROWN, Math.max(WIDE * 0.8, drag.w + wider)));
    const h = Math.round(Math.min(room.height - MARGIN_GROWN, Math.max(HANG * 4, drag.h + taller)));
    if (this.size?.w === w && this.size?.h === h) return;
    this.size = { w, h };
    this.fit();
    cx.notify();
  }

  /** Ends the pull. Left small, it is the notch's own size again. @param {Context} cx */
  drop(cx) {
    if (this.drag === null) return;
    this.drag = null;
    if (this.size !== null && this.size.h < SNAP && this.size.w <= WIDE) this.shrink(cx);
    cx.notify();
  }

  /** Back to its own size, and open as it would be. @param {Context} cx */
  shrink(cx) {
    // Its whole conversation's field may have had the keyboard.
    if (this.whole()) this.grownFocus = true;
    this.size = null;
    this.drag = null;
    this.fit();
    cx.notify();
  }

  /** Follows the conversation in sight. Called from `render`, which is where a new one is first known. @param {Context} cx */
  attach(cx) {
    if (this.chat === this.followed) return;
    this.following?.cancel();
    this.followed = this.chat;
    this.stopTarget = undefined;
    this.turns = [];
    this.busy = false;
    this.stopping = false;
    if (this.chat === undefined) return;
    const chat = this.chat;
    this.following = chats.follow(cx, chat, (view) => {
      this.turns = view.turns;
      this.busy = view.busy;
      this.stopTarget = liveRun(view);
      this.stopping = view.stopping;
      // What was there before the window first showed this conversation is not news. A turn still under way is: its
      // id is the one it keeps when it ends, so noting it made the first answer of a new conversation never "Done".
      const key = `notch/seen/${chat}`;
      const last = this.turns.at(-1);
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, last?.endedAt !== undefined ? last.id : "");
    });
  }

  /**
   * The pointer came onto it or left it. It opens after a short rest and closes a moment after the pointer left, so
   * passing over it on the way to the space's own buttons does nothing. @param {boolean} hovered @param {Context} cx
   */
  hover(hovered, cx) {
    // A phone has no pointer: a finger's tap "hovers", and the keyboard coming up or going moves the notch from under
    // it, which read as the pointer leaving and closed the notch, taking the field and the keyboard with it. There
    // only a tap or a pan opens and closes it.
    if (phone() !== null) return;
    this.under = hovered;
    // Grown, it stays open until it is made small: the pointer goes elsewhere to read or click while it shows.
    if (this.size !== null) return;
    if (hovered) this.away = false;
    cx.timer.after(hovered ? OPEN_DELAY : CLOSE_DELAY, (cx) => {
      if (this.under !== hovered || this.hovered === hovered) return;
      this.hovered = hovered;
      if (!hovered) {
        this.revealed = false;
        this.history = false;
      }
      cx.notify();
    });
  }

  /**
   * Opens the notch with the keyboard in its field. The field is drawn only while the notch is open, so the keyboard
   * moves once it is. @param {Context} cx
   */
  type(cx) {
    this.revealed = true;
    this.away = false;
    cx.notify();
    // While a question waits its card stands where the field is: the keyboard goes to the answer's field instead.
    // The notch's own lead is not drawn then, and moving on from it put the keyboard in a field of the space.
    if (!this.fielded(this.state())) return void emit("type", this.questionPlace());
    cx.timer.after(40, () => {
      this.lead.focus();
      window.focus_next();
    });
  }

  /** What its question card answers to on the bus (`type` in question.js): the menu bar's panel has its own. */
  questionPlace() {
    return this.tray ? "tray-question" : "notch-question";
  }

  /** Opens the notch to show what is going on, the keyboard down. @param {Context} cx */
  reveal(cx) {
    this.revealed = true;
    this.away = false;
    cx.notify();
  }

  /** Puts the open notch away: a press elsewhere, or a finger pushing it down. What is written stays. @param {Context} cx */
  putAway(cx) {
    this.under = false;
    this.hovered = false;
    this.revealed = false;
    this.history = false;
    this.away = true;
    this.prompt.leave();
    cx.notify();
  }

  restoreTray() {
    const back = chats.takeBack(this.chat, "notch");
    if (!back.text && !back.files.length) return;
    this.words.set_value([back.text, this.words.value().trim()].filter(Boolean).join("\n\n"));
    this.files.push(...back.files);
    this.saveDraft();
  }

  /** @param {Context} cx */
  send(cx) {
    const message = this.words.value().trim();
    const attached = this.files;
    if ((message === "" && attached.length === 0) || (this.space === undefined && !this.tray)) return;
    if (phone() !== null && !this.linked) return void emit("action-error", { text: "Draft kept. Send it when your computer reconnects." });
    if (Object.keys(this.coming).length > 0 || photosComing(this.photos) > 0) return void emit("action-error", { text: "Still adding the files. Send it again in a moment." });
    if (this.tray) {
      this.words.set_value("");
      this.files = [];
      this.saveDraft();
    }
    // To the conversation in sight, which steers it while it works; with none, a new one of the space.
    const sent = chats.send(this.chat, message, { files: attached, held: !this.tray, op: this.tray ? undefined : this.prompt.prepareSend(), returnTo: "notch", ...(this.chat === undefined && !this.tray ? { space: this.space } : {}) });
    if (!this.tray) this.prompt.clear(sent);
    // Capture the sent version before blur can load a competing edit.
    if (phone() !== null && this.focused) this.lead.focus();
    if (this.chat === undefined) {
      if (this.tray) this.held_(sent.chat);
      else { this.chat = sent.chat; this.openDraft(); }
      // Sent in a new conversation picked a moment ago: that one is in sight until the window hands it over.
      if (this.picked !== undefined) this.picked = { chat: sent.chat };
    }
    this.history = false;
    cx.notify();
  }

  /** Opens what the notch shows in full: its conversation, or a new one of the space with the words written here. @param {Context} cx */
  openFull(cx) {
    if (this.chat !== undefined) return void (emit("select", this.chat), emit("chat-end", this.chat), this.tray && tray("open"));
    if (this.space === undefined) return;
    this.prompt.leave();
    emit("new-in", { space: this.space });
    cx.notify();
  }

  /** Shows another conversation of the space, or a new one with null: the one the space uses from now on. @param {number | null} chat @param {Context} cx */
  pick(chat, cx) {
    if (this.tray) {
      this.held_(chat ?? undefined);
      this.history = false;
      cx.notify();
      return;
    }
    if (this.space === undefined) return;
    // Shown at once: what is typed next goes to it, not to the one before while the brain answers.
    const before = this.chat;
    const space = this.space;
    this.picked = { chat: chat ?? undefined };
    this.chat = chat ?? undefined;
    this.openDraft();
    this.question.set_props({ only: this.chat ?? -1, bare: true, place: this.questionPlace() });
    cx.spawn(async (cx) => {
      try {
        await chats.use(space, chat);
      } catch (error) {
        if (this.picked?.chat !== (chat ?? undefined) || this.space !== space) return;
        this.picked = undefined;
        this.chat = before;
        this.openDraft();
        this.question.set_props({ only: this.chat ?? -1, bare: true, place: this.questionPlace() });
        emit("action-error", { text: `The conversation could not be switched: ${error?.message ?? error}. Try again.` });
        cx.notify();
      }
    });
    // A conversation of the sidebar that came along to the space gives way.
    emit("beside", { space: this.space, chat: null });
    this.history = false;
    cx.notify();
  }

  /**
   * In the menu bar, the conversation it writes to from now on, kept for the next time the panel opens; none starts a
   * new one with the next message. @param {number | undefined} chat
   */
  held_(chat) {
    this.chat = chat;
    if (chat === undefined) window.localStorage.removeItem("tray:chat");
    else window.localStorage.setItem("tray:chat", String(chat));
    this.question.set_props({ only: chat ?? -1, bare: true, place: this.questionPlace() });
  }

  /**
   * The "+" that attaches: on a Mac it opens the Mac's dialog for files; on a phone a menu of its photo library and
   * its camera (`photoMenu`). @param {Context} cx
   */
  plus(cx) {
    const colors = tone(cx);
    const onPhone = phone() !== null;
    const button = Button.new("notch-attach")
      .flex()
      .flex_none()
      .items_center()
      .justify_center()
      .size(onPhone ? 36 : 28)
      .rounded_full()
      .bg(colors.raised)
      .text_color(colors.muted)
      .cursor_pointer()
      .hover((style) => style.text_color(colors.fg))
      .active(pressed)
      .when(!onPhone, (el) => el.on_click((_event, cx) => this.choose(cx)).tooltip("Attach files"))
      .child(icon("plus", onPhone ? 19 : 15));
    if (!onPhone) return button;
    return photoMenu("notch-photos", this.photos, button, (picked, cx) => {
      this.files.push(...picked);
      this.saveDraft();
      this.revealed = true;
      cx.notify();
    }, cx);
  }

  /** Opens the dialog for choosing files and attaches what was chosen. @param {Context} cx */
  choose(cx) {
    cx.spawn(async (cx) => {
      try {
        this.files.push(...(await files.pick()));
        this.saveDraft();
      } catch (error) {
        emit("action-error", { text: `The files could not be attached: ${error?.message ?? error}` });
      }
      cx.notify();
    });
  }

  /** What the closed notch says. @returns {"idle" | "working" | "done" | "failed" | "asking" | "offline"} */
  state() {
    if (!this.linked) return "offline";
    if (this.chat === undefined) return "idle";
    if (this.stopping) return "working";
    if (this.waiting.some((asked) => asked.chat === this.chat)) return "asking";
    if (this.busy) return "working";
    const turn = this.turns.at(-1);
    if (turn === undefined || turn.endedAt === undefined || turn.id === window.localStorage.getItem(`notch/seen/${this.chat}`)) return "idle";
    return turn.error !== undefined && turn.answer === undefined ? "failed" : "done";
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    this.attach(cx);
    const state = this.state();
    const drafted = this.words.value().trim() !== "" || this.files.length > 0;
    // Open under the pointer, when the window opened it, and while something is written in it, until a press
    // elsewhere puts it away; what is written is kept.
    const open = this.tray || this.hovered || this.revealed || (drafted && !this.away) || (this.size !== null && phone() === null);
    // Closed with the keyboard in it, the keyboard would stay on what is no longer drawn, where no shortcut reaches:
    // the window takes it back (`keys` in main.js).
    if (phone() === null && this.wasOpen && !open && (this.focused || this.grownFocus)) {
      this.grownFocus = false;
      cx.timer.after(0, () => emit("keys"));
    }
    // The window is told: a `show` from the conversation of an open notch takes the person along (`follows` in main.js).
    if (!this.tray) showing = open;
    // The phone panel owns the bottom edge from the first drag frame through dismissal.
    // "open" alone misses the field while a finger is lifting the panel.
    const visible = phone() === null ? open : this.panelVisible(open);
    if (!this.tray && Boolean(this.wasVisible) !== visible) cx.timer.after(0, () => emit("notch-shown", visible));
    this.wasVisible = visible;
    this.wasOpen = open;
    // What the next copy opens as (`update`): kept only when it changes.
    // Not before it took up what the copy before kept, which it would otherwise overwrite with a closed notch.
    if (!this.tray && this.restored === true) {
      const now = JSON.stringify({ space: this.space ?? null, open, size: open ? this.size : null, history: open && this.history });
      if (now !== this.keptAs) {
        this.keptAs = now;
        kept.save("notch", JSON.parse(now));
      }
    }
    // Once it was open, what it showed is no longer news.
    const last = this.turns.at(-1);
    if (open && this.chat !== undefined && last?.endedAt !== undefined && window.localStorage.getItem(`notch/seen/${this.chat}`) !== last.id) window.localStorage.setItem(`notch/seen/${this.chat}`, last.id);
    // Closed, what the open notch shows is forgotten, so it comes in again the next time it opens.
    if (!open && this.held === undefined && !this.leaving) for (const key of ["notch-head", "notch-body"]) arrived(key, cx, { shown: false });
    const round = open ? 24 : 16;
    const edges = phone();
    if (edges !== null) return this.dock(edges, state, open, cx);
    if (this.tray) return this.alone(state, cx);
    const size = open ? this.size : null;
    const whole = open && this.whole();
    const notch = solid(
      div()
        .id("notch")
        .relative()
        .w(size?.w ?? (open ? WIDE : CLOSED[state]))
        // Under the pointer it is where the pointer is; let go, or opening and closing, it springs.
        .when(this.drag === null, (el) => el.spring("width", { response: 380, damping: 0.8 }))
        .when(!open, (el) => el.h(HANG))
        .when(size !== null, (el) => el.h(size?.h ?? 0))
        .on_mouse_move((event) => (this.box = event.bounds))
        .rounded_b(round)
        // The sheet is under it: its colour first, made solid so what scrolls under the notch does not show through,
        // and the window's tint over that, as everywhere on the glass.
        .bg(colors.pane.slice(0, 7))
        .when(open, (el) => el.shadow(depth(cx).menu))
        .on_hover((hovered, cx) => this.hover(hovered, cx))
        // A press elsewhere puts it away. The pointer is elsewhere then too, which GPUI does not always say first.
        .on_mouse_down_out((_event, cx) => {
          if (open && this.size === null && this.drag === null) this.putAway(cx);
        })
        // Closed, a click on it is a click into its field.
        .when(!open, (el) => el.cursor_pointer().on_click((_event, cx) => this.type(cx)))
        .child(
          v_flex()
            .size_full()
            .rounded_b(round)
            .bg(colors.window)
            .border_b(1)
            .border_l(1)
            .border_r(1)
            .border_color(colors.line)
            .overflow_hidden()
            .child(whole ? this.grown(cx) : open ? this.panel(state, cx) : this.closed(state, cx)),
        )
        .when(open, (el) => el.children(this.edges(cx))),
    );
    // It is drawn in the layer above the window's content, where menus are: a space's web page (`lib/page.js`) is a
    // native view over the content, and the notch stays over it, open or closed. The trigger is a point at the top
    // middle, which the notch hangs from; that layer keeps 8 points from the window's edges, which the notch, hanging
    // from the very top, takes back.
    return Popup.new("notch-layer", div().w(1).h(0))
      .anchor("top_center")
      .content(div().mt(-8).relative().child(notch).when(this.drag !== null, (el) => el.child(this.pulling())));
  }

  /**
   * The notch in the menu bar's panel: open, all its corners round, filling the panel's width; the panel takes its
   * height (`src/tray.rs`). Nothing of a window lies around it, so it has no edges to pull.
   * @param {"idle" | "working" | "done" | "failed" | "asking" | "offline"} state @param {Context} cx
   */
  alone(state, cx) {
    const colors = tone(cx);
    return div()
      .id("notch")
      .w_full()
      .rounded(radius.box)
      .bg(colors.pane.slice(0, 7))
      .child(
        v_flex()
          .w_full()
          .rounded(radius.box)
          .bg(colors.window)
          .border(1)
          .border_color(colors.line)
          .overflow_hidden()
          .child(this.panel(state, cx)),
      );
  }

  /**
   * The edges a pointer pulls the open notch bigger by: the bottom, the sides under its title row, and the bottom
   * corners. Each shows the pointer it moves with. @param {Context} cx
   */
  edges(cx) {
    const colors = tone(cx);
    /** @param {"bottom" | "left" | "right" | "bottom-left" | "bottom-right"} edge */
    const handle = (edge) =>
      div()
        .id(`notch-edge-${edge}`)
        .absolute()
        .on_mouse_down("left", (event, cx) => {
          cx.stop_propagation();
          this.grab(edge, event.position, cx);
        })
        .on_mouse_move((event, cx) => this.pull(event.position, cx))
        .on_mouse_up("left", (_event, cx) => this.drop(cx));
    return [
      handle("bottom")
        .left(20)
        .right(20)
        .bottom(-5)
        .h(10)
        .cursor_ns_resize()
        // A small bar in the middle of the bottom says it can be pulled.
        .child(
          div()
            .absolute()
            .bottom(9)
            .left_0()
            .right_0()
            .flex()
            .justify_center()
            .child(div().w(36).h(4).rounded_full().bg(colors.lineStrong).opacity(this.drag !== null ? 1 : 0.6)),
        ),
      handle("left").left(-5).top(HANG).bottom(20).w(10).cursor_ew_resize(),
      handle("right").right(-5).top(HANG).bottom(20).w(10).cursor_ew_resize(),
      handle("bottom-left").left(-5).bottom(-5).size(20).cursor_nesw_resize(),
      handle("bottom-right").right(-5).bottom(-5).size(20).cursor_nwse_resize(),
    ];
  }

  /**
   * While a pull is under way, a clear layer over the whole window that follows the pointer wherever it goes, so the
   * pull does not stop where the pointer leaves the edge it took.
   */
  pulling() {
    const edge = this.drag?.edge ?? "bottom";
    const layer = div()
      .id("notch-pulling")
      .absolute()
      .top(-4000)
      .left(-4000)
      .w(8000)
      .h(8000)
      .on_mouse_move((event, cx) => this.pull(event.position, cx))
      .on_mouse_up("left", (_event, cx) => this.drop(cx));
    return edge === "bottom" ? layer.cursor_ns_resize() : edge === "left" || edge === "right" ? layer.cursor_ew_resize() : edge === "bottom-left" ? layer.cursor_nesw_resize() : layer.cursor_nwse_resize();
  }

  /**
   * The notch grown tall: its title row, and the whole conversation under it, with its own field. @param {Context} cx
   */
  grown(cx) {
    return v_flex()
      .size_full()
      .child(div().flex_none().h(HEAD).px(14).pt(space.md).child(this.head(cx)))
      .child(div().flex_1().min_h_0().child(this.full));
  }

  /**
   * The notch on a phone, at the bottom of the sheet. The glass around the sheet there is the window's tint over the
   * paper of the appearance (`main.js`), so the notch is too: it is that glass reaching up into the sheet. Closed, it
   * is as tall as on the Mac over the home bar; open, it is as wide as the sheet and ends with the sheet's corners.
   * @param {{ bottom: number, cornerBottom: number, keyboard: number }} edges @param {string} state @param {boolean} open @param {Context} cx
   */
  dock(edges, state, open, cx) {
    const colors = tone(cx);
    const typing = edges.keyboard > 0;
    const { home, round: end } = sheetFoot();
    // Open, while a finger holds it, and while it slides away after one let it go.
    const shown = this.panelVisible(open);
    const round = shown ? 24 : 16;
    // Over the keyboard the sheet is short: what the agent said takes less of it.
    this.tight = typing;
    const below = this.held ?? (this.leaving ? this.tall : 0);
    // Closed, it is a round glass button in the sheet's bottom-right corner, the menu button's match: concentric with
    // the sheet's corner, so it sits as far in from the bottom as from the side. A tap or a pan up opens it.
    if (!shown) {
      const box = MENU_BUTTON.box;
      return solid(div(), (event, cx) => this.grip(event, shown, cx))
        .id("notch-place")
        .flex_none()
        .size(box)
        // In the sheet's top right corner, the menu button's match: Ask sits where a thumb reaches for it in
        // ChatGPT. It still opens from the bottom, with the keyboard.
        .absolute()
        .top(MENU_BUTTON.inset)
        .right(MENU_BUTTON.inset)
        .on_click((_event, cx) => this.type(cx))
        .child(afloat(box, cx).child(this.knob(state, cx)));
    }
    // What it covers of the space takes no press through it. A finger moves it as an iOS sheet: up from the tab,
    // down by its grabber and title row (`grip`). A press on the space does not put it away: only the keyboard goes.
    // GPUI hands every step of a pan to what is under the point it started at, so the place takes the pan and stays;
    // only what is drawn in it moves with the finger.
    return solid(div(), (event, cx) => this.grip(event, shown, cx))
      .id("notch-place")
      .relative()
      .when(shown, (el) => el.w_full())
      .when(!shown, (el) => el.w(CLOSED[state]).h(HANG + home))
      .spring("width", { response: 380, damping: 0.8 })
      .on_mouse_down_out(() => {
        if (this.focused) this.lead.focus();
      })
      .when(!shown, (el) => el.on_click((_event, cx) => this.type(cx)))
      .child(
        div()
          .id("notch")
          .w_full()
          .when(!shown, (el) => el.h_full())
          .when(shown, (el) => el.rounded_b(end).shadow(depth(cx).menu))
          .relative()
          .top(below)
          .transition("top", this.held !== undefined ? HELD : motion.glide)
          .rounded_t(round)
          .bg(paper(cx))
          .child(
        v_flex()
          .size_full()
          .rounded_t(round)
          .when(shown, (el) => el.rounded_b(end))
          .bg(colors.window)
          .border_t(1)
          .border_l(1)
          .border_r(1)
          .border_color(colors.line)
          .overflow_hidden()
          .pb(home)
          .when(shown, (el) => el.child(div().flex_none().mx_auto().mt(6).w(36).h(5).rounded_full().bg(colors.lineStrong)))
          .child(shown ? this.panel(state, cx) : div().w_full().h(HANG).child(this.closed(state, cx))),
          ),
      )
      // The field stays at the bottom while what is above it slides down, and goes only when the notch has closed.
      .when(shown && this.fielded(state), (el) =>
        el.child(
          div()
            .absolute()
            .left(0)
            .right(0)
            .bottom(0)
            .child(
          div()
            .id("notch-field")
            .relative()
            // Let go, it goes down with the notch instead of waiting for it.
            .top(this.leaving ? this.tall : 0)
            .transition("top", motion.glide)
            .bg(paper(cx))
            .rounded_b(end)
            .child(
              div()
                .bg(colors.window)
                .rounded_b(end)
                .border_l(1)
                .border_r(1)
                .border_color(colors.line)
                .px(fieldInset())
                .pb(fieldInset())
                .child(this.field(state, cx)),
            ),
            ),
        ),
      );
  }

  /**
   * A finger's pan up or down on the notch, on a phone. Closed, a pan up brings it up under the finger; open, a pan
   * down that starts on its grabber or title row takes it down, and a pan up there gives a little. Let go, it opens
   * when it was flicked up or a third of it is up, and goes away when it was flicked down or pulled down far.
   * @param {import("gpui-kit").ScrollWheelEvent} event @param {boolean} shown @param {Context} cx
   */
  grip(event, shown, cx) {
    // Its place is as tall as it is open, also while a finger pulls it up from closed.
    if (shown && this.lift === undefined && event.bounds !== undefined && event.bounds.height > HANG * 2) this.tall = event.bounds.height;
    const pan = this.pan.step(event, (toward, first) => (shown ? !this.leaving && (first.local_position?.y ?? GRIP) < GRIP : toward < 0));
    if (pan === undefined) return;
    // With the keyboard up a pan down drops it at once (iOS does, after 24 points), the sheet grows by the keyboard's
    // height under the finger, and the rest of the pan goes to what is then under where it started: the notch never
    // heard it end. So it goes away at the first step down instead of following the finger.
    // A pan up goes on as without the keyboard: the notch grows toward the conversation in full.
    if (shown && (phone()?.keyboard ?? 0) > 0 && pan.travel >= 0 && this.lift === undefined) {
      // Only the keyboard goes: the notch stays open over the taller sheet, as a sheet in iOS does.
      if (!("flung" in pan) && pan.travel > 0) {
        this.pan.pan = undefined;
        if (this.focused) this.lead.focus();
        cx.notify();
      }
      return;
    }
    const from = shown ? 0 : this.tall;
    const at = from + pan.travel;
    // Up past its place it resists, as a sheet as tall as what it holds.
    // Open, pulled up by its grabber, it grows under the finger toward the conversation in full; closed, a pull up
    // past its place resists.
    const held = at >= 0 ? Math.min(at, this.tall) : shown ? 0 : -Math.sqrt(-at) * 2;
    if (!("flung" in pan)) {
      this.held = held;
      this.lift = shown && at < 0 ? -at : undefined;
      cx.notify();
      return;
    }
    this.held = undefined;
    // Let go high enough (or flicked up), it grows on to the sheet's height and becomes the conversation in full, as a
    // sheet in iOS goes to its large size; else it sinks back.
    if (shown && (at <= -EXPAND || (pan.flung < 0 && at < -16))) {
      if (typeof host.haptic === "function") host.haptic("light");
      this.expanding = true;
      this.lift = this.fullHeight() - this.tall;
      cx.notify();
      cx.timer.after(motion.glide.duration, (cx) => {
        this.openFull(cx);
        this.expanding = false;
        this.lift = undefined;
        cx.notify();
      });
      return;
    }
    if (this.lift !== undefined) {
      this.expanding = true;
      this.lift = 0;
      cx.timer.after(motion.glide.duration, (cx) => ((this.expanding = false), (this.lift = undefined), cx.notify()));
    }
    const stays = pan.flung !== 0 ? pan.flung < 0 : shown ? held < DISMISS : held < (this.tall * 2) / 3;
    if (stays) this.reveal(cx);
    else this.leave(cx);
  }

  /** @param {boolean} open */
  panelVisible(open) {
    return open || this.held !== undefined || Boolean(this.leaving);
  }

  /** On a phone, how tall the open notch is when it fills the sheet: from just under the status bar to the bottom. */
  fullHeight() {
    const edges = phone();
    return edges === null ? this.tall : window.viewport_size().height - edges.top - edges.keyboard - 8;
  }

  /**
   * On a phone, the conversation in full was pulled down back into the space: the notch opens at the sheet's height
   * and shrinks to its own, so it reads as the same sheet coming down. @param {Context} cx
   */
  sinkFromFull(cx) {
    this.revealed = true;
    this.away = false;
    this.history = false;
    this.expanding = true;
    this.lift = this.fullHeight() - this.tall;
    cx.notify();
    cx.timer.after(16, (cx) => {
      this.lift = 0;
      cx.notify();
      cx.timer.after(motion.glide.duration, (cx) => ((this.expanding = false), (this.lift = undefined), cx.notify()));
    });
  }

  /** Slides the open notch down out of sight, and closes it there. @param {Context} cx */
  leave(cx) {
    this.leaving = true;
    if (this.focused) this.lead.focus();
    cx.notify();
    cx.timer.after(motion.glide.duration, (cx) => {
      this.leaving = false;
      this.putAway(cx);
    });
  }

  /**
   * The closed notch on a phone: a round button with the agent's mark, the ring, which draws itself round while it works, and a dot when a
   * question waits (amber), it finished (green) or it stopped (red). @param {string} state @param {Context} cx
   */
  knob(state, cx) {
    const colors = tone(cx);
    const dot = state === "asking" ? colors.warn : state === "done" ? colors.ok : state === "failed" ? colors.bad : null;
    return h_flex()
      .id("notch-knob")
      .size_full()
      .relative()
      .items_center()
      .justify_center()
      .rounded_full()
      .cursor_pointer()
      .bg(colors.raised)
      .active(pressed)
      .child(state === "working" ? ring("notch-knob-wait", cx, { width: 20, thick: 46, quiet: 0, color: colors.accent }) : (ring("notch-knob-wait", cx, { shown: false }), ringMark(cx, { width: 20, color: colors.fg })))
      .when(dot !== null, (el) =>
        el.child(div().absolute().top(1).right(1).size(11).rounded_full().border(2).border_color(colors.window).bg(dot ?? colors.ok)),
      );
  }

  /** What the closed notch says: the field itself while nothing is going on. @param {string} state @param {Context} cx */
  closed(state, cx) {
    const colors = tone(cx);
    const row = h_flex().size_full().items_center().justify_center().gap(space.sm).px(space.md).pt(2).text_size(type.ui);
    if (state === "offline") return row.child(div().text_color(colors.muted).child("Reconnecting…"));
    if (state === "working")
      return row
        .child(Spinner.new().size("xsmall").color(colors.accent))
        .child(div().flex_none().text_color(colors.fg).child(this.stopping ? "Stopping…" : this.turns.at(-1)?.pending ? "Sending…" : "Working"))
        .child(div().flex_none().font_family(mono).text_size(type.small).text_color(colors.faint).child(watch(Date.now() - (this.turns.at(-1)?.at ?? Date.now()))));
    if (state === "asking")
      return row.child(div().size(8).flex_none().rounded_full().bg(colors.warn)).child(div().flex_none().text_color(colors.fg).child("Needs your answer"));
    if (state === "done" || state === "failed") {
      const title = this.list.find((chat) => chat.id === this.chat)?.title ?? "";
      return row
        .child(
          state === "done"
            ? h_flex().size(14).flex_none().items_center().justify_center().rounded_full().bg(colors.ok).text_color(colors.window).child(icon("check", 10))
            : icon("triangle-alert", 14).text_color(colors.bad),
        )
        .child(div().flex_none().text_color(colors.fg).child(state === "done" ? "Done" : "It stopped"))
        .child(div().min_w_0().truncate().text_color(colors.faint).child(title));
    }
    return row.child(ringMark(cx, { width: 18, color: colors.accent })).child(div().flex_none().text_color(colors.muted).child("Ask anything"));
  }

  /** The open notch's title row: whose conversation, and what it can do with it. @param {Context} cx */
  head(cx) {
    const colors = tone(cx);
    const title = this.chat === undefined ? "New chat" : (this.list.find((chat) => chat.id === this.chat)?.title ?? "");
    return h_flex()
      .w_full()
      .h(30)
      .mb(6)
      .items_center()
      .gap(2)
      .map(enter("notch-head", cx, { order: 0, rise: -4 }))
      .child(
        // Where the closed notch said "Ask anything": a click here, too, is a click into the field.
        h_flex()
          .id("notch-title")
          .flex_1()
          .min_w_0()
          .h_full()
          .items_center()
          .gap(space.sm)
          .px(space.xs)
          .cursor_text()
          .on_click((_event, cx) => this.type(cx))
          .child(div().min_w_0().truncate().text_size(type.ui).font_semibold().text_color(colors.fg).child(this.history ? "Conversations" : title))
          .when((this.history || this.chat === undefined) && !this.tray, (el) => el.child(div().flex_none().text_size(type.ui).text_color(colors.faint).child(`in ${this.name}`))),
      )
      .child(
        iconButton("notch-history", "clock", (_event, cx) => ((this.history = !this.history), cx.notify()), cx)
          .when(this.history, (el) => el.bg(colors.raised).text_color(colors.fg))
          .tooltip(this.tray ? "Conversations" : `Conversations in ${this.name}`),
      )
      .child(iconButton("notch-new", "square-pen", (_event, cx) => this.pick(null, cx), cx).tooltip(this.tray ? "New conversation" : `New conversation in ${this.name}`))
      // Open in full: the conversation, or a new one of the space on a page of its own, with the whole prompt field
      // (the model, thinking, the context). What is written here goes along.
      .when(this.chat !== undefined || !this.tray, (el) =>
        el.child(
          iconButton("notch-open", "maximize-2", (_event, cx) => this.openFull(cx), cx).tooltip(
            this.tray ? "Open it in the window" : this.chat === undefined ? `Open a new conversation in ${this.name} in full` : "Open the conversation",
          ),
        ),
      )
      // Grown, it stays open: this makes it small again.
      .when(this.size !== null && phone() === null, (el) =>
        el.child(iconButton("notch-shrink", "minimize-2", (_event, cx) => this.shrink(cx), cx).tooltip("Make it small again  Esc")),
      );
  }

  /** The open notch: whose conversation, what is happening in it, and the field. @param {string} state @param {Context} cx */
  panel(state, cx) {
    const edges = phone();
    // On a phone it is never taller than the sheet over the keyboard, and what it holds scrolls between its head
    // and the field, which stay in place.
    const tallest = edges === null ? 0 : window.viewport_size().height - edges.top - edges.keyboard - 96;
    return v_flex()
      .when(edges === null, (el) => (this.size === null && !this.tray ? el.w(WIDE) : el.w_full()))
      .when(edges !== null && this.lift === undefined, (el) => el.w_full().max_h(Math.max(240, tallest)))
      // Pulled up toward the conversation in full, or coming down from it: as tall as it is pulled, gliding once let go.
      .when(edges !== null && this.lift !== undefined, (el) =>
        el
          .id("notch-panel")
          .w_full()
          .h(Math.max(0, Math.min(this.fullHeight(), this.tall + (this.lift ?? 0))))
          .transition("height", this.expanding ? motion.glide : HELD),
      )
      .px(14)
      .pt(edges === null ? space.md : space.xs)
      .pb(space.md)
      .child(div().flex_none().child(this.head(cx)))
      .child(
        div()
          .id("notch-scroll")
          .w_full()
          .when(edges !== null, (el) => el.flex_1().min_h_0().overflow_y_scrollbar())
          .map(enter("notch-body", cx, { order: 1, rise: -6 }))
          .child(this.history ? this.earlier(cx) : this.body(state, cx)),
      )
      // A question has a field of its own for the answer. On a phone the field is pinned to the bottom by `dock`,
      // where it stays while the rest slides; here only its room is kept.
      .when(this.fielded(state) && edges === null, (el) => el.child(this.field(state, cx)))
      .when(this.fielded(state) && edges !== null, (el) => el.child(div().flex_none().h(this.fieldHeight())));
  }

  /** Whether the open notch has its field: not while a question waits, which has one of its own. @param {string} state */
  fielded(state) {
    return state !== "asking" || this.history;
  }

  /** How tall the phone's field is with what is attached to it (`field`): its gap, the strip of files, the pill. */
  fieldHeight() {
    // Under it the panel keeps its own padding and the home bar; the field stands `fieldInset` from the bottom.
    return space.md + (this.prompt.alternatives().length ? 40 : 0) + (this.files.length + this.coming_() > 0 ? 56 + space.sm : 0) + 50 + Math.max(0, fieldInset() - space.md - sheetFoot().home);
  }

  /** How many files are still being kept for this field. */
  coming_() {
    return Object.values(this.coming).reduce((sum, count) => sum + count, photosComing(this.photos));
  }

  /** The field, under what is happening, as in a conversation. @param {string} state @param {Context} cx */
  field(state, cx) {
    const colors = tone(cx);
    const typed = this.words.value().trim() !== "" || this.files.length > 0;
    const touch = phone() !== null;
    const button = touch ? 36 : 28;
    const chat = this.chat, target = this.stopTarget;
    return v_flex()
      .w_full()
      .flex_none()
      .pt(space.md)
      .when(this.prompt.alternatives().length > 0, el => el.child(this.prompt.choices(cx)))
      .when(this.files.length + this.coming_() > 0, (el) =>
        el.child(
          div()
            .pb(space.sm)
            .child(
              attachments(this.files, colors, {
                cx,
                waiting: this.coming_() - photosComing(this.photos),
                sending: photosComing(this.photos),
                onStop: (index, cx) => stopPhotos(this.photos, index, cx),
                onRemove: (index, cx) => {
                  this.files.splice(index, 1);
                  this.saveDraft();
                  cx.notify();
                },
              }),
            ),
        ),
      )
      .child(
        h_flex()
          .w_full()
          .h(touch ? 50 : 40)
          .items_center()
          .gap(touch ? 2 : space.sm)
          .px(touch ? 7 : 6)
          .rounded_full()
          .border(1)
          .border_color(this.focused ? colors.lineStrong : colors.line)
          .bg(colors.raised)
          .child(this.plus(cx))
          // Just before the field, so the next stop after it is the field.
          .child(div().id("notch-lead").size(0).track_focus(this.lead).tab_index(0))
          .child(Textarea.new(this.words).flex_1().min_w_0().h(touch ? 40 : 32).px(0).border(0).bg(clear).text_size(touch ? 17 : type.body).text_color(colors.fg))
          // While the agent works, what is sent steers it; the field says so while it is empty.
          .when(state === "working" && !typed, (el) => el.child(div().flex_none().text_size(type.small).text_color(colors.faint).child("steers the work")))
          .child(
            // While the agent works and nothing is typed, the button stops it; otherwise it sends. As in a conversation.
            (state === "working" || (state === "offline" && this.busy)) && !typed
              ? Button.new("notch-stop")
                  .flex()
                  .flex_none()
                  .items_center()
                  .justify_center()
                  .size(button)
                  .rounded_full()
                  .bg(colors.fg)
                  .text_color(colors.pane.slice(0, 7))
                  .cursor_pointer()
                  .hover((style) => style.opacity(dim.hover))
                  .active(pressed)
                  .on_click(() => chat !== undefined && chats.stop(chat, "notch", target))
                  .tooltip("Stop")
                  .child(icon("square", 13))
              : Button.new("notch-send")
                  .disabled(!typed)
                  .flex()
                  .flex_none()
                  .items_center()
                  .justify_center()
                  .size(button)
                  .rounded_full()
                  .bg(typed ? colors.accent : colors.raised)
                  .text_color(typed ? colors.onAccent : colors.faint)
                  .when(typed, (el) => el.cursor_pointer().active(pressed).on_click((_event, cx) => this.send(cx)))
                  .tooltip("Send")
                  .child(icon("arrow-up", touch ? 19 : 15)),
          ),
      );
  }

  /** The conversation in sight: the question it waits on, the work under way, or the last answer. @param {string} state @param {Context} cx */
  body(state, cx) {
    const colors = tone(cx);
    const turn = this.turns.at(-1);
    const quiet = (/** @type {string} */ text) => div().px(space.xs).py(space.xs).text_size(type.ui).line_height(1.5).text_color(colors.muted).child(text);
    if (state === "offline" && this.busy) return quiet("Last seen working");
    if (this.chat === undefined) return quiet(this.tray ? "A new conversation. Its answer comes here, and it is in the sidebar too." : `A new conversation. It works where ${this.name} works, and its answer comes here.`);
    if (this.stopping) return quiet("Stopping…");
    if (state === "asking") return div().w_full().pt(space.xs).child(this.question);
    if (turn === undefined) return quiet("Nothing was said here yet.");
    // What the person said, on the right as in a conversation, as the chat's own bubble (`said` in chat.js). A long
    // one is cut to a few lines: a scroll area on the bubble drew it centred, and one around it cut it on the left
    // (2026-11-23).
    const said = v_flex()
      .w_full()
      .items_end()
      .gap(space.sm)
      .pb(space.xs)
      // What they attached, over their words, as in a conversation.
      .when(turn.files.length > 0, (el) => el.child(attachments(turn.files, colors, { size: this.tight ? 44 : 64 }).justify_end()))
      .when(turn.text !== "", (el) => el.child(
        div()
          .id(`notch-asked-${turn.id}`)
          .max_w("78%")
          .max_h(this.tight ? 80 : 140)
          .overflow_hidden()
          .px(14)
          .py(8)
          .rounded(radius.bubble)
          .bg(colors.raised)
          .text_size(type.body)
          .line_height(1.5)
          .text_color(colors.fg)
          .child(turn.text),
      ));
    if (state === "working") return v_flex().w_full().gap(space.sm).child(said).children(this.work(turn, cx).filter((row) => row !== null));
    return v_flex()
      .w_full()
      .gap(space.xs)
      .child(said)
      .when(turn.answer !== undefined, (el) =>
        el.child(
          div()
            .id(`notch-answer-${turn.answer?.id}`)
            .w_full()
            // On a phone the sheet itself scrolls (`panel`), and grows with the answer up to the screen: a box that
            // scrolled inside it kept a long answer in a strip while most of the screen above stood empty.
            .when(phone() === null, (el) => el.max_h(this.tight ? 132 : 236).overflow_y_scrollbar())
            .px(space.xs)
            .text_size(type.body)
            .line_height(1.5)
            .text_color(colors.fg)
            .child(prose(`notch-${turn.answer?.id}`, turn.answer?.text ?? "", turn.answer?.images, colors, { alone: ALONE, beside: BESIDE })),
        ),
      )
      .when(turn.error !== undefined, (el) => el.child(div().px(space.xs).text_size(type.ui).line_height(1.5).text_color(colors.bad).child(turn.error ?? "")))
      .when(turn.endedAt !== undefined, (el) =>
        el.child(
          h_flex()
            .w_full()
            .items_center()
            .gap(space.sm)
            .px(space.xs)
            .pt(space.xs)
            .text_size(type.small)
            .text_color(colors.faint)
            .child(clock(turn.endedAt ?? 0))
            .child(div().size(3).flex_none().rounded_full().bg(colors.faint))
            .child(`Worked for ${span((turn.endedAt ?? turn.at) - turn.at)}`)
            .when(summary(turn.steps) !== "", (el) =>
              el.child(div().size(3).flex_none().rounded_full().bg(colors.faint)).child(div().min_w_0().truncate().child(summary(turn.steps))),
            ),
        ),
      );
  }

  /** The work under way: how long it has gone on, with the way to stop it; what the agent last said; the call it is on. @param {Turn} turn @param {Context} cx */
  work(turn, cx) {
    const colors = tone(cx);
    const said = turn.steps.findLast((step) => step.kind === "text");
    const call = turn.steps.findLast((step) => step.kind === "tool");
    // Only the steers the agent has not moved past: queued, or sent after its newest call. Every earlier one stacked
    // up under the work for the whole turn; the transcript keeps them all.
    const last = turn.steps.findLastIndex((step) => step.kind === "tool");
    const notes = turn.steps.filter((step, at) => step.kind === "note" && (step.queued || at > last));
    const tool = call?.kind === "tool" ? toolOf(call) : OTHER;
    return [
      h_flex()
        .w_full()
        .h(30)
        .px(space.xs)
        .items_center()
        .gap(space.sm)
        .text_size(type.ui)
        .child(Spinner.new().size("xsmall").color(colors.accent))
        .child(div().font_features("tnum").child(ShimmerText.new(turn.pending ? "Sending…" : `Working for ${span(Date.now() - turn.at)}`).id("notch-working"))),
      turn.waiting !== undefined ? div().px(space.xs).text_size(type.ui).line_height(1.5).text_color(colors.muted).child(turn.waiting) : null,
      said?.kind === "text"
        ? div()
            .id(`notch-said-box-${said.id}`)
            .w_full()
            .when(phone() === null, (el) => el.max_h(this.tight ? 110 : 200).overflow_y_scrollbar())
            .px(space.xs)
            .map(enter(`notch-said-${said.id}`, cx, { keep: true, order: 0, rise: 6 }))
            .text_size(type.body)
            .line_height(1.5)
            .text_color(colors.fg)
            .child(TextView.markdown(`notch-said-${said.id}`, said.text))
        : null,
      call?.kind === "tool"
        ? h_flex()
            .w_full()
            .h(34)
            .px(10)
            .items_center()
            .gap(space.sm)
            .rounded(radius.control)
            .bg(colors.raised)
            .map(enter(`notch-call-${call.id}`, cx, { keep: true, order: 0, rise: 6 }))
            .text_size(type.ui)
            .child(icon(tool.glyph, 14).text_color(call.status === "failed" ? colors.bad : colors.muted))
            .child(div().flex_none().text_color(colors.fg).child((call.status === "running" || call.status === "waiting" ? tool.doing : tool.did) || call.name))
            .child(div().flex_1().min_w_0().truncate().font_family(mono).text_size(type.small).text_color(colors.faint).child(call.target))
            .when(call.status === "running", (el) => el.child(Spinner.new().size("xsmall").color(colors.muted)))
        : null,
      // What the call returned as pictures (a screenshot, a picture it read), small, under it.
      call?.kind === "tool" && (call.images?.length ?? 0) > 0
        ? h_flex()
            .w_full()
            .flex_wrap()
            .gap(space.sm)
            .px(space.xs)
            .children((call.images ?? []).slice(-3).map((one, at) => picture(`notch-${call.id}-${at}`, one, this.tight ? TIGHT : BESIDE, colors)))
        : null,
      ...notes.map((note) =>
        h_flex()
          .w_full()
          .min_w_0()
          .px(space.xs)
          .items_center()
          .gap(space.sm)
          .text_size(type.ui)
          .child(icon("corner-down-right", 13).text_color(colors.accent))
          .child(div().flex_1().min_w_0().truncate().text_color(colors.muted).child(`${note.kind === "note" && note.queued ? "Steering" : "You steered"}: ${note.text}`)),
      ),
    ];
  }

  /** The space's conversations, newest first; the one in sight is ticked. @param {Context} cx */
  earlier(cx) {
    const colors = tone(cx);
    const mine = this.list.filter((chat) => (this.tray ? chat.space === undefined || chat.space === null : chat.space === this.space));
    if (mine.length === 0) return div().px(space.xs).py(space.xs).text_size(type.ui).text_color(colors.muted).child("No conversations here yet.");
    return div()
      .id("notch-history-list")
      .w_full()
      .when(phone() === null, (el) => el.max_h(280).overflow_y_scrollbar())
      .child(
        v_flex().children(
          mine.map((chat) =>
            Button.new(`notch-chat-${chat.id}`)
              .flex()
              .w_full()
              .h(32)
              .px(space.sm)
              .gap(space.sm)
              .items_center()
              .rounded(radius.control)
              .text_size(type.ui)
              .text_color(colors.fg)
              .cursor_pointer()
              .hover((style) => style.bg(colors.hover))
              .active(pressed)
              .on_click((_event, cx) => this.pick(chat.id, cx))
              .child(div().flex_1().min_w_0().truncate().child(chat.title))
              .child(
                chat.busy
                  ? Spinner.new().size("xsmall").color(colors.muted)
                  : div().flex_none().text_size(type.small).text_color(colors.faint).child(ago(chat.updatedAt)),
              )
              .child(chat.id === this.chat ? icon("check", 14).text_color(colors.accent) : div().size(14).flex_none()),
          ),
        ),
      );
  }

}
