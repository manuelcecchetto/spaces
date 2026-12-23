// A conversation with the agent: the transcript, and the prompt field under it.
//
// The transcript is a list of turns. A turn is what the person said, the work the agent did, and its answer. The
// work (thinking, narration and tool calls) is folded under one "Worked for…" line: open while the agent is working,
// closed once the run ends, and the person can open it again.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, Button, Textarea, TextareaState, TextView } from "gpui-base";
import { MessageScroller, MessageScrollerState, ShimmerText, Spinner } from "gpui-component";
import { liveRun } from "./lib/chat-actions.js";
import Composer from "./composer.js";
import Question from "./question.js";
import { app, chats, files, follow, kept } from "./lib/brain.js";
import { emit, on, saying } from "./lib/bus.js";
import { richText } from "./answer.js";
import { prose, picture as picture_ } from "./lib/pictures.js";
import { whenMath } from "./math.js";
import { clock, number, span } from "./lib/format.js";
import { entering } from "./motion.js";
import { frame, mono, radius, sans, space, tone, type } from "./theme.js";
import { phone } from "host";
import * as host from "host";
import { call } from "brain";
import { COLUMN } from "./layout.js";
import { stepDrawing, toolOf } from "./steps.js";
import { MENU_BUTTON, attachments, composerHeight, composerInset, dockFoot, fieldInset, button, backLink, icon, keys, pressed, sheetFoot } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {ReturnType<typeof tone>} Colors */
/**
 * @typedef {{ src: string, name: string, image: boolean, tile?: string, folder?: true }} Shown
 * @typedef {{ src: string, width: number, height: number }} Picture
 * @typedef {{ id: string, kind: "thinking" | "text", text: string, images?: Record<string, Picture> }
 *   | { id: string, kind: "note", text: string, files: Shown[], queued: boolean }
 *   | { id: string, kind: "tool", name: string, target: string, status: "running" | "waiting" | "done" | "failed", input?: string,
 *       output: string, size?: number, startedAt?: number, endedAt?: number, timeout?: number, images?: Picture[], details?: any }} Step
 * @typedef {{ id: string, text: string, files: Shown[], at: number, steps: Step[],
 *   stopReason?: string, answer?: { id: string, text: string, images?: Record<string, Picture> }, error?: string, waiting?: string, endedAt?: number,
 *   live: boolean, pending?: boolean, stopping?: boolean }} Turn
 */

// How a tool call reads (its icon, its verbs, how a summary counts it) and the renderers of its details are steps.js.
export { OTHER, TOOLS } from "./steps.js";

// The widest the conversation gets is `COLUMN` in layout.js.
/** The height of the prompt field while it is empty. */
const PROMPT = 92;

/**
 * A turn whose open work holds more steps than this is drawn as rows of its own in the transcript's list: its head
 * (what was said, the line of the work), one row for each step, and its tail (the answer). The list builds only the
 * rows on screen, so work of any length is all there and scrolls as fast as a short one. Drawn as one row, a turn of
 * 570 steps was built again whole at every frame of a scroll, 45 ms a frame (2026-11-19). A shorter turn stays one
 * row, which keeps the newest turn as tall as the transcript (`landed`).
 */
const SPLIT = 24;

/** A local picture a text references, `![alt](reference)`, as the brain finds them (`withPictures` in chat.ts). */
/** The widest and tallest a picture alone in a text is drawn, in points; and several side by side, or a tool's. */
const ALONE = { width: 720, height: 520 };
const BESIDE = { width: 352, height: 260 };

/** Tools whose target is a file, which is shown by its name. */
const FILES = new Set(["read", "write", "edit"]);

/**
 * A text as a markdown view shows it as it is: in a fence longer than any run of backticks it holds, so nothing in it
 * is read as markdown. @param {string} text
 */
function verbatim(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/** Characters of code a line of an opened tool call holds at the conversation's widest, to guess how lines wrap. */
const WRAP_AT = 100;

/**
 * Text up to `most` tall inside the transcript, as pi-gna draws a tool's command and output: text that fits is the
 * page's, as tall as it is wrapped and with no scroll of its own; only longer text is a box that scrolls. A box
 * sized by its line breaks alone cut a long command that wraps to a line of 48 points (2026-11-29). Its text can be
 * selected.
 * @param {string} id @param {string} text @param {number} most @param {string} color
 */
function scrolling(id, text, most, color) {
  // On a phone a box that scrolls inside the transcript takes the finger that meant to scroll the conversation: the
  // text is part of the page there, wrapped, and "Show all" (`PHONE_LINES`) is how more of it comes in.
  if (phone() !== null)
    return div().w_full().px(space.md).py(space.sm).font_family(mono).text_size(type.small).line_height(1.5).text_color(color).child(text);
  // Rows as drawn, each line wrapping every `WRAP_AT` characters: 20 points a row and 28 around them.
  const rows = text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / WRAP_AT)), 0);
  const fits = 20 * rows + 28 < most;
  const view = TextView.markdown(id, verbatim(text)).selectable(true).text_color(color);
  return fits
    ? div().w_full().text_size(type.small).child(view)
    : div().w_full().h(most).text_size(type.small).child(view.scrollable(true));
}

/** Lines an opened output shows before "Show all": a few screens of its box, as pi-gna does (`Clipped`). */
const SHOWN_LINES = 400;
/** The same on a phone, where the output is part of the page rather than a box of its own. */
const PHONE_LINES = 30;

/** What a turn's tools did, in a few words: "read 2 files · ran 3 commands". @param {Step[]} steps */
export function summary(steps) {
  /** @type {Map<string, { verb: string, one: string, many: string, n: number }>} */
  const counts = new Map();
  let others = 0;
  for (const step of steps) {
    if (step.kind !== "tool") continue;
    const count = toolOf(step).count;
    if (count === undefined) others += 1;
    else {
      const entry = counts.get(count[0]) ?? { verb: count[0], one: count[1], many: count[2], n: 0 };
      entry.n += 1;
      counts.set(count[0], entry);
    }
  }
  const parts = [...counts.values()].map(({ verb, one, many, n }) => (one === "" ? verb : `${verb} ${n} ${n === 1 ? one : many}`));
  if (others > 0) parts.push(`${others} more ${others === 1 ? "step" : "steps"}`);
  const steered = steps.filter((step) => step.kind === "note").length;
  if (steered > 0) parts.push(steered === 1 ? "steered once" : `steered ${steered} times`);
  return parts.join(" · ");
}

export default class Chat extends View {
  /**
   * @param {{ chat?: number, bound?: boolean, height?: number } | undefined} props The conversation to start on, if any.
   *   `bound`: it is held by something else (the notch, grown), which says which conversation it shows and how tall it
   *   is (`height`); it then ignores the window's choice of conversation.
   * @param {Context} cx
   */
  init(props, cx) {
    /** The conversation shown, if any. @type {number | undefined} */
    this.id = undefined;
    this.bound = props?.bound === true;
    /** The height it has, when the one that holds it says; otherwise the window's. @type {number | undefined} */
    this.height = props?.height;
    /** The conversation the one that holds it asked for, taken up at the next render. @type {number | undefined} */
    this.wanted = props?.chat;
    /** @type {Turn[]} */
    this.turns = [];
    this.busy = false;
    this.passage = TextareaState.new({ placeholder: "Select a passage" });
    this.passage.set_auto_grow(2, 6);
    this.passage.on("select", (_event, cx) => cx.notify());
    this.passage.on("change", (_event, cx) => cx.notify());
    follow(cx, "chats", (list) => { this.listed = list ?? []; });
    // A phone's field is narrow: the long hint would be cut off.
    this.composer = cx.new(Composer, {
      place: this.bound ? "notch-chat" : "chat",
      ...(phone() === null ? (this.bound ? { hint: "Ask anything" } : {}) : { hint: "Ask anything" }),
    });
    /** The question the agent asked here and waits on, which takes the prompt field's place. */
    this.question = cx.new(Question, { only: -1 });
    this.asking = false;
    this.scroller = MessageScrollerState.new(0);
    /** Work folds the person opened or closed themselves, by turn and phase. @type {Map<string, boolean>} */
    this.folds = new Map();
    /** Tool calls whose output is shown. @type {Set<string>} */
    this.shown = new Set();
    /**
     * Tool calls opened whole: a step carries the start of its input and output, and opening it asks the brain for
     * all of it (`chat.output`), once it has stopped running: by the step's id, with the status it was asked for at
     * (a status that moves on asks again), "loading" while it is asked for and "failed" when it could not be had.
     * @type {Map<string, { input: string, output: string, status: string } | "loading" | "failed">}
     */
    this.whole = new Map();
    /** Opened outputs shown past their first `SHOWN_LINES` lines. @type {Set<string>} */
    this.all = new Set();
    /**
     * The transcript's rows: a turn, or a part of one whose work is split (`SPLIT`), with the key that follows it.
     * `sig` changes when what the row draws may change height: only those rows are measured again.
     * @type {{ key: string, turn: number, part: "turn" | "head" | "step" | "tail", step?: number, sig?: string }[]}
     */
    this.rows = [];
    /** The answer just copied, so its button can say so. */
    this.copied = "";
    /** What the transcript has drawn of this conversation: turns, steps and answers, by id. @type {Set<string>} */
    this.drawn = new Set();
    /** What is new in it since, drawn for one frame where it comes in from. @type {Set<string>} */
    this.arriving = new Set();
    /**
     * The turn the person started while looking at this conversation. It is as tall as the transcript, so what
     * they said lands at the top and the answer is written under it, in the room it leaves.
     * @type {string | undefined}
     */
    this.landed = undefined;

    /** The commit the window runs. @type {string | undefined} */
    this.live = undefined;
    /** The last change is being taken back. */
    this.undoing = false;
    follow(cx, "app", (value) => (this.live = value?.commit));
    // Scrolling draws the list, not this view: where the reading is gets noted once a second as well.
    cx.timer.every(1000, () => this.keep());
    // The turn that fills the transcript is as tall as the window lets it be.
    follow(cx, "window", () => this.scroller.remeasure());
    // Answers drawn before MathJax was in show their TeX: drawn again, at their new heights, once it is.
    whenMath(() => {
      this.scroller.remeasure();
      cx.notify();
    });
    // Whoever asks for a conversation to be shown says which one.
    on(cx, "select", (id, cx) => {
      if (!this.bound) this.select(id, cx);
    });
    // Opened in full from a space's notch: at its end, where the notch was reading, not where it was last left.
    on(cx, "chat-end", (id) => {
      if (this.bound || id !== this.id) return;
      this.resume = null;
      this.toEnd = true;
      if (this.rows.length > 0) this.scroller.scroll_to_end();
    });
    on(cx, "chat-resolved", ({ before, chat }) => {
      if (this.id !== before) return;
      this.id = chat;
      this.address(this.busy);
      this.question.set_props({ only: chat });
    });
    /** One Esc was pressed while the agent works: the next stops it (`escape` in main.js). */
    this.armed = false;
    on(cx, "esc-armed", (armed, cx) => {
      if (this.bound) return;
      this.armed = armed === true;
      cx.notify();
    });
    this.linked = typeof host.linked === "function" ? host.linked() : true;
    on(cx, "link", (value) => { if (typeof value?.up === "boolean") this.linked = value.up; });
    // "Working for 12s" counts only while this window can see the work.
    cx.timer.every(1000, (cx) => {
      if (this.busy && this.linked) cx.notify();
    });
    if (typeof props?.chat === "number") this.select(props.chat, cx);
  }

  /** What the one that holds it says, while it is `bound`. @param {{ chat?: number, height?: number } | undefined} props */
  update(props) {
    // In the sheet, the window says which space the conversation is of: its name is the way back.
    if (!this.bound) {
      this.backTo = /** @type {any} */ (props)?.back;
      // A new conversation opened in full from a space's notch is that space's: its first message makes it there.
      const space = /** @type {any} */ (props)?.space;
      if (space !== this.space) ((this.space = space), this.address(this.busy));
      /** The run this conversation is, when other work started it: it is read and stopped, not written to. */
      this.run = /** @type {any} */ (props)?.run;
      return;
    }
    this.wanted = props?.chat;
    if (props?.height !== this.height) {
      this.height = props?.height;
      this.scroller.remeasure();
    }
  }

  /** Tells the prompt field whom it writes to. @param {boolean} busy */
  address(busy) {
    this.composer.set_props({ chat: this.id, run: this.stopTarget, busy, asking: this.asking, space: this.id === undefined ? this.space : undefined });
  }

  /** @param {number | undefined} id @param {Context} cx */
  select(id, cx) {
    if (id === this.id) return;
    this.following?.cancel();
    this.id = id;
    this.picking = undefined;
    this.parent = undefined;
    this.quote = "";
    this.stopTarget = undefined;
    this.turns = [];
    this.rows = [];
    this.busy = false;
    this.scroller.reset(0);
    this.asking = false;
    this.address(false);
    this.question.set_props({ only: id ?? -1 });
    this.drawn = new Set();
    this.arriving = new Set();
    this.landed = undefined;
    this.whole = new Map();
    this.all = new Set();
    if (id === undefined) return;
    // A publish loads the app anew: what the person opened, and where they were reading, comes back as they left it.
    const was = kept(this.keptKey(), { folds: [], shown: [], all: [], top: null });
    this.folds = new Map(Array.isArray(was.folds) ? was.folds : []);
    this.shown = new Set(Array.isArray(was.shown) ? was.shown : []);
    this.all = new Set(Array.isArray(was.all) ? was.all : []);
    /** Where the reading was, to scroll back to once the rows are there; null when it followed the end. */
    this.resume = was.top;
    let opened = false;
    this.following = chats.follow(cx, id, (view, changed, cx) => {
      const before = this.turns.length;
      this.parent = view.parent;
      this.quote = view.quote ?? "";
      this.turns = view.turns;
      // What a conversation holds when it is opened is there, with the sheet. What comes after comes in: what the
      // person said, each step of the work, the answer.
      this.arrive(opened, changed, cx);
      opened = true;
      const asking = view.question !== null && view.question !== undefined;
      const target = liveRun(view);
      const readdress = view.busy !== this.busy || asking !== this.asking || target !== this.stopTarget;
      this.stopTarget = target;
      this.busy = view.busy;
      this.asking = asking;
      if (readdress) this.address(view.busy);
      const grew = this.turns.length > before && before > 0;
      this.sync(changed, grew);
      if (this.resume !== null && this.resume !== undefined && this.rows.length > 0) {
        const at = this.rows.findIndex((row) => row.key === this.resume);
        this.resume = null;
        if (at >= 0) this.scroller.scroll_to_item(at);
      }
      this.refetch(cx);
      if (this.toEnd && this.rows.length > 0) {
        this.toEnd = false;
        this.scroller.scroll_to_end();
      }
      if (grew) {
        // What the person just said goes to the top of the transcript, and the answer is written under it.
        // The turn is as tall as the transcript, so that is also its end: once the answer outgrows it, the
        // view follows.
        const last = this.turns.at(-1);
        if (last?.live) {
          this.landed = last.id;
          this.scroller.scroll_to_item(this.rows.findIndex((row) => row.turn === this.turns.length - 1));
        } else this.scroller.scroll_to_end();
      }
    });
  }

  /** Whether a turn's work is open: as the person left it, or open while the agent works. @param {Turn} turn */
  open(turn) {
    return this.folds.get(`${turn.id}:${turn.live ? "working" : "done"}`) ?? turn.live;
  }

  /** The rows the turns are drawn in (`SPLIT`). */
  rowsOf() {
    /** @type {typeof this.rows} */
    const rows = [];
    this.turns.forEach((turn, index) => {
      if (!(this.open(turn) && turn.steps.length > SPLIT)) return void rows.push({ key: turn.id, turn: index, part: "turn" });
      const size = (/** @type {any} */ value) => (typeof value === "string" ? value.length : value === undefined || value === null ? 0 : JSON.stringify(value).length);
      rows.push({ key: `${turn.id}:head`, turn: index, part: "head", sig: `${turn.text}|${turn.files.length}|${turn.live}` });
      turn.steps.forEach((step, at) => {
        const any = /** @type {any} */ (step);
        rows.push({ key: `${turn.id}:step:${step.id}`, turn: index, part: "step", step: at, sig: `${size(any.text)}|${any.status}|${size(any.output)}|${size(any.target)}|${size(any.images)}|${any.queued}` });
      });
      rows.push({ key: `${turn.id}:tail`, turn: index, part: "tail", sig: `${size(turn.answer?.text)}|${size(turn.error)}|${size(turn.waiting)}|${turn.live}|${size(turn.answer?.images)}` });
    });
    return rows;
  }

  /**
   * Tells the virtual list what changed: the rows that came or went are spliced in where they are, so nothing above
   * them moves, and the rows of the turns that changed are measured again. The others keep their heights.
   * @param {number[]} changed The turns that changed. @param {boolean} [grew] A turn came after the last one, whose
   *   last row then no longer fills the transcript.
   */
  sync(changed, grew = false) {
    const before = this.rows;
    const after = this.rowsOf();
    this.rows = after;
    if (before.length === 0 || after.length === 0) return void this.scroller.reset(after.length);
    let start = 0;
    while (start < before.length && start < after.length && before[start].key === after[start].key) start++;
    let end = 0;
    while (end < before.length - start && end < after.length - start && before[before.length - 1 - end].key === after[after.length - 1 - end].key) end++;
    if (start === before.length && after.length > before.length) this.scroller.append(after.length - before.length);
    else if (start < before.length || start < after.length) this.scroller.splice({ start, end: before.length - end }, after.length - start - end);
    // A whole turn that changed is measured again; of split work only the rows whose own content changed, so the
    // heights of the hundreds of steps around them stay as measured and the view does not jump while it streams.
    const touched = new Set(changed);
    const was = new Map(before.map((row) => [row.key, row.sig]));
    const redrawn = after.flatMap((row, index) => {
      if (index >= start && index < after.length - end) return [];
      const again = row.part === "turn" ? touched.has(row.turn) : was.get(row.key) !== row.sig;
      return again ? [index] : [];
    });
    if (grew && start > 0) redrawn.push(start - 1);
    // In runs of neighbours, never one span from the first to the last.
    redrawn.sort((a, b) => a - b);
    for (let at = 0; at < redrawn.length; ) {
      let last = at;
      while (last + 1 < redrawn.length && redrawn[last + 1] === redrawn[last] + 1) last++;
      this.scroller.remeasure_items({ start: redrawn[at], end: redrawn[last] + 1 });
      at = last + 1;
    }
  }

  /**
   * Notes what is new in the transcript, so its rows draw it once where it starts and then in its place.
   * @param {boolean} moves False for what was already there when the conversation was opened.
   * @param {number[]} changed The turns that changed. @param {Context} cx
   */
  arrive(moves, changed, cx) {
    const fresh = [];
    for (const turn of changed.map((index) => this.turns[index]))
      for (const id of [turn.id, ...turn.steps.map((step) => step.id), ...(turn.answer ? [turn.answer.id] : [])])
        if (!this.drawn.has(id)) (this.drawn.add(id), fresh.push(id));
    if (!moves || fresh.length === 0) return;
    for (const id of fresh) this.arriving.add(id);
    cx.timer.after(24, (cx) => {
      for (const id of fresh) this.arriving.delete(id);
      cx.notify();
    });
  }

  /** Brings a part of a row in, if it is new. @param {string} id @param {number} [rise] */
  come(id, rise) {
    return entering(`in-${id}`, !this.arriving.has(id), { rise });
  }

  /** @param {string} id @param {string} value @param {Context} cx */
  copy(id, value, cx) {
    cx.write_to_clipboard(value);
    this.copied = id;
    cx.notify();
    cx.timer.after(1600, (cx) => {
      if (this.copied === id) this.copied = "";
      cx.notify();
    });
  }

  /** Opens or closes something in a row, whose height then changes. @param {() => void} change @param {Context} cx */
  /** Where this conversation's opened steps and reading place are kept across a publish (`kept`). */
  keptKey() {
    return `chat:${this.bound ? "notch" : "sheet"}:${this.id}`;
  }

  /** Keeps what is opened and where the reading is, for the copy a publish loads. */
  keep() {
    if (this.id === undefined) return;
    const top = this.scroller.is_following_tail() ? null : (this.rows[this.scroller.logical_scroll_top().item_ix]?.key ?? null);
    const now = JSON.stringify({ folds: [...this.folds], shown: [...this.shown], all: [...this.all], top });
    if (now === this.keptAs) return;
    this.keptAs = now;
    kept.save(this.keptKey(), JSON.parse(now));
  }

  toggle(change, cx) {
    change();
    // A fold of long work opened or closed is rows that came or went (`SPLIT`).
    this.sync([]);
    this.scroller.remeasure();
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    this.keep();
    // What the holder asks for is taken up out of the render: a conversation followed from inside one was never sent.
    if (this.bound && this.wanted !== this.id && !this.taking) {
      this.taking = true;
      cx.timer.after(0, (cx) => {
        this.taking = false;
        this.select(this.wanted, cx);
        cx.notify();
      });
    }
    // Give the scroller the area above the actual footer. Its jump button belongs to that
    // viewport too, including when a run, a question or a multiline draft changes the footer height.
    return v_flex()
      .size_full()
      .relative()
      .when(this.backTo !== undefined && !this.bound, (el) => el.child(this.way(cx)))
      .when(this.parent !== undefined, (el) => el.child(this.origin(cx)))
      .child(this.transcript(cx))
      .child(
        this.column()
          .when(phone() !== null && !this.bound, (el) => el.flex_none())
          .when(phone() === null, (el) => el.pb(space.lg))
          // The bound panel keeps its own corners. Full chats follow the dock’s outer edges.
          .when(phone() !== null, (el) => el.px(this.bound ? fieldInset() : composerInset()).pb(Math.max(fieldInset(), this.bound ? 0 : dockFoot().lift - (this.asking ? sheetFoot().home : 0))).when(!this.asking, (el) => el.mb(-sheetFoot().home)))
          .gap(space.sm)
          .when(this.armed && this.busy && !this.asking, (el) =>
            el.child(div().px(space.sm).text_size(type.small).text_color(tone(cx).muted).child("Press Esc again to stop")),
          )
          .child(div().w_full().child(
            this.picking ? this.picker(cx) : this.run !== undefined && !this.bound ? this.runBar(cx) : this.asking ? this.question : this.composer,
          )),
      );
  }

  /** @param {Context} cx */
  picker(cx) {
    const colors = tone(cx);
    const { start, end } = this.passage.selected_range();
    const text = this.passage.value();
    const quote = (start === end ? text : text.slice(start, end)).trim();
    const picking = this.picking;
    return v_flex().w_full().bg(colors.panel).rounded(radius.card).p(space.md).gap(space.sm)
      .child(div().text_size(type.ui).text_color(colors.muted).child("Select a passage or keep the whole answer"))
      .child(Textarea.new(this.passage).w_full().text_size(type.prose).text_color(colors.fg))
      .child(h_flex().justify_end().gap(space.sm)
        .child(button({ id: "cancel-side", label: "Cancel", onClick: (_e, cx) => { this.picking = undefined; cx.notify(); } }, cx))
        .child(button({ id: "open-side", kind: "main", label: start === end ? "Use text" : "Use selection",
          disabled: !quote || this.openingSide, onClick: (_e, cx) => {
            if (this.openingSide) return;
            this.openingSide = true;
            cx.notify();
            cx.spawn(async (cx) => {
              try {
                const child = await chats.side(picking.chat, picking.id, quote);
                if (this.picking === picking) {
                  this.picking = undefined;
                  emit("select", child);
                }
              } catch (error) {
                emit("action-error", { text: saying(error) });
              } finally {
                this.openingSide = false;
                cx.notify();
              }
            });
          } }, cx)));
  }

  /** @param {Context} cx */
  origin(cx) {
    const colors = tone(cx);
    const parent = this.listed?.find((one) => one.id === this.parent);
    return this.column().flex_none().pt(phone() ? MENU_BUTTON.inset + MENU_BUTTON.box : space.sm)
      .child(h_flex().gap(space.sm).items_center()
        .child(button({ id: "return-parent", label: parent ? "Original chat" : "Original unavailable",
          glyph: "arrow-left", disabled: !parent, onClick: () => emit("select", this.parent) }, cx))
        .child(div().text_size(type.small).text_color(colors.muted).child(parent?.busy ? "Still working" : "Side chat")))
      .child(div().pt(space.sm).text_size(type.body).text_color(colors.muted).truncate().child("“" + this.quote.replace(/\s+/g, " ") + "”"));
  }

  /**
   * What stands in the field's place under a run (a conversation other work started): what it is and how it is
   * going, and Stop while it works. Nobody writes to it: what it was asked came from the work that started it.
   * @param {Context} cx
   */
  runBar(cx) {
    const colors = tone(cx);
    const run = this.run;
    const working = run.status === "running";
    const state = working ? "Working" : run.status === "done" ? "Done" : run.status === "stopped" ? "Stopped" : "Failed";
    const words = [run.model, run.cost, run.status === "failed" ? run.error : null].filter(Boolean).join(" · ");
    return h_flex()
      .id("run-bar")
      .w_full()
      .min_h(48)
      .px(space.md)
      .py(space.sm)
      .gap(space.sm)
      .items_center()
      .rounded(radius.field ?? radius.card)
      .border(1)
      .border_color(colors.line)
      .bg(colors.panel)
      .child(working ? Spinner.new().size("xsmall").color(colors.muted) : icon(run.status === "done" ? "check" : run.status === "failed" ? "triangle-alert" : "square", 14).text_color(run.status === "done" ? colors.ok : run.status === "failed" ? colors.warn : colors.muted))
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .child(div().truncate().text_size(type.ui).text_color(colors.fg).child(`${state} · ${run.label}`))
          .when(words !== "", (el) => el.child(div().truncate().text_size(type.small).text_color(colors.muted).child(words))),
      )
      .when(working && this.id !== undefined, (el) =>
        el.child(
          Button.new("run-stop")
            .flex()
            .flex_none()
            .h(28)
            .px(space.md)
            .gap(6)
            .items_center()
            .rounded(radius.control)
            .border(1)
            .border_color(colors.lineStrong)
            .text_size(type.ui)
            .text_color(colors.fg)
            .cursor_pointer()
            .hover((style) => style.bg(colors.hover))
            .active(pressed)
            .on_click(() => void call("chat.stop", { chat: this.id }).catch(() => {}))
            .child(icon("square", 12))
            .child("Stop"),
        ),
      );
  }

  /**
   * The way back to the space this conversation is of, over the transcript: a press, or ⌘[, opens the space with
   * the conversation in its notch (`back` in main.js). On a phone it stands beside the menu button.
   * @param {Context} cx
   */
  way(cx) {
    const edges = phone();
    const link = backLink(this.backTo ?? "", cx);
    if (edges === null) return this.column().flex_none().pt(space.sm).child(link);
    // On a phone the way back is the glass pill in the middle of the top (`main.js`), floating over the transcript,
    // which scrolls under it as under the menu button.
    return div();
  }

  /** Centres its child in the conversation's column, which a phone's narrow sheet gives most of its width. */
  column() {
    return v_flex().w_full().max_w(COLUMN).mx_auto().px(phone() === null ? space.xl : space.md);
  }

  /** @param {Context} cx */
  transcript(cx) {
    // Rows are built when the scroller asks for them, after this render returned, so they get the colours rather
    // than `cx`. Their handlers get a `cx` of their own.
    const colors = tone(cx);
    // The height of the transcript: the window's, less what stands over and under it. Over it is the glass above
    // the sheet, which is the row of the traffic lights while the sidebar is a rail and a gutter while it is open
    // (`main.js` keeps the choice as "sidebar"). A turn shorter than the transcript cannot be scrolled to its top,
    // and the end of the turn before shows above what was just said.
    // On a phone, over it are the status bar and the menu's row, and under it the home bar or the keyboard.
    const edges = phone();
    const over = edges !== null ? edges.top + space.xs : window.localStorage.getItem("sidebar") === "rail" ? frame.band : frame.gutter;
    const under = edges !== null ? PROMPT + space.md + frame.gutter + Math.max(edges.keyboard, edges.bottom) : PROMPT + space.lg + frame.gutter;
    // The scroller puts 8 under its last row itself.
    // Estimate a single-line prompt only for the minimum height of a newly landed turn.
    // The footer itself is in flow, so no estimate positions the jump button or the last message.
    const footer = composerHeight() + Math.max(fieldInset(), dockFoot().lift);
    const sheet = edges === null ? 0 : window.viewport_size().height - edges.top - edges.keyboard - frame.gutter - footer;
    const way = this.parent === undefined ? 0 : MENU_BUTTON.inset + MENU_BUTTON.box + 64;
    const fill =
      edges !== null && !this.bound
        ? Math.max(0, sheet - way - 8)
        : Math.max(0, (this.height ?? window.viewport_size().height - over) - under - 8);
    return MessageScroller.new("transcript", this.scroller, (index) => {
      const row = this.rows[index];
      const turn = row === undefined ? undefined : this.turns[row.turn];
      if (row === undefined || turn === undefined) return null;
      const last = index === this.rows.length - 1;
      const column = this.column()
        // The list puts no room between its rows (`row_gap(0)`): a turn keeps 72 above it, where it had the list's 32
        // and its own 40, and the steps of split work stand as close as in the fold.
        .when(row.part === "turn" || row.part === "head", (el) => el.pt(row.turn === 0 ? (edges !== null && !this.bound && this.parent === undefined ? MENU_BUTTON.inset + MENU_BUTTON.box + space.sm : space.sm) : 72))
        .when(last, (el) => el.pb(edges !== null && !this.bound ? space.sm : space.xl));
      // A step of split work, as it stands in the open fold: under its line, the steps 2 apart.
      if (row.part === "step") {
        const step = turn.steps[row.step ?? 0];
        return step === undefined ? null : column.pt(row.step === 0 ? space.md : 2).child(this.step(step, colors));
      }
      if (row.part !== "turn") return column.when(row.part === "tail", (el) => el.pt(16)).child(this.turn(turn, colors, row.part));
      return (
        column
          // The newest turn, while it is being answered and after: see `landed`. A conversation that is opened
          // keeps the height it has.
          // On a phone the room a turn keeps above it (72) is scrolled away too, so the message lands right under
          // the top bar rather than a band lower.
          .when(last && this.turns.length > 1 && (turn.live || turn.id === this.landed), (el) =>
            el.min_h(edges !== null && !this.bound ? fill + 72 - (MENU_BUTTON.inset + MENU_BUTTON.box + space.sm) : fill),
          )
          .child(this.turn(turn, colors))
      );
    })
      .jump_button(true)
      .row_gap(0)
      .flex_1()
      .min_h_0();
  }

  /**
   * A turn, or one end of it when its work is split into rows (`SPLIT`): the head is what was said and the line of
   * the work, the tail the answer and what follows it.
   * @param {Turn} turn @param {Colors} colors @param {"whole" | "head" | "tail"} [part]
   */
  turn(turn, colors, part = "whole") {
    const head = part !== "tail";
    const tail = part !== "head";
    // Working for as long as the run goes on. Not "until there is an answer": while a reply is being written, its
    // words are the answer until a tool call comes after them, so the fold closed and opened again at every step
    // the agent narrated, and the view jumped with it.
    const working = turn.live || turn.stopping;
    return v_flex()
      .w_full()
      .gap(16)
      .when(head && (turn.text !== "" || turn.files.length > 0), (el) => el.child(this.said(turn, colors)))
      .when(head && Boolean(turn.pending), (el) => el.child(div().text_size(type.small).text_color(colors.muted).child(turn.stopping ? "Stopping…" : "Sending…")))
      .when(head && !turn.pending && (turn.steps.length > 0 || working), (el) =>
        // The line of the work follows what was said, a moment after it. Split, its steps are rows of their own.
        el.child(this.work(turn, working, colors, part === "whole").map(entering(`in-work-${turn.id}`, !this.arriving.has(turn.id), { rise: 6, delay: 140 }))),
      )
      .when(tail && turn.answer !== undefined, (el) =>
        el.child(
          div()
            .w_full()
            .text_size(type.prose)
            .line_height(1.6)
            .text_color(colors.fg)
            .map(this.come(turn.answer?.id ?? "", 6))
            .child(this.prose(`answer-${turn.answer?.id}`, turn.answer?.text ?? "", turn.answer?.images, colors)),
        ),
      )
      .when(tail && turn.waiting !== undefined, (el) => el.child(div().text_size(type.ui).line_height(1.5).text_color(colors.muted).child(turn.waiting ?? "")))
      .when(tail && turn.error !== undefined, (el) => el.child(this.problem(turn.error ?? "", colors)))
      .when(tail && !turn.live && turn.answer !== undefined, (el) => el.child(this.footer(turn, colors)));
  }

  /** What the person said, under what they attached to it. @param {Turn} turn @param {Colors} colors */
  said(turn, colors) {
    return v_flex()
      .w_full()
      .items_end()
      .gap(space.sm)
      // From further down than the rest: it leaves the prompt field and goes up to its place.
      .map(this.come(turn.id, 28))
      .when(turn.files.length > 0, (el) => el.child(attachments(turn.files, colors, { size: 96 }).justify_end()))
      .when(turn.text !== "", (el) =>
        el.child(
          div()
            .max_w("78%")
            .px(18)
            .py(10)
            .rounded(radius.bubble)
            .bg(colors.raised)
            .text_size(type.prose)
            .line_height(1.6)
            .text_color(colors.fg)
            .child(turn.text),
        ),
      );
  }

  /**
   * Something the person said while the agent was working, as a step of that work: it stays where it was said,
   * and the work goes on under it, one turn on one clock. It reads like the steps around it, "You steered" and
   * the words, and opens to all of them. Until the agent has read it, it shimmers.
   * @param {Extract<Step, { kind: "note" }>} note @param {Colors} colors
   */
  note(note, colors) {
    const open = this.shown.has(note.id);
    const words = note.text || `${note.files.length} ${note.files.length === 1 ? "file" : "files"}`;
    return v_flex()
      .w_full()
      .map(this.come(note.id))
      .child(
        Button.new(`step-${note.id}`)
          .flex()
          .w_full()
          .min_w_0()
          .items_center()
          .justify_start()
          .gap(space.sm)
          .px(6)
          .py(3)
          .rounded(radius.small)
          .text_size(type.ui)
          .cursor_pointer()
          .hover((style) => style.bg(colors.hover))
          .active(pressed)
          .on_click((_event, cx) => this.toggle(() => (open ? this.shown.delete(note.id) : this.shown.add(note.id)), cx))
          .child(icon("corner-down-right", 13).text_color(colors.accent))
          .child(
            div()
              .flex_none()
              .text_color(colors.fg)
              .child(note.queued ? ShimmerText.new("Steering").id(`verb-${note.id}`) : "You steered"),
          )
          .child(div().flex_1().min_w_0().truncate().text_color(colors.muted).child(words))
          .when(note.queued, (el) => el.child(div().flex_none().text_size(type.small).text_color(colors.faint).child("after this step")))
          .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(colors.faint)),
      )
      .when(open, (el) =>
        el.child(
          v_flex()
            .mt(space.xs)
            .mb(space.sm)
            .w_full()
            .gap(space.sm)
            .rounded(radius.box)
            .border(1)
            .border_color(colors.line)
            .bg(colors.sunken)
            .p(space.md)
            .when(note.files.length > 0, (el) => el.child(attachments(note.files, colors)))
            .when(note.text !== "", (el) =>
              el.child(div().text_size(type.body).line_height(1.5).text_color(colors.fg).child(note.text)),
            ),
        ),
      );
  }

  /**
   * The work before the answer, under one line, with its steps when it is open and `steps` (split work draws them
   * as rows of their own, `SPLIT`).
   * @param {Turn} turn @param {boolean} working @param {Colors} colors @param {boolean} [steps]
   */
  work(turn, working, colors, steps = true) {
    const key = `${turn.id}:${working ? "working" : "done"}`;
    const open = this.folds.get(key) ?? working;
    const took = span((turn.endedAt ?? Date.now()) - turn.at);
    const did = summary(turn.steps);
    const notes = turn.steps.filter((step) => step.kind === "note");
    const last = turn.steps.findLast((step) => step.kind !== "note");
    return v_flex()
      .w_full()
      .child(
        Button.new(`work-${turn.id}`)
          .flex()
          .w_full()
          .items_center()
          .justify_start()
          .gap(space.sm)
          .pb(space.sm)
          .border_b(1)
          .border_color(colors.line)
          .text_size(type.ui)
          .cursor_pointer()
          .on_click((_event, cx) => this.toggle(() => this.folds.set(key, !open), cx))
          .hover((style) => style.text_color(colors.fg))
          .text_color(colors.muted)
          .when(turn.live && this.linked, (el) => el.child(Spinner.new().size("xsmall").color(colors.muted)))
          .child(
            turn.live && !this.linked ? div().flex_none().child("Last seen working") : turn.stopping
              ? div().flex_none().child("Stopping…")
              : turn.live
              ? div().flex_none().font_features("tnum").child(ShimmerText.new(`Working for ${took}`).id(`working-${turn.id}`))
              : div().flex_none().child(`Worked for ${took}`),
          )
          .child(icon(open ? "chevron-down" : "chevron-right", 13).text_color(colors.faint))
          .when(did !== "", (el) =>
            el.child(div().flex_1().min_w_0().truncate().text_right().text_size(type.small).text_color(colors.faint).child(did)),
          ),
      )
      .when(open && steps, (el) =>
        el.child(v_flex().w_full().pt(space.md).gap(2).children(turn.steps.map((step) => this.step(step, colors)))),
      )
      // Closed while working, it still shows what the agent is doing right now, and what waits to steer it.
      .when(!open && working && last !== undefined, (el) => el.child(div().pt(space.xs).child(this.step(last, colors))))
      .when(!open && working, (el) => el.children(notes.filter((note) => note.queued).map((note) => this.step(note, colors))));
  }

  /** @param {Step} step @param {Colors} colors */
  step(step, colors) {
    if (step.kind === "note") return this.note(step, colors);
    if (step.kind === "thinking")
      return div()
        .w_full()
        .map(this.come(step.id, 6))
        .px(6)
        .py(6)
        .text_size(type.ui)
        .line_height(1.6)
        // Muted and italic, set on the text view itself: a markdown view does not take its container's colour.
        .child(TextView.markdown(`thinking-${step.id}`, step.text).selectable(true).text_color(colors.muted).italic());
    if (step.kind === "text")
      return div()
        .w_full()
        .map(this.come(step.id, 6))
        .px(6)
        .py(6)
        .text_size(type.body)
        .line_height(1.6)
        .text_color(colors.fg)
        .child(this.prose(`said-${step.id}`, step.text, step.images, colors));

    const tool = toolOf(step);
    const drawing = stepDrawing(step, colors);
    const failed = step.status === "failed";
    // A waiting call (its tool parked it until a time or an event) reads as under way, without the shimmer of work.
    const verb = (step.status === "running" || step.status === "waiting" ? tool.doing : tool.did) || step.name;
    const open = this.shown.has(step.id);
    return v_flex()
      .w_full()
      .map(this.come(step.id, 6))
      .child(
        Button.new(`step-${step.id}`)
          .flex()
          .w_full()
          .min_w_0()
          .items_center()
          .justify_start()
          .gap(space.sm)
          .px(6)
          .py(3)
          .rounded(radius.small)
          .text_size(type.ui)
          .cursor_pointer()
          .hover((style) => style.bg(colors.hover))
          .active(pressed)
          .on_click((_event, cx) => {
            this.toggle(() => (open ? this.shown.delete(step.id) : this.shown.add(step.id)), cx);
            if (!open) this.fetchWhole(step, cx);
          })
          .child(icon(tool.glyph, 13).text_color(failed ? colors.bad : colors.faint))
          .child(
            div()
              .flex_none()
              .text_color(failed ? colors.bad : colors.fg)
              .child(step.status === "running" ? ShimmerText.new(verb).id(`verb-${step.id}`) : verb),
          )
          .children(this.target(step, colors))
          .children(this.took(step, colors))
          .child(icon(open ? "chevron-down" : "chevron-right", 12).text_color(colors.faint)),
      )
      // What it returned as pictures, a screenshot or a picture it read, shows under it without opening it.
      .when((step.images?.length ?? 0) > 0, (el) =>
        el.child(
          h_flex()
            .flex_wrap()
            .gap(space.sm)
            .pl(27)
            .pt(space.xs)
            .pb(space.sm)
            .children((step.images ?? []).map((picture, index) => this.picture(`${step.id}-${index}`, picture, BESIDE, colors))),
        ),
      )
      // A tool whose details have a renderer (`drawStep` in steps.js) shows that drawing under its row.
      .when(drawing !== null, (el) => el.child(div().w_full().pl(27).pt(space.xs).pb(space.sm).child(drawing)))
      .when(open, (el) => el.child(this.opened(step, colors)));
  }

  /**
   * How long a call took, or has run, and the timeout it asked for: "4.2s", "1m 05s / 30m". Nothing for a call that
   * took less than a tenth of a second, or whose times are not known.
   * @param {Extract<Step, { kind: "tool" }>} step @param {Colors} colors
   */
  took(step, colors) {
    const running = step.status === "running";
    if (step.startedAt === undefined) return [];
    const ms = (running ? Date.now() : (step.endedAt ?? step.startedAt)) - step.startedAt;
    if (!running && ms < 100) return [];
    const length = ms < 10_000 && !running ? `${(ms / 1000).toFixed(1)}s` : span(ms);
    return [
      div()
        .flex_none()
        .font_family(mono)
        .text_size(type.tiny)
        .text_color(colors.faint)
        .child(step.timeout === undefined ? length : `${length} / ${span(step.timeout).replace(/ 00s$/, "")}`),
    ];
  }

  /**
   * Asks the brain for all of a call when the step carries only the start of it, so the opened step can show it whole.
   * @param {Extract<Step, { kind: "tool" }>} step @param {Context} cx
   */
  fetchWhole(step, cx) {
    const cut = (step.size ?? 0) > step.output.length || (step.input ?? "").length >= 4000;
    // While it runs its output grows: the step's own start is shown, and all of it is asked for once it ends.
    if (!cut || step.status === "running" || this.whole.has(step.id) || this.id === undefined || !step.id.startsWith("call:")) return;
    const chat = this.id;
    const status = step.status;
    this.whole.set(step.id, "loading");
    cx.spawn(async (cx) => {
      try {
        const got = await chats.output(chat, step.id.slice("call:".length));
        if (this.id !== chat) return;
        this.whole.set(step.id, got === null ? "failed" : { ...got, status });
      } catch {
        if (this.id !== chat) return;
        this.whole.set(step.id, "failed");
      }
      this.scroller.remeasure();
      cx.notify();
    });
  }

  /**
   * Opened steps whose call moved on since all of it was asked for (it ended, or stopped waiting) ask again, so what
   * an opened step shows never stays as it was at the press. @param {Context} cx
   */
  refetch(cx) {
    for (const turn of this.turns)
      for (const step of turn.steps) {
        if (step.kind !== "tool" || !this.shown.has(step.id)) continue;
        const whole = this.whole.get(step.id);
        if (typeof whole === "object" && whole.status !== step.status) this.whole.delete(step.id);
        this.fetchWhole(step, cx);
      }
  }

  /**
   * An opened tool call, as pi-gna shows one: what it was called with (a command, or the arguments), then all it
   * returned in a box that scrolls, the first `SHOWN_LINES` lines and "Show all" for the rest, and a way to copy each.
   * @param {Extract<Step, { kind: "tool" }>} step @param {Colors} colors
   */
  opened(step, colors) {
    const whole = this.whole.get(step.id);
    const got = typeof whole === "object" ? whole : undefined;
    const input = got?.input ?? step.input ?? "";
    const output = got?.output ?? step.output;
    const failed = step.status === "failed";
    const lines = output.split("\n");
    const first = phone() === null ? SHOWN_LINES : PHONE_LINES;
    const clipped = !this.all.has(step.id) && lines.length > first;
    const shown = clipped ? lines.slice(0, first).join("\n") : output;
    const more = got === undefined && (step.size ?? 0) > step.output.length;
    const running = step.status === "running";
    const box = () =>
      div()
        .w_full()
        .px(space.md)
        .py(space.sm)
        .font_family(mono)
        .text_size(type.small)
        .line_height(1.5);
    const copy = (/** @type {string} */ what, /** @type {string} */ value) =>
      Button.new(`copy-${what}-${step.id}`)
        .flex_none()
        .px(6)
        .py(1)
        .rounded(radius.small)
        .text_size(type.tiny)
        // As wide as "Copy output" whatever it says, so "Copied" does not pull the other button over.
        .min_w(Math.ceil(window.measure_text("Copy output", { size: type.tiny, family: sans }).width) + 12)
        .justify_center()
        .text_color(colors.faint)
        .cursor_pointer()
        .hover((style) => style.text_color(colors.fg).bg(colors.hover))
        .active(pressed)
        .on_click((_event, cx) => this.copy(`${what}-${step.id}`, value, cx))
        .child(this.copied === `${what}-${step.id}` ? "Copied" : what === "input" ? "Copy input" : "Copy output");
    return v_flex()
      .mt(space.xs)
      .mb(space.sm)
      .w_full()
      .rounded(radius.box)
      .border(1)
      .border_color(failed ? colors.bad : colors.line)
      .bg(colors.sunken)
      .overflow_hidden()
      .when(input !== "", (el) =>
        el.child(
          div()
            .w_full()
            .border_b(1)
            .border_color(colors.line)
            .child(scrolling(`input-${step.id}`, step.name === "bash" ? `$ ${input}` : input, 200, colors.fg)),
        ),
      )
      .child(
        output === ""
          ? box().text_color(colors.faint).child(step.status === "running" ? "Running…" : step.status === "waiting" ? "Waiting…" : "No output.")
          : scrolling(`output-${step.id}`, shown, 384, failed ? colors.bad : colors.muted),
      )
      .child(
        h_flex()
          .w_full()
          .px(space.sm)
          .py(space.xs)
          .gap(space.xs)
          .items_center()
          .border_t(1)
          .border_color(colors.line)
          .text_size(type.tiny)
          .text_color(colors.faint)
          .child(
            div()
              .flex_1()
              .min_w_0()
              .truncate()
              .child(
                whole === "failed"
                  ? `Only the first ${number(output.length)} of ${number(step.size ?? 0)} characters could be loaded.`
                  : more && running
                    ? `The first ${number(output.length)} of ${number(step.size ?? 0)} characters so far`
                    : whole === "loading" || more
                      ? `Loading all ${number(step.size ?? 0)} characters…`
                      : clipped
                    ? `${number(first)} of ${number(lines.length)} lines`
                    : `${number(lines.length)} ${lines.length === 1 ? "line" : "lines"}`,
              ),
          )
          .when(whole === "failed", (el) =>
            el.child(
              Button.new(`retry-${step.id}`)
                .flex_none()
                .px(6)
                .py(1)
                .rounded(radius.small)
                .text_color(colors.muted)
                .cursor_pointer()
                .hover((style) => style.text_color(colors.fg).bg(colors.hover))
                .active(pressed)
                .on_click((_event, cx) => {
                  this.whole.delete(step.id);
                  this.fetchWhole(step, cx);
                  cx.notify();
                })
                .child("Try again"),
            ),
          )
          .when(clipped, (el) =>
            el.child(
              Button.new(`all-${step.id}`)
                .flex_none()
                .px(6)
                .py(1)
                .rounded(radius.small)
                .text_color(colors.muted)
                .cursor_pointer()
                .hover((style) => style.text_color(colors.fg).bg(colors.hover))
                .active(pressed)
                .on_click((_event, cx) => this.toggle(() => this.all.add(step.id), cx))
                .child(`Show all ${number(lines.length)} lines`),
            ),
          )
          .when(input !== "", (el) => el.child(copy("input", input)))
          .when(output !== "", (el) => el.child(copy("output", output))),
      );
  }

  /** The agent's words with the pictures they reference drawn where they stand (`prose` in lib/pictures.js). @param {string} key @param {string} text @param {Record<string, Picture> | undefined} images @param {Colors} colors */
  prose(key, text, images, colors) {
    return prose(key, text, images, colors, { alone: ALONE, beside: BESIDE });
  }

  /** A picture in the conversation (`picture` in lib/pictures.js). @param {string} id @param {Picture} picture @param {{ width: number, height: number }} most @param {Colors} colors */
  picture(id, picture, most, colors) {
    return picture_(id, picture, most, colors);
  }

  /**
   * What a tool call is about. A file is named in a chip with its directory after it; anything else is one line.
   * @param {Extract<Step, { kind: "tool" }>} step @param {Colors} colors
   */
  target(step, colors) {
    const rest = (/** @type {string} */ value) =>
      div().flex_1().min_w_0().truncate().font_family(mono).text_size(type.small).text_color(colors.faint).child(value);
    if (!FILES.has(step.name) || step.target === "") return [rest(step.target)];
    const cut = step.target.lastIndexOf("/");
    return [
      div()
        .flex_none()
        .max_w("60%")
        .truncate()
        .px(6)
        .py(1)
        .rounded(radius.small)
        .border(1)
        .border_color(colors.line)
        .bg(colors.panel)
        .font_family(mono)
        .text_size(type.tiny)
        .text_color(colors.muted)
        .child(step.target.slice(cut + 1)),
      rest(cut > 0 ? step.target.slice(0, cut) : ""),
    ];
  }

  /** @param {string} message @param {Colors} colors */
  problem(message, colors) {
    return h_flex()
      .w_full()
      .items_start()
      .gap(10)
      .px(14)
      .py(10)
      .rounded(radius.box)
      .border(1)
      .border_color(colors.bad)
      .bg(colors.badSoft)
      .text_size(type.ui)
      .line_height(1.5)
      .text_color(colors.fg)
      .child(icon("triangle-alert", 15).mt(2).text_color(colors.bad))
      .child(div().min_w_0().child(message));
  }

  /**
   * Whether the window runs what this turn published, as its last change: then it can be taken back from here.
   * The sidebar shows what it changed (`main.js`). @param {Turn} turn
   */
  undoable(turn) {
    return this.published(turn) !== undefined;
  }

  /** The commit this turn published, when the window runs it as its last change. @param {Turn} turn */
  published(turn) {
    if (this.live === undefined || this.turns[this.turns.length - 1] !== turn) return undefined;
    // A publish whose window logged errors, or whose first updater run failed, is a failed step and still live:
    // that is when Undo is wanted most, so what counts is that it says it published.
    const change = turn.steps.findLast((step) => step.kind === "tool" && step.name === "publish" && step.output.startsWith("Published "));
    return change?.kind === "tool" && change.output.startsWith(`Published ${this.live}`) ? this.live : undefined;
  }

  /**
   * Under an answer: copy it, when it arrived, and when the answer published the change the window runs, a quiet
   * way to take that back. @param {Turn} turn @param {Colors} colors
   */
  footer(turn, colors) {
    const id = turn.answer?.id ?? "";
    return h_flex()
      .items_center()
      .gap(space.md)
      .text_size(type.small)
      .text_color(colors.faint)
      .child(
        Button.new(`copy-${id}`)
          .flex()
          .items_center()
          .justify_center()
          .size(24)
          .rounded(radius.small)
          .cursor_pointer()
          .hover((style) => style.bg(colors.raised).text_color(colors.fg))
          .active(pressed)
          .on_click((_event, cx) => this.copy(id, turn.answer?.text ?? "", cx))
          .child(icon(this.copied === id ? "check" : "copy", 14)),
      )
      .when(!turn.error && turn.stopReason !== "aborted" && !this.run && !!turn.answer?.text, (el) => {
        const action = (key, label, press) => Button.new(key).h(phone() ? 36 : 24).px(space.xs).flex().items_center()
          .rounded(radius.small).cursor_pointer().text_color(colors.muted)
          .hover((style) => style.bg(colors.raised).text_color(colors.fg)).active(pressed)
          .on_click(press).child(label);
        const parent = this.parent;
        const text = turn.answer?.text ?? "";
        if (parent !== undefined) el = el.child(action(`return-${id}`, "Add to original draft", () => {
          if (!this.listed?.some((one) => one.id === parent)) {
            emit("action-error", { text: "The original chat is no longer available." });
            return;
          }
          // Never send or steer. The addressed composer takes this only when it opens.
          window.sessionStorage.setItem(`return:${parent}`, text);
          emit("select", parent);
        }));
        return el.child(action(`side-${id}`, "Ask on the side", (_e, cx) => {
          this.picking = { chat: this.id, id };
          this.passage.set_value(text);
          this.passage.set_selected_range({ start: 0, end: 0 });
          cx.notify();
        }));
      })
      .when(turn.endedAt !== undefined && (this.parent === undefined || !phone()), (el) => el.child(clock(turn.endedAt ?? 0)))
      .when(this.undoable(turn), (el) =>
        el.child(
          Button.new(`undo-${id}`)
            .flex()
            .items_center()
            .gap(6)
            .h(24)
            .px(6)
            .rounded(radius.small)
            .cursor_pointer()
            .hover((style) => style.bg(colors.raised).text_color(colors.fg))
            .active(pressed)
            .disabled(this.undoing)
            .tooltip(`Take back what this changed  ${keys("⌥⌘Z")}`)
            .on_click((_event, cx) => {
              // This turn's own change, by its commit: another conversation may have published since this was drawn,
              // and Undo would take back that one instead.
              const commit = this.published(turn);
              if (commit === undefined) return;
              this.undoing = true;
              cx.notify();
              // The window loads the copy before this change, and this view with it.
              cx.spawn(async (cx) => {
                await app.revert(commit).catch((error) => emit("action-error", { text: `Not taken back: ${saying(error)}` }));
                this.undoing = false;
                cx.notify();
              });
            })
            .child(icon("undo-2", 14))
            .child(this.undoing ? "Undoing…" : "Undo"),
        ),
      );
  }
}
