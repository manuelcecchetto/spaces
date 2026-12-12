// How the app moves.
//
// Everything that moves here is a value on its way from where it was to where it now belongs. Three ways:
//
//   enter         something comes into sight: it fades in and rises a few points into its place, or slides in
//                 from the side when the person went deeper or came back
//   tween, count  a number reaches its value: a bar fills, a ring closes, a figure counts up
//   transition    a size or a place changes: the sidebar narrows, a thumb slides to the choice
//   dissolve      something goes for good: it falls apart into pieces that blow away, as a space deleted does.
//                 `Dissolve` from "gpui-component" draws it from a picture of the window (`app.snapshot()`)
//
// The last one is the runtime's own: `.transition(property, policy)` or `.spring(property, policy)` on an element
// with an `id`, for "opacity", "width", "height", "left" and "top" (lengths in points, not percent). It moves
// between what the element was drawn with before and what it is drawn with now, so the first time an element is
// drawn it is simply there. `enter` is built on that: it draws the element once where it starts, and asks for the
// next frame, where it is drawn in its place. `tween` is for everything the runtime does not move itself (a
// share, an angle, a number in words): it hands back the value for this frame and asks for the next one until it
// has arrived.
//
// What has come in stays in until the sheet shows something else: the window calls `restage()` then, and what the
// next view draws comes in afresh. That is what opening a space looks like.

import { reducedMotion } from "host";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */

/** The app's timings, in milliseconds. Use these rather than numbers of your own, so the app moves as one. */
export const motion = {
  /** A label or a hint appearing. */
  fade: 160,
  /** The chrome changing width: the sidebar, the notch opening. */
  glide: { duration: 280, easing: "ease-out" },
  /** Something coming into sight. */
  enter: { duration: 280, easing: "ease-out" },
  /** A mark of data reaching its value the first time it is seen, and following it afterwards. */
  grow: 480,
  follow: 380,
  /** Something that lands with a little give: a thumb on a choice, a tick, a tile. For `.spring(...)`. */
  land: { response: 300, damping: 0.72 },
  /** Between one of a cascade and the next. */
  step: 30,
  /** How far under its place something starts. */
  rise: 10,
  /** How far to the side a page starts: from the right when the person goes deeper, from the left when they come back. */
  slide: 28,
  /**
   * Something going for good, as `Dissolve` moves it: about how long it takes in all, and how long its left side goes
   * before its right, which what lies under the pieces follows.
   */
  dissolve: { total: 1250, sweep: 380 },
  /**
   * What a publish just changed: its row in the sidebar eases into the theme's `ok` colour, stays a moment, and
   * eases back. `strength` is how much of that colour lies over the row at most.
   */
  mark: { hold: 3400, strength: 0.18, in: { duration: 560, easing: "ease-out" }, out: { duration: 1200, easing: "ease-in-out" } },
};

/** Long enough for the runtime to have drawn an element where it starts. */
const FRAME = 24;
/** How many of a cascade wait their turn; the rest come with the last. */
const CASCADE = 6;

// A render has its own cx. Wake that view once per interval, whether one row or a thousand arrived.
// A global timer would wake only the first view; a timer per row exhausted the runtime's task budget.
/** @type {WeakMap<Context, Set<number>>} */
const pending = new WeakMap();
/** @param {Context} cx @param {number} ms */
function redraw(cx, ms) {
  const waits = pending.get(cx) ?? new Set();
  if (waits.has(ms)) return;
  waits.add(ms);
  pending.set(cx, waits);
  cx.timer.after(ms, (next) => {
    waits.delete(ms);
    next.notify();
  });
}

/** What the sheet shows, counted: what came in under another number comes in again. */
let scene = 0;
/** What has been drawn, when it first was, and its turn among what came with it. @type {Map<string, { scene: number | null, at: number, order: number }>} */
const seen = new Map();
/** What is first drawn within the same frame comes in as a cascade, in the order it is drawn. */
const burst = { at: 0, next: 0 };
/** @type {Map<string, { from: number, to: number, at: number, span: number, scene: number | null }>} */
const tweens = new Map();

/** The sheet shows something else: what is drawn from now on comes in afresh. The window calls this. */
export const restage = () => void (scene += 1);

/** Whether what is drawn now is already in its place. @type {boolean} */
let still = false;

/**
 * While held, what is drawn for the first time is simply there: nothing comes in, rises, grows or counts up. The
 * window holds it while a publish loads the app anew behind the copy the person sees, so the new copy takes over
 * where they were instead of opening again; the stage holds it so the agent's picture is of the space as it ends up,
 * not as it comes in. What is first drawn after it is let go moves as usual.
 * @param {boolean} on
 */
export const hold = (on) => void (still = on);

/** When the keyboard last asked for something; what it brings is simply there. */
let keyed = -Infinity;
/**
 * Call from a shortcut's handler (⌘[, ⌘1, ⌘B): what is first drawn in the next moment does not come in, rise or
 * slide, and `quick()` tells the chrome not to glide. Something done a hundred times a day from the keyboard answers
 * at once; a press of the pointer keeps its movement.
 */
export const instant = () => void (keyed = Date.now());
/** Whether the keyboard asked for what is drawn now. */
export const quick = () => Date.now() - keyed < 250;

/** What the system last said about motion, and when it was asked: once a second is often enough. */
const asked = { at: 0, calm: false };

/**
 * Whether the person asked the system for less motion (System Settings › Accessibility › Display). Then what is
 * drawn for the first time is simply there, as while held, and nothing should advance by itself: ask this before
 * starting a movement of your own that nobody pressed for.
 */
export const calm = () => {
  const now = Date.now();
  if (now - asked.at > 1000) Object.assign(asked, { at: now, calm: reducedMotion() });
  return asked.calm;
};

/**
 * Whether what `id` names has been in sight for a frame. The first time it is asked this says no and asks for the
 * view to be drawn again, so an element can be drawn where it starts and then where it belongs; `enter` does that
 * for the usual case, and this is for a start of your own (a height of 0, a width of 0).
 * @param {string} id @param {Context} cx
 * @param {{ keep?: boolean, shown?: boolean }} [options] With `keep` it does not come in again when the sheet shows
 *   something else: for the chrome, which stays. `shown: false` forgets it, so it comes in again the next time
 *   it is shown: for what opens and closes.
 */
export const arrived = (id, cx, options) => sight(id, cx, options).here;

/** @param {string} id @param {Context} cx @param {{ keep?: boolean, shown?: boolean, order?: number }} [options] */
function sight(id, cx, options) {
  if (options?.shown === false) return void seen.delete(id), { here: false, order: 0 };
  const now = Date.now();
  const known = seen.get(id);
  if (known !== undefined && (known.scene === null || known.scene === scene))
    return { here: now - known.at >= FRAME / 2, order: known.order };
  if (still || quick() || calm()) return seen.set(id, { scene: options?.keep ? null : scene, at: now - FRAME, order: 0 }), { here: true, order: 0 };
  if (now - burst.at > FRAME) Object.assign(burst, { at: now, next: 0 });
  // One that says its own turn does not take one of the cascade's.
  const order = options?.order ?? burst.next++;
  seen.set(id, { scene: options?.keep ? null : scene, at: now, order });
  redraw(cx, FRAME);
  return { here: false, order };
}

/**
 * Brings an element into sight: it fades in and rises into its place. Use it through `map`, on a plain box (a
 * `div`, a `card`, a row); a control from "gpui-base" or "gpui-component" goes in a `div` that enters:
 *
 *   card(cx).map(enter("today", cx))
 *   rows.map((row, index) => item({ ... }, cx).map(enter(`row-${row.id}`, cx, { order: index })))
 *
 * It gives the element its `id`, which is also what remembers that it is already there. What comes in together
 * comes as a cascade, each a little after the one drawn before it; `order` puts one at a turn of your choosing.
 * @param {string} id @param {Context} cx
 * @param {{ order?: number, delay?: number, rise?: number, slide?: number, keep?: boolean, shown?: boolean }} [options]
 *   `rise` is how far under its place it starts (10; 0 only fades, a negative number comes down); `slide` how far
 *   to its right it starts (a negative number comes from the left); `keep` and `shown` as in `arrived`.
 * @returns {<E extends Element>(el: E) => E}
 */
export const enter = (id, cx, options) => {
  const { here, order } = sight(id, cx, options);
  return entering(id, here, { ...options, order: options?.order ?? order });
};

/**
 * The same for where there is no `cx`, such as the rows of a scroller: the view keeps what is arriving itself,
 * draws it once with `here` false, and again a frame later with `here` true.
 * @param {string} id @param {boolean} here @param {{ order?: number, delay?: number, rise?: number, slide?: number }} [options]
 * @returns {<E extends Element>(el: E) => E}
 */
export const entering = (id, here, options) => (el) => {
  const policy = { ...motion.enter, delay: (options?.delay ?? 0) + Math.min(options?.order ?? 0, CASCADE) * motion.step };
  const rise = options?.rise ?? motion.rise;
  const slide = options?.slide ?? 0;
  let out = el.id(id).opacity(here ? 1 : 0).transition("opacity", policy);
  if (rise !== 0 || slide !== 0) out = out.relative();
  if (rise !== 0) out = out.top(here ? 0 : rise).transition("top", policy);
  if (slide !== 0) out = out.left(here ? 0 : slide).transition("left", policy);
  return out;
};

/** What changed lately, by name. @type {Map<string, { state: unknown, at: number }>} */
const moved = new Map();

/**
 * Whether `state` changed within the last `ms`, for what must stay drawn while it leaves: a column that closes
 * is still there until it has closed. It asks for the view to be drawn once more when the time is up.
 * @param {string} id @param {unknown} state @param {number} ms @param {Context} cx
 */
export function moving(id, state, ms, cx) {
  const now = Date.now();
  const known = moved.get(id);
  if (known === undefined) return void moved.set(id, { state, at: 0 }), false;
  if (known.state !== state) {
    moved.set(id, { state, at: now });
    redraw(cx, ms + FRAME);
    return true;
  }
  return now - known.at < ms;
}

const ease = (/** @type {number} */ t) => 1 - (1 - t) ** 3;
const value = (/** @type {{ from: number, to: number, at: number, span: number }} */ t, /** @type {number} */ now) =>
  now >= t.at + t.span ? t.to : t.from + (t.to - t.from) * ease(Math.max(0, now - t.at) / t.span);

/**
 * A number on its way to `target`: this frame's value of it. The first time `id` is drawn it starts from 0 and
 * grows; when `target` changes later it goes on from where it is. The view is drawn again until it has arrived,
 * so only draw with it what should move: the width of a bar, the turn of a ring, a figure.
 *
 *   const eaten = tween("eaten", total, cx);          // 0 … total
 *   stat({ value: number(Math.round(eaten)), unit: "kcal" }, cx)
 *
 * @param {string} id @param {number} target @param {Context} cx
 * @param {{ from?: number, delay?: number, duration?: number, keep?: boolean }} [options]
 */
export function tween(id, target, cx, options) {
  const now = Date.now();
  if (!Number.isFinite(target)) return target;
  let known = tweens.get(id);
  if (known === undefined || (known.scene !== null && known.scene !== scene)) {
    known = {
      from: still || calm() ? target : (options?.from ?? 0),
      to: target,
      at: now + (options?.delay ?? 0),
      span: options?.duration ?? motion.grow,
      scene: options?.keep ? null : scene,
    };
    tweens.set(id, known);
  } else if (known.to !== target) {
    known.from = value(known, now);
    known.to = target;
    known.at = now;
    known.span = motion.follow;
  }
  if (now < known.at + known.span && known.from !== known.to) redraw(cx, 16);
  return value(known, now);
}

/**
 * A figure that counts up to its value, and to each new one: `tween` rounded for showing.
 * @param {string} id @param {number} target @param {Context} cx
 * @param {{ decimals?: number, from?: number, delay?: number, keep?: boolean }} [options]
 */
export const count = (id, target, cx, options) => {
  const scale = 10 ** (options?.decimals ?? 0);
  return Math.round(tween(id, target, cx, options) * scale) / scale;
};
