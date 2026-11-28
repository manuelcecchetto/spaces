// What the introduction opens with: the app's mark, the ring painted on the ground, drawing itself on a dark window,
// and the words that say what the app is. Always dark, as the icon is.

import { h_flex, v_flex } from "gpui-base";
import { PathBuilder, div } from "gpui-kit";
import { enter, tween } from "../motion.js";
import { space, tone, type } from "../theme.js";
import { icon } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

const colors = {
  window: "#0c0c0d",
  pane: "#0c0c0d",
  panel: "#18181a",
  raised: "#ffffff1a",
  hover: "#ffffff12",
  wash: "#ffffff0d",
  sunken: "#00000052",
  glass: "#ffffff1a",
  menu: "#1c1c1e",
  line: "#ffffff14",
  lineStrong: "#ffffff29",
  fg: "#f5f5f4",
  muted: "#a1a1a6",
  faint: "#6b6b70",
  accent: "#f5f5f4",
  accentSoft: "#f5f5f42b",
  onAccent: "#0c0c0d",
};
/** @type {import("../theme.js").Look} */
export const look = { dark: colors, light: colors };

/** The ring as the icon paints it: wide, and seen from above at a slant, so its near side is the thicker. */
const RING = { width: 340, height: 150, rx: 170, ry: 66, thick: 18, near: 4 };
/** Points along the ring: enough that its edge is smooth at any size. */
const STEPS = 180;
/** How long the ring takes to draw, and when the words start to come after it. */
const DRAW = 1500;
const WORDS = 1200;

/**
 * The ring drawn as far as `share` of the way round, from its left side clockwise: the band between the ellipse of
 * its outer edge and that of its inner one, which sits a little higher so the near side is thicker.
 * @param {number} share @param {string} color
 */
function ring(share, color) {
  const { width, height, rx, ry, thick, near } = RING;
  const cx = width / 2;
  const cy = height / 2;
  const inner = { rx: rx - thick, ry: ry - thick / 2, cy: cy - near };
  const count = Math.max(2, Math.ceil(share * STEPS));
  /** @type {[number, number][]} */
  const outside = [];
  /** @type {[number, number][]} */
  const inside = [];
  for (let at = 0; at <= count; at++) {
    const angle = -Math.PI / 2 + (at / count) * share * 2 * Math.PI;
    outside.push([cx + rx * Math.sin(angle), cy - ry * Math.cos(angle)]);
    inside.push([cx + inner.rx * Math.sin(angle), inner.cy - inner.ry * Math.cos(angle)]);
  }
  const path = PathBuilder.fill().add_polygon([...outside, ...inside.reverse()], true).build();
  return window.paint_path(path, color).absolute().top_0().left_0().w(width).h(height);
}

/** Light on the ground under the ring: the soft glow of a wide oval with nothing in it. @param {string} color */
const ground = (color) =>
  div()
    .absolute()
    .top(RING.height / 2 - 50)
    .left(RING.width / 2 - 260)
    .w(520)
    .h(100)
    .rounded_full()
    .shadow([{ blur: 140, spread: 30, color }]);

/**
 * The splash. `onNext` goes on to the spaces; Enter and → do too (`onboarding.js`). `onJoin`, on a computer that can be
 * a window of another one's Spaces (a desktop), is the quiet way under it to do that instead.
 * @param {Context} cx @param {(event: unknown, cx: Context) => void} onNext
 * @param {((event: unknown, cx: Context) => void) | null} [onJoin]
 */
export function splash(cx, onNext, onJoin = null) {
  const shades = tone(cx);
  const drawn = tween("splash-ring", 1, cx, { duration: DRAW, delay: 300 });
  const words = (/** @type {number} */ order) => ({ delay: WORDS + order * 140, rise: 12 });
  return v_flex()
    .size_full()
    .items_center()
    .justify_center()
    .pb(48)
    .child(
      div()
        .relative()
        .flex_none()
        .w(RING.width)
        .h(RING.height)
        .child(ground(shades.wash))
        .when(drawn > 0.002, (el) => el.child(ring(drawn, shades.fg))),
    )
    .child(
      div()
        .pt(56)
        .text_size(56)
        .line_height(1.1)
        .font_semibold()
        .text_color(shades.fg)
        .map(enter("splash-title", cx, words(0)))
        .child("Welcome to Spaces"),
    )
    .child(div().pt(space.md).text_size(type.title).text_color(shades.muted).map(enter("splash-line", cx, words(1))).child("The app that you build."))
    .child(
      div()
        .pt(space.sm)
        .max_w(520)
        .text_center()
        .text_size(type.body)
        .line_height(1.5)
        .text_color(shades.faint)
        .map(enter("splash-words", cx, words(2)))
        .child("Describe what you need, and it becomes part of the app: a tracker, a dashboard, a diary. It starts empty, and it is yours."),
    )
    .child(
      div()
        .pt(40)
        .map(enter("splash-go", cx, words(3)))
        .child(
          h_flex()
            .id("splash-next")
            .h(44)
            .px(22)
            .gap(space.sm)
            .items_center()
            .rounded_full()
            .bg(shades.fg)
            .text_color(shades.onAccent)
            .text_size(type.body)
            .font_medium()
            .cursor_pointer()
            .hover((style) => style.opacity(0.88))
            .active((style) => style.opacity(0.62))
            .on_click(onNext)
            .child("Show me")
            .child(icon("arrow-right", 16)),
        ),
    )
    .when(onJoin !== null, (el) =>
      el.child(
        div()
          .pt(space.lg)
          .map(enter("splash-join", cx, words(4)))
          .child(
            div()
              .id("splash-join")
              .px(space.md)
              .py(space.xs)
              .rounded_full()
              .text_size(type.ui)
              .text_color(shades.muted)
              .cursor_pointer()
              .hover((style) => style.text_color(shades.fg))
              .active((style) => style.opacity(0.62))
              .on_click((event, cx) => onJoin?.(event, cx))
              .child("I have Spaces on another computer"),
          ),
      ),
    );
}
