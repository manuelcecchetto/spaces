// On a phone the only sources here are those passed on through the chosen computer.
// Spaces another computer shows on this one (`host.shown()`, `spaces.showOn` there): the default way this app lists
// them. Each is an ordinary row of the sidebar under its own name and icon, with a small dot on the icon as the only
// hint that it lives elsewhere; opening it draws the real space, from that computer, in the sheet (`SpaceFrom`).
//
// All of this is the app's choice, not the kernel's: group them, put them elsewhere, name them otherwise by changing
// this file. A name given here is this window's own (`local` key "shown-names": { "<row id>": "<name>" }) and never
// renames the space on the computer it lives on. Where each sits is this window's own too (`local` key "shown-places":
// { "<row id>": "<space id>" } for one space (empty string: keep at the top), { "side:<side id>": "<space id>" } for every space a computer shows,
// those it shows later included): a whole "Windows" section is a space of this computer with the PC's spaces within.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import * as components from "gpui-component";
import * as host from "host";
import { local } from "./lib/brain.js";
import { on } from "./lib/bus.js";
import { space, tone, type } from "./theme.js";

export const NAMES = "shown-names";

/** The row id of a shown space: never one of this computer's own space ids, which have no "~". */
export const shownId = (/** @type {string} */ side, /** @type {string} */ space) => `~${side}~${space}`;
export const isShown = (/** @type {string | undefined} */ id) => typeof id === "string" && id.startsWith("~");

// A phone can load a newer window than its runtime. A named import would stop
// the whole app before it can show even the paired source's own spaces.
const canEmbed = () => typeof components.SpaceFrom === "function" && typeof components.SpaceFromState === "function";

/**
 * What paired computers show here now, `[]` on a host without the primitive.
 * @returns {{ side: string, sideName: string, space: string, name: string, icon: string | null, fill?: boolean, within?: string | null, source?: string | null, online: boolean }[]}
 */
export const shownList = () => {
  const read = /** @type {any} */ (host).shown;
  if (typeof read !== "function" || !canEmbed()) return [];
  try {
    const list = read();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

/** The sheet's view of one shown space: the space itself, from where it lives. */
export class ShownSpace extends View {
  /** @param {{ side?: string, space?: string, name?: string }} props @param {import("gpui-kit").Context} cx */
  init(props, cx) {
    this.side = props?.side ?? "";
    this.space = props?.space ?? "";
    this.name = props?.name ?? this.space;
    /** @type {unknown} */
    this.state = undefined;
    this.problem = "";
    if (this.side === "" || this.space === "" || !canEmbed()) return;
    try {
      this.state = components.SpaceFromState(this.side, `spaces/${this.space}/main.js`);
    } catch (error) {
      this.problem = String(/** @type {any} */ (error)?.message ?? error);
    }
    // What is drawn stays when its computer goes to sleep; a press would then do nothing and say nothing.
    for (const name of ["shown", "computers"]) on(cx, name, (/** @type {unknown} */ _value, /** @type {import("gpui-kit").Context} */ cx) => cx.notify());
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    const colors = tone(cx);
    if (this.state !== undefined) {
      const from = shownList().find((one) => one.side === this.side && one.space === this.space);
      // Between the phone's two corner buttons at the top; at the foot on a desktop, where the notch holds the top.
      const away = from?.online === false && div().flex_none().w_full().py(space.xs).px(64).text_center().text_size(type.small).text_color(colors.muted)
        .child(`${from.sideName} is out of reach. Nothing here can be changed until it is back.`);
      const top = host.phone() !== null;
      return v_flex()
        .id(`shown-${this.side}-${this.space}`)
        .size_full()
        .when(away && top, (el) => el.child(away))
        .child(div().flex_1().min_h_0().w_full().child(components.SpaceFrom(/** @type {any} */ (this.state)).size_full()))
        .when(away && !top, (el) => el.child(away));
    }
    return v_flex()
      .id(`shown-${this.side}-${this.space}`)
      .size_full()
      .p(space.lg)
      .gap(space.xs)
      .child(div().text_size(type.title).text_color(colors.fg).child(this.name))
      .child(div().text_size(type.body).text_color(colors.muted).child(this.problem || "Not available here."));
  }
}

/** The local names this window gives shown spaces. @returns {Record<string, string>} */
export const shownNames = () => {
  const value = local.get(NAMES);
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
};

/** Gives a shown space a name in this window only; an empty name takes its own back. @param {string} id @param {string} name */
export const nameShown = (id, name) => {
  const names = { ...shownNames() };
  if (name.trim() === "") delete names[id];
  else names[id] = name.trim();
  local.set(NAMES, names);
};

export const PLACES = "shown-places";

/** Where this window puts shown spaces. @returns {Record<string, string>} */
export const shownPlaces = () => {
  const value = local.get(PLACES);
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
};

/**
 * Puts a shown space, or with `side:<id>` every space that computer shows, within one of this window's spaces;
 * Empty string pins a row at the top; null restores automatic placement. @param {string} key @param {string | null} within
 */
export const placeShown = (key, within) => {
  const places = { ...shownPlaces() };
  if (within === null) delete places[key];
  else places[key] = within;
  local.set(PLACES, places);
};

/**
 * A slot can be reused after Forget. Bind legacy choices to the first known
 * source and drop only that slot's moves if a different computer replaces it.
 * @param {{side:string, source?:string|null}[]} rows
 */
export const bindShownPlaces = (rows) => {
  const places = { ...shownPlaces() };
  let changed = false;
  for (const { side, source } of rows) {
    if (!source || places[`source:${side}`] === source) continue;
    if (places[`source:${side}`]) {
      const prefix = `~${side}~`;
      for (const [key, target] of Object.entries(places)) {
        if (key === `side:${side}` || key.startsWith(prefix) || String(target).startsWith(prefix)) delete places[key];
      }
    }
    places[`source:${side}`] = source;
    changed = true;
  }
  if (changed) local.set(PLACES, places);
};

/**
 * Use the viewer's tree, never writing inferred edges back as preferences.
 * Prefer moves to shared parents, then group remaining roots by computer.
 * @param {{ id:string, side?:string, remote?:boolean, sharedParent?:string|null }[]} entries
 * @returns {Record<string, { within: string }>}
 */
export const shownPlacement = (entries) => {
  const places = shownPlaces();
  const ids = new Set(entries.map((entry) => entry.id));
  const rows = entries.filter((entry) => entry.remote);
  /** @type {Record<string, {within:string}>} */
  const placed = {};
  /** @param {string} id @param {string | null | undefined} target */
  const attach = (id, target) => {
    if (!target || !ids.has(target) || placed[id] || places[id] === "") return;
    // A source move can invert one of our own edges. Don't lose the branch in a loop.
    for (let at = target; at; at = placed[at]?.within) if (at === id) return;
    placed[id] = { within: target };
  };
  for (const { id } of rows) attach(id, places[id]);
  for (const { id, side, sharedParent } of rows) if (side && sharedParent) attach(id, shownId(side, sharedParent));
  for (const { id, side } of rows) {
    const group = places[`side:${side}`];
    if (group && !group.startsWith(`~${side}~`)) attach(id, group);
  }
  return placed;
};
