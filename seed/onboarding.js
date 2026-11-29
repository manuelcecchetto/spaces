// The introduction: what a new Mac shows first, over the whole window, before the app is the empty window it starts
// as. Settings › General and the Spaces menu show it again.
//
// It opens with a splash (`onboarding/splash.js`): the app's ring drawing itself on a dark window, and what the app is.
// Then one made-up window tells what Spaces is, a step at a time, under a card with one line for each step:
//
//   the story (`onboarding/story.js`)  five short scenes: the app starts empty; a wish becomes a space; a space keeps
//                                     itself up to date and is used; anything in the app changes by asking; it is
//                                     their software now, against a feature request waiting on a roadmap
//   the people                        four made-up spaces, each in its own look (`wear` in `theme.js`): a software
//                                     engineer's release, a trader's portfolio, a punk's wall of decks, a diary.
//                                     The window glides from one look to the next (`between`), never cuts, and goes
//                                     dark, dark, light, light so no step is a jump
//   connecting a model                `connect.js` as tiles with the providers' marks
//
// Under "Show me" on a desktop, "I have Spaces on another computer" goes to a step of its own ("join"): the link that
// computer's Settings › Devices copies, pasted, makes this window that computer's (`connect` from "host"). Opening
// the link anywhere on this computer does the same, after asking.
//
// Each scene plays once and holds on its last frame; the person goes on with the card's button, → or Enter, and back
// with ←. The people turn by themselves until one is picked. Which model is chosen is in the composer and in
// Settings, not here; every other setting keeps its default and is in Settings too. Finishing it, or leaving it,
// keeps `onboarded` in config.json, and the window shows home.
//
// The scenes are in `onboarding/`, one file each, and change nothing of the person's: no space, no data.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { connect as join, phone } from "host";
import Connect from "./connect.js";
import { follow, settings } from "./lib/brain.js";
import { emit } from "./lib/bus.js";
import { calm, enter, motion, restage } from "./motion.js";
import { between, clear, compose, depth, frame, radius, space, tone, type, wear, wearComposed, wornNow } from "./theme.js";
import { button, icon, navLabel, navRow, shortcut } from "./ui.js";
import { ShimmerText } from "gpui-component";
import { SIDE } from "./layout.js";
import trading from "./onboarding/trading.js";
import diary from "./onboarding/diary.js";
import engineer from "./onboarding/engineer.js";
import decks from "./onboarding/decks.js";
import { look as dark, splash } from "./onboarding/splash.js";
import { STORY, WARM } from "./onboarding/story.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */

/** The people, in the order the line under them names them: dark, dark, light, light, so no change is a jump. */
const SCENES = [engineer, trading, decks, diary];
/** The steps after the splash: the story's scenes, then the people. Connecting a model comes after the last. */
const STEPS = STORY.length + 1;
/** How long a person stays before the next comes by itself, unless the person moved through them themselves. */
const STAY = 6500;
/** How long the window takes to go from one look to the next. */
const GLIDE = 900;
/** After the person chose a scene, how long before the scenes go on by themselves again. */
const RESUME = 15000;
/** The sidebar's width, and the room the line under a scene takes at the foot of the sheet. */
const ROOM = 236;
/** The family the line under the scenes is set in, whichever look the window wears: the app's own voice. */
const VOICE = ".SystemUIFont";

export default class Onboarding extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** "splash", "spaces", "connect", or "join" (a window of another computer's Spaces). */
    this.step = "splash";
    /** The link of the other computer, pasted, and why it did not connect, if it did not. */
    this.link = InputState.new({ placeholder: "spaces://pair#…" });
    /** @type {string | null} */
    this.joinFailed = null;
    this.link.on("change", (_event, cx) => {
      if (this.joinFailed === null) return;
      this.joinFailed = null;
      cx.notify();
    });
    this.link.on("submit", (_event, cx) => this.joinNow(cx));
    /** Which step of the window is shown: a scene of the story, or the people (`STORY.length`), and when it began. */
    this.beat = 0;
    this.began = Date.now();
    /** The person shown, and when they came. */
    this.at = 0;
    /** The look the window glides from, the one it glides to, and when it set off. @type {{ from: any, to: any, at: number } | null} */
    this.glide = null;
    this.since = Date.now();
    /** When the person last chose a scene themselves. */
    this.chose = 0;
    this.focus = cx.focus_handle();
    this.connect = cx.new(Connect, { tiles: true });
    /** @type {{ model: string | null, models: { id: string, name: string, provider: string }[], appearance: string }} */
    this.settings = { model: null, models: [], appearance: "system" };
    // The tiles are a view of their own that is not drawn again by the sign-in's steps arriving (made while the
    // introduction loads, its own notify does not reach the window), so a press on Sign in looked dead until Back and
    // Next: "Claude Code is not installed" and every step after it. Each change is told to the tiles from here.
    follow(cx, "login", (_value, cx) => cx.timer.after(0, (cx) => cx.notify(this.connect)));
    follow(cx, "providers", (_value, cx) => cx.timer.after(0, (cx) => cx.notify(this.connect)));
    follow(cx, "settings", (value) => {
      if (value === null || value === undefined) return;
      this.settings = { model: value.model ?? null, models: value.models ?? [], appearance: value.appearance ?? "system" };
      // A model that can be used is what the introduction leads to: once there is one, quitting before "Open Spaces"
      // does not bring the whole introduction back at the next start. It stays on screen now.
      if (this.settings.model !== null && value.onboarded === false) settings.set({ onboarded: true });
    });
    wear([dark]);
    restage();
    // A scene of the story is a function of its time, so it is drawn again while it plays; the people go on by
    // themselves, slowly, unless the person asked the system for less motion or is looking through them themselves.
    cx.timer.every(33, (cx) => {
      if (this.glide === null) return;
      this.glideOn();
      cx.notify();
    });
    cx.timer.every(100, (cx) => {
      if (this.step !== "spaces") return;
      const now = Date.now();
      if (this.beat < STORY.length) {
        this.aim();
        if (now - this.began < STORY[this.beat].length + 200) cx.notify();
        return;
      }
      if (calm() || now - this.chose < RESUME || now - this.since < STAY) return;
      this.show(this.at + 1, cx);
    });
    cx.timer.after(0, () => this.focus.focus());
  }

  /** The look the window should wear now: the app's own, the warmer one the story asks for, or the person's. */
  target() {
    if (this.beat >= STORY.length) return compose([SCENES[this.at].look]);
    const scene = STORY[this.beat];
    return compose(scene.warm(Date.now() - this.began) ? [WARM] : []);
  }

  /** Sets off towards the look the window should wear, from the one it wears now, unless it is there already. */
  aim() {
    const to = this.target();
    if (JSON.stringify(to) === JSON.stringify(this.glide?.to ?? wornNow())) return;
    if (calm()) return void ((this.glide = null), wearComposed(to));
    this.glide = { from: wornNow(), to, at: Date.now() };
  }

  /** One frame of the glide. */
  glideOn() {
    if (this.glide === null) return;
    const share = Math.min(1, (Date.now() - this.glide.at) / GLIDE);
    const eased = share < 0.5 ? 2 * share * share : 1 - (-2 * share + 2) ** 2 / 2;
    wearComposed(share >= 1 ? this.glide.to : between(this.glide.from, this.glide.to, eased));
    if (share >= 1) this.glide = null;
  }

  /** Goes to a step of the window: a scene of the story, or the people. @param {number} beat @param {Context} cx */
  move(beat, cx) {
    if (beat < 0) return;
    if (beat >= STEPS) return this.go("connect", cx);
    this.beat = beat;
    this.began = Date.now();
    this.since = Date.now();
    // A press on the card's buttons takes the keyboard; ← and → work after it too.
    this.focus.focus();
    restage();
    this.aim();
    cx.notify();
  }

  /** Turns the window into a person's space. @param {number} index @param {Context} cx */
  show(index, cx) {
    this.at = (index + SCENES.length) % SCENES.length;
    this.since = Date.now();
    restage();
    this.aim();
    cx.notify();
  }

  /** The person chose a person: their space shows, and the people wait for them a while. @param {number} index @param {Context} cx */
  pick(index, cx) {
    this.chose = Date.now();
    this.show(index, cx);
  }

  /** Goes to a step: the spaces in theirs, connecting in the app's own look. @param {"splash" | "spaces" | "connect" | "join"} step @param {Context} cx */
  go(step, cx) {
    this.step = step;
    if (step === "spaces") return this.move(this.beat, cx);
    this.glide = null;
    wear(step === "splash" ? [dark] : []);
    restage();
    if (step === "splash") this.focus.focus();
    if (step === "join") cx.timer.after(60, () => window.focus_next());
    cx.notify();
  }

  /** Makes this window the other computer's, with the link pasted: Spaces starts again as that window. @param {Context} cx */
  joinNow(cx) {
    const link = this.link.value().trim();
    if (link === "") return;
    try {
      join(link);
      // Past the introduction: the window that comes back is the other computer's, which has its own.
      settings.set({ onboarded: true });
    } catch (error) {
      this.joinFailed = String(error?.message ?? error);
      cx.notify();
    }
  }

  /** Done: it is not shown by itself again, and the window shows the empty app. */
  finish() {
    settings.set({ onboarded: true });
    emit("onboarding", "close");
  }

  /** @param {import("gpui-kit").KeyEvent} event @param {Context} cx */
  key(event, cx) {
    // Esc skips the rest of the story, to connecting a model, where "Open Spaces" (or "Skip for now") ends it.
    if (event.key === "escape" && (this.step === "splash" || this.step === "spaces")) return this.go("connect", cx);
    if (this.step === "splash" && ["enter", "right", "space"].includes(event.key)) return this.go("spaces", cx);
    if (this.step !== "spaces") return;
    if (event.key === "right" || event.key === "enter") this.move(this.beat + 1, cx);
    else if (event.key === "left") this.move(this.beat - 1, cx);
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    return div()
      .size_full()
      .relative()
      .bg(colors.window)
      .track_focus(this.focus)
      .on_key_down((event, cx) => this.key(event, cx))
      .child(
        this.step === "splash"
          ? v_flex()
              .size_full()
              .child(div().flex_none().w_full().h(frame.band).window_control_area("drag"))
              .child(
                div()
                  .flex_1()
                  .min_h_0()
                  .w_full()
                  .child(splash(cx, (_event, cx) => this.go("spaces", cx), phone() === null ? (_event, cx) => this.go("join", cx) : null)),
              )
          : this.step === "spaces"
            ? this.spaces(cx)
            : this.step === "join"
              ? this.joining(cx)
              : this.setup(cx),
      );
  }

  /** The window as a step: the made-up sidebar, and the scene on the sheet under the card that says it. @param {Context} cx */
  spaces(cx) {
    const colors = tone(cx);
    const story = this.beat < STORY.length;
    const t = Date.now() - this.began;
    const key = story ? `story-${STORY[this.beat].id}` : `person-${SCENES[this.at].id}`;
    const scene = story ? STORY[this.beat].draw(t, cx) : SCENES[this.at].draw(cx);
    return h_flex()
      .size_full()
      .child(this.side(cx))
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .h_full()
          .pr(frame.gutter)
          .pb(frame.gutter)
          .child(div().flex_none().w_full().h(frame.gutter).window_control_area("drag"))
          .child(
            div()
              .flex_1()
              .min_h_0()
              .w_full()
              .rounded(radius.box)
              .bg(colors.pane)
              .shadow(depth(cx).sheet)
              .overflow_hidden()
              .relative()
              .child(
                div()
                  .id(`intro-sheet-${key}`)
                  .size_full()
                  .overflow_y_scrollbar()
                  .child(v_flex().w_full().pt(story ? 12 : 0).pb(ROOM).map(enter(`intro-stage-${key}`, cx, { order: 0, rise: 8 })).child(scene)),
              )
              .when(story, (el) => el.child(this.notch(t, cx)))
              .child(this.caption(cx)),
          ),
      );
  }

  /** The notch over the sheet as the story has it: what the agent is doing, and what is being asked of it. @param {number} t @param {Context} cx */
  notch(t, cx) {
    const colors = tone(cx);
    const scene = STORY[this.beat];
    const now = scene.notch(t);
    const asked = scene.ask(t);
    return v_flex()
      .absolute()
      .top_0()
      .left_0()
      .right_0()
      .items_center()
      .gap(space.sm)
      .child(
        h_flex()
          .h(26)
          .min_w(200)
          .px(16)
          .gap(8)
          .items_center()
          .justify_center()
          .rounded_b(radius.box)
          .bg(colors.window)
          .text_size(type.small)
          .text_color(colors.muted)
          .when(Boolean(now.working), (el) => el.child(div().size(6).rounded_full().bg(colors.accent)))
          .child(now.working ? ShimmerText.new(now.words).id(`intro-notch-${now.words}`) : now.words),
      )
      .when(asked !== null, (el) =>
        el.child(
          h_flex()
            .px(14)
            .py(9)
            .gap(10)
            .items_center()
            .rounded(radius.bubble)
            .bg(colors.menu)
            .shadow(depth(cx).menu)
            .text_size(type.ui)
            .text_color(colors.fg)
            .map(enter(`intro-ask-${asked}`, cx, { rise: -8 }))
            .child(asked ?? "")
            .child(icon("corner-down-left", 13).text_color(colors.faint)),
        ),
      );
  }

  /** The made-up sidebar: the story's spaces as it makes them, or the four people's, the one shown chosen. @param {Context} cx */
  side(cx) {
    const colors = tone(cx);
    const story = this.beat < STORY.length;
    const scene = SCENES[this.at];
    const rows = story
      ? STORY[this.beat].side(Date.now() - this.began).map((one) =>
          div()
            .w_full()
            .rounded(radius.control)
            .when(Boolean(one.marked), (el) => el.bg(colors.okSoft))
            .map(enter(`intro-made-${one.id}`, cx, { slide: -8, rise: 0, keep: true }))
            .child(navRow({ id: `intro-made-row-${one.id}`, glyph: one.glyph, label: one.label, selected: Boolean(one.selected), onClick: () => {} }, cx)),
        )
      : SCENES.map((one, index) =>
          navRow({ id: `intro-space-${one.id}`, glyph: one.glyph, label: one.name, selected: index === this.at, onClick: (_event, cx) => this.pick(index, cx) }, cx),
        );
    return v_flex()
      .w(SIDE)
      .h_full()
      .flex_none()
      .child(div().flex_none().w_full().h(frame.band).window_control_area("drag"))
      .child(
        v_flex()
          .flex_1()
          .min_h_0()
          .px(frame.gutter)
          .gap(2)
          .child(navRow({ id: "intro-new-chat", glyph: "square-pen", label: "New chat", trailing: shortcut("⌘N", cx), onClick: () => {} }, cx))
          .when(rows.length > 0, (el) => el.child(navLabel("Spaces", cx)))
          .children(rows)
          .when(!story, (el) =>
            el.child(navLabel("Today", cx)).children(
              scene.chats.map((chat, index) =>
                div()
                  .w_full()
                  .map(enter(`intro-chat-${scene.id}-${index}`, cx, { order: index + 1 }))
                  .child(
                    navRow(
                      {
                        id: `intro-chat-${index}`,
                        glyph: scene.glyph,
                        label: chat.title,
                        trailing: div().text_size(type.small).text_color(colors.faint).child(chat.when),
                        onClick: () => {},
                      },
                      cx,
                    ),
                  ),
              ),
            ),
          ),
      )
      .child(
        v_flex()
          .flex_none()
          .px(frame.gutter)
          .pb(frame.gutter)
          .child(navRow({ id: "intro-settings", glyph: "settings", label: "Settings", trailing: shortcut("⌘,", cx), onClick: () => {} }, cx)),
      );
  }

  /**
   * The card over the foot of the sheet: the step's line, in the app's own voice whatever look the window wears. For
   * the story, what the scene shows and a few words more; for the people, who each is for, the one shown lit in
   * its look's accent, each name a way to their space. Under it, a mark for each step and the ways on and back.
   * @param {Context} cx
   */
  caption(cx) {
    const colors = tone(cx);
    const story = this.beat < STORY.length;
    /** A plain word of the line. @param {string} word */
    const word = (word) => div().flex_none().child(word);
    /** A name of the line, with what follows it. @param {number} index @param {string} [after] */
    const persona = (index, after = "") => {
      const lit = index === this.at;
      return h_flex()
        .flex_none()
        .items_start()
        .child(
          v_flex()
            .id(`intro-persona-${index}`)
            .gap(2)
            .cursor_pointer()
            .text_color(lit ? colors.accent : colors.faint)
            .when(!lit, (el) => el.hover((style) => style.text_color(colors.muted)))
            .on_click((_event, cx) => this.pick(index, cx))
            .child(SCENES[index].persona)
            .child(div().h(3).w_full().rounded_full().bg(lit ? colors.accent : clear)),
        )
        .when(after !== "", (el) => el.child(div().child(after)));
    };
    const big = (/** @type {Element} */ el) =>
      el.w_full().font_family(VOICE).text_size(type.display + 4).line_height(1.2).font_medium().text_color(colors.fg);
    const line = story
      ? big(div()).child(STORY[this.beat].line)
      : big(h_flex().flex_wrap().items_start().gap_x(8).gap_y(4)).children([
          word("Whether"),
          word("you"),
          word("are"),
          persona(0, ","),
          persona(1, ","),
          persona(2),
          word("or"),
          persona(3, ","),
          word("this"),
          word("space"),
          word("is"),
          word("for"),
          word("you."),
        ]);
    const marks = h_flex()
      .gap(6)
      .children(
        Array.from({ length: STEPS }, (_none, index) =>
          div()
            .id(`intro-mark-${index}`)
            .py(6)
            .cursor_pointer()
            .on_click((_event, cx) => this.move(index, cx))
            .child(
              div()
                .id(`intro-mark-bar-${index}`)
                .w(index === this.beat ? 28 : 12)
                .h(4)
                .rounded_full()
                .bg(index === this.beat ? colors.fg : colors.lineStrong)
                .transition("width", motion.glide),
            ),
        ),
      );
    const words = story ? STORY[this.beat].words : "One app that becomes what you need. Ask, and it builds it.";
    const last = this.beat === STEPS - 1;
    return v_flex()
      .absolute()
      .left_0()
      .right_0()
      .bottom_0()
      .px(space.lg)
      .pb(space.lg)
      .child(
        v_flex()
          .w_full()
          .max_w(900)
          .mx_auto()
          .px(28)
          .pt(22)
          .pb(18)
          .gap(space.sm)
          .rounded(radius.card)
          .bg(colors.menu)
          .shadow(depth(cx).menu)
          .font_family(VOICE)
          .map(enter("intro-caption", cx, { keep: true, rise: 16 }))
          .child(
            v_flex()
              .w_full()
              .gap(space.sm)
              .map(enter(`intro-line-${this.beat}`, cx, { rise: 6 }))
              .when(story, (el) => el.child(div().text_size(type.small).text_color(colors.faint).child(`${STORY[this.beat].kick}`)))
              .child(line)
              .child(div().max_w(680).text_size(type.body).line_height(1.5).text_color(colors.muted).child(words)),
          )
          .child(
            h_flex()
              .w_full()
              .pt(space.sm)
              .items_center()
              .gap(space.sm)
              .child(marks)
              .child(div().flex_1())
              .when(this.beat > 0, (el) =>
                el.child(button({ id: "intro-back", label: "Back", onClick: (_event, cx) => this.move(this.beat - 1, cx) }, cx)),
              )
              .child(
                button(
                  {
                    id: "intro-next",
                    label: last ? "Get started" : this.beat === 0 ? "Show me" : "Next",
                    kind: "main",
                    glyph: "arrow-right",
                    onClick: (_event, cx) => this.move(this.beat + 1, cx),
                  },
                  cx,
                ),
              ),
          ),
      );
  }

  /** Making this window another computer's: the link that computer copied, pasted. @param {Context} cx */
  joining(cx) {
    const colors = tone(cx);
    const typed = this.link.value().trim() !== "";
    return v_flex()
      .size_full()
      .child(div().flex_none().w_full().h(frame.band).window_control_area("drag"))
      .child(
        v_flex()
          .flex_1()
          .min_h_0()
          .w_full()
          .max_w(560)
          .mx_auto()
          .px(space.xl)
          .pb(space.xl)
          .justify_center()
          .items_center()
          .child(div().flex_none().map(enter("join-mark", cx)).child(image("assets/spaces.png").w(44).h(44).flex_none()))
          .child(div().pt(space.lg).text_size(type.display).font_medium().text_color(colors.fg).map(enter("join-title", cx)).child("Connect to your Spaces"))
          .child(
            div()
              .pt(space.sm)
              .pb(space.lg)
              .text_size(type.body)
              .line_height(1.5)
              .text_color(colors.muted)
              .text_center()
              .map(enter("join-words", cx))
              .child("On the computer with your spaces, open Settings › Devices and choose Copy link. Paste it here, or just open it on this computer."),
          )
          .child(
            v_flex()
              .w_full()
              .gap(space.sm)
              .map(enter("join-field", cx))
              .child(
                h_flex()
                  .w_full()
                  .gap(space.sm)
                  .child(
                    Input.new(this.link)
                      .flex_1()
                      .h(32)
                      .px(10)
                      .rounded(radius.control)
                      .border(1)
                      .border_color(this.joinFailed === null ? colors.line : colors.bad)
                      .bg(colors.sunken)
                      .text_size(type.body)
                      .text_color(colors.fg),
                  )
                  .child(button({ id: "join-go", label: "Connect", kind: "main", disabled: !typed, onClick: (_event, cx) => this.joinNow(cx) }, cx)),
              )
              .child(
                div()
                  .text_size(type.small)
                  .line_height(1.5)
                  .text_color(this.joinFailed === null ? colors.faint : colors.bad)
                  .child(this.joinFailed ?? "Spaces needs to be open there, and both computers on the same network or on Tailscale."),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .mt(space.xl)
              .child(button({ id: "join-back", label: "Back", glyph: "arrow-left", onClick: (_event, cx) => this.go("splash", cx) }, cx)),
          ),
      );
  }

  /**
   * Connecting a model, in the app's own look: the providers as tiles, and once a model can be chosen, the one the
   * app runs on, which the app picked by itself.
   * @param {Context} cx
   */
  setup(cx) {
    const colors = tone(cx);
    const connected = this.settings.model !== null;
    return v_flex()
      .size_full()
      .child(div().flex_none().w_full().h(frame.band).window_control_area("drag"))
      .child(
        div()
          .id("intro-connect")
          .flex_1()
          .min_h_0()
          .w_full()
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .w_full()
              .max_w(720)
              .mx_auto()
              .px(space.xl)
              .min_h_full()
              .justify_center()
              .pt(space.lg)
              .pb(space.xl)
              .items_center()
              .child(div().flex_none().map(enter("intro-mark", cx)).child(image("assets/spaces.png").w(44).h(44).flex_none()))
              .child(div().pt(space.lg).text_size(type.display).font_medium().text_color(colors.fg).map(enter("intro-title", cx)).child("Connect a model"))
              .child(
                div()
                  .pt(space.sm)
                  .pb(space.lg)
                  .max_w(520)
                  .text_size(type.body)
                  .line_height(1.5)
                  .text_color(colors.muted)
                  .text_center()
                  .map(enter("intro-words", cx))
                  .child("Spaces thinks with a model you already pay for. Sign in with your plan, or add an API key."),
              )
              .child(
                v_flex()
                  .w_full()
                  .gap(space.md)
                  .map(enter("intro-body", cx))
                  .child(this.connect),
              )
              .child(
                h_flex()
                  .w_full()
                  .mt(space.xl)
                  .items_center()
                  .child(button({ id: "intro-back", label: "Back", glyph: "arrow-left", onClick: (_event, cx) => ((this.beat = STEPS - 1), this.go("spaces", cx)) }, cx))
                  .child(div().flex_1())
                  .child(
                    button(
                      { id: "intro-finish", label: connected ? "Open Spaces" : "Skip for now", kind: connected ? "main" : "quiet", onClick: () => this.finish() },
                      cx,
                    ),
                  ),
              ),
          ),
      );
  }
}
