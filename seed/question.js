// A question the agent asks, as a card: the question, answers to pick from, and a field for another answer.
//
// The agent asks with its `ask_question` tool and waits. The window pins this card to the bottom of the sheet,
// whatever is open, so the person answers without leaving where they are; a conversation shows the question of its
// own in place of its prompt field. Props: `only`, a conversation whose question alone is shown; `skip`, a
// conversation whose question is left to someone else; `here`, the space the person is on, and `names`, the name
// of each space, so that a question from somewhere else says where it comes from; `bare`, drawn on the surface of
// what holds it (the notch) instead of as a card of its own.
//
// What a question carries beyond its words is the agent's to write and this card's to draw: the brain passes it on
// unread. `choices` are the answers as records, `{ label, words?, picture?, value?, default? }`: plain ones are pills,
// ones with a line of words are rows, ones with a picture are tiles. `extra.multiple` lets several be picked and sent
// together. A question that answers itself (`brain/questions.mjs`, the topic `questions/timers`) counts down here,
// with a way to hold it. Change any of it here; a new field needs no change to the brain.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, Button, Input, InputState } from "gpui-base";
import { call } from "brain";
import { chats, follow, kept } from "./lib/brain.js";
import { connectionLost, said as reason } from "./lib/chat-actions.js";
import { emit, on } from "./lib/bus.js";
import { enter } from "./motion.js";
import { depth, radius, space, tone, type } from "./theme.js";
import { icon, iconButton, pill, pressed } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ label: string, words?: string, value?: string, default?: boolean, picture?: { src: string, width: number, height: number } }} Choice */
/** @typedef {{ chat: number, run?: string, id: string, question: string, options: string[], choices?: Choice[], extra?: Record<string, any> | null, at?: number, secret?: boolean, space: string | null, title: string }} Asked */

/** The answers a question offers, as records; a brain from before choices gives only their words. @param {Asked} asked @returns {Choice[]} */
export const choicesOf = (asked) => (Array.isArray(asked.choices) ? asked.choices : (asked.options ?? []).map((label) => ({ label })));
/** What picking an answer tells the agent. @param {Choice} choice */
export const said = (choice) => (typeof choice.value === "string" && choice.value.trim() !== "" ? choice.value : choice.label);
/** How the answers are laid out: tiles when one has a picture, rows when one has a line of words, else pills. @param {Choice[]} choices */
export const layout = (choices) => (choices.some((one) => one.picture) ? "tiles" : choices.some((one) => one.words) ? "rows" : "pills");
/** "in 12s", "in 2m": how long until a question answers itself. @param {number} ms */
export const left = (ms) => (ms >= 90_000 ? `${Math.round(ms / 60_000)}m` : `${Math.max(0, Math.ceil(ms / 1000))}s`);
/** @typedef {{ only?: number, skip?: number, here?: string, names?: Record<string, string>, bare?: boolean, place?: string }} Props */

/** How tall the picture of a tile is drawn. */
const TILE = 96;

export default class Question extends View {
  /** @param {Props | undefined} props @param {Context} cx */
  init(props, cx) {
    this.update(props);
    /** Every question waiting for an answer, oldest first. @type {Asked[]} */
    this.waiting = [];
    this.other = InputState.new({ placeholder: "Something else", suggestions: true });
    this.other.on("submit", () => this.send());
    this.other.on("change", (_event, cx) => cx.notify());
    /** The field for a secret, which is typed out of sight. */
    this.hidden = InputState.new({ placeholder: "Paste it here" });
    this.hidden.set_masked(true);
    this.hidden.on("submit", () => this.answer(this.hidden.value()));
    this.hidden.on("change", (_event, cx) => cx.notify());
    this.drafts = new Map();
    /** The answers ticked so far, by their place, while several may be picked. @type {Set<number>} */
    this.picked = new Set();
    follow(cx, "questions", (list) => {
      this.waiting = list ?? [];
      this.bindAnswer();
    });
    /** When each question answers itself, by `<chat>/<id>`: `{ until, answer }` (`brain/questions.mjs`). @type {Record<string, { until: number, answer: string, label?: string }>} */
    this.timers = {};
    this.holding = new Set();
    follow(cx, "questions/timers", (value) => {
      this.timers = value ?? {};
    });
    // The countdown moves only while one is shown.
    cx.timer.every(1000, (cx) => {
      if (this.timer() !== undefined) cx.notify();
    });
    on(cx, "answer-confirmed", ({ chat, question }) => {
      this.drafts.delete(`${chat}/${question}`);
      kept.save(`question:${chat}/${question}`, null);
    });
    /** Just before the answer's field in the Tab order: `type` with this card's `place` puts the keyboard there, then one stop on. */
    this.lead = cx.focus_handle();
    on(cx, "type", (place, cx) => {
      if (this.place === undefined || place !== this.place) return;
      cx.timer.after(40, () => {
        if (this.current() === undefined) return;
        this.lead.focus();
        window.focus_next();
      });
    });
  }

  /** @param {Props | undefined} props */
  update(props) {
    this.only = props?.only;
    this.skip = props?.skip;
    this.here = props?.here;
    this.names = props?.names ?? {};
    this.bare = props?.bare === true;
    /** What it answers to on the bus (`type`), for the notch's ⌘K while it stands in the field's place. */
    this.place = props?.place;
    if (this.drafts) this.bindAnswer();
  }

  // The pinned card can move straight to a different question. Never put one answer in another's field.
  bindAnswer() {
    const asked = this.current();
    const key = asked && `${asked.chat}/${asked.id}`;
    if (key === this.fieldKey) return;
    this.fieldKey = key;
    // The ticks of a question still waiting live through a publish, which loads this card anew (views-7).
    const ticked = key === undefined ? [] : kept(`question:${key}`, []);
    this.picked = new Set(Array.isArray(ticked) ? ticked.filter((index) => typeof index === "number") : []);
    const draft = this.drafts.get(key) ?? "";
    this.other.set_value(asked?.secret ? "" : draft);
    this.hidden.set_value(asked?.secret ? draft : "");
  }

  /** Where a question comes from, when that is not where the person is. @param {Asked} asked */
  origin(asked) {
    if (this.only !== undefined) return undefined;
    if (asked.space === null) return asked.title;
    return asked.space === this.here ? undefined : (this.names[asked.space] ?? asked.space);
  }

  /** The question this card shows, if any. @returns {Asked | undefined} */
  current() {
    return this.waiting.find((asked) => (this.only === undefined ? asked.chat !== this.skip : asked.chat === this.only));
  }

  /** The countdown of the question shown, while it has one that has not run out. */
  timer() {
    const asked = this.current();
    const timer = asked && this.timers[`${asked.chat}/${asked.id}`];
    return timer && timer.until > Date.now() ? timer : undefined;
  }

  hold(asked, cx) {
    const key = `${asked.chat}/${asked.id}`;
    if (this.holding.has(key)) return;
    this.holding.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      try { await call("questions.hold", { chat: asked.chat, question: asked.id }); }
      catch (error) {
        emit("action-error", { text: connectionLost(error) ? "Keep waiting was not confirmed. The Mac’s timer may still run." : reason(error) });
      } finally { this.holding.delete(key); cx.notify(); }
    });
  }

  /** Ticks or unticks an answer, while several may be picked. @param {number} index @param {Context} cx */
  toggle(index, cx) {
    if (!this.picked.delete(index)) this.picked.add(index);
    if (this.fieldKey !== undefined) kept.save(`question:${this.fieldKey}`, [...this.picked]);
    cx.notify();
  }

  /** Sends the ticked answers, with what was typed after them. */
  send() {
    const asked = this.current();
    if (asked === undefined) return;
    const choices = choicesOf(asked);
    const ticked = [...this.picked].sort((a, b) => a - b).flatMap((index) => (choices[index] ? [said(choices[index])] : []));
    const typed = (asked.secret ? this.hidden : this.other).value().trim();
    this.answer([...ticked, ...(typed === "" ? [] : [typed])].join(", "));
  }

  /**
   * One answer, drawn as its layout asks. A press picks it, or ticks it while several may be picked.
   * @param {Asked} asked @param {Choice} choice @param {number} index @param {"tiles" | "rows" | "pills"} how @param {boolean} multiple @param {Context} cx
   */
  choice(asked, choice, index, how, multiple, cx) {
    const colors = tone(cx);
    const on = this.picked.has(index);
    const marked = on || (!multiple && choice.default === true);
    const press = (/** @type {any} */ _event, /** @type {Context} */ cx) => (multiple ? this.toggle(index, cx) : this.answer(said(choice)));
    const id = `answer-${asked.id}-${index}`;
    if (how === "pills")
      // A long answer wraps inside the card instead of running past it: the pill grows taller, and its corners stay
      // those of a pill one line high.
      return pill(id, cx)
        .max_w_full()
        .h_auto()
        .min_h(30)
        .py(space.xs)
        .rounded(15)
        .text_color(colors.fg)
        .when(marked, (el) => el.border_color(colors.accent))
        .when(on, (el) => el.bg(colors.accentSoft))
        .on_click(press)
        .when(on, (el) => el.child(icon("check", 14).text_color(colors.accent)))
        .child(div().min_w_0().whitespace_normal().line_height(1.4).child(choice.label));
    const words = v_flex()
      .flex_1()
      .min_w_0()
      .gap(2)
      .child(
        h_flex()
          .gap(space.sm)
          .items_center()
          .child(div().min_w_0().text_size(type.ui).text_color(colors.fg).child(choice.label))
          .when(on, (el) => el.child(icon("check", 14).flex_none().text_color(colors.accent)))
          .when(!multiple && choice.default === true, (el) => el.child(div().flex_none().text_size(type.small).text_color(colors.accent).child("Default"))),
      )
      .when(Boolean(choice.words), (el) => el.child(div().text_size(type.small).line_height(1.4).text_color(colors.muted).child(choice.words ?? "")));
    const box = Button.new(id)
      .flex()
      .justify_start()
      .rounded(radius.control)
      .border(1)
      .border_color(marked ? colors.accent : colors.line)
      .bg(on ? colors.accentSoft : colors.panel)
      .cursor_pointer()
      .hover((el) => el.bg(colors.hover))
      .active(pressed)
      .on_click(press);
    if (how === "rows") return box.w_full().items_start().px(space.md).py(space.sm).child(words);
    // A tile: the picture cropped to one shape, so the tiles line up whatever the pictures are.
    return box
      .flex_col()
      .items_start()
      .w_full()
      .overflow_hidden()
      .child(
        choice.picture
          ? image(choice.picture.src).w_full().h(TILE).object_fit("cover")
          : div().w_full().h(TILE).bg(colors.wash),
      )
      .child(div().w_full().px(space.md).py(space.sm).child(words));
  }

  /** @param {string} words */
  answer(words) {
    const asked = this.current();
    if (asked === undefined || words.trim() === "") return;
    // Keep typed words (including a secret, in memory only) until acceptance; failure reveals the same field.
    this.drafts.set(`${asked.chat}/${asked.id}`, (asked.secret ? this.hidden : this.other).value());
    chats.answer(asked.chat, asked.id, words.trim());
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const asked = this.current();
    if (asked === undefined) return div();
    const field = asked.secret ? this.hidden : this.other;
    const choices = asked.secret ? [] : choicesOf(asked);
    const how = layout(choices);
    const multiple = asked.extra?.multiple === true && choices.length > 0;
    const typed = field.value().trim() !== "" || this.picked.size > 0;
    const origin = this.origin(asked);
    const timer = this.timer();
    const holding = this.holding.has(`${asked.chat}/${asked.id}`);
    return v_flex()
      .w_full()
      // Each question comes up as a new card, also when it follows another.
      .map(enter(`question-${asked.id}`, cx, { keep: true, order: 0, rise: 12 }))
      .gap(space.md)
      .when(!this.bare, (el) =>
        el.p(space.md).rounded(radius.field).border(1).border_color(colors.lineStrong).bg(colors.menu).shadow(depth(cx).menu),
      )
      .child(
        h_flex()
          .items_start()
          .gap(space.sm)
          .px(space.xs)
          .pt(2)
          .child(icon(asked.secret ? "key-round" : "message-circle-question-mark", 16).mt(2).text_color(colors.accent))
          .child(
            v_flex()
              .flex_1()
              .min_w_0()
              .when(origin !== undefined, (el) =>
                el.child(div().truncate().text_size(type.small).text_color(colors.muted).child(origin ?? "")),
              )
              .child(div().text_size(type.prose).line_height(1.5).text_color(colors.fg).child(asked.question)),
          )
          // Not answering ends the work that waits on the answer.
          .child(iconButton(`answer-${asked.id}-stop`, "x", () => chats.stop(asked.chat, this.bare ? "notch" : "chat", asked.run ?? `question:${asked.id}`), cx).mt(-4).mr(-4).tooltip("Stop")),
      )
      .when(choices.length > 0, (el) =>
        el.child(
          (how === "rows" ? v_flex() : h_flex().flex_wrap().items_start())
            .w_full()
            .gap(space.sm)
            .children(
              // The answers follow the question, one after the other.
              choices.map((choice, index) =>
                div()
                  .max_w_full()
                  .when(how === "pills", (el) => el.flex_none())
                  .when(how === "rows", (el) => el.w_full())
                  .when(how === "tiles", (el) => el.flex_1().min_w(140).max_w(240))
                  .map(enter(`answer-${asked.id}-${index}-in`, cx, { keep: true, order: index + 2, rise: 6 }))
                  .child(this.choice(asked, choice, index, how, multiple, cx)),
              ),
            ),
        ),
      )
      // It answers itself when the time is up: say with what, and leave a way to keep it waiting.
      .when(timer !== undefined || holding, (el) =>
        el.child(
          h_flex()
            .w_full()
            .items_center()
            .gap(space.sm)
            .px(space.xs)
            .child(icon("timer", 14).flex_none().text_color(colors.muted))
            .child(
              div()
                .flex_1()
                .min_w_0()
                .text_size(type.small)
                .text_color(colors.muted)
                .child(holding ? "Asking the Mac to keep waiting…" : `Goes with “${timer?.label ?? timer?.answer ?? ""}” in ${left((timer?.until ?? 0) - Date.now())}`),
            )
            .child(
              pill(`answer-${asked.id}-hold`, cx)
                .h(24)
                .px(space.sm)
                .text_size(type.small)
                .on_click((_event, cx) => this.hold(asked, cx))
                .child(holding ? "Pending…" : "Keep waiting"),
            ),
        ),
      )
      .child(
        h_flex()
          .w_full()
          .items_center()
          .gap(space.sm)
          .child(div().id(`answer-${asked.id}-lead`).size(0).track_focus(this.lead).tab_index(0))
          .child(
            Input.new(field)
              .flex_1()
              .h(32)
              .px(10)
              .rounded(radius.control)
              .border(1)
              .border_color(colors.line)
              .bg(colors.sunken)
              .text_size(type.body)
              .text_color(colors.fg),
          )
          .child(
            Button.new(`answer-${asked.id}-send`)
              .disabled(!typed)
              .flex()
              .flex_none()
              .items_center()
              .justify_center()
              .size(28)
              .rounded_full()
              .bg(typed ? colors.accent : colors.raised)
              .text_color(typed ? colors.onAccent : colors.faint)
              .when(typed, (el) => el.cursor_pointer().active(pressed).on_click(() => this.send()))
              .child(icon("arrow-up", 14)),
          ),
      );
  }
}
