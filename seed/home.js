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
import Composer, { takePicked } from "./composer.js";
import { designer } from "./collection.js";
import Connect from "./connect.js";
import { chats, follow } from "./lib/brain.js";
import { away, emit, on } from "./lib/bus.js";
import { LOCAL_MODEL } from "./marks.js";
import { enter } from "./motion.js";
import { ring } from "./ring.js";
import { radius, space, tone, type } from "./theme.js";
import { phone } from "host";
import { COLUMN } from "./layout.js";
import { composerInset, dockFoot, fieldInset, group, icon, pill, pressed, sheetFoot } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */

/**
 * The first thing home offers someone who already works with AI agents: a prompt, put in the field and not sent, that
 * has the agent get to know them from their past sessions (Claude Code, Codex, pi, Cursor…): what they work on, how
 * they work with an agent, what keeps coming back. From that it proposes how this app should start for them. They
 * read it, change it and send it themselves; it reads only files on this Mac.
 */
const STARTER = `Get to know how I work from my past AI sessions on this Mac, then propose how Spaces should start for me.

1. Find my session histories, read-only: Claude Code (~/.claude/projects), Codex (~/.codex/sessions), pi (~/.pi/agent/sessions), Cursor, Gemini CLI (~/.gemini), Aider (.aider.chat.history.md in my projects) and any other agent you recognise. Tell me which you found, how many sessions and over what period.
2. Read the last few weeks and describe me back to myself, briefly:
   - what I work on: the projects, the areas of my life, how my time splits between them;
   - how I work with an agent: what I usually ask for, how I phrase it, how much I steer, what I check by hand, what I keep re-explaining or re-pasting;
   - my rhythms: what I do daily or weekly, what I wait on, what I come back to;
   - what goes well, and what keeps costing me time or comes back broken.
   Quote a short example in my own words where it helps.
3. Propose how this app should start for me: three to five spaces I would open every day (a project with its folder and how work is done there, a tracker, a dashboard that updates itself, a place for a recurring task), what each shows, and what it could run by itself or with one button. Add anything about how you should work with me that you learned, as notes I can keep.
4. Ask me which ones to set up, and in what order, before building anything.

Never copy secrets, keys, tokens or other people's private details into your answer or into the app's data, and do not send anything off this Mac.`;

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
    this.composer = cx.new(Composer, { place: "home" });
    /** The model conversations run with: null while none is connected, undefined until the brain has said. @type {string | null | undefined} */
    this.model = undefined;
    // Views are made here, never while drawing: the welcome's is ready for when it is shown.
    this.connect = cx.new(Connect, { welcome: true });
    this.design = designer(cx);
    this.picked = null;
    on(cx, "home-model", (model) => (this.picked = model));
    /** A paired device not given everything has no settings of the computer it is paired with, so it cannot ask there. */
    this.limited = false;
    follow(cx, "settings", (settings) => {
      this.limited = away() && settings === null;
      this.model = settings?.model ?? null;
    });
    /** How many spaces this device sees. */
    this.count = 0;
    follow(cx, "spaces", (ids) => (this.count = ids?.length ?? 0));
  }

  get offline() {
    return (this.picked ?? this.model) === LOCAL_MODEL;
  }

  get words() {
    if (!this.offline) return "Ask anything, or describe a tool and it becomes part of this app.";
    return phone() === null
      ? "Ask Apple Intelligence a question, or build a list offline."
      : "Apple Intelligence answers on your Mac.";
  }

  /** Starts the conversation that builds an idea, and shows it. @param {string} prompt @param {Context} cx */
  build(prompt, cx) {
    // On the model and thinking picked in home's menu, as a message typed there would be.
    emit("select", chats.send(undefined, prompt, takePicked("home")).chat);
  }

  /** On a device just paired: nothing is shared with it until the person does it on the other computer. @param {Context} cx */
  unshared(cx) {
    const colors = tone(cx);
    const none = this.count === 0;
    return v_flex()
      .size_full()
      .justify_center()
      .items_center()
      .px(space.xl)
      .gap(space.sm)
      .child(image("assets/spaces.png").w(44).h(44).flex_none())
      .child(div().pt(space.sm).text_size(type.title).font_medium().text_color(colors.fg).text_center().child(none ? "Nothing shared yet" : "Open a shared space"))
      .child(
        div()
          .max_w(320)
          .text_size(type.body)
          .line_height(1.5)
          .text_color(colors.muted)
          .text_center()
          .child(
            none
              ? "On the other computer, open Settings › Devices and choose Share everything, or share one space from its menu."
              : "Chat works here once everything is shared, in Settings › Devices on the other computer.",
          ),
      );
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
    // Until the brain has said whether a model is connected (on a new Mac it waits for the login shell and the
    // providers), the app's ring: home's field and pills would start a conversation that cannot be answered yet.
    if (this.model === undefined) return div().size_full().flex().items_center().justify_center().child(ring("home-wait", cx));
    ring("home-wait", cx, { shown: false });
    if (this.limited) return this.unshared(cx);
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
              .child(this.offline ? "What would you like to know?" : "What should we build?"),
          )
          .child(
            div()
              .pt(space.sm)
              .pb(28)
              .text_size(type.body)
              .text_color(colors.muted)
              .text_center()
              .map(enter("home-words", cx))
              .child(this.words),
          )
          .child(div().w_full().map(enter("home-prompt", cx)).child(this.composer))
          .when(this.offline, el => el.child(div().w_full().pt(space.md).child(this.design(cx))))
          .when(!this.offline, (el) => el.child(
            v_flex()
              .w_full()
              .pt(space.md)
              .gap(space.md)
              .map(enter("home-offers", cx))
              .child(this.starter(cx))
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
          )),
      );
  }

  /**
   * "Used AI a lot? Try this prompt": puts `STARTER` in the field, unsent, for the person to read first.
   * @param {Context} cx
   */
  starter(cx) {
    const colors = tone(cx);
    return h_flex()
      .id("home-starter")
      .w_full()
      .gap(space.md)
      .items_center()
      .p(space.md)
      .rounded(radius.field)
      .bg(colors.wash)
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover))
      .active(pressed)
      .on_click(() => emit("draft", { place: "home", text: STARTER }))
      .child(div().flex_none().size(32).flex().items_center().justify_center().rounded(radius.field - space.md).bg(colors.raised).text_color(colors.accent).child(icon("scroll-text", 16)))
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .gap(2)
          .child(div().text_size(type.ui).font_medium().text_color(colors.fg).child("Used AI agents a lot? Start from how you work"))
          .child(div().text_size(type.small).text_color(colors.muted).child("A prompt that reads your past sessions on this Mac and proposes the spaces to start with.")),
      )
      .child(div().flex_none().size(32).flex().items_center().justify_center().text_color(colors.faint).child(icon("arrow-up-left", 14)));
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
              .child(this.offline ? "What would you like to know?" : "What should we build?"),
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
                  .child(this.words),
              )
              .when(!this.offline, (el) => el.child(
                v_flex()
                  .w_full()
                  .gap(space.md)
                  .map(enter("home-offers", cx))
                  .child(this.starter(cx))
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
              )),
          ),
      )
      // Above the home bar, as ChatGPT's and Gemini's field.
      .child(div().flex_none().w_full().px(composerInset()).pb(Math.max(fieldInset(), dockFoot().lift)).mb(-sheetFoot().home).map(enter("home-prompt", cx)).child(this.composer));
  }

  /** A labelled line of pills. @param {string} label @param {import("gpui-kit").Element[]} pills @param {Context} cx */
  offers(label, pills, cx) {
    return h_flex()
      .w_full()
      .items_center()
      .flex_wrap()
      .gap(space.sm)
      .pl(space.md)
      .child(div().flex_none().pr(space.xs).text_size(type.small).text_color(tone(cx).faint).child(label))
      .children(pills);
  }
}
