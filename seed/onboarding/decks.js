// The introduction's fourth example: a skater's collection of decks, as a photocopied zine. Paper, black ink, one
// loud red, hard edges, a typewriter, and the decks' own screen-printed art, tape, stickers and a marker
// (`assets/onboarding/decks/`). All of it is made up, the brands too.

import { h_flex, v_flex } from "gpui-base";
import { div, image } from "gpui-kit";
import { enter } from "../motion.js";
import { card, chip, heading, tiles } from "../parts.js";
import { space, tone, type } from "../theme.js";
import { column, columns } from "../ui.js";
import { art, drawing, scenePage } from "./frame.js";

/** @typedef {import("gpui-kit").Context} Context */

const INK = "#111111";
const colors = {
  window: "#e4e0d4f7",
  pane: "#f3efe4",
  panel: "#fffdf5",
  raised: "#1111111f",
  hover: "#11111114",
  wash: "#11111114",
  sunken: "#1111110f",
  glass: "#fffdf5",
  menu: "#fffdf5",
  line: "#11111133",
  lineStrong: INK,
  fg: INK,
  muted: "#3f3d38",
  faint: "#7b776b",
  accent: "#ff2e4d",
  accentSoft: "#ff2e4d33",
  onAccent: "#ffffff",
  ok: "#0d8f4f",
  okSoft: "#0d8f4f1f",
  bad: "#ff2e4d",
  badSoft: "#ff2e4d1f",
  warn: "#b86e00",
  series: ["#ff2e4d", INK, "#ffd400", "#00a3a3", "#ff7a00", "#7a3cff"],
};
// Cut out and pasted down: a black line around everything, and a block of black behind it instead of a shadow.
const shadows = {
  sheet: [{ spread: 2, color: INK }],
  card: [
    { spread: 2, color: INK },
    { x: 6, y: 6, spread: 2, color: INK },
  ],
  glass: [
    { spread: 2, color: INK },
    { x: 3, y: 3, spread: 2, color: INK },
  ],
  menu: [
    { spread: 2, color: INK },
    { x: 8, y: 8, spread: 2, color: INK },
  ],
  action: [{ x: 3, y: 3, color: INK }],
  focus: [{ spread: 3, color: INK }],
};

/** @type {import("../theme.js").Look} */
const look = {
  dark: colors,
  light: colors,
  shadows: { dark: shadows, light: shadows },
  radius: { small: 0, control: 0, box: 0, card: 0, field: 0, bubble: 0 },
  sans: "American Typewriter",
};

/** The decks on the wall, newest find first: the art of each, its name and its year. */
const DECKS = [
  { file: "curb-dog.png", name: "Curb Dog", year: "’91" },
  { file: "no-curfew.png", name: "No Curfew", year: "’89" },
  { file: "mall-rat.png", name: "Meltdown", year: "’88" },
  { file: "glue-trap.png", name: "Deep End", year: "’93" },
  { file: "barbed.png", name: "Glue Trap", year: "’94" },
  { file: "bad-tuesday.png", name: "Bad Tuesday", year: "’90" },
];
/** A deck's size on the wall, at the art's own proportions. */
const WIDE = 70;
const LONG = Math.round((WIDE * 640) / 185);

/** One deck, its art and its name under it. It comes down into its place as the scene opens. @param {typeof DECKS[number]} deck @param {number} index @param {Context} cx */
function deck(deck, index, cx) {
  const shades = tone(cx);
  return v_flex()
    .flex_1()
    .min_w(WIDE + 6)
    .items_center()
    .gap(space.sm)
    .map(enter(`decks-deck-${index}`, cx, { order: index, rise: -18 }))
    .child(image(art("decks", deck.file)).w(WIDE).h(LONG).flex_none())
    .child(
      v_flex()
        .items_center()
        .child(div().text_size(type.small).font_semibold().text_color(shades.fg).child(deck.name))
        .child(div().text_size(type.tiny).text_color(shades.faint).child(deck.year)),
    );
}

/** A sticker with a word on it, slapped over a corner. @param {string} file @param {number} size @param {string} word @param {string} color */
const sticker = (file, size, word, color) =>
  h_flex()
    .relative()
    .size(size)
    .items_center()
    .justify_center()
    .child(image(art("decks", file)).absolute().top(0).left(0).size(size))
    .child(div().font_family("Impact").text_size(Math.round(size / 5.2)).text_color(color).child(word));

const WANTED = [
  { title: "Bad Tuesday “Pit Bull”", meta: "1991 · seen at a flea market", price: "≤140" },
  { title: "No Curfew team deck", meta: "1987 · reissues do not count", price: "≤220" },
  { title: "Glue Trap “Dumpster”", meta: "1994 · any condition", price: "≤90" },
];

/** @param {Context} cx */
function draw(cx) {
  const shades = tone(cx);
  const days = ["M", "T", "W", "T", "F", "S", "S"];
  return scenePage("decks", "DECKS", cx, {
    family: "Impact",
    size: 48,
    trailing: [chip({ label: "23 on the wall", color: shades.accent }, cx)],
  })
    // The title underlined in red marker.
    .child(image(art("decks", "scribble.svg")).w(176).h(23).mt(-34).ml(-4).flex_none())
    .child(
      columns([
        column({ grow: 3, min: 460 }).child(
          div()
            .relative()
            .w_full()
            .child(
              card(cx, "decks-wall")
                .gap(space.md)
                .child(heading("The wall", cx, { sub: "Six of 23, newest find first" }))
                .child(h_flex().w_full().pt(space.xs).items_start().children(DECKS.map((one, index) => deck(one, index, cx))))
                .child(tiles([{ label: "Decks", value: "23" }, { label: "Still ridden", value: "9" }, { label: "Never gripped", value: "4" }, { label: "Oldest", value: "1986" }], cx)),
            )
            // Taped to the page at two corners, with the newest find called out.
            .child(image(art("decks", "tape.svg")).absolute().top(-14).left(-22).w(110).h(32))
            .child(image(art("decks", "tape.svg")).absolute().top(-12).right(-20).w(100).h(30))
            .child(div().absolute().top(70).left(72).child(sticker("burst.svg", 84, "NEW!", "#111111"))),
        ),
        column({ grow: 2, min: 320 })
          .child(
            card(cx, "decks-wanted")
              .relative()
              .overflow_hidden()
              .child(image(art("decks", "halftone.svg")).absolute().right(0).bottom(0).w(300).h(183).opacity(0.1))
              .child(heading("Wanted", cx, { sub: "3 still out there" }))
              .child(
                v_flex()
                  .w_full()
                  .children(
                    WANTED.map((one) =>
                      h_flex()
                        .w_full()
                        .py(10)
                        .gap(space.md)
                        .items_center()
                        .border_b_1()
                        .border_color(shades.line)
                        .child(
                          v_flex()
                            .flex_1()
                            .min_w_0()
                            .gap(2)
                            .child(div().truncate().text_size(type.body).text_color(shades.fg).child(one.title))
                            .child(div().truncate().text_size(type.small).text_color(shades.faint).child(one.meta)),
                        )
                        .child(
                          div()
                            .flex_none()
                            .px(8)
                            .py(2)
                            .border_2()
                            .border_color(shades.accent)
                            .font_family("Impact")
                            .text_size(16)
                            .text_color(shades.accent)
                            .child(one.price),
                        ),
                    ),
                  ),
              ),
          )
          .child(
            div()
              .relative()
              .w_full()
              .child(
                card(cx, "decks-sessions")
                  .child(heading("Sessions", cx, { sub: "Hours on a board this week" }))
                  .child(drawing(art("decks", "sessions.svg"), 420 / 138))
                  .child(
                    h_flex()
                      .w_full()
                      .pl("4%")
                      .pr("4%")
                      .children(days.map((day, index) => div().flex_1().text_center().text_size(type.small).text_color(index === 5 ? shades.accent : shades.faint).child(day))),
                  ),
              )
              .child(div().absolute().top(-18).right(18).child(image(art("decks", "bolt.svg")).w(40).h(56))),
          ),
      ]),
    );
}

/** @type {import("./frame.js").Scene} */
export default {
  id: "decks",
  persona: "a punkie",
  name: "Decks",
  glyph: "zap",
  look,
  chats: [
    { title: "Find a ’91 Pit Bull under 150", when: "1h" },
    { title: "What is my wall worth?", when: "4d" },
  ],
  draw,
};
