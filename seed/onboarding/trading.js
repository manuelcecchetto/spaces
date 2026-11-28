// The introduction's first example: a trader's portfolio, as a terminal. Black, one neon green, everything in Menlo,
// with the coins' own marks and a price that glows (`assets/onboarding/trading/`). All of it is made up.

import { h_flex, v_flex } from "gpui-base";
import { div, image } from "gpui-kit";
import { number } from "../lib/format.js";
import { tween } from "../motion.js";
import { card, chip, heading, segmented, stat } from "../parts.js";
import { space, tone, type } from "../theme.js";
import { column, columns } from "../ui.js";
import { art, drawing, scenePage } from "./frame.js";

/** @typedef {import("gpui-kit").Context} Context */

const colors = {
  window: "#050807f7",
  pane: "#090e0c",
  panel: "#0e1512",
  raised: "#3dff9a1f",
  hover: "#3dff9a14",
  wash: "#3dff9a12",
  sunken: "#00000066",
  glass: "#3dff9a1f",
  menu: "#0f1714",
  line: "#3dff9a24",
  lineStrong: "#3dff9a4d",
  fg: "#dcf7e7",
  muted: "#84a897",
  faint: "#547063",
  accent: "#3dff9a",
  accentSoft: "#3dff9a33",
  onAccent: "#03150b",
  ok: "#3dff9a",
  okSoft: "#3dff9a1f",
  bad: "#ff5c7a",
  badSoft: "#ff5c7a1f",
  warn: "#ffd166",
  series: ["#ffb84d", "#8f9bff", "#3dff9a", "#84a897", "#ff5c7a", "#5cd6ff"],
};
// A thin green line around what is lifted, and no shadow under it: nothing floats on a terminal.
const shadows = {
  sheet: [{ spread: 1, color: "#3dff9a2e" }],
  card: [{ spread: 1, color: "#3dff9a1f" }],
  glass: [{ spread: 1, color: "#3dff9a40" }],
  menu: [
    { spread: 1, color: "#3dff9a59" },
    { y: 18, blur: 50, color: "#000000d9" },
  ],
  action: [{ blur: 18, color: "#3dff9a59" }],
  focus: [{ spread: 1, color: "#3dff9a80" }],
};

/** @type {import("../theme.js").Look} */
const look = {
  dark: colors,
  light: colors,
  shadows: { dark: shadows, light: shadows },
  radius: { small: 3, control: 4, box: 6, card: 8, field: 8, bubble: 8 },
  sans: "Menlo",
  mono: "Menlo",
};

/** What is held: its name, its ticker, how much, what that is worth now, and how it moved today. */
const HOLDINGS = [
  { id: "btc", name: "Bitcoin", ticker: "BTC", amount: "0.842", worth: 81204, move: 1.8 },
  { id: "eth", name: "Ether", ticker: "ETH", amount: "9.50", worth: 31160, move: 4.2 },
  { id: "sol", name: "Solana", ticker: "SOL", amount: "61.0", worth: 11346, move: -2.1 },
  { id: "usdc", name: "USD Coin", ticker: "USDC", amount: "4,720", worth: 4720, move: 0 },
];

const ORDERS = [
  { id: "o1", side: "Buy", what: "0.05 BTC", at: "94,000.00", kind: "Limit", filled: 0.35 },
  { id: "o2", side: "Sell", what: "20 SOL", at: "205.00", kind: "Limit", filled: 0 },
  { id: "o3", side: "Buy", what: "1.5 ETH", at: "3,150.00", kind: "Stop", filled: 0 },
];

/** A small figure in the terminal's way: its label quiet above, its value bright. @param {string} label @param {string} value @param {Context} cx @param {string} [color] */
const figure = (label, value, cx, color) =>
  v_flex()
    .gap(3)
    .child(div().text_size(type.tiny).text_color(tone(cx).faint).child(label.toUpperCase()))
    .child(div().text_size(type.body).text_color(color ?? tone(cx).fg).child(value));

/**
 * The price over six weeks, glowing, with the volume under it. It is drawn in from the left as the scene opens: a
 * cover the colour of the card slides off it.
 * @param {Context} cx
 */
function chart(cx) {
  const shades = tone(cx);
  const shown = tween("trading-reveal", 100, cx, { duration: 1300 });
  return v_flex()
    .w_full()
    .gap(6)
    .child(
      div()
        .relative()
        .w_full()
        .child(drawing(art("trading", "price.svg"), 960 / 300))
        .child(div().absolute().top_0().bottom_0().right_0().w(`${Math.max(0, 100 - shown)}%`).bg(shades.panel))
        // Where the price is now, at the end of its line.
        .child(
          h_flex()
            .absolute()
            .right_0()
            .top(`${(36 / 300) * 100}%`)
            .h(22)
            .px(8)
            .items_center()
            .rounded(4)
            .bg(shades.accent)
            .text_size(type.small)
            .text_color(shades.onAccent)
            .opacity(shown > 96 ? 1 : 0)
            .child("96,412.80"),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .justify_between()
        .text_size(type.tiny)
        .text_color(shades.faint)
        .children(["OCT 06", "OCT 20", "NOV 03", "NOV 16"].map((day) => div().child(day))),
    );
}

/** A holding: its coin, its name and amount, how it went this week, and what it is worth. @param {typeof HOLDINGS[number]} one @param {Context} cx */
function holding(one, cx) {
  const shades = tone(cx);
  const color = one.move === 0 ? shades.muted : one.move > 0 ? shades.ok : shades.bad;
  return h_flex()
    .w_full()
    .h(56)
    .gap(space.md)
    .items_center()
    .border_b_1()
    .border_color(shades.line)
    .child(image(art("trading", `${one.id}.svg`)).size(32).flex_none())
    .child(
      v_flex()
        .w(96)
        .flex_none()
        .gap(2)
        .child(div().text_size(type.body).text_color(shades.fg).child(one.ticker))
        .child(div().text_size(type.small).text_color(shades.faint).child(`${one.amount} ${one.ticker}`)),
    )
    .child(div().flex_1().min_w(60).h(34).child(image(art("trading", `spark-${one.id}.svg`)).w_full().h(34)))
    .child(
      v_flex()
        .w(92)
        .flex_none()
        .items_end()
        .gap(2)
        .child(div().text_size(type.body).text_color(shades.fg).child(number(one.worth)))
        .child(div().text_size(type.small).text_color(color).child(`${one.move > 0 ? "▲ " : one.move < 0 ? "▼ " : ""}${Math.abs(one.move).toFixed(1)}%`)),
    );
}

/** An open order, with how much of it is filled. @param {typeof ORDERS[number]} order @param {Context} cx */
function order(order, cx) {
  const shades = tone(cx);
  const color = order.side === "Buy" ? shades.ok : shades.bad;
  return h_flex()
    .w_full()
    .h(44)
    .gap(space.md)
    .items_center()
    .border_b_1()
    .border_color(shades.line)
    .child(div().w(44).flex_none().text_size(type.small).text_color(color).child(order.side.toUpperCase()))
    .child(div().flex_1().min_w_0().text_size(type.body).text_color(shades.fg).child(order.what))
    .child(div().w(70).flex_none().text_size(type.small).text_color(shades.faint).child(order.kind))
    .child(div().w(96).flex_none().text_size(type.body).text_color(shades.muted).child(order.at))
    .child(
      div()
        .w(64)
        .h(4)
        .flex_none()
        .rounded_full()
        .bg(shades.line)
        .child(div().h_full().w(`${order.filled * 100}%`).rounded_full().bg(color)),
    );
}

/** @param {Context} cx */
function draw(cx) {
  const shades = tone(cx);
  const total = HOLDINGS.reduce((sum, one) => sum + one.worth, 0);
  return scenePage("trading", "Portfolio", cx, {
    family: "Menlo",
    size: 26,
    trailing: [
      h_flex()
        .h(28)
        .px(10)
        .gap(6)
        .items_center()
        .rounded(4)
        .border_1()
        .border_color(shades.line)
        .text_size(type.small)
        .text_color(shades.muted)
        .child(div().size(6).rounded_full().bg(shades.ok))
        .child("LIVE · 3 exchanges"),
      segmented(
        "trading-range",
        ["1D", "1W", "6W", "1Y"].map((label) => ({ id: label, label })),
        "6W",
        () => {},
        cx,
      ),
    ],
  }).child(
    columns([
      column({ grow: 3, min: 460 })
        .child(
          card(cx, "trading-total")
            .gap(space.md)
            .child(
              h_flex()
                .w_full()
                .items_end()
                .gap(space.lg)
                .child(div().flex_1().min_w_0().child(stat({ id: "trading-total", value: total, unit: "USD", label: "Total value", size: type.hero + 6 }, cx)))
                .child(figure("24h high", "97,180", cx))
                .child(figure("24h low", "93,402", cx))
                .child(figure("Today", "+3,028", cx, shades.ok)),
            )
            .child(chart(cx)),
        )
        .child(
          columns([
            column({ grow: 1, min: 220 }).child(
              card(cx, "trading-book")
                .child(heading("Order book · BTC", cx, { sub: "Spread 0.8" }))
                .child(drawing(art("trading", "depth.svg"), 440 / 150))
                .child(
                  h_flex()
                    .w_full()
                    .justify_between()
                    .child(figure("Bids", "412.6 BTC", cx, shades.ok))
                    .child(figure("Asks", "388.1 BTC", cx, shades.bad)),
                ),
            ),
            column({ grow: 1, min: 220 }).child(
              card(cx, "trading-mood")
                .child(heading("Market mood", cx, { sub: "Fear & greed" }))
                .child(
                  v_flex()
                    .w_full()
                    .items_center()
                    .child(div().w(220).child(drawing(art("trading", "gauge.svg"), 240 / 128)))
                    .child(div().pt(space.xs).text_size(type.hero).text_color(shades.fg).child("74"))
                    .child(div().text_size(type.small).text_color(shades.ok).child("GREED · was 61 yesterday")),
                ),
            ),
          ]),
        ),
      column({ grow: 2, min: 320 })
        .child(
          card(cx, "trading-holdings")
            .child(heading("Holdings", cx, { sub: `${HOLDINGS.length} assets · 7 days` }))
            .child(v_flex().w_full().children(HOLDINGS.map((one) => holding(one, cx)))),
        )
        .child(
          card(cx, "trading-orders")
            .child(heading("Open orders", cx, { sub: "3 waiting" }))
            .child(v_flex().w_full().children(ORDERS.map((one) => order(one, cx)))),
        )
        .child(
          card(cx, "trading-alerts")
            .child(heading("Alerts", cx))
            .child(
              h_flex()
                .w_full()
                .flex_wrap()
                .gap(6)
                .children(["BTC > 100,000", "ETH < 3,000", "SOL ±5% / 24h"].map((label) => chip({ label, color: shades.warn }, cx))),
            ),
        ),
    ]),
  );
}

/** @type {import("./frame.js").Scene} */
export default {
  id: "trading",
  persona: "a crypto bro",
  name: "Trading",
  glyph: "chart-candlestick",
  look,
  chats: [
    { title: "Rebalance to 60% Bitcoin", when: "2h" },
    { title: "What did fees cost me this year?", when: "1d" },
  ],
  draw,
};
