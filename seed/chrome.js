// What the window's parts share (`main.js`, `sidebar.js`, `row-menus.js`, `phone.js`): measures of the chrome and
// small helpers about places and names. Sizes several files outside the window share are `layout.js`.

import { platform } from "os";

/** @typedef {import("./main.js").Place} Place */

/** What follows a finger is drawn where the finger is, at once. */
export const HELD = 0;
/** The height kept free at the end of a space while a question is pinned over the sheet's bottom (`pinned`). */
export const ROOM = 56;
/** How far a space in the sidebar stands in from the one it is within. */
export const INDENT = 20;
/** The width of a space's menu, and how long "Hold to delete" is held before the space goes. */
export const MENU = 216;
/**
 * Windows and Linux draw their own title bar above the window's content, with its buttons, so there are no traffic
 * lights to keep clear of and nothing to drag the window by in the content: a drag area there is a caption to the
 * system, which takes the clicks of what lies over it (`window_control_area`), the sidebar's button among them. Only a
 * Mac's window is drawn under a see-through title bar.
 */
export const WINDOWS = platform() !== "macos";
/** Names in a line: "Diet", "Diet and Habits", "Diet, Habits and Sleep". @param {string[]} list */
export const names = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
/** An id as a page is given it. @param {unknown} id */
export const key = (id) => (id === undefined || id === null || id === "" ? undefined : String(id));
/** Whether two places are the same one. @param {Place} a @param {Place} b */
export const same = (a, b) =>
  Boolean(a.home) === Boolean(b.home) && a.space === b.space && (a.page ?? undefined) === (b.page ?? undefined) && key(a.id) === key(b.id);
/**
 * Whether the pointer, at `at`, is on its way from `from` to a box to the right: inside the triangle between `from`
 * and the box's near edge, a little taller than the box.
 * @param {import("gpui-kit").Point} from @param {import("gpui-kit").Point} at @param {import("gpui-shell").ElementBounds} box
 */
export function toward(from, at, box) {
  const top = { x: box.x, y: box.y - 8 };
  const bottom = { x: box.x, y: box.y + box.height + 8 };
  const side = (/** @type {import("gpui-kit").Point} */ a, /** @type {import("gpui-kit").Point} */ b) =>
    (b.x - a.x) * (at.y - a.y) - (b.y - a.y) * (at.x - a.x);
  const one = side(from, top);
  const two = side(top, bottom);
  const three = side(bottom, from);
  return (one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0);
}
