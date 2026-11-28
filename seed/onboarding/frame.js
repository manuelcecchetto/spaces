// What the four example spaces of the introduction share: the page each stands on, with a title in the scene's
// own hand. It has the measures of `page` in `ui.js`, so a scene sits on the sheet where a real space would.

import { h_flex, v_flex } from "gpui-base";
import { div, image } from "gpui-kit";
import { enter } from "../motion.js";
import { space, tone } from "../theme.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */

/**
 * One example space of the introduction: who it is for, what the made-up sidebar calls it, the look the window
 * wears while it is shown (a `Look` of `theme.js`, the same for light and dark so it reads as its own place), the
 * conversations listed beside it, and what it draws on the sheet.
 * @typedef {{ id: string, persona: string, name: string, glyph: string, look: import("../theme.js").Look,
 *   chats: { title: string, when: string }[], draw: (cx: Context) => Element }} Scene
 */

/**
 * The page of a scene. Add its cards with `.child(...)`.
 * @param {string} id The scene's, which names what comes in. @param {string} title @param {Context} cx
 * @param {{ family: string, size: number, trailing?: Element[], above?: Element }} options The title's family and
 *   size, what stands at its right, and what stands over it (the way back of a page).
 */
export const scenePage = (id, title, cx, { family, size, trailing = [], above }) =>
  v_flex()
    .w_full()
    .max_w(1120)
    .mx_auto()
    .px(space.xl)
    .pt(28)
    .pb(space.xl)
    .gap(space.lg)
    .when(above !== undefined, (el) => el.child(div().mb(-space.md).child(above ?? div())))
    .child(
      h_flex()
        .w_full()
        .min_h(48)
        .items_center()
        .gap(space.md)
        .map(enter(`${id}-title`, cx))
        .child(div().flex_1().min_w_0().truncate().font_family(family).text_size(size).line_height(1.15).text_color(tone(cx).fg).child(title))
        .children(trailing),
    );

/** Numbers that look random and are the same every time, so a chart is the same picture each time it is drawn. @param {number} seed */
export const dice = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

/** A picture of the introduction, from `assets/onboarding/<scene>/` (`scripts/onboarding_art.py` makes them). @param {string} scene @param {string} file */
export const art = (scene, file) => `assets/onboarding/${scene}/${file}`;

/**
 * A picture at its own proportions, as wide as where it stands: padding in percent is a share of the width, so the
 * box is as tall as the width says, and the picture fills it. @param {string} src @param {number} ratio Width over height.
 */
export const drawing = (src, ratio) =>
  div()
    .relative()
    .w_full()
    .flex_none()
    .pb(`${Math.round(10000 / ratio) / 100}%`)
    .child(image(src).absolute().top(0).left(0).size_full());
