// The app's mark as what a whole sheet shows while it waits: the ring draws itself round, rests, and is taken away
// from where it began, again and again. The window draws the same one before any copy of the app has loaded
// (`src/ring.rs`). For a wait that fills a space or the window; a button or a row keeps its small `Spinner`.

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
 * @param {string} id @param {Context} cx @param {{ width?: number, color?: string, shown?: boolean }} [options]
 */
export function ring(id, cx, options) {
  const width = options?.width ?? 84;
  const scale = width / SHAPE.width;
  const height = SHAPE.height * scale;
  const box = div().relative().flex_none().w(width).h(height);
  if (options?.shown === false) return void waits.delete(id), box;
  const now = Date.now();
  const wait = waits.get(id) ?? { at: now, armed: 0 };
  waits.set(id, wait);
  const still = calm();
  if (!still && now - wait.armed > 100) {
    wait.armed = now;
    cx.timer.after(16, (cx) => {
      wait.armed = 0;
      cx.notify();
    });
  }
  const waited = now - wait.at;
  if (!still && waited < TURN.quiet) return box;
  const [from, to] = still ? [0, 1] : part(waited);
  if (to - from < 0.004) return box;
  const [cx0, cy, rx, ry] = [width / 2, height / 2, width / 2, SHAPE.ry * scale];
  const inner = { rx: rx - SHAPE.thick * scale, ry: ry - (SHAPE.thick * scale) / 2, cy: cy - SHAPE.near * scale };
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
  return box.child(window.paint_path(path, options?.color ?? tone(cx).fg).absolute().top_0().left_0().w(width).h(height));
}
