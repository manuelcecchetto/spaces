// The introduction's third example: a software engineer's release, as a dark IDE would show it. Midnight panels, an
// indigo accent, code in Menlo: the pipeline of a release going out, the pull requests waiting on review with the
// team's faces, the change that fixed the latency, and who is on call. The faces and the charts are in
// `assets/onboarding/engineer/`. All of it is made up, the team too.

import { h_flex, v_flex } from "gpui-base";
import { div, image } from "gpui-kit";
import { card, chip, heading, stat } from "../parts.js";
import { space, tone, type } from "../theme.js";
import { column, columns, icon } from "../ui.js";
import { art, dice, drawing, scenePage } from "./frame.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */

const colors = {
  window: "#0a0c12f7",
  pane: "#0c0f16",
  panel: "#12161f",
  raised: "#8b9cff1f",
  hover: "#ffffff0d",
  wash: "#ffffff0a",
  sunken: "#00000059",
  glass: "#8b9cff1a",
  menu: "#141925",
  line: "#ffffff12",
  lineStrong: "#ffffff29",
  fg: "#e6e9f2",
  muted: "#9aa3b5",
  faint: "#5f6880",
  accent: "#8b9cff",
  accentSoft: "#8b9cff29",
  onAccent: "#0a0c12",
  ok: "#3ddc97",
  okSoft: "#3ddc971f",
  bad: "#ff6b81",
  badSoft: "#ff6b811f",
  warn: "#ffb454",
  series: ["#8b9cff", "#4fd1c5", "#ffb454", "#ff6b81", "#c792ea", "#3ddc97"],
};
// A hairline of light around each panel, as an editor draws its panes, and a deep shadow under what floats.
const shadows = {
  sheet: [{ spread: 1, color: "#ffffff14" }],
  card: [{ spread: 1, color: "#ffffff0f" }, { y: 8, blur: 24, color: "#00000059" }],
  glass: [{ spread: 1, color: "#8b9cff40" }],
  menu: [
    { spread: 1, color: "#ffffff1f" },
    { y: 18, blur: 50, color: "#000000d9" },
  ],
  action: [{ blur: 18, color: "#8b9cff59" }],
  focus: [{ spread: 1, color: "#8b9cff99" }],
};

/** @type {import("../theme.js").Look} */
const look = {
  dark: colors,
  light: colors,
  shadows: { dark: shadows, light: shadows },
  radius: { small: 5, control: 7, box: 10, card: 12, field: 10, bubble: 12 },
  sans: ".SystemUIFont",
  mono: "Menlo",
};

const MONO = "Menlo";

/** The team, by the picture of each. */
const TEAM = {
  mara: { name: "Mara Lind", face: "mara.png" },
  theo: { name: "Theo Brandt", face: "theo.png" },
  ines: { name: "Ines Okafor", face: "ines.png" },
  jon: { name: "Jon Vale", face: "jon.png" },
};

/** @param {keyof typeof TEAM} who @param {number} size */
const face = (who, size) => image(art("engineer", TEAM[who].face)).size(size).flex_none().rounded_full();

/** The release going out: each stage, done, running or waiting, and how long it took. */
const STAGES = [
  [{ name: "Build", took: "1m 12s", state: "done" }],
  [
    { name: "Unit tests", took: "2m 40s", state: "done" },
    { name: "End to end", took: "6m 03s", state: "done" },
    { name: "Lint & types", took: "48s", state: "done" },
  ],
  [{ name: "Staging", took: "1m 55s", state: "done" }],
  [{ name: "Production", took: "38%", state: "running" }],
];
/** What joins one stage to the next, by the stage it comes after. */
const LINKS = ["fan-out.svg", "fan-in.svg", "link-wait.svg"];

/** One step of the pipeline. @param {typeof STAGES[number][number]} step @param {Context} cx */
function step(step, cx) {
  const shades = tone(cx);
  const running = step.state === "running";
  return h_flex()
    .w_full()
    .h(40)
    .px(10)
    .gap(8)
    .items_center()
    .rounded(8)
    .bg(running ? "#8b9cff1a" : shades.wash)
    .shadow([{ spread: 1, color: running ? "#8b9cff66" : shades.line }])
    .child(icon(running ? "loader-circle" : "circle-check", 15).text_color(running ? shades.accent : shades.ok))
    // The name, and how long it took under it, so a narrow window keeps both.
    .child(
      v_flex()
        .flex_1()
        .min_w_0()
        .child(div().truncate().text_size(type.ui).line_height(1.2).text_color(shades.fg).child(step.name))
        .child(div().font_family(MONO).text_size(10).line_height(1.3).text_color(running ? shades.accent : shades.faint).child(step.took)),
    );
}

/** The pipeline: the stages in columns of the same height, and the lines between them drawn to meet each step. @param {Context} cx */
function pipeline(cx) {
  /** @type {Element[]} */
  const parts = [];
  STAGES.forEach((stage, index) => {
    parts.push(v_flex().flex_1().min_w(120).h(150).justify_center().gap(10).children(stage.map((one) => step(one, cx))));
    if (index < LINKS.length) parts.push(image(art("engineer", LINKS[index])).w(56).h(150).flex_none());
  });
  return h_flex().w_full().items_center().children(parts);
}

/** The pull requests waiting, with who opened them, what they change and where review stands. */
const PULLS = [
  { who: "mara", title: "Back off with jitter on sync retries", number: 482, branch: "mara/retry-jitter", added: 48, removed: 12, review: "Approved", tone: "ok", checks: "ok" },
  { who: "theo", title: "Stream large exports instead of buffering", number: 479, branch: "theo/stream-export", added: 312, removed: 140, review: "Changes", tone: "warn", checks: "ok" },
  { who: "ines", title: "Dark mode for the billing page", number: 477, branch: "ines/billing-dark", added: 96, removed: 31, review: "Your review", tone: "accent", checks: "running" },
  { who: "jon", title: "Bump the runtime to 24.3", number: 475, branch: "jon/runtime-24", added: 4, removed: 4, review: "Draft", tone: "muted", checks: "bad" },
];

/** @param {typeof PULLS[number]} pull @param {Context} cx */
function pullRow(pull, cx) {
  const shades = tone(cx);
  const color = /** @type {Record<string, string>} */ ({ ok: shades.ok, warn: shades.warn, accent: shades.accent, muted: shades.muted })[pull.tone];
  const checks = /** @type {Record<string, string>} */ ({ ok: shades.ok, running: shades.warn, bad: shades.bad })[pull.checks];
  return h_flex()
    .w_full()
    .h(58)
    .gap(space.md)
    .items_center()
    .border_b_1()
    .border_color(shades.line)
    .child(face(/** @type {keyof typeof TEAM} */ (pull.who), 30))
    .child(
      v_flex()
        .flex_1()
        .min_w_0()
        .gap(3)
        .child(div().truncate().text_size(type.body).text_color(shades.fg).child(pull.title))
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .font_family(MONO)
            .text_size(type.tiny)
            .text_color(shades.faint)
            .child(div().size(7).rounded_full().bg(checks))
            .child(`#${pull.number}`)
            .child(div().truncate().child(pull.branch)),
        ),
    )
    .child(
      h_flex()
        .flex_none()
        .gap(6)
        .font_family(MONO)
        .text_size(type.small)
        .child(div().text_color(shades.ok).child(`+${pull.added}`))
        .child(div().text_color(shades.bad).child(`−${pull.removed}`)),
    )
    .child(
      h_flex()
        .flex_none()
        .w(104)
        .justify_end()
        .child(
          div()
            .px(8)
            .py(3)
            .rounded_full()
            .text_size(type.tiny)
            .font_medium()
            .text_color(color)
            .bg(pull.tone === "muted" ? shades.wash : `${color}24`)
            .child(pull.review),
        ),
    );
}

/** Colours of code, as a dark theme gives them. */
const CODE = { kw: "#c792ea", fn: "#82aaff", ty: "#ffcb6b", num: "#f78c6c", com: "#6a7593", str: "#c3e88d", tx: "#c9d1e3", pn: "#89ddff" };
/** The change, a line each: its number, whether it was taken out or put in, and its words in their colours. */
const DIFF = /** @type {{ n: number, mark: " " | "-" | "+", parts: [keyof typeof CODE, string][] }[]} */ ([
  { n: 44, mark: " ", parts: [["kw", "for "], ["pn", "("], ["kw", "let "], ["tx", "attempt = "], ["num", "0"], ["pn", "; ; "], ["tx", "attempt++"], ["pn", ") {"]] },
  { n: 45, mark: " ", parts: [["kw", "  try "], ["pn", "{ "], ["kw", "return await "], ["fn", "run"], ["pn", "(); }"]] },
  { n: 46, mark: " ", parts: [["kw", "  catch "], ["pn", "("], ["tx", "error"], ["pn", ") {"]] },
  { n: 47, mark: " ", parts: [["kw", "    if "], ["pn", "("], ["tx", "attempt + "], ["num", "1"], ["tx", " >= tries"], ["pn", ") "], ["kw", "throw "], ["tx", "error"], ["pn", ";"]] },
  { n: 48, mark: "-", parts: [["kw", "    await "], ["fn", "sleep"], ["pn", "("], ["num", "1000"], ["pn", ");"]] },
  { n: 48, mark: "+", parts: [["com", "    // Jittered backoff: replicas spread out."]] },
  { n: 49, mark: "+", parts: [["kw", "    await "], ["fn", "sleep"], ["pn", "("], ["fn", "backoff"], ["pn", "("], ["tx", "attempt"], ["pn", ") + "], ["fn", "jitter"], ["pn", "("], ["num", "120"], ["pn", "));"]] },
  { n: 50, mark: " ", parts: [["pn", "  }"]] },
  { n: 51, mark: " ", parts: [["pn", "}"]] },
]);

/** The diff of the change, as an editor shows it. @param {Context} cx */
function diff(cx) {
  const shades = tone(cx);
  return v_flex()
    .w_full()
    .rounded(8)
    .overflow_hidden()
    .bg("#0b0e15")
    .shadow([{ spread: 1, color: shades.line }])
    .child(
      h_flex()
        .w_full()
        .h(34)
        .px(12)
        .gap(8)
        .items_center()
        .border_b_1()
        .border_color(shades.line)
        .font_family(MONO)
        .text_size(type.tiny)
        .text_color(shades.muted)
        .child(icon("file-code", 13).text_color(shades.accent))
        .child(div().flex_1().child("src/sync/retry.ts"))
        .child(div().text_color(shades.ok).child("+2"))
        .child(div().text_color(shades.bad).child("−1")),
    )
    .child(
      v_flex()
        .w_full()
        .py(6)
        .font_family(MONO)
        .text_size(12)
        .children(
          DIFF.map((line) =>
            h_flex()
              .w_full()
              .h(21)
              .items_center()
              .when(line.mark === "+", (el) => el.bg("#3ddc9717"))
              .when(line.mark === "-", (el) => el.bg("#ff6b8117"))
              .child(h_flex().w(36).flex_none().pr(10).justify_end().text_color(shades.faint).child(String(line.n)))
              .child(div().w(16).flex_none().text_color(line.mark === "+" ? shades.ok : line.mark === "-" ? shades.bad : shades.faint).child(line.mark))
              // Spaces that do not collapse, so the indentation stays.
              .child(h_flex().flex_1().min_w_0().overflow_hidden().children(line.parts.map(([kind, text]) => div().flex_none().text_color(CODE[kind]).child(text.replaceAll(" ", "\u00a0"))))),
          ),
        ),
    );
}

/** Thirty days of uptime as a bar a day: one slow day, one short outage. @param {Context} cx */
function uptime(cx) {
  const shades = tone(cx);
  const roll = dice(17);
  return h_flex()
    .w_full()
    .h(30)
    .gap(3)
    .children(
      Array.from({ length: 30 }, (_, day) => {
        const color = day === 11 ? shades.bad : day === 22 ? shades.warn : shades.ok;
        return div()
          .flex_1()
          .h_full()
          .rounded(2)
          .bg(color)
          .opacity(color === shades.ok ? 0.55 + roll() * 0.35 : 1);
      }),
    );
}

/** @param {Context} cx */
function draw(cx) {
  const shades = tone(cx);
  return scenePage("engineer", "Ship", cx, {
    family: ".SystemUIFont",
    size: 30,
    trailing: [
      h_flex()
        .h(30)
        .px(12)
        .gap(8)
        .items_center()
        .rounded(7)
        .bg(shades.wash)
        .shadow([{ spread: 1, color: shades.line }])
        .text_size(type.small)
        .text_color(shades.muted)
        .child(icon("git-branch", 14).text_color(shades.accent))
        .child(div().font_family(MONO).text_color(shades.fg).child("main"))
        .child(div().w(1).h(14).bg(shades.line))
        .child(div().size(7).rounded_full().bg(shades.ok))
        .child("All checks passed"),
      face("ines", 28),
    ],
  })
    .child(
      card(cx, "engineer-release")
        .gap(space.md)
        .child(
          h_flex()
            .w_full()
            .items_center()
            .gap(space.md)
            .child(v_flex().flex_1().min_w_0().child(heading("Release 4.12", cx, { sub: "Deploying to production · started 9 min ago by Mara" })))
            .child(
              h_flex().children(
                ["mara", "theo", "ines"].map((who, index) =>
                  div()
                    .rounded_full()
                    .when(index > 0, (el) => el.ml(-7))
                    .shadow([{ spread: 2, color: shades.panel }])
                    .child(face(/** @type {keyof typeof TEAM} */ (who), 26)),
                ),
              ),
            )
            .child(chip({ label: "12 changes", color: shades.accent }, cx)),
        )
        .child(pipeline(cx)),
    )
    .child(
      columns([
        column({ grow: 3, min: 460 })
          .child(
            card(cx, "engineer-pulls")
              .child(heading("Pull requests", cx, { sub: "4 open · 1 waiting on you" }))
              .child(v_flex().w_full().children(PULLS.map((pull) => pullRow(pull, cx)))),
          )
          .child(
            card(cx, "engineer-latency")
              .gap(space.md)
              .child(
                h_flex()
                  .w_full()
                  .items_end()
                  .gap(space.md)
                  .child(div().flex_1().min_w_0().child(stat({ id: "engineer-p95", value: 118, unit: "ms", label: "p95 latency · api", size: type.hero }, cx)))
                  .child(chip({ label: "−41% since 4.11", color: shades.ok }, cx)),
              )
              .child(drawing(art("engineer", "latency.svg"), 960 / 220))
              .child(
                h_flex()
                  .w_full()
                  .gap(space.lg)
                  .text_size(type.tiny)
                  .text_color(shades.faint)
                  .child(h_flex().gap(6).items_center().child(div().w(14).h(2).bg(shades.warn)).child("Budget 250 ms"))
                  .child(h_flex().gap(6).items_center().child(div().size(7).rounded(1).bg(shades.accent)).child("Deploy"))
                  .child(div().flex_1())
                  .child("Two weeks"),
              ),
          ),
        column({ grow: 2, min: 340 })
          .child(
            card(cx, "engineer-diff")
              .child(heading("#482 · Back off with jitter", cx, { sub: "Approved by Theo and Ines" }))
              .child(diff(cx)),
          )
          .child(
            card(cx, "engineer-uptime")
              .gap(space.md)
              .child(
                h_flex()
                  .w_full()
                  .items_end()
                  .child(div().flex_1().child(stat({ value: "99.98", unit: "%", label: "Uptime · 30 days" }, cx)))
                  .child(div().text_size(type.small).text_color(shades.faint).child("1 incident")),
              )
              .child(uptime(cx)),
          )
          .child(
            card(cx, "engineer-oncall").child(
              h_flex()
                .w_full()
                .gap(space.md)
                .items_center()
                .child(face("ines", 44))
                .child(
                  v_flex()
                    .flex_1()
                    .min_w_0()
                    .gap(2)
                    .child(div().text_size(type.body).text_color(shades.fg).child("Ines Okafor is on call"))
                    .child(div().text_size(type.small).text_color(shades.faint).child("Until Friday 09:00 · then Jon")),
                )
                .child(face("jon", 28)),
            ),
          ),
      ]),
    );
}

/** @type {import("./frame.js").Scene} */
export default {
  id: "engineer",
  persona: "a software engineer",
  name: "Ship",
  glyph: "git-pull-request",
  look,
  chats: [
    { title: "Why did p95 jump on Tuesday?", when: "35m" },
    { title: "Draft the 4.12 release notes", when: "1d" },
  ],
  draw,
};
