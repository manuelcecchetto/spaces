// The story the introduction tells before its four people: what Spaces is, in five short scenes played in one
// made-up window. Each scene is a function of the time since it began, so it plays once and holds on its last
// frame, and the person moves on when they have read the line under it (`onboarding.js` draws that line).
//
//   empty    the app starts empty: a field, and a wish typed into it
//   space    the wish becomes a space: a row in the sidebar, then the space filling in
//   alive    a space keeps itself up to date and is used: a run arrives by itself, a tick, a row opens its page
//   change   anything changes by asking: the whole app takes a warmer look, a space gets a new figure
//   yours    a feature request on someone's roadmap, against the same wish done in Spaces in seconds
//
// All of it is drawn with the app's own parts from made-up data, and changes nothing of the person's.

import { h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { ShimmerText } from "gpui-component";
import { bars, card, check, chip, heading, item, kpis } from "../parts.js";
import { enter } from "../motion.js";
import { depth, radius, sans, space, tone, type } from "../theme.js";
import { icon } from "../ui.js";
import { scenePage } from "./frame.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */

/**
 * One scene: what the line under it says, how long it plays, and at each moment `t` (milliseconds since it began)
 * the spaces in the made-up sidebar, what the notch says, what is being asked, the look the window wears, and the
 * sheet.
 * @typedef {{ id: string, kick: string, line: string, words: string, length: number,
 *   side: (t: number) => { id: string, label: string, glyph: string, selected?: boolean, marked?: boolean }[],
 *   notch: (t: number) => { words: string, working?: boolean },
 *   ask: (t: number) => string | null,
 *   warm: (t: number) => boolean,
 *   draw: (t: number, cx: Context) => Element }} Scene
 */

const INK = "#3a2a1e";
const warmColors = {
  window: "#ecdfccf2",
  pane: "#fbf6ee",
  panel: "#ffffff",
  raised: "#3a2a1e14",
  hover: "#3a2a1e0d",
  wash: "#c9683a14",
  sunken: "#3a2a1e0a",
  glass: "#fffdf9",
  menu: "#fffaf3",
  line: "#3a2a1e1a",
  lineStrong: "#3a2a1e33",
  fg: INK,
  muted: "#8a6f5a",
  faint: "#b49c87",
  accent: "#d0683a",
  accentSoft: "#d0683a2b",
  selection: "#d0683a40",
  onAccent: "#ffffff",
  ok: "#4f9d69",
  okSoft: "#4f9d691f",
  bad: "#c8553d",
  badSoft: "#c8553d14",
  warn: "#c9862b",
  series: ["#d0683a", "#4f9d69", "#c9a13a", "#8a6f5a", "#b5577a", "#4f8a9d"],
};
const warmShadows = {
  sheet: [
    { spread: 1, color: "#3a2a1e14" },
    { y: 8, blur: 28, color: "#8a5a3024" },
  ],
  card: [
    { y: 1, blur: 2, color: "#3a2a1e12" },
    { y: 8, blur: 24, spread: -8, color: "#8a5a3029" },
  ],
  glass: [
    { y: 1, blur: 2, color: "#3a2a1e17" },
    { spread: 1, color: "#3a2a1e0d" },
  ],
  menu: [
    { spread: 1, color: "#3a2a1e17" },
    { y: 16, blur: 48, color: "#8a5a3038" },
  ],
  action: [
    { inset: true, y: 1, color: "#ffffff52" },
    { y: 2, blur: 8, color: "#d0683a59" },
  ],
  focus: [
    { spread: 3, color: "#d0683a2b" },
    { y: 8, blur: 24, spread: -8, color: "#8a5a3029" },
  ],
};

/**
 * The look asked for in the scene "change": warmer, rounder, in Georgia. The same in light and dark, so it reads as
 * a change the person made. @type {import("../theme.js").Look}
 */
export const WARM = {
  dark: warmColors,
  light: warmColors,
  shadows: { dark: warmShadows, light: warmShadows },
  radius: { small: 8, control: 12, box: 18, card: 22, field: 24, bubble: 24 },
  sans: "Georgia",
};

/** The spaces the story makes. */
const RUNS = { id: "runs", label: "Runs", glyph: "footprints" };
const GROCERIES = { id: "groceries", label: "Groceries", glyph: "shopping-cart" };
const TRIP = { id: "trip", label: "Trip to Lisbon", glyph: "plane" };

/** The wish typed in the first scene, and how fast. */
const WISH = "A tracker for my runs, with a weekly goal";
const TYPING = { start: 1100, each: 42 };

/** The runs the space shows, newest first. */
const LAST = [
  { id: "riverside", title: "Riverside loop", meta: "Tuesday · 5:48 a km", km: "6.2 km" },
  { id: "hills", title: "Hills", meta: "Sunday · 6:10 a km", km: "4.8 km" },
  { id: "easy", title: "Easy Sunday", meta: "Saturday · 6:22 a km", km: "7.4 km" },
];
const MORNING = { id: "morning", title: "Morning 10k", meta: "Today · 5:31 a km", km: "10.1 km" };
/** Kilometres a week: the last is this one, before and after the morning's run. */
const WEEKS = [21, 26, 18, 31, 29, 34];
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];

/** The words of the line by the title of a space that updates itself. @param {"old" | "busy" | "now"} state @param {Context} cx */
function fresh(state, cx) {
  const colors = tone(cx);
  const row = h_flex().items_center().gap(6).text_size(type.small).text_color(colors.faint);
  if (state === "busy") return row.text_color(colors.accent).child(icon("refresh-cw", 12)).child(ShimmerText.new("Updating").id("story-fresh-busy").text_size(type.small));
  return row.child(icon("refresh-cw", 12)).child(state === "now" ? "Updated just now" : "Updated 2h ago");
}

/**
 * The pointer, standing on what it is about to press, `left` points into it. It comes down onto it: the box that
 * places it is still, and the one inside comes in (`enter` makes what it moves `relative`).
 * @param {string} id @param {number} left @param {Context} cx
 */
const pointer = (id, left, cx) =>
  div()
    .absolute()
    .left(left)
    .top(14)
    .child(div().map(enter(id, cx, { rise: -14 })).child(icon("mouse-pointer-2", 22).text_color(tone(cx).fg)));

/**
 * The space "Runs" as the story has it at a moment.
 * @param {Context} cx @param {{ filled?: boolean, morning?: boolean, state?: "old" | "busy" | "now" | null,
 *   gels?: boolean, point?: "gels" | "morning" | null, pressed?: boolean, streak?: boolean }} at
 */
function runs(cx, at) {
  const colors = tone(cx);
  const kmNow = at.morning ? 28 : 18;
  const rows = at.morning ? [MORNING, ...LAST.slice(0, 2)] : LAST;
  const week = WEEKS.map((value, index) => ({ label: `W${index + 1}`, value: index === WEEKS.length - 1 && at.morning ? 44 : value, marked: index === WEEKS.length - 1 }));
  const page = scenePage("story-runs", "Runs", cx, {
    family: sans,
    size: type.title,
    trailing: at.state ? [fresh(at.state, cx)] : [],
  });
  if (!at.filled)
    return page
      .child(h_flex().w_full().gap(6).children([0, 1, 2].map((index) => div().flex_1().h(84).rounded(radius.card).bg(colors.wash).map(enter(`story-skel-k${index}`, cx)))))
      .child(
        h_flex()
          .w_full()
          .gap(space.md)
          .child(div().flex_1().h(220).rounded(radius.card).bg(colors.wash).map(enter("story-skel-a", cx)))
          .child(div().flex_1().h(220).rounded(radius.card).bg(colors.wash).map(enter("story-skel-b", cx))),
      );
  const cells = [
    { label: "This week", value: `${kmNow} km` },
    { label: "Weekly goal", value: at.morning ? "4 of 4" : "3 of 4", color: at.morning ? colors.ok : undefined },
    { label: "Best pace", value: at.morning ? "5:31" : "5:48" },
  ];
  if (at.streak) cells.push({ label: "Streak", value: "12 days", color: colors.accent });
  const gels = item(
    {
      id: "story-gels",
      leading: check("story-gels-check", Boolean(at.gels), () => {}, cx),
      title: "Energy gels",
      meta: "For Sunday's race",
      done: Boolean(at.gels),
    },
    cx,
  );
  return page
    .child(kpis(cells, cx, { id: "story-runs" }))
    .child(
      h_flex()
        .w_full()
        .items_start()
        .gap(space.md)
        .child(
          card(cx, "story-last")
            .flex_1()
            .min_w_0()
            .child(heading("Last runs", cx))
            .children(
              rows.map((run) => {
                const row = item(
                  {
                    id: `story-run-${run.id}`,
                    title: run.title,
                    meta: run.meta,
                    trailing: h_flex().items_center().gap(6).text_size(type.ui).text_color(colors.muted).child(run.km).child(icon("chevron-right", 14).text_color(colors.faint)),
                  },
                  cx,
                );
                const here = run.id === "morning";
                return div()
                  .relative()
                  .w_full()
                  .rounded(radius.control)
                  .when(here && at.morning, (el) => el.bg(at.pressed ? colors.raised : colors.accentSoft))
                  .child(row)
                  .when(here && at.point === "morning", (el) => el.child(pointer("story-point-morning", 120, cx)));
              }),
            ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w_0()
            .gap(space.md)
            .child(card(cx, "story-weeks").child(heading("Kilometres a week", cx)).child(bars(week, cx, { id: "story-weeks", height: 88 })))
            .child(
              card(cx, "story-buy")
                .child(heading("To buy", cx))
                .child(div().relative().w_full().child(gels).when(at.point === "gels", (el) => el.child(pointer("story-point-gels", 18, cx))))
                .child(item({ id: "story-socks", leading: check("story-socks-check", true, () => {}, cx), title: "Running socks", meta: "Bought Monday", done: true }, cx)),
            ),
        ),
    );
}

/** The page the morning's run opens. @param {Context} cx */
function morningPage(cx) {
  const colors = tone(cx);
  const pace = [5.5, 5.4, 5.45, 5.35, 5.3, 5.32, 5.25, 5.2, 5.15, 5.05];
  return div()
    .w_full()
    .map(enter("story-morning-page", cx, { rise: 0, slide: 28 }))
    .child(
      scenePage("story-morning", "Morning 10k", cx, {
        family: sans,
        size: type.title,
        above: h_flex().items_center().gap(2).text_size(type.ui).text_color(colors.muted).child(icon("chevron-left", 14)).child("Runs"),
      })
        .child(
          kpis(
            [
              { label: "Distance", value: "10.1 km" },
              { label: "Pace", value: "5:31" },
              { label: "Heart rate", value: "148" },
              { label: "Climb", value: "+84 m" },
            ],
            cx,
          ),
        )
        .child(
          card(cx, "story-pace")
            .child(heading("Pace by kilometre", cx, { sub: "Faster towards the end" }))
            .child(bars(pace.map((value, index) => ({ label: String(index + 1), value: (6 - value) * 100, marked: index === pace.length - 1 })), cx, { id: "story-pace", height: 110 })),
        ),
    );
}

/** The first scene's home: a field, and the wish typed into it. @param {number} t @param {Context} cx */
function empty(t, cx) {
  const colors = tone(cx);
  const typed = WISH.slice(0, Math.max(0, Math.floor((t - TYPING.start) / TYPING.each)));
  const writing = typed.length > 0 && typed.length < WISH.length;
  return v_flex()
    .w_full()
    .pt(120)
    .items_center()
    .gap(space.lg)
    .child(div().text_size(type.display).font_medium().text_color(colors.fg).map(enter("story-hello", cx)).child("What should we build?"))
    .child(
      v_flex()
        .w(560)
        .max_w_full()
        .px(18)
        .pt(16)
        .pb(12)
        .gap(space.md)
        .rounded(radius.field)
        .bg(colors.panel)
        .shadow(depth(cx).focus)
        .map(enter("story-field", cx))
        .child(
          h_flex()
            .min_h(44)
            .items_start()
            .text_size(type.prose)
            .text_color(typed === "" ? colors.faint : colors.fg)
            .child(typed === "" ? "Ask for anything" : typed)
            .when(typed !== "", (el) => el.child(div().w(2).h(18).mt(1).ml(1).bg(colors.accent).opacity(writing ? 1 : 0))),
        )
        .child(
          h_flex()
            .items_center()
            .gap(space.sm)
            .text_size(type.small)
            .text_color(colors.faint)
            .child(icon("plus", 15))
            .child("Thinks with your own model")
            .child(div().flex_1())
            .child(
              div()
                .size(28)
                .rounded_full()
                .flex()
                .items_center()
                .justify_center()
                .bg(typed === WISH ? colors.accent : colors.raised)
                .text_color(colors.onAccent)
                .child(icon("arrow-up", 15)),
            ),
        ),
    );
}

/** The last scene's trip: a request waiting on a roadmap, and the same wish done here. @param {number} t @param {Context} cx */
function yours(t, cx) {
  const colors = tone(cx);
  const asked = t >= 1300;
  const done = t >= 2900;
  const old = t >= 3800;
  const trip = new Set([9, 10, 11, 12, 13]);
  const calendar = v_flex()
    .w_full()
    .gap(4)
    .map(enter("story-calendar", cx))
    .child(h_flex().w_full().gap(4).children(DAYS.map((day, index) => div().flex_1().text_center().text_size(type.tiny).text_color(colors.faint).child(day).id(`story-day-${index}`))))
    .children(
      [0, 1, 2].map((week) =>
        h_flex()
          .w_full()
          .gap(4)
          .children(
            DAYS.map((_day, index) => {
              const date = week * 7 + index + 1;
              const away = trip.has(date);
              return div()
                .flex_1()
                .h(30)
                .px(6)
                .pt(4)
                .rounded(radius.small)
                .bg(away ? colors.accentSoft : colors.wash)
                .text_size(type.tiny)
                .text_color(away ? colors.accent : colors.muted)
                .child(String(date));
            }),
          ),
      ),
    )
    .child(h_flex().pt(4).gap(6).child(chip({ label: "Lisbon", color: colors.accent, value: "9 to 13" }, cx)).child(chip({ label: "Flight", glyph: "plane", value: "Fri 7:40" }, cx)));
  return scenePage("story-trip", "Trip to Lisbon", cx, { family: sans, size: type.title }).child(
    h_flex()
      .w_full()
      .items_start()
      .gap(space.md)
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .gap(space.sm)
          .child(div().text_size(type.small).text_color(colors.faint).child("Somewhere else"))
          .child(
            div()
              .id("story-ticket-box")
              .w_full()
              .opacity(old ? 0.42 : 1)
              .transition("opacity", { duration: 900, easing: "ease-out" })
              .child(
            card(cx, "story-ticket")
              .child(
                div()
                  .text_size(type.body)
                  .font_medium()
                  .text_color(colors.fg)
                  .when(old, (el) => el.line_through())
                  .child("Feature request: show trips on a calendar"),
              )
              .child(
                h_flex()
                  .gap(space.md)
                  .text_size(type.small)
                  .text_color(colors.muted)
                  .child(h_flex().items_center().gap(4).child(icon("thumbs-up", 12)).child("312 votes"))
                  .child("Opened 14 months ago"),
              )
              .child(h_flex().child(chip({ label: "Under consideration" }, cx))),
              ),
          ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .gap(space.sm)
          .child(div().text_size(type.small).text_color(colors.faint).child("In Spaces"))
          .when(asked, (el) =>
            el.child(
              h_flex()
                .w_full()
                .justify_end()
                .child(
                  div()
                    .px(14)
                    .py(8)
                    .rounded(radius.bubble)
                    .bg(colors.raised)
                    .text_size(type.ui)
                    .text_color(colors.fg)
                    .map(enter("story-trip-ask", cx))
                    .child("Show my trip on a calendar"),
                ),
            ),
          )
          .when(done, (el) =>
            el
              .child(card(cx, "story-trip-calendar").child(heading("May", cx)).child(calendar))
              .child(
                h_flex()
                  .items_center()
                  .gap(6)
                  .text_size(type.small)
                  .text_color(colors.muted)
                  .map(enter("story-trip-done", cx, { order: 2 }))
                  .child(icon("circle-check", 14).text_color(colors.ok))
                  .child("Added in 38 seconds"),
              ),
          ),
      ),
  );
}

/** @type {Scene[]} */
export const STORY = [
  {
    id: "empty",
    kick: "Welcome to Spaces",
    line: "This is your app. It starts empty.",
    words: "No menus full of features you will never use. Only a place to ask for what you need.",
    length: TYPING.start + WISH.length * TYPING.each + 400,
    side: () => [],
    notch: () => ({ words: "Ask anything" }),
    ask: () => null,
    warm: () => false,
    draw: empty,
  },
  {
    id: "space",
    kick: "What a space is",
    line: "Ask for something, and it becomes a space.",
    words: "A space is one thing you come back to: a tracker, a list, a dashboard, a project. It is built while you watch, and it stays in your sidebar.",
    length: 4600,
    side: (t) => [
      ...(t >= 800 ? [{ ...RUNS, selected: true }] : []),
      ...(t >= 3300 ? [GROCERIES] : []),
      ...(t >= 3900 ? [TRIP] : []),
    ],
    notch: (t) => (t < 2000 ? { words: "Working", working: true } : { words: "Made Runs" }),
    ask: () => null,
    warm: () => false,
    draw: (t, cx) => runs(cx, { filled: t >= 2000 }),
  },
  {
    id: "alive",
    kick: "Spaces are alive",
    line: "Spaces keep themselves up to date, and you use them.",
    words: "A space can fetch its own data on a schedule, from a service, a feed or a file. And it is a real tool: tick things off, open a row, press a button.",
    length: 6200,
    side: () => [{ ...RUNS, selected: true }, GROCERIES, TRIP],
    notch: () => ({ words: "Ask anything" }),
    ask: () => null,
    warm: () => false,
    draw: (t, cx) =>
      t >= 5400
        ? morningPage(cx)
        : runs(cx, {
            filled: true,
            morning: t >= 2400,
            state: t < 1400 ? "old" : t < 2400 ? "busy" : "now",
            gels: t >= 3700,
            point: t >= 3100 && t < 4400 ? "gels" : t >= 4400 ? "morning" : null,
            pressed: t >= 5000,
          }),
  },
  {
    id: "change",
    kick: "Not only your spaces",
    line: "Then change anything. The whole app.",
    words: "The colours, the font, home, the chat, a new figure in a space. Every part of Spaces can be rewritten, by asking.",
    length: 7400,
    side: (t) => [{ ...RUNS, selected: true, marked: t >= 6000 }, GROCERIES, TRIP],
    notch: (t) =>
      t < 2000
        ? { words: "Ask anything" }
        : t < 2600
          ? { words: "Working", working: true }
          : t < 5400
            ? { words: "Changed the look" }
            : t < 6000
              ? { words: "Working", working: true }
              : { words: "Added a streak" },
    ask: (t) => (t >= 700 && t < 2000 ? "Warmer colours, rounder, set in Georgia" : t >= 4200 && t < 5400 ? "Add my streak to Runs" : null),
    warm: (t) => t >= 2600,
    draw: (t, cx) => runs(cx, { filled: true, morning: true, state: "now", gels: true, streak: t >= 6000 }),
  },
  {
    id: "yours",
    kick: "From now on",
    line: "It is your software now.",
    words: "No voting on a feature request and waiting for someone's roadmap. Ask, and it is there in a minute. Only you have to like it.",
    length: 4800,
    side: () => [RUNS, GROCERIES, { ...TRIP, selected: true }],
    notch: (t) => (t >= 1300 && t < 2900 ? { words: "Working", working: true } : t >= 2900 ? { words: "Added a calendar" } : { words: "Ask anything" }),
    ask: () => null,
    warm: () => true,
    draw: yours,
  },
];
