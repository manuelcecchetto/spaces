// A question the agent asks, as a card: the question, answers to pick from, and a field for another answer.
//
// The agent asks with its `ask_question` tool and waits. The window pins this card to the bottom of the sheet,
// whatever is open, so the person answers without leaving where they are; a conversation shows the question of its
// own in place of its prompt field. Props: `only`, a conversation whose question alone is shown; `skip`, a
// conversation whose question is left to someone else; `here`, the space the person is on, and `names`, the name
// of each space, so that a question from somewhere else says where it comes from; `bare`, drawn on the surface of
// what holds it (the notch) instead of as a card of its own.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Button, Input, InputState } from "gpui-base";
import { chats, follow } from "./lib/brain.js";
import { on } from "./lib/bus.js";
import { enter } from "./motion.js";
import { depth, radius, space, tone, type } from "./theme.js";
import { icon, iconButton, pill, pressed } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ chat: number, id: string, question: string, options: string[], secret?: boolean, space: string | null, title: string }} Asked */
/** @typedef {{ only?: number, skip?: number, here?: string, names?: Record<string, string>, bare?: boolean, place?: string }} Props */

export default class Question extends View {
  /** @param {Props | undefined} props @param {Context} cx */
  init(props, cx) {
    this.update(props);
    /** Every question waiting for an answer, oldest first. @type {Asked[]} */
    this.waiting = [];
    this.other = InputState.new({ placeholder: "Something else", suggestions: true });
    this.other.on("submit", () => this.answer(this.other.value()));
    this.other.on("change", (_event, cx) => cx.notify());
    /** The field for a secret, which is typed out of sight. */
    this.hidden = InputState.new({ placeholder: "Paste it here" });
    this.hidden.set_masked(true);
    this.hidden.on("submit", () => this.answer(this.hidden.value()));
    this.hidden.on("change", (_event, cx) => cx.notify());
    this.drafts = new Map();
    follow(cx, "questions", (list) => {
      this.waiting = list ?? [];
      this.bindAnswer();
    });
    on(cx, "answer-confirmed", ({ chat, question }) => this.drafts.delete(`${chat}/${question}`));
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
    const typed = field.value().trim() !== "";
    const origin = this.origin(asked);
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
          .child(iconButton(`answer-${asked.id}-stop`, "x", () => chats.stop(asked.chat, this.bare ? "notch" : "chat"), cx).mt(-4).mr(-4).tooltip("Stop")),
      )
      .when(asked.options.length > 0, (el) =>
        el.child(
          h_flex()
            .flex_wrap()
            .gap(space.sm)
            .children(
              // The answers follow the question, one after the other.
              asked.options.map((option, index) =>
                div()
                  .flex_none()
                  .max_w_full()
                  .map(enter(`answer-${asked.id}-${index}-in`, cx, { keep: true, order: index + 2, rise: 6 }))
                  .child(
                    // A long answer wraps inside the card instead of running past it: the pill grows taller, and its
                    // corners stay those of a pill one line high.
                    pill(`answer-${asked.id}-${index}`, cx)
                      .max_w_full()
                      .h_auto()
                      .min_h(30)
                      .py(space.xs)
                      .rounded(15)
                      .text_color(colors.fg)
                      .on_click(() => this.answer(option))
                      .child(div().min_w_0().whitespace_normal().line_height(1.35).child(option)),
                  ),
              ),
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
              .when(typed, (el) => el.cursor_pointer().active(pressed).on_click(() => this.answer(field.value())))
              .child(icon("arrow-up", 14)),
          ),
      );
  }
}
