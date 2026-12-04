// The app's mark as what a whole sheet shows while it waits: one stroke of paint that loops once and runs on (the
// app's icon, `scripts/icon.py`). It draws itself from its left end, rests, and is taken away from where it began,
// again and again. The window draws the same one before any copy of the app has loaded (`src/ring.rs`). For a wait
// that fills a space or the window; a button or a row keeps its small `Spinner`.
// The same loop, small and still, is the agent's mark (`ringMark`): on the closed notch and a phone's Ask button,
// where it draws itself in the same turn while the agent works. Until 2026-12-04 the mark was a ring, which is why
// the names say so; they stay, since every home's spaces call them.

import { PathBuilder, div } from "gpui-kit";
import { calm } from "./motion.js";
import { tone } from "./theme.js";

/** @typedef {import("gpui-kit").Context} Context */

/**
 * The stroke, in the icon's own points: where it starts, then cubic curves (two handles and an end each), and the box
 * the mark is cut to. `thick` is the stroke's width at a box 340 wide: small, it must still read.
 */
const START = [190, 600];
const CURVES = [[[340, 680], [560, 730], [700, 640]], [[840, 540], [800, 330], [620, 310]], [[440, 290], [330, 440], [420, 600]], [[480, 710], [640, 800], [820, 870]]];
const BOX = { left: 150, top: 262, width: 710, height: 650 };
const SHAPE = { width: 340, height: (340 * BOX.height) / BOX.width, thick: 34 };
/** Points along each curve, and how many of them one painted piece holds. */
const STEPS = 40;
const PIECE = 20;

/** The stroke's middle line in a box 1 wide, with how far along the stroke each point is (0 to 1). */
const LINE = (() => {
  /** @type {[number, number][]} */
  const points = [];
  let at = START;
  for (const [one, two, end] of CURVES) {
    for (let i = 0; i < STEPS; i++) {
      const t = i / STEPS;
      const mix = (/** @type {number} */ k) => (1 - t) ** 3 * at[k] + 3 * (1 - t) ** 2 * t * one[k] + 3 * (1 - t) * t ** 2 * two[k] + t ** 3 * end[k];
      points.push([(mix(0) - BOX.left) / BOX.width, (mix(1) - BOX.top) / BOX.width]);
    }
    at = end;
  }
  points.push([(at[0] - BOX.left) / BOX.width, (at[1] - BOX.top) / BOX.width]);
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, along: along.map((far) => far / along[along.length - 1]) };
})();

/** One turn: drawn, at rest, taken away, gone. And how long a wait lasts before the ring shows at all. */
const TURN = { draw: 1100, rest: 500, erase: 800, gone: 250, quiet: 450 };

/** When each wait began, by id. @type {Map<string, { at: number, armed: number }>} */
const waits = new Map();

/** Slow at both ends. @param {number} t */
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Which part of the stroke is drawn `ms` into a wait, as shares of its length. @param {number} ms @returns {[number, number]} */
function part(ms) {
  const at = (ms - TURN.quiet) % (TURN.draw + TURN.rest + TURN.erase + TURN.gone);
  if (at < TURN.draw) return [0, ease(at / TURN.draw)];
  if (at < TURN.draw + TURN.rest) return [0, 1];
  if (at < TURN.draw + TURN.rest + TURN.erase) return [ease((at - TURN.draw - TURN.rest) / TURN.erase), 1];
  return [1, 1];
}

/**
 * The waiting mark. Draw it for as long as the wait lasts, and call it with `shown: false` when it is over, so the
 * next wait starts from nothing:
 *
 *   if (this.items === null) return div().size_full().flex().items_center().justify_center().child(ring("groceries-wait", cx));
 *
 * Small, inside a button, give it a `thick` stroke (46 reads at 24 wide) and `quiet: 0`, so it starts at once.
 *
 * @param {string} id @param {Context} cx
 * @param {{ width?: number, color?: string, shown?: boolean, thick?: number, quiet?: number }} [options]
 */
export function ring(id, cx, options) {
  const width = options?.width ?? 84;
  const box = div().relative().flex_none().w(width).h((SHAPE.height * width) / SHAPE.width);
  if (options?.shown === false) return void waits.delete(id), box;
  const quiet = options?.quiet ?? TURN.quiet;
  const now = Date.now();
  const wait = waits.get(id) ?? { at: now, armed: 0 };
  waits.set(id, wait);
  const still = calm();
  if (!still && now - wait.armed > 100) {
    wait.armed = now;
    // A small one moves a few points a second: half the frames are enough, and its view is drawn half as often.
    cx.timer.after(width < 40 ? 33 : 16, (cx) => {
      wait.armed = 0;
      cx.notify();
    });
  }
  const waited = now - wait.at;
  if (!still && waited < quiet) return box;
  const [from, to] = still ? [0, 1] : part(waited - quiet + TURN.quiet);
  return box.child(band(from, to, width, options?.color ?? tone(cx).fg, options?.thick));
}

/**
 * The loop standing still, as a mark: the agent's, where a sparkle would be anywhere else. `share` draws only that
 * much of the stroke, for something that fills as it is pulled.
 * @param {Context} cx @param {{ width?: number, color?: string, thick?: number, share?: number }} [options]
 */
export function ringMark(cx, options) {
  const width = options?.width ?? 24;
  return div()
    .relative()
    .flex_none()
    .w(width)
    .h((SHAPE.height * width) / SHAPE.width)
    .child(band(0, Math.min(1, Math.max(0, options?.share ?? 1)), width, options?.color ?? tone(cx).fg, options?.thick ?? 46));
}

/**
 * The stroke between two shares of its length, `width` across its box. It is painted as short pieces with round ends
 * that overlap, each a plain outline: one outline of the whole stroke would cross itself where the loop does.
 * @param {number} from @param {number} to @param {number} width @param {string} color @param {number} [thick]
 */
export function band(from, to, width, color, thick = SHAPE.thick) {
  const height = (SHAPE.height * width) / SHAPE.width;
  const box = div().absolute().top_0().left_0().w(width).h(height);
  if (to - from < 0.004) return box;
  const r = Math.max(0.6, (thick * width) / SHAPE.width / 2);
  const { points, along } = LINE;
  /** A point of the middle line `share` of the way along, in the box's own points. @param {number} share @returns {[number, number]} */
  const at = (share) => {
    let i = 1;
    while (i < along.length - 1 && along[i] < share) i++;
    const t = (share - along[i - 1]) / (along[i] - along[i - 1] || 1);
    return [(points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t) * width, (points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t) * width];
  };
  /** @type {[number, number][]} */
  const line = [at(from)];
  for (let i = 0; i < points.length; i++) if (along[i] > from && along[i] < to) line.push([points[i][0] * width, points[i][1] * width]);
  line.push(at(to));
  for (let start = 0; start < line.length - 1; start += PIECE) {
    const piece = line.slice(start, start + PIECE + 1);
    box.child(window.paint_path(PathBuilder.fill().add_polygon(outline(piece, r), true).build(), color).absolute().top_0().left_0().w(width).h(height));
  }
  return box;
}

/** The outline of a line made `r` thick on each side, with a half circle round each end. @param {[number, number][]} line @param {number} r */
function outline(line, r) {
  /** @type {[number, number][]} */
  const left = [];
  /** @type {[number, number][]} */
  const right = [];
  const last = line.length - 1;
  /** Which way the line runs at a point. @param {number} i */
  const heading = (i) => {
    const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(last, i + 1)]];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  for (let i = 0; i <= last; i++) {
    const angle = heading(i);
    left.push([line[i][0] + r * Math.sin(angle), line[i][1] - r * Math.cos(angle)]);
    right.push([line[i][0] - r * Math.sin(angle), line[i][1] + r * Math.cos(angle)]);
  }
  /** Half a circle round an end, from one side to the other. @param {number} i @param {number} turn */
  const cap = (i, turn) => {
    const angle = heading(i);
    return [1, 2, 3, 4, 5].map((k) => {
      const a = angle + turn * (-Math.PI / 2 + (k * Math.PI) / 6);
      return /** @type {[number, number]} */ ([line[i][0] + r * Math.cos(a), line[i][1] + r * Math.sin(a)]);
    });
  };
  return [...left, ...cap(last, 1), ...right.reverse(), ...cap(0, 1).map(([x, y]) => /** @type {[number, number]} */ ([2 * line[0][0] - x, 2 * line[0][1] - y]))];
}
