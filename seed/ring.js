// The app's mark as what a whole sheet shows while it waits: the ring draws itself round, rests, and is taken away
// from where it began, again and again. The window draws the same one before any copy of the app has loaded
// (`src/ring.rs`). For a wait that fills a space or the window; a button or a row keeps its small `Spinner`.
// The same ring, small and still, is the agent's mark (`ringMark`): on the closed notch and a phone's Ask button, where
// it draws itself in the same loop while the agent works.

import { PathBuilder, div } from "gpui-kit";
import { calm } from "./motion.js";
import { tone } from "./theme.js";

/** @typedef {import("gpui-kit").Context} Context */

/** The ring's shape at 340 wide, as the introduction draws it (`onboarding/splash.js`), its band thicker: small, it must still read. */
const SHAPE = { width: 340, height: 150, ry: 66, thick: 26, near: 5 };
const STEPS = 120;
/** One turn: drawn, at rest, taken away, gone. And how long a wait lasts before the ring shows at all. */
const TURN = { draw: 1100, rest: 500, erase: 800, gone: 250, quiet: 450 };

/** When each wait began, by id. @type {Map<string, { at: number, armed: number }>} */
const waits = new Map();

/** Slow at both ends. @param {number} t */
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Which part of the ring is drawn `ms` into a wait, as shares of the way round. @param {number} ms @returns {[number, number]} */
function part(ms) {
  const at = (ms - TURN.quiet) % (TURN.draw + TURN.rest + TURN.erase + TURN.gone);
  if (at < TURN.draw) return [0, ease(at / TURN.draw)];
  if (at < TURN.draw + TURN.rest) return [0, 1];
  if (at < TURN.draw + TURN.rest + TURN.erase) return [ease((at - TURN.draw - TURN.rest) / TURN.erase), 1];
  return [1, 1];
}

/**
 * The waiting ring. Draw it for as long as the wait lasts, and call it with `shown: false` when it is over, so the
 * next wait starts from nothing:
 *
 *   if (this.items === null) return div().size_full().flex().items_center().justify_center().child(ring("groceries-wait", cx));
 *
 * Small, inside a button, give it a `thick` band (36 reads at 24 wide) and `quiet: 0`, so it starts at once.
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
 * The ring standing still, as a mark: the agent's, where a sparkle would be anywhere else. `share` draws only that
 * much of the way round, for something that fills as it is pulled.
 * @param {Context} cx @param {{ width?: number, color?: string, thick?: number, share?: number }} [options]
 */
export function ringMark(cx, options) {
  const width = options?.width ?? 24;
  return div()
    .relative()
    .flex_none()
    .w(width)
    .h((SHAPE.height * width) / SHAPE.width)
    .child(band(0, Math.min(1, Math.max(0, options?.share ?? 1)), width, options?.color ?? tone(cx).fg, options?.thick ?? 36));
}

/**
 * The band of the ring between two shares of the way round, from its left side clockwise: what lies between the
 * ellipse of its outer edge and that of its inner one, which sits a little higher so the near side is thicker.
 * @param {number} from @param {number} to @param {number} width @param {string} color @param {number} [thick]
 */
function band(from, to, width, color, thick = SHAPE.thick) {
  const scale = width / SHAPE.width;
  const height = SHAPE.height * scale;
  if (to - from < 0.004) return div();
  const [cx0, cy, rx, ry] = [width / 2, height / 2, width / 2, SHAPE.ry * scale];
  const inner = { rx: rx - thick * scale, ry: ry - (thick * scale) / 2, cy: cy - SHAPE.near * scale };
  const count = Math.max(2, Math.ceil((to - from) * STEPS));
  /** @type {[number, number][]} */
  const outside = [];
  /** @type {[number, number][]} */
  const inside = [];
  for (let at = 0; at <= count; at++) {
    const angle = (from + ((to - from) * at) / count - 0.25) * 2 * Math.PI;
    outside.push([cx0 + rx * Math.sin(angle), cy - ry * Math.cos(angle)]);
    inside.push([cx0 + inner.rx * Math.sin(angle), inner.cy - inner.ry * Math.cos(angle)]);
  }
  const path = PathBuilder.fill().add_polygon([...outside, ...inside.reverse()], true).build();
  return window.paint_path(path, color).absolute().top_0().left_0().w(width).h(height);
}
