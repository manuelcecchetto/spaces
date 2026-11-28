// Home: what the sheet shows when no conversation and no space is open.
//
// As it comes, home is the start of a new conversation: the question, the prompt field, and under them a few things
// to build. The spaces are in the sidebar, so home does not list them again. It is a view like any other, so it can become something else: a
// dashboard of the spaces' numbers, today's list, whatever the app's owner wants to see first.
//
// While no model is connected, which is how the app first opens on a new Mac, home is the welcome instead: the ways
// to connect one (`connect.js`). Once a model can be chosen, it is home again.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import Composer from "./composer.js";
import Connect from "./connect.js";
import { chats, follow } from "./lib/brain.js";
import { emit } from "./lib/bus.js";
import { enter } from "./motion.js";
import { space, tone, type } from "./theme.js";
import { phone } from "host";
import { COLUMN } from "./layout.js";
import { fieldInset, group, icon, pill, sheetFoot } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */

/** Things to build that home offers. One press starts the conversation that builds it. */
const IDEAS = [
  {
    glyph: "shopping-cart",
    label: "Shopping list",
    prompt: "Build me a shopping list space: add items with a quantity, tick them off, and clear the ticked ones.",
  },
  {
    glyph: "list-checks",
    label: "To-dos",
    prompt: "Build me a to-do space with due dates, and a button that asks you to plan my day from the open ones.",
  },
  {
    glyph: "chart-line",
    label: "Habit tracker",
    prompt: "Build me a habit tracker space: a few daily habits I can tick, and a chart of the last 30 days.",
  },
  {
    glyph: "package",
    label: "Inventory",
    prompt: "Build me an inventory space for the things I own: name, place and quantity, with a search field.",
  },
];

export default class Home extends View {
  /** @param {{} | undefined} _props @param {Context} cx */
  init(_props, cx) {
    // A phone's field is narrow: the long hint would be cut off.
    this.composer = cx.new(Composer, { place: "home", ...(phone() === null ? {} : { hint: "Ask anything, or describe a tool" }) });
    /** The model conversations run with: null while none is connected, undefined until the brain has said. @type {string | null | undefined} */
    this.model = undefined;
    // Views are made here, never while drawing: the welcome's is ready for when it is shown.
    this.connect = cx.new(Connect, {});
    follow(cx, "settings", (settings) => (this.model = settings?.model ?? null));
  }

  /** Starts the conversation that builds an idea, and shows it. @param {string} prompt @param {Context} cx */
  build(prompt, cx) {
    emit("select", chats.send(undefined, prompt).chat);
  }

  /** The first thing a new Mac shows: what the app needs before it can think, and the ways to give it. @param {Context} cx */
  welcome(cx) {
    const colors = tone(cx);
    return v_flex()
      .size_full()
      .justify_center()
      .pb(48)
      .child(
        v_flex()
          .w_full()
          .max_w(640)
          .mx_auto()
          .px(space.xl)
          .items_center()
          .child(div().flex_none().map(enter("welcome-mark", cx)).child(image("assets/spaces.png").w(44).h(44).flex_none()))
          .child(
            div()
              .pt(space.lg)
              .text_size(type.display)
              .font_medium()
              .text_color(colors.fg)
              .map(enter("welcome-title", cx))
              .child("Welcome to Spaces"),
          )
          .child(
            div()
              .pt(space.sm)
              .pb(28)
              .text_size(type.body)
              .line_height(1.5)
              .text_color(colors.muted)
              .text_center()
              .map(enter("welcome-words", cx))
              .child("Connect a model for it to think with."),
          )
          .child(div().w_full().map(enter("welcome-connect", cx)).child(group(cx).child(this.connect))),
      );
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.model === null) return this.welcome(cx);
    const edges = phone();
    if (edges !== null) return this.pocket(edges, cx);
    const colors = tone(cx);
    return v_flex()
      .size_full()
      .justify_center()
      .pb(48)
      .child(
        v_flex()
          .w_full()
          .max_w(COLUMN)
          .mx_auto()
          .px(space.xl)
          .items_center()
          // Each part comes in a little after the one above it.
          .child(div().flex_none().map(enter("home-mark", cx)).child(image("assets/spaces.png").w(44).h(44).flex_none()))
          .child(
            div()
              .pt(space.lg)
              .text_size(type.display)
              .font_medium()
              .text_color(colors.fg)
              .map(enter("home-question", cx))
              .child("What should we build?"),
          )
          .child(
            div()
              .pt(space.sm)
              .pb(28)
              .text_size(type.body)
              .text_color(colors.muted)
              .text_center()
              .map(enter("home-words", cx))
              .child("Ask anything, or describe a tool and it becomes part of this app."),
          )
          .child(div().w_full().map(enter("home-prompt", cx)).child(this.composer))
          .child(
            v_flex()
              .w_full()
              .pt(space.lg)
              .gap(space.sm)
              .map(enter("home-offers", cx))
              .child(
                this.offers(
                  "Build",
                  IDEAS.map((idea) =>
                    pill(`idea-${idea.label}`, cx)
                      .on_click((_event, cx) => this.build(idea.prompt, cx))
                      .child(icon(idea.glyph, 14))
                      .child(idea.label),
                  ),
                  cx,
                ),
              ),
          ),
      );
  }

  /**
   * The first screen on a phone: the question in the middle of the sheet and the field at its bottom, where a thumb
   * types, as in a conversation. While the keyboard is up the sheet is short, so only the question stays over the field.
   * @param {{ keyboard: number }} edges @param {Context} cx
   */
  pocket(edges, cx) {
    const colors = tone(cx);
    const typing = edges.keyboard > 0;
    return v_flex()
      .size_full()
      .child(
        v_flex()
          .flex_1()
          .min_h_0()
          .overflow_hidden()
          .justify_center()
          .items_center()
          .px(space.lg)
          .when(!typing, (el) => el.child(div().flex_none().map(enter("home-mark", cx)).child(image("assets/spaces.png").w(44).h(44).flex_none())))
          .child(
            div()
              .pt(typing ? 0 : space.lg)
              .text_size(type.title)
              .font_medium()
              .text_color(colors.fg)
              .text_center()
              .map(enter("home-question", cx))
              .child("What should we build?"),
          )
          .when(!typing, (el) =>
            el
              .child(
                div()
                  .pt(space.sm)
                  .pb(space.lg)
                  .text_size(type.body)
                  .text_color(colors.muted)
                  .text_center()
                  .map(enter("home-words", cx))
                  .child("Ask anything, or describe a tool and it becomes part of this app."),
              )
              .child(
                div()
                  .w_full()
                  .map(enter("home-offers", cx))
                  .child(
                    this.offers(
                      "Build",
                      IDEAS.map((idea) =>
                        pill(`idea-${idea.label}`, cx)
                          .on_click((_event, cx) => this.build(idea.prompt, cx))
                          .child(icon(idea.glyph, 14))
                          .child(idea.label),
                      ),
                      cx,
                    ),
                  ),
              ),
          ),
      )
      // Above the home bar, as ChatGPT's and Gemini's field.
      .child(div().flex_none().w_full().px(fieldInset()).pb(fieldInset()).mb(-sheetFoot().home).map(enter("home-prompt", cx)).child(this.composer));
  }

  /** A labelled line of pills. @param {string} label @param {import("gpui-kit").Element[]} pills @param {Context} cx */
  offers(label, pills, cx) {
    return h_flex()
      .w_full()
      .items_center()
      .justify_center()
      .flex_wrap()
      .gap(space.sm)
      .child(div().flex_none().pr(space.xs).text_size(type.small).text_color(tone(cx).faint).child(label))
      .children(pills);
  }
}
