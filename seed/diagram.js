// A diagram from Mermaid text, drawn natively: a state machine, a flowchart, a sequence of calls.
//
//   import { diagram } from "../../diagram.js";
//   card(cx, "machine").child(heading("Checkout", cx)).child(diagram(`stateDiagram-v2
//     direction LR
//     [*] --> Cart
//     Cart --> Paying : pay
//     Paying --> Paid
//     Paying --> Failed : card declined
//     class Paid ok
//     class Failed bad`, cx))
//
// Pele (`lib/pele.js`) reads the text and lays it out; this file draws that layout with the app's own elements:
// boxes and words as elements, lines as painted paths. So a diagram wears the space's font and colours, is as
// wide as its place, and shows on a phone and in a window of another computer like anything else. There is no
// picture and no web page.
//
// A state or node says what it is with a class of Mermaid's (`class Paid ok`, or `Paid:::ok` in a flowchart):
// `ok` (works, new, done), `bad` (broken, failed), `warn` (blocked, waiting), `now` (where the work is). No
// `classDef` is needed. Colours written into the text (`classDef x fill:#…`) are drawn as written.
//
// Text Pele cannot read is shown as it was written, so a mistake is visible and can be corrected.

import { div, PathBuilder } from "gpui-kit";
import { mono, radius, space, tone, type } from "./theme.js";
import { margin, sheetWidth } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */

// Pele is 730 KB of script, more than the rest of the app together, and most windows never draw a diagram: it is
// loaded when the first one is laid out, not at the start. Until it is in (about 50 ms) a diagram shows its text.
/** @type {((source: string, options: object) => { svg: string, width: number, height: number }) | null} */
let render = null;
/** @type {Promise<void> | null} */
let loading = null;

/**
 * Loads Pele once. A view that drew a diagram's text meanwhile passes `again`, called when it can draw the diagram.
 * @param {() => void} [again]
 */
export function loadPele(again) {
  loading ??= import("./lib/pele.js").then((pele) => void (render = pele.render));
  if (again !== undefined && render === null) void loading.then(again);
  return loading;
}
/** @typedef {{ t: "rect" | "circle" | "path" | "text", [key: string]: any }} Shape */

/** Pele's own names for its colours, as the names of the app's. */
const NAMES = { "--_bg": "bg", "--_fg": "fg", "--_m": "muted", "--_l": "line", "--_s": "surface", "--_a": "alt", "--_b": "border", "--_c": "accent" };
/** The classes a node can wear. */
const MARKS = ["ok", "bad", "warn", "now"];
const SIZE = 14;

/** A colour of the layout: one of the app's by name, a colour as written, or none. @param {string | undefined} value */
const colour = (value) => {
  if (value === undefined || value === "none" || value === "transparent") return null;
  const named = /var\((--_\w+)/.exec(value);
  return named ? (NAMES[named[1]] ?? "fg") : value.startsWith("#") ? value : "fg";
};

/** @param {string} tag */
const attrs = (tag) => {
  /** @type {Record<string, string>} */
  const found = {};
  for (const [, key, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) found[key] = value;
  // What a class of the text sets (`classDef`) comes as a style, and wins.
  for (const [, key, value] of (found.style ?? "").matchAll(/([\w-]+):([^;]+)/g)) if (!value.includes("var(--_r")) found[key] = value.trim();
  return found;
};

/** A path's commands, each with its numbers. @param {string} d */
const commands = (d) =>
  [...d.matchAll(/([MLCHVZQ])([^MLCHVZQ]*)/gi)].map(([, command, rest]) => [command, ...(rest.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number)]);

const unescape = (/** @type {string} */ text) => text.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * Pele's layout of a Mermaid text as plain shapes with their places, colours by name. Kept by text and width: a view
 * draws many times, the layout is worked out once.
 * @param {string} source @param {number} room The width it may take.
 * @returns {{ width: number, height: number, shapes: Shape[] } | null} Nothing when the text cannot be read.
 */
export function layout(source, room) {
  const key = `${Math.round(room / 40)}\n${source}`;
  const kept = LAYOUTS.get(key);
  if (kept !== undefined) return kept;
  // Not loaded yet: nothing is kept, so the next draw lays it out.
  if (render === null) return void loadPele() ?? null;
  /** @type {{ width: number, height: number, shapes: Shape[] } | null} */
  let made = null;
  try {
    const { svg, width, height } = render(source, { fontSize: SIZE, maxWidth: Math.max(240, room) });
    /** @type {Shape[]} */
    const shapes = [];
    const stack = [{ x: 0, y: 0, fill: /** @type {string | null} */ ("fg"), stroke: /** @type {string | null} */ (null), size: SIZE, mark: /** @type {string | null} */ (null), dash: false, thick: 1, bold: false, code: false }];
    /** @type {Shape | null} */
    let words = null;
    for (const [, close, name, body, text] of svg.matchAll(/<(\/?)([\w:]+)([^>]*?)\/?>([^<]*)/g)) {
      const top = stack[stack.length - 1];
      if (close) {
        if (name === "g" || name === "svg") stack.pop();
        if (name === "text") words = null;
        continue;
      }
      const a = attrs(body);
      const own = {
        ...top,
        fill: "fill" in a ? colour(a.fill) : top.fill,
        stroke: "stroke" in a ? colour(a.stroke) : top.stroke,
        size: a["font-size"] ? parseFloat(a["font-size"]) : top.size,
        dash: "stroke-dasharray" in a ? a["stroke-dasharray"] !== "none" : top.dash,
        thick: a["stroke-width"] ? parseFloat(a["stroke-width"]) : top.thick,
        bold: "font-weight" in a ? true : top.bold,
        code: (a["font-family"] ?? "").includes("--_fm") || top.code,
      };
      if (name === "g" || name === "svg") {
        const move = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(a.transform ?? "");
        const mark = (a.class ?? "").split(/\s+/).find((one) => MARKS.includes(one)) ?? top.mark;
        stack.push({ ...own, x: top.x + Number(move?.[1] ?? 0), y: top.y + Number(move?.[2] ?? 0), mark });
        continue;
      }
      const n = (/** @type {string} */ at) => parseFloat(a[at] ?? "0") || 0;
      const look = { fill: own.fill, stroke: own.stroke, mark: top.mark, dash: own.dash, thick: own.thick, soft: a["fill-opacity"] !== undefined || a.opacity !== undefined };
      if (name === "rect") shapes.push({ t: "rect", x: top.x + n("x"), y: top.y + n("y"), w: n("width"), h: n("height"), r: a.rx ? n("rx") : 6, ...look });
      else if (name === "circle") shapes.push({ t: "circle", x: top.x + n("cx"), y: top.y + n("cy"), r: n("r"), ...look });
      else if (name === "ellipse") shapes.push({ t: "rect", x: top.x + n("cx") - n("rx"), y: top.y + n("cy") - n("ry"), w: 2 * n("rx"), h: 2 * n("ry"), r: Math.min(n("rx"), n("ry")), ...look });
      else if (name === "path") shapes.push({ t: "path", d: commands(a.d ?? ""), dx: top.x, dy: top.y, ...look });
      else if (name === "line") shapes.push({ t: "path", d: [["M", n("x1"), n("y1")], ["L", n("x2"), n("y2")]], dx: top.x, dy: top.y, ...look });
      else if (name === "polygon" || name === "polyline") {
        const points = (a.points ?? "").match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
        shapes.push({ t: "path", d: [["M", points[0], points[1]], ["L", ...points.slice(2)], ...(name === "polygon" ? [["Z"]] : [])], dx: top.x, dy: top.y, ...look });
      } else if (name === "text" || name === "tspan") {
        const from = name === "tspan" && words !== null ? words : null;
        const word = {
          t: "text",
          x: "x" in a ? top.x + n("x") : (from?.x ?? top.x),
          y: "y" in a ? top.y + n("y") : (from?.y ?? top.y),
          anchor: a["text-anchor"] ?? from?.anchor ?? "start",
          size: a["font-size"] ? parseFloat(a["font-size"]) : (from?.size ?? own.size),
          ink: "fill" in a ? own.fill : (from?.ink ?? own.fill),
          mark: top.mark,
          bold: own.bold || from?.bold === true,
          code: own.code || from?.code === true,
          text: unescape(text),
        };
        if (name === "text") words = word;
        if (word.text.trim() !== "") shapes.push(word);
      }
    }
    if (width > 0 && height > 0 && shapes.length > 0) made = { width, height, shapes };
  } catch {
    made = null;
  }
  if (LAYOUTS.size >= 60) LAYOUTS.delete(LAYOUTS.keys().next().value);
  LAYOUTS.set(key, made);
  return made;
}

/** @type {Map<string, { width: number, height: number, shapes: Shape[] } | null>} */
const LAYOUTS = new Map();

/**
 * The diagram of a Mermaid text, with the colours handed in: for what is drawn where there is no `cx` (an answer in
 * the transcript). A space uses `diagram`.
 * @param {string} source @param {Record<string, any>} colors `tone(cx)`. @param {number} room The width it may take.
 */
export function drawDiagram(source, colors, room) {
  const spec = layout(source.trim(), room);
  if (spec === null)
    return div().w_full().p(space.md).rounded(radius.control).bg(colors.sunken).font_family(mono).text_size(type.small).line_height(1.5).text_color(colors.muted).whitespace_normal().child(source.trim());
  const ink = { bg: colors.panel, fg: colors.fg, muted: colors.muted, line: colors.muted, surface: colors.raised, alt: colors.wash, border: colors.lineStrong, accent: colors.accent };
  const marks = { ok: [colors.ok, colors.okSoft], bad: [colors.bad, colors.badSoft], warn: [colors.warn, colors.wash], now: [colors.accent, colors.accentSoft] };
  const paint = (/** @type {string | null} */ name) => (name === null ? null : (ink[name] ?? name));
  const k = Math.min(1, room / spec.width);
  const W = Math.ceil(spec.width * k);
  const H = Math.ceil(spec.height * k);
  const drawn = (/** @type {Shape} */ shape) => {
    const mark = shape.mark !== null && shape.stroke !== null && shape.fill !== null ? marks[shape.mark] : undefined;
    if (shape.t === "rect" || shape.t === "circle") {
      const box =
        shape.t === "rect"
          ? div().absolute().left(shape.x * k).top(shape.y * k).w(shape.w * k).h(shape.h * k).rounded(shape.r * k)
          : div().absolute().left((shape.x - shape.r) * k).top((shape.y - shape.r) * k).size(2 * shape.r * k).rounded_full();
      const fill = mark ? mark[1] : paint(shape.fill);
      const edge = mark ? mark[0] : paint(shape.stroke);
      return box
        .when(fill !== null, (el) => el.bg(shape.soft ? colors.wash : fill))
        .when(edge !== null, (el) => el.border(1).border_color(edge).when(shape.dash, (el) => el.border_dashed()));
    }
    if (shape.t === "text") {
      const size = Math.max(10, shape.size * k);
      const wide = 480;
      const left = shape.anchor === "middle" ? shape.x * k - wide / 2 : shape.anchor === "end" ? shape.x * k - wide : shape.x * k;
      return div()
        .absolute()
        .left(left)
        .top(shape.y * k - size * 1.03)
        .w(wide)
        .h(size * 1.4)
        .line_height(1.4)
        .whitespace_nowrap()
        .text_size(size)
        .text_color(shape.mark !== null && shape.ink === "fg" ? colors.fg : (paint(shape.ink) ?? colors.fg))
        .when(shape.bold, (el) => el.font_medium())
        .when(shape.code, (el) => el.font_family(mono))
        .when(shape.anchor === "middle", (el) => el.text_center())
        .when(shape.anchor === "end", (el) => el.text_right())
        .child(shape.text);
    }
    const filled = shape.fill !== null;
    const path = filled ? PathBuilder.fill() : PathBuilder.stroke(Math.max(1, shape.thick * 1.2 * k));
    if (!filled && shape.dash) path.dash_array([4, 4]);
    const X = (/** @type {number} */ x) => (x + shape.dx) * k;
    const Y = (/** @type {number} */ y) => (y + shape.dy) * k;
    let at = [0, 0];
    for (const [command, ...n] of shape.d) {
      if (command === "M") path.move_to(X(n[0]), Y(n[1])), (at = [n[0], n[1]]);
      else if (command === "L") for (let i = 0; i + 1 < n.length; i += 2) path.line_to(X(n[i]), Y(n[i + 1])), (at = [n[i], n[i + 1]]);
      else if (command === "H") path.line_to(X(n[0]), Y(at[1])), (at = [n[0], at[1]]);
      else if (command === "V") path.line_to(X(at[0]), Y(n[0])), (at = [at[0], n[0]]);
      else if (command === "C") for (let i = 0; i + 5 < n.length; i += 6) path.cubic_bezier_to(X(n[i + 4]), Y(n[i + 5]), X(n[i]), Y(n[i + 1]), X(n[i + 2]), Y(n[i + 3])), (at = [n[i + 4], n[i + 5]]);
      else if (command === "Q") for (let i = 0; i + 3 < n.length; i += 4) path.curve_to(X(n[i + 2]), Y(n[i + 3]), X(n[i]), Y(n[i + 1])), (at = [n[i + 2], n[i + 3]]);
      else if (command === "Z") path.close();
      else return div();
    }
    const edge = mark ? mark[0] : paint(filled ? shape.fill : shape.stroke);
    return window.paint_path(path.build(), edge ?? colors.muted).absolute().top_0().left_0().w(W).h(H);
  };
  // What groups others first, then the lines, then the boxes over the lines' ends, then the words.
  const order = { path: 1, rect: 2, circle: 2, text: 3 };
  const sorted = spec.shapes.map((shape, at) => ({ shape, at, rank: shape.soft ? 0 : shape.t === "path" && shape.fill !== null && shape.stroke !== null ? 2 : order[shape.t] }));
  sorted.sort((a, b) => a.rank - b.rank || a.at - b.at);
  return div().w_full().flex().justify_center().overflow_hidden().child(div().relative().flex_none().w(W).h(H).children(sorted.map((one) => drawn(one.shape))));
}

/**
 * A diagram in a space, from Mermaid text (`stateDiagram-v2`, `flowchart`, `sequenceDiagram` and Mermaid's other
 * kinds). It is as wide as it needs and no wider than its place; say `width` when its place is narrower than a
 * whole card (a column beside another).
 * @param {string} source @param {Context} cx @param {{ width?: number }} [options]
 */
export const diagram = (source, cx, options) => {
  // Drawn again once Pele is in: until then this is the text.
  if (render === null) loadPele(() => cx.notify());
  return drawDiagram(source, tone(cx), options?.width ?? Math.min(1120, sheetWidth()) - 2 * margin() - 32);
};
