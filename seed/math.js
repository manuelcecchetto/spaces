// Maths from LaTeX, drawn natively: a formula on its own, or words with formulas among them.
//
//   import { math, mathText } from "../../math.js";
//   card(cx, "area").child(math("\\int_0^1 x^2\\,dx = \\tfrac13", cx, { display: true }))
//   card(cx, "note").child(mathText("The roots of $ax^2+bx+c$ are $$x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$$", cx))
//
// MathJax (`lib/mathjax.js`, Apache-2.0, bundled by scripts/mathjax/build.sh) turns TeX into SVG whose every glyph is
// a path; this file reads that SVG into shapes and draws them with `window.paint_path`, in the colour of the text
// around them. So a formula needs no font and no picture file, wears the theme in light and dark, and shows on a
// phone and in a window of another computer like anything else.
//
// In text, `$…$` and `\(…\)` are inline, `$$…$$` and `\[…\]` stand on a line of their own, and so does a paragraph
// that is only `\begin{align}…\end{align}` (or equation, gather, multline). A `$` that opens must have no space after
// it and one that closes no space before it nor a digit after it, so "$5 or $10" stays money. `\$` is a dollar.
// TeX that MathJax cannot read is shown as it was written. `\color{red}` and the like take the theme's colours.

import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { followLink } from "./lib/bus.js";
import { mono, radius, space, tone, type } from "./theme.js";
import { margin, sheetWidth } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ t: "fill" | "stroke", d: any[][], ink: string | null, w?: number, dash?: boolean } | { t: "text", x: number, y: number, size: number, ink: string | null, text: string }} Shape */
/** @typedef {{ width: number, ascent: number, descent: number, shapes: Shape[] }} Formula In ems of the text around it. */

// MathJax is 1.5 MB of script and most windows never show a formula: it is loaded when the first one is drawn (and
// by main.js a moment after the window is up). Until it is in, a formula shows its TeX.
/** @type {((tex: string, display: boolean) => string) | null} */
let convert = null;
/** @type {Promise<void> | null} */
let loading = null;

/** What is waiting for MathJax to be in. @type {(() => void)[]} */
const waiting = [];

/** Loads MathJax once; `again` is called when a formula drawn as its TeX meanwhile can be drawn. @param {() => void} [again] */
export function loadMath(again) {
  if (again !== undefined && convert === null) waiting.push(again);
  loading ??= import("./lib/mathjax.js").then((mathjax) => {
    convert = mathjax.texToSvg;
    for (const one of waiting.splice(0)) one();
  });
  return loading;
}

/** Calls `again` once MathJax is in, without loading it: for a view that draws formulas through others (the chat). @param {() => void} again */
export function whenMath(again) {
  if (convert === null) waiting.push(again);
}

/** How much larger than the text an em of MathJax's font is drawn, so its x-height meets the text's. */
const SCALE = 1.16;
/** MathJax's units in an em. */
const EM = 1000;

/** `\color{…}` names as the theme's colours; a `#rrggbb` is drawn as written. */
const NAMED = { red: "bad", green: "ok", orange: "warn", yellow: "warn", blue: "accent", gray: "muted", grey: "muted" };

/** A matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. @param {number[]} m @param {number[]} n */
const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

/** An SVG transform list as a matrix. @param {string | undefined} text */
function transform(text) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of (text ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = (args.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (name === "translate") m = times(m, [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0]);
    else if (name === "scale") m = times(m, [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0]);
    else if (name === "matrix" && n.length === 6) m = times(m, n);
  }
  return m;
}

/** @param {string} body */
const attrs = (body) => {
  /** @type {Record<string, string>} */
  const found = {};
  for (const [, key, value] of body.matchAll(/([\w:-]+)="([^"]*)"/g)) found[key] = value;
  return found;
};

const unescape = (/** @type {string} */ text) => text.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** An SVG path's commands, absolute, with their points through `m`, as fill or stroke commands. @param {string} d @param {number[]} m */
function pathOf(d, m) {
  const P = (/** @type {number} */ x, /** @type {number} */ y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  /** @type {any[][]} */
  const out = [];
  let [x, y] = [0, 0];
  let [sx, sy] = [0, 0];
  /** The last control point, for T and S. @type {number[] | null} */
  let control = null;
  let last = "";
  for (const [, letter, rest] of d.matchAll(/([MLHVQTCSZmlhvqtcsz])([^MLHVQTCSZmlhvqtcsz]*)/g)) {
    const n = (rest.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    const rel = letter === letter.toLowerCase() && letter !== "z";
    const L = letter.toUpperCase();
    const ax = (/** @type {number} */ v) => (rel ? x + v : v);
    const ay = (/** @type {number} */ v) => (rel ? y + v : v);
    if (L === "Z") {
      out.push(["Z"]);
      [x, y] = [sx, sy];
      control = null;
    } else if (L === "M") {
      for (let i = 0; i + 1 < n.length; i += 2) {
        [x, y] = [ax(n[i]), ay(n[i + 1])];
        if (i === 0) [sx, sy] = [x, y];
        out.push([i === 0 ? "M" : "L", ...P(x, y)]);
      }
      control = null;
    } else if (L === "L" || L === "H" || L === "V") {
      const step = L === "L" ? 2 : 1;
      for (let i = 0; i + step - 1 < n.length; i += step) {
        if (L === "L") [x, y] = [ax(n[i]), ay(n[i + 1])];
        else if (L === "H") x = rel ? x + n[i] : n[i];
        else y = rel ? y + n[i] : n[i];
        out.push(["L", ...P(x, y)]);
      }
      control = null;
    } else if (L === "Q" || L === "T") {
      const step = L === "Q" ? 4 : 2;
      for (let i = 0; i + step - 1 < n.length; i += step) {
        const c = L === "Q" ? [ax(n[i]), ay(n[i + 1])] : control !== null && (last === "Q" || last === "T") ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
        const to = L === "Q" ? [ax(n[i + 2]), ay(n[i + 3])] : [ax(n[i]), ay(n[i + 1])];
        out.push(["Q", ...P(to[0], to[1]), ...P(c[0], c[1])]);
        control = c;
        [x, y] = to;
        last = L;
      }
      continue;
    } else if (L === "C" || L === "S") {
      const step = L === "C" ? 6 : 4;
      for (let i = 0; i + step - 1 < n.length; i += step) {
        const a = L === "C" ? [ax(n[i]), ay(n[i + 1])] : control !== null && (last === "C" || last === "S") ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
        const b = L === "C" ? [ax(n[i + 2]), ay(n[i + 3])] : [ax(n[i]), ay(n[i + 1])];
        const to = L === "C" ? [ax(n[i + 4]), ay(n[i + 5])] : [ax(n[i + 2]), ay(n[i + 3])];
        out.push(["C", ...P(to[0], to[1]), ...P(a[0], a[1]), ...P(b[0], b[1])]);
        control = b;
        [x, y] = to;
        last = L;
      }
      continue;
    } else return null;
    last = L;
  }
  return out;
}

/**
 * MathJax's SVG of a formula as shapes in ems, the baseline at y = 0, y downwards. Null when it cannot be read.
 * @param {string} svg @returns {Formula | null}
 */
function shapesOf(svg) {
  const root = /<svg([^>]*)>/.exec(svg);
  const box = (attrs(root?.[1] ?? "").viewBox ?? "").split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0) return null;
  // The root viewBox's y is the top, measured from the baseline: MathJax draws y upwards under a scale(1, -1).
  const k = SCALE / EM;
  /** @type {{ m: number[], ink: string | null }[]} */
  const stack = [{ m: [k, 0, 0, k, -box[0] * k, 0], ink: null }];
  /** @type {Shape[]} */
  const shapes = [];
  let first = true;
  for (const [, close, name, body, self, text] of svg.matchAll(/<(\/?)([\w:]+)([^>]*?)(\/?)>([^<]*)/g)) {
    const top = stack[stack.length - 1];
    if (close) {
      if ((name === "g" || name === "svg") && stack.length > 1) stack.pop();
      continue;
    }
    const a = attrs(body);
    const fill = a.fill ?? a.stroke;
    const ink = fill === undefined || fill === "currentColor" ? top.ink : fill === "none" ? top.ink : (NAMED[fill] ?? (fill.startsWith("#") ? fill : top.ink));
    if (name === "svg") {
      if (first) {
        first = false;
        continue;
      }
      // A stretched piece of a delimiter: its own place, size and viewBox.
      const view = (a.viewBox ?? "").split(/[\s,]+/).map(Number);
      let m = times(top.m, [1, 0, 0, 1, Number(a.x ?? 0), Number(a.y ?? 0)]);
      if (view.length === 4 && view[2] > 0 && view[3] > 0)
        m = times(times(m, [Number(a.width ?? view[2]) / view[2], 0, 0, Number(a.height ?? view[3]) / view[3], 0, 0]), [1, 0, 0, 1, -view[0], -view[1]]);
      if (!self) stack.push({ m, ink });
      continue;
    }
    const m = times(top.m, transform(a.transform));
    if (name === "g") {
      if (!self) stack.push({ m, ink });
      continue;
    }
    const n = (/** @type {string} */ key) => Number(a[key] ?? 0) || 0;
    const scale = Math.hypot(m[0], m[1]);
    if (name === "path" && a.d !== undefined) {
      const d = pathOf(a.d, m);
      if (d !== null && d.length > 0) shapes.push({ t: "fill", d, ink });
    } else if (name === "rect") {
      const corners = [[n("x"), n("y")], [n("x") + n("width"), n("y")], [n("x") + n("width"), n("y") + n("height")], [n("x"), n("y") + n("height")]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const d = [["M", ...corners[0]], ["L", ...corners[1]], ["L", ...corners[2]], ["L", ...corners[3]], ["Z"]];
      if (a.fill === "none") shapes.push({ t: "stroke", d, ink, w: Number(a["stroke-width"] ?? 70) * scale });
      else shapes.push({ t: "fill", d, ink });
    } else if (name === "line") {
      const from = [m[0] * n("x1") + m[2] * n("y1") + m[4], m[1] * n("x1") + m[3] * n("y1") + m[5]];
      const to = [m[0] * n("x2") + m[2] * n("y2") + m[4], m[1] * n("x2") + m[3] * n("y2") + m[5]];
      shapes.push({ t: "stroke", d: [["M", ...from], ["L", ...to]], ink, w: Number(a["stroke-width"] ?? 70) * scale, dash: (a.class ?? "").includes("dash") });
    } else if (name === "text" && text.trim() !== "") {
      // A character MathJax's font does not have (a letter of another script in \text{}), in the app's own font.
      shapes.push({ t: "text", x: m[4], y: m[5], size: Number(String(a["font-size"] ?? "1000").replace("px", "")) * Math.abs(m[3]), ink, text: unescape(text) });
    }
  }
  // The viewBox's y is its top, above the baseline (y = 0), and its height reaches below it.
  return { width: box[2] * k, ascent: -box[1] * k, descent: (box[1] + box[3]) * k, shapes };
}

/** Formulas read, by display and TeX: a view draws many times, MathJax runs once. @type {Map<string, Formula | null>} */
const FORMULAS = new Map();

/** A formula as shapes, or null when its TeX cannot be read; undefined while MathJax is not loaded. @param {string} tex @param {boolean} display */
export function formula(tex, display) {
  const key = `${display ? "D" : "I"}${tex}`;
  if (FORMULAS.has(key)) return FORMULAS.get(key);
  if (convert === null) return void loadMath() ?? undefined;
  /** @type {Formula | null} */
  let made = null;
  try {
    made = shapesOf(convert(tex, display));
  } catch {
    made = null;
  }
  if (FORMULAS.size >= 400) FORMULAS.delete(FORMULAS.keys().next().value);
  FORMULAS.set(key, made);
  return made;
}

/**
 * A formula drawn at a text size, with the colours handed in: for what is drawn where there is no `cx` (an answer in
 * the transcript). A space uses `math`. The box is the formula's ink box: its baseline is `ascent` from its top.
 * @param {string} tex @param {Record<string, any>} colors `tone(cx)`.
 * @param {{ display?: boolean, size?: number, room?: number, color?: any }} [options] `room`: the most width it may take; a wider formula is drawn smaller.
 */
export function drawMath(tex, colors, options) {
  const display = options?.display === true;
  const size = options?.size ?? type.prose;
  const found = formula(tex.trim(), display);
  if (found === undefined || found === null) return source(tex, display, colors, found === null);
  const k = Math.min(size, options?.room === undefined ? size : options.room / Math.max(found.width, 1e-6));
  return paint(found, k, colors, options?.color ?? colors.fg);
}

/** A formula's TeX, as written: while MathJax loads, or for TeX it cannot read (`wrong`). */
const source = (/** @type {string} */ tex, /** @type {boolean} */ display, /** @type {Record<string, any>} */ colors, /** @type {boolean} */ wrong) =>
  div()
    .font_family(mono)
    .text_size(type.small)
    .text_color(wrong ? colors.bad : colors.muted)
    .when(display, (el) => el.w_full().whitespace_normal())
    .child(display ? `$$${tex.trim()}$$` : `$${tex.trim()}$`);

/** Draws a formula's shapes, `k` points to an em. @param {Formula} found @param {number} k @param {Record<string, any>} colors @param {any} ink */
function paint(found, k, colors, ink) {
  const W = Math.ceil(found.width * k) + 1;
  const H = Math.ceil((found.ascent + found.descent) * k) + 1;
  const top = found.ascent;
  const colour = (/** @type {string | null} */ name) => (name === null ? ink : (colors[name] ?? name));
  return div()
    .relative()
    .flex_none()
    .w(W)
    .h(H)
    .children(
      found.shapes.map((shape) => {
        if (shape.t === "text") {
          const fs = Math.max(6, shape.size * k);
          return div()
            .absolute()
            .left(shape.x * k)
            .top((shape.y + top) * k - fs * 0.95)
            .h(fs * 1.25)
            .line_height(1.25)
            .whitespace_nowrap()
            .text_size(fs)
            .text_color(colour(shape.ink))
            .child(shape.text);
        }
        const path = shape.t === "fill" ? PathBuilder.fill() : PathBuilder.stroke(Math.max(0.75, (shape.w ?? 0.07) * k));
        if (shape.dash) path.dash_array([3, 3]);
        const X = (/** @type {number} */ x) => x * k;
        const Y = (/** @type {number} */ y) => (y + top) * k;
        for (const [command, ...n] of shape.d) {
          if (command === "M") path.move_to(X(n[0]), Y(n[1]));
          else if (command === "L") path.line_to(X(n[0]), Y(n[1]));
          else if (command === "Q") path.curve_to(X(n[0]), Y(n[1]), X(n[2]), Y(n[3]));
          else if (command === "C") path.cubic_bezier_to(X(n[0]), Y(n[1]), X(n[2]), Y(n[3]), X(n[4]), Y(n[5]));
          else if (command === "Z") path.close();
        }
        return window.paint_path(path.build(), colour(shape.ink)).absolute().top_0().left_0().w(W).h(H);
      }),
    );
}

/**
 * Where a text has maths: its pieces in order, words and formulas. Code in backticks is left as it is.
 * @param {string} text @returns {({ text: string } | { tex: string, display: boolean })[]}
 */
export function mathPieces(text) {
  /** @type {({ text: string } | { tex: string, display: boolean })[]} */
  const pieces = [];
  let words = "";
  let at = 0;
  const put = (/** @type {string} */ tex, /** @type {boolean} */ display) => {
    if (words !== "") pieces.push({ text: words });
    words = "";
    pieces.push({ tex, display });
  };
  while (at < text.length) {
    const rest = text.slice(at);
    const code = /^`+/.exec(rest);
    if (code !== null) {
      const end = text.indexOf(code[0], at + code[0].length);
      const stop = end < 0 ? text.length : end + code[0].length;
      words += text.slice(at, stop);
      at = stop;
      continue;
    }
    if (rest.startsWith("\\$")) {
      words += "\\$";
      at += 2;
      continue;
    }
    /** @type {[string, string, boolean][]} */
    const pairs = [["$$", "$$", true], ["\\[", "\\]", true], ["\\(", "\\)", false]];
    const pair = pairs.find(([open]) => rest.startsWith(open));
    if (pair !== undefined) {
      const end = text.indexOf(pair[1], at + pair[0].length);
      const tex = end < 0 ? "" : text.slice(at + pair[0].length, end);
      if (tex.trim() !== "") {
        put(tex, pair[2]);
        at = end + pair[1].length;
        continue;
      }
    }
    if (rest[0] === "$" && rest[1] !== undefined && !/\s/.test(rest[1])) {
      // The first `$` after it with no space before it and no digit after it, on the same paragraph.
      let end = -1;
      for (let i = at + 1; i < text.length; i++) {
        if ((text[i] === "\n" && text[i + 1] === "\n") || text[i] === "`") break;
        if (text[i] === "\\") {
          i++;
          continue;
        }
        if (text[i] === "$" && !/\s/.test(text[i - 1]) && !/\d/.test(text[i + 1] ?? "")) {
          end = i;
          break;
        }
      }
      if (end > at + 1) {
        put(text.slice(at + 1, end), false);
        at = end + 1;
        continue;
      }
    }
    words += text[at];
    at += 1;
  }
  if (words !== "") pieces.push({ text: words });
  return pieces;
}

/** Whether a text has a formula in it. @param {string} text */
export const hasMath = (text) => /[$\\]/.test(text) && mathPieces(text).some((piece) => "tex" in piece);

const ENVIRONMENT = /^\\begin\{(align|equation|gather|multline|eqnarray|alignat)(\*?)\}[\s\S]*\\end\{\1\2\}$/;

/**
 * A markdown text cut where it has maths: paragraphs without any stay markdown (joined again, so lists and the rest
 * read as before), and each paragraph with a formula is a `math` part, drawn by `drawMathText`. Fenced code and
 * tables are left alone.
 * @param {string} text @returns {({ markdown: string } | { math: string })[]}
 */
export function mathParagraphs(text) {
  if (!/[$\\]/.test(text)) return [{ markdown: text }];
  /** @type {({ markdown: string } | { math: string })[]} */
  const parts = [];
  /** @type {string[]} */
  let plain = [];
  /** @type {string[]} */
  let paragraph = [];
  let fenced = false;
  const end = () => {
    if (paragraph.length === 0) return;
    const joined = paragraph.join("\n");
    const table = paragraph.every((line) => /^\s*\|/.test(line));
    if (!table && (ENVIRONMENT.test(joined.trim()) || hasMath(joined))) {
      if (plain.join("").trim() !== "") parts.push({ markdown: plain.join("\n") });
      plain = [];
      parts.push({ math: joined });
    } else plain.push(...paragraph, "");
    paragraph = [];
  };
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      end();
      fenced = !fenced;
      plain.push(line);
      continue;
    }
    if (fenced) {
      plain.push(line);
      continue;
    }
    // A `$$` block may hold blank lines; it ends with its closing `$$`.
    const open = paragraph.join("\n");
    const inDisplay = (open.match(/\$\$/g)?.length ?? 0) % 2 === 1;
    if (line.trim() === "" && !inDisplay) {
      end();
      plain.push("");
    } else paragraph.push(line);
  }
  end();
  if (plain.join("").trim() !== "") parts.push({ markdown: plain.join("\n") });
  return parts;
}

/** Inline marks of markdown in words: bold, italic, code, links. @typedef {{ text: string, bold?: boolean, italic?: boolean, code?: boolean, href?: string }} Word */

/** The words of a run of text, with markdown's inline marks read. @param {string} text @param {{ bold: boolean, italic: boolean }} state */
function wordsOf(text, state) {
  /** @type {Word[][]} each inner list is one word made of runs with no space between them */
  const out = [];
  /** @type {Word[]} */
  let word = [];
  const push = (/** @type {Word} */ run) => {
    const parts = run.text.split(/(\s+)/);
    parts.forEach((part, index) => {
      if (index % 2 === 1) {
        if (word.length > 0) out.push(word);
        word = [];
      } else if (part !== "") word.push({ ...run, text: part });
    });
  };
  for (const [, mark, code, label, href, plain] of text.matchAll(/(\*\*|__|\*)|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|([^*_`[]+|[_[])/g)) {
    if (mark === "**" || mark === "__") state.bold = !state.bold;
    else if (mark === "*") state.italic = !state.italic;
    else if (code !== undefined) word.push({ text: code, code: true });
    else if (label !== undefined) push({ text: label, href, bold: state.bold, italic: state.italic });
    else if (plain !== undefined) push({ text: plain.replace(/\\\$/g, "$"), bold: state.bold, italic: state.italic });
  }
  if (word.length > 0) out.push(word);
  // A word that ended right before the next piece (a formula) is joined to it by `glue` in the caller.
  return { words: out, open: !/\s$/.test(text.replace(/(\*\*|__|\*)+$/, "")) };
}

/**
 * A paragraph of words with formulas among them, as the markdown view would draw its words: a heading, a bullet or a
 * number, a quote, bold, italic, code and links, and formulas in the line or standing on their own.
 * @param {string} text @param {Record<string, any>} colors
 * @param {{ size?: number, room?: number, key?: string }} [options] `size` of the words (the transcript's prose by default).
 */
export function drawMathText(text, colors, options) {
  const base = options?.size ?? type.prose;
  const room = options?.room ?? 640;
  const key = options?.key ?? "math";
  const whole = text.trim();
  if (ENVIRONMENT.test(whole)) return displayRow(drawMath(whole, colors, { display: true, size: base, room }));
  // Each item of a list starts a line of its own; a line that does not start one goes on the line before.
  /** @type {{ lead: string, body: string }[]} */
  const rows = [];
  for (const line of text.split("\n")) {
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item !== null || rows.length === 0) rows.push({ lead: item?.[2] ?? "", body: item?.[3] ?? line });
    else rows[rows.length - 1].body += `\n${line}`;
  }
  return v_flex()
    .w_full()
    .gap(space.xs)
    .children(
      rows.map((row, at) => {
        let body = row.body.trim();
        const heading = /^(#{1,6})\s+/.exec(body);
        const quote = /^>\s?/.test(body);
        if (heading !== null) body = body.slice(heading[0].length);
        if (quote) body = body.replace(/^>\s?/gm, "");
        const size = heading === null ? base : Math.round(base * ([1.5, 1.3, 1.15][heading[1].length - 1] ?? 1.05));
        const flow = drawFlow(body, colors, { size, room: room - (row.lead === "" ? 0 : 24), key: `${key}-${at}`, bold: heading !== null });
        const line = row.lead === ""
          ? flow
          : h_flex()
              .w_full()
              .items_start()
              .child(
                /^\d/.test(row.lead)
                  ? div().flex_none().w(24).text_color(colors.muted).child(row.lead)
                  : div().flex_none().w(24).h(size * 1.6).flex().items_center().child(div().size(5).rounded_full().bg(colors.fg)),
              )
              .child(div().flex_1().min_w_0().child(flow));
        return quote ? div().w_full().pl(space.md).border_l(2).border_color(colors.lineStrong).text_color(colors.muted).child(line) : line;
      }),
    );
}

/** A formula on a line of its own, in the middle. @param {any} element */
const displayRow = (element) => div().w_full().flex().justify_center().py(space.xs).overflow_hidden().child(element);

/**
 * Words and formulas in lines that wrap, baselines together.
 * @param {string} text @param {Record<string, any>} colors @param {{ size: number, room: number, key: string, bold: boolean }} options
 */
function drawFlow(text, colors, { size, room, key, bold }) {
  const lineHeight = size * 1.6;
  // How far the words' baseline is above the bottom of their line, for formulas to sit on.
  const baseline = (lineHeight - size) / 2 + size * 0.1;
  const state = { bold, italic: false };
  /** @type {{ display: boolean, items: any[] }[]} the lines: a display formula is one of its own */
  const lines = [{ display: false, items: [] }];
  /** @type {any[]} the pieces of the word being made, joined with no space */
  let glued = [];
  let open = false;
  const flush = () => {
    if (glued.length > 0) lines[lines.length - 1].items.push(h_flex().flex_none().items_end().children(glued));
    glued = [];
  };
  let n = 0;
  const run = (/** @type {Word} */ word) => {
    const id = `${key}-w${n++}`;
    return div()
      .flex_none()
      .h(lineHeight)
      .line_height(`${lineHeight}px`)
      .text_size(word.code ? size * 0.9 : size)
      .whitespace_nowrap()
      .when(word.bold === true, (el) => el.font_semibold())
      .when(word.italic === true, (el) => el.italic())
      .when(word.code === true, (el) => el.font_family(mono).px(3).rounded(radius.small).bg(colors.wash))
      .when(word.href !== undefined, (el) =>
        el.id(id).text_color(colors.accent).cursor_pointer().on_click((_event, cx) => followLink(word.href ?? "", cx)),
      )
      .child(word.text);
  };
  for (const piece of mathPieces(text)) {
    if ("text" in piece) {
      const { words, open: after } = wordsOf(piece.text, state);
      const startsWithSpace = /^\s/.test(piece.text.replace(/^(\*\*|__|\*)+/, ""));
      words.forEach((word, index) => {
        if (index > 0 || startsWithSpace || !open) flush();
        glued.push(...word.map(run));
      });
      if (/^\s+$/.test(piece.text.replace(/\*\*|__|\*/g, ""))) flush();
      open = after && words.length > 0;
      continue;
    }
    if (piece.display) {
      flush();
      lines.push({ display: true, items: [displayRow(drawMath(piece.tex, colors, { display: true, size, room }))] }, { display: false, items: [] });
      open = false;
      continue;
    }
    if (!open) flush();
    const found = formula(piece.tex.trim(), false);
    if (found === undefined || found === null) glued.push(div().h(lineHeight).flex().items_center().child(source(piece.tex, false, colors, found === null)));
    else {
      // The formula's baseline on the words': its bottom goes as far below theirs as it reaches.
      glued.push(div().flex_none().mb(baseline - found.descent * size).child(paint(found, Math.min(size, room / Math.max(found.width, 1e-6)), colors, colors.fg)));
    }
    open = true;
  }
  flush();
  return v_flex()
    .w_full()
    .children(
      lines
        .filter((line) => line.items.length > 0)
        .map((line) => (line.display ? line.items[0] : h_flex().w_full().flex_wrap().items_end().gap_x(size * 0.28).children(line.items))),
    );
}

/** The room an answer or a space's card gives a formula, by the sheet. */
const roomOf = () => Math.min(1120, sheetWidth()) - 2 * margin() - 32;

/**
 * A formula in a space, from TeX: inline by default, on a line of its own in the middle with `display`. It is no
 * wider than its place: give `width` when its place is narrower than a whole card (a column beside another).
 * @param {string} tex @param {Context} cx @param {{ display?: boolean, size?: number, width?: number }} [options]
 */
export const math = (tex, cx, options) => {
  if (convert === null) loadMath(() => cx.notify());
  const drawn = drawMath(tex, tone(cx), { display: options?.display, size: options?.size ?? type.body, room: options?.width ?? roomOf() });
  return options?.display === true ? displayRow(drawn) : drawn;
};

/**
 * Words with maths in them, in a space: `$…$` in the line, `$$…$$` on its own, and markdown's bullets, headings,
 * bold, italic, code and links. Text with no formula is drawn the same way, so a field the person or the agent fills
 * can hold either.
 * @param {string} text @param {Context} cx @param {{ size?: number, width?: number, id?: string }} [options]
 */
export const mathText = (text, cx, options) => {
  if (convert === null) loadMath(() => cx.notify());
  return drawMathText(text, tone(cx), { size: options?.size ?? type.body, room: options?.width ?? roomOf(), key: options?.id ?? "math-text" });
};
