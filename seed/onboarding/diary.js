// The introduction's second example: a diary, soft and pink, with a page for today and its photos, the month in
// mood stickers and three good things. The photos, stickers and sprig are in `assets/onboarding/diary/`. All of it
// is made up.

import { h_flex, v_flex } from "gpui-base";
import { div, image } from "gpui-kit";
import { card, check, chip, heading, item, ring, stat, tiles } from "../parts.js";
import { space, tone, type } from "../theme.js";
import { column, columns, icon } from "../ui.js";
import { art, dice, scenePage } from "./frame.js";

/** @typedef {import("gpui-kit").Context} Context */

const colors = {
  window: "#fbdfe9f7",
  pane: "#fff5f9",
  panel: "#ffffff",
  raised: "#e0457f1f",
  hover: "#e0457f14",
  wash: "#e0457f14",
  sunken: "#e0457f0f",
  glass: "#ffffffeb",
  menu: "#fffafc",
  line: "#e0457f29",
  lineStrong: "#e0457f52",
  fg: "#4a2033",
  muted: "#93607a",
  faint: "#bf93a8",
  accent: "#e0457f",
  accentSoft: "#e0457f2b",
  onAccent: "#ffffff",
  ok: "#3fae7c",
  okSoft: "#3fae7c1f",
  bad: "#d9486a",
  badSoft: "#d9486a14",
  warn: "#c9862b",
  series: ["#e0457f", "#f7a8c8", "#b89be8", "#f6b26b", "#8fd3c1", "#f47c7c"],
};
// Everything floats a little, on a shadow in the page's own pink.
const shadows = {
  sheet: [
    { spread: 1, color: "#e0457f24" },
    { y: 8, blur: 28, color: "#e0457f2e" },
  ],
  card: [
    { y: 1, blur: 2, color: "#e0457f1a" },
    { y: 12, blur: 32, spread: -10, color: "#e0457f47" },
  ],
  glass: [
    { y: 1, blur: 3, color: "#e0457f2e" },
    { spread: 1, color: "#e0457f1a" },
  ],
  menu: [
    { spread: 1, color: "#e0457f24" },
    { y: 18, blur: 50, color: "#b0306073" },
  ],
  action: [
    { inset: true, y: 1, color: "#ffffff66" },
    { y: 4, blur: 12, color: "#e0457f66" },
  ],
  focus: [
    { spread: 3, color: "#e0457f2b" },
    { y: 12, blur: 32, spread: -10, color: "#e0457f47" },
  ],
};

/** @type {import("../theme.js").Look} */
const look = {
  dark: colors,
  light: colors,
  shadows: { dark: shadows, light: shadows },
  radius: { small: 10, control: 14, box: 20, card: 28, field: 24, bubble: 24 },
  sans: "Avenir Next",
};

/** The moods a day can have, and the icon each is picked by. */
const MOODS = [
  { id: "lovely", label: "Lovely", glyph: "heart" },
  { id: "sparkly", label: "Sparkly", glyph: "sparkles" },
  { id: "sunny", label: "Sunny", glyph: "sun" },
  { id: "cloudy", label: "Cloudy", glyph: "cloud" },
  { id: "rainy", label: "Rainy", glyph: "cloud-rain" },
];
/** Today in the made-up month, which has thirty days and starts on a Sunday. */
const TODAY = 16;
/** The mood of each day so far, as a place in `MOODS`: mostly the first three. */
const MONTH = (() => {
  const roll = dice(5);
  const days = Array.from({ length: TODAY }, () => [0, 0, 1, 1, 2, 2, 3, 4][Math.floor(roll() * 8)]);
  // Today is the mood picked on its page.
  days[TODAY - 1] = 1;
  return days;
})();

/** A mood's sticker. @param {number} index In `MOODS`. @param {number} size */
const sticker = (index, size) => image(art("diary", `${MOODS[index].id}.svg`)).size(size).flex_none();

/** The month as a sticker a day, today ringed, and the days to come as their numbers. @param {Context} cx */
function month(cx) {
  const shades = tone(cx);
  // Six days stand before the first Sunday-started week is full, so the month begins at its seventh place.
  const days = [...Array(6).fill(null), ...Array.from({ length: 30 }, (_, index) => index + 1)];
  const cell = (/** @type {number | null} */ day) =>
    h_flex()
      .flex_1()
      .h(36)
      .justify_center()
      .items_center()
      .child(
        day === null
          ? div()
          : day > TODAY
            ? h_flex().size(26).items_center().justify_center().rounded_full().bg(shades.wash).text_size(type.tiny).text_color(shades.faint).child(String(day))
            : h_flex()
                .size(34)
                .items_center()
                .justify_center()
                .rounded_full()
                .when(day === TODAY, (el) => el.bg(shades.panel).shadow([{ spread: 2, color: shades.accent }]))
                .child(sticker(MONTH[day - 1], day === TODAY ? 30 : 28)),
      );
  return v_flex()
    .w_full()
    .gap(2)
    .child(h_flex().w_full().pb(4).children(["M", "T", "W", "T", "F", "S", "S"].map((name) => div().flex_1().text_center().text_size(type.tiny).text_color(shades.faint).child(name))))
    .children(
      [0, 7, 14, 21, 28, 35].filter((from) => from < days.length).map((from) =>
        h_flex().w_full().children(Array.from({ length: 7 }, (_, at) => cell(days[from + at] ?? null))),
      ),
    );
}

/** The day's photos, as polaroids taped to the page, each laid a little over the one before. */
const PHOTOS = [
  { file: "peonies.png", height: 513 },
  { file: "cake.png", height: 517 },
  { file: "picnic.png", height: 519 },
];

/** @param {Context} cx */
function photos(cx) {
  const wide = 176;
  return h_flex()
    .w_full()
    .justify_center()
    .items_start()
    .py(space.xs)
    .children(
      PHOTOS.map((photo, index) =>
        image(art("diary", photo.file))
          .w(wide)
          .h(Math.round((wide * photo.height) / 460))
          .flex_none()
          .when(index > 0, (el) => el.ml(-18))
          .when(index === 1, (el) => el.mt(14)),
      ),
    );
}

/** @param {Context} cx */
function draw(cx) {
  const shades = tone(cx);
  const mood = (/** @type {typeof MOODS[number]} */ one, /** @type {number} */ index) => {
    const chosen = one.id === "sparkly";
    return v_flex()
      .flex_1()
      .items_center()
      .gap(4)
      .child(
        h_flex()
          .size(58)
          .items_center()
          .justify_center()
          .rounded_full()
          .when(chosen, (el) => el.bg("#fde6ef").shadow([{ spread: 2, color: shades.accent }]))
          .child(sticker(index, chosen ? 48 : 40)),
      )
      .child(div().text_size(type.small).text_color(chosen ? shades.accent : shades.faint).when(chosen, (el) => el.font_medium()).child(one.label));
  };
  return scenePage("diary", "Dear diary", cx, {
    family: "Snell Roundhand",
    size: 46,
    trailing: [
      image(art("diary", "sprig.svg")).w(190).h(56).flex_none(),
      chip({ label: "Monday, 16 November", glyph: "calendar-heart" }, cx),
    ],
  }).child(
    columns([
      column({ grow: 3, min: 440 })
        .child(
          card(cx, "diary-today")
            .gap(space.md)
            .child(heading("Today", cx, { sub: "Written at 21:40 · 3 photos" }))
            .child(
              div()
                .w_full()
                .font_family("Baskerville")
                .italic()
                .text_size(19)
                .line_height(1.6)
                .text_color(shades.fg)
                .child(
                  "Rain all morning, so I stayed in and finished the last chapter with a pot of tea. Ines came by with peonies and we planned the birthday picnic: lemon cake, the blue blanket, everyone in white. I want to remember how the kitchen smelled.",
                ),
            )
            .child(photos(cx))
            .child(h_flex().w_full().pt(space.xs).children(MOODS.map(mood))),
        )
        .child(
          card(cx, "diary-good")
            .child(heading("Three good things", cx))
            .child(
              v_flex()
                .w_full()
                .children(
                  ["Peonies from Ines", "The last chapter, finally", "A plan for the lemon cake"].map((title, index) =>
                    item({ id: `diary-good-${index}`, leading: check(`diary-check-${index}`, true, () => {}, cx), title }, cx),
                  ),
                ),
            ),
        ),
      column({ grow: 2, min: 320 })
        .child(
          card(cx, "diary-month")
            .child(heading("November", cx, { sub: `${TODAY} of 30 pages written` }))
            .child(month(cx)),
        )
        .child(
          card(cx, "diary-streak")
            .child(
              h_flex()
                .w_full()
                .items_center()
                .gap(space.lg)
                .child(ring(TODAY, 30, cx, { id: "diary-ring", size: 112, width: 12, color: shades.accent, center: sticker(0, 40) }))
                .child(v_flex().flex_1().min_w_0().gap(space.md).child(stat({ id: "diary-days", value: TODAY, unit: "days in a row" }, cx)).child(tiles([{ label: "Longest", value: "23 days" }, { label: "Words", value: "4,180" }], cx))),
            ),
        ),
    ]),
  );
}

/** @type {import("./frame.js").Scene} */
export default {
  id: "diary",
  persona: "a princess",
  name: "Dear diary",
  glyph: "notebook-pen",
  look,
  chats: [
    { title: "Plan the birthday picnic", when: "3h" },
    { title: "A softer pink for the diary", when: "2d" },
  ],
  draw,
};
