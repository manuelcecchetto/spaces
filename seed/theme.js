// The app's look in one place: colours for light and dark, depth, type and shape. Change a value here and every view
// that reads it follows; nothing else in the app writes a colour or a shadow.
//
// These values are a neutral starting point, not a style to imitate. They are what the app wears until the person
// says how they want it to look; then this file becomes theirs (change it whole, in both light and dark, and write
// what they said in DESIGN.md). A new space takes its look from here by reading the theme, so it follows whatever
// this file says. Do not copy these particular colours, boxes or sizes into a space as if they were the design.
//
// The window is glass: the system blurs whatever is behind it, and these colours are laid over that. A colour's last
// two hex digits are its opacity, so `#ffffff14` is white at 8%.
//
// There are two layers. The chrome (the sidebar, and the notch over a space) sits directly on the glass. What is read
// (a conversation, a space) sits on the sheet, which is nearly opaque so text stays calm over any desktop.
//
// A space can have a look of its own, which the whole window wears while it is open, and a page of its own drawn
// behind its sheet or the whole window: see `Look` and `wear` below.

import { theme as applyTheme } from "host";

const dark = {
  /** The tint over the whole window. The chrome sits on it. */
  window: "#151517c4",
  /** The sheet: the surface content is read on. */
  pane: "#1b1b1ef4",
  /** A box that stands out from the sheet: the prompt field, a group, a card. */
  panel: "#232326",
  /** A quiet filled area: a bubble, a chip, a pressed control. */
  raised: "#ffffff14",
  /** What a control takes on under the pointer. */
  hover: "#ffffff0d",
  /** The faintest fill, for what sits inside a card: a chip, an icon's tile, a small control, an empty track. */
  wash: "#ffffff0f",
  /** A recessed area: tool output, a code block, the tray under the prompt field. */
  sunken: "#00000038",
  /** A piece of the chrome that is lifted off the glass: the selected row of the sidebar. */
  glass: "#ffffff17",
  /** Menus and popovers, which must hide what is under them. */
  menu: "#29292d",
  line: "#ffffff12",
  lineStrong: "#ffffff21",
  fg: "#ededf0",
  muted: "#a3a3ad",
  faint: "#6f6f7a",
  /** The one colour: the main action, links, focus. */
  accent: "#5b8def",
  accentSoft: "#5b8def33",
  /** Behind selected text: the accent, strong enough to see on the glass. */
  selection: "#5b8def66",
  onAccent: "#ffffff",
  ok: "#5fd38d",
  okSoft: "#5fd38d1f",
  bad: "#ff6b6b",
  badSoft: "#ff6b6b14",
  warn: "#e5c07b",
  /**
   * Colours that tell kinds of data apart: the series of a chart, the categories of a list. Not for decoration:
   * a thing gets one because it is a kind among others. Take them in order.
   */
  series: ["#5b8def", "#74dcae", "#9d7bf5", "#f2c46d", "#e57bb8", "#56c9d6"],
  /** Minigolf's course (examples/minigolf): the green, its wooden rails, a bunker, a pond, the cup, a ball. */
  golfTurf: "#1f5c36",
  golfTurfEdge: "#2a7445",
  golfWall: "#8b5e34",
  golfSand: "#c8a76a",
  golfWater: "#2c6fae",
  golfCup: "#0a0f0c",
  golfBall: "#ffffff",
};

const light = {
  window: "#f1f1efd9",
  pane: "#fffffff2",
  panel: "#ffffff",
  raised: "#0000000d",
  hover: "#0000000a",
  wash: "#0000000a",
  sunken: "#00000008",
  glass: "#ffffffd9",
  menu: "#ffffff",
  line: "#00000012",
  lineStrong: "#0000001f",
  fg: "#1c1c1f",
  muted: "#62626a",
  faint: "#8e8e97",
  accent: "#2f6fe4",
  accentSoft: "#2f6fe42b",
  selection: "#2f6fe440",
  onAccent: "#ffffff",
  ok: "#1f9d55",
  okSoft: "#1f9d5517",
  bad: "#d93b3b",
  badSoft: "#d93b3b12",
  warn: "#a86b00",
  series: ["#2f6fe4", "#1f9d55", "#d9822b", "#8f55d9", "#d9487a", "#1f9aa8"],
  golfTurf: "#3f9a5b",
  golfTurfEdge: "#4fae6b",
  golfWall: "#8b5e34",
  golfSand: "#e6cf95",
  golfWater: "#4a92d8",
  golfCup: "#123020",
  golfBall: "#ffffff",
};

// Depth is light, not decoration: an edge of light along the top of whatever is lifted, and a soft shadow under it.
// These are the only shadows in the app. Each is a list for `.shadow(...)`.
const darkDepth = {
  /** The sheet on the glass. */
  sheet: [
    { inset: true, y: 1, color: "#ffffff0d" },
    { spread: 1, color: "#00000052" },
    { y: 10, blur: 30, color: "#0000003d" },
  ],
  /** A panel on the sheet: the prompt field, a card. */
  card: [
    { inset: true, y: 1, color: "#ffffff0f" },
    { y: 1, blur: 2, color: "#00000033" },
    { y: 8, blur: 24, spread: -8, color: "#00000052" },
  ],
  /** A lifted piece of chrome: the selected row, a pill. */
  glass: [
    { inset: true, y: 1, color: "#ffffff1c" },
    { y: 1, blur: 3, color: "#0000003d" },
  ],
  /** A menu over everything. */
  menu: [
    { inset: true, y: 1, color: "#ffffff14" },
    { spread: 1, color: "#00000066" },
    { y: 16, blur: 48, color: "#00000080" },
  ],
  /** The filled main action. */
  action: [
    { inset: true, y: 1, color: "#ffffff47" },
    { y: 2, blur: 8, color: "#5b8def59" },
  ],
  /** Around the field that has the keyboard, with `card` under it. */
  focus: [
    { inset: true, y: 1, color: "#ffffff0f" },
    { spread: 3, color: "#5b8def33" },
    { y: 8, blur: 24, spread: -8, color: "#00000052" },
  ],
};

const lightDepth = {
  sheet: [
    { spread: 1, color: "#0000000f" },
    { y: 8, blur: 28, color: "#0000001a" },
  ],
  card: [
    { y: 1, blur: 2, color: "#0000000f" },
    { y: 8, blur: 24, spread: -8, color: "#0000001f" },
  ],
  glass: [
    { y: 1, blur: 2, color: "#00000014" },
    { spread: 1, color: "#0000000d" },
  ],
  menu: [
    { spread: 1, color: "#00000014" },
    { y: 16, blur: 48, color: "#00000033" },
  ],
  action: [
    { inset: true, y: 1, color: "#ffffff52" },
    { y: 2, blur: 8, color: "#2f6fe452" },
  ],
  focus: [
    { spread: 3, color: "#2f6fe42b" },
    { y: 8, blur: 24, spread: -8, color: "#0000001f" },
  ],
};

/** Text sizes in pixels. */
export const type = { tiny: 11, small: 12, ui: 13, body: 14, prose: 14.5, title: 22, stat: 24, display: 28, hero: 32 };
/** Corner radii in pixels. */
export const radius = { small: 6, control: 8, box: 12, card: 16, field: 20, bubble: 20 };
/** Distances in pixels. */
export const space = { xs: 4, sm: 8, md: 12, lg: 20, xl: 32 };
/** The window's own measures: the row of its traffic lights, and the glass left around the sheet. */
export const frame = { band: 44, gutter: 8 };
/**
 * How the parts of a space are drawn, beyond colour: what a look changes so that one person's spaces do not look
 * like everyone's. `parts.js` reads it where it draws.
 *   card      "fill": a box a step off the sheet; "outline": a hairline box on the sheet; "none": no box, a rule
 *             under the heading and space between
 *   pad       the room inside a card
 *   gap       between cards, and between the tiles of a strip
 *   figure    the size of a figure in the strip, and `weight` its weight (400 regular, 600 bold)
 *   label     "plain" as written, or "caps": small capitals, the label of an instrument
 *   heading   the weight of a card's heading, and `ink` "muted" or "fg"
 *   row       the height of a row of a table or a list
 *   bar       the corner of a bar; `track` true draws the empty part of each bar
 *   numbers   "sans", or "mono": figures in the fixed-width face, so columns line up
 */
export const shape = {
  card: /** @type {"fill" | "outline" | "none"} */ ("fill"),
  pad: 16,
  gap: 12,
  figure: 24,
  weight: 400,
  label: /** @type {"plain" | "caps"} */ ("plain"),
  heading: 400,
  ink: /** @type {"muted" | "fg"} */ ("muted"),
  row: 40,
  bar: 8,
  track: true,
  numbers: /** @type {"sans" | "mono"} */ ("sans"),
  /**
   * The bar of tabs at the bottom of a phone: "native" is iOS's own Liquid Glass tab bar on iOS 26 and later, wearing
   * the app's icons (the drawn one elsewhere); "drawn" is the app's own, which a look restyles like everything else.
   * A restyle that wants the bar in its own style sets "drawn".
   */
  dock: /** @type {"drawn" | "native"} */ ("native"),
};

/** The family everything is set in: the system's own here. A font file put in `fonts/` can be named instead. */
export let sans = ".SystemUIFont";
/** The family for paths, commands and times. */
export let mono = "Menlo";

/** The look the window wears now: the app's own, or the open space's laid over it (`wear`). */
let worn = { dark, light, darkDepth, lightDepth, radius: { ...radius }, sans, mono, shape: { ...shape } };
/** The app's own look, which every other starts from. */
const own = worn;

/** The colours of the appearance the system is in. @param {import("gpui-kit").Context} cx */
export const tone = (cx) => (cx.theme().is_dark ? worn.dark : worn.light);

/** The shadows of the appearance the system is in. @param {import("gpui-kit").Context} cx */
export const depth = (cx) => (cx.theme().is_dark ? worn.darkDepth : worn.lightDepth);

// Colours and fades that are the same in every palette, kept here so that no view writes one itself (`checks.json`
// refuses a colour written where it is drawn). They are values like the rest: change them here.
/** No colour at all: a fill that must be there and not show. */
export const clear = "#00000000";
/** What the glass reads as where nothing is behind the window: a phone, a picture of a space. @param {import("gpui-kit").Context} cx */
export const paper = (cx) => (cx.theme().is_dark ? "#000000" : "#ffffff");
/** A veil over the window under what stands in front of it. */
export const scrim = "#00000059";
/** A dark patch over a picture, and what is written on it. */
export const shade = { fill: "#000000a6", ink: "#ffffff" };
/** How much of its ink a control keeps under the pointer, while held, and while it cannot be used. */
export const dim = { hover: 0.88, pressed: 0.62, disabled: 0.45 };

/** The same colours as the tokens the native controls draw from: buttons, text editing, markdown, menus, charts. */
const tokens = (c) => ({
  colors: {
    // Nothing native paints the window; `main.js` lays `window` and `pane` over the glass itself.
    background: "#00000000",
    foreground: c.fg,
    surface: c.menu,
    surface_foreground: c.fg,
    primary: c.accent,
    primary_foreground: c.onAccent,
    secondary: c.raised,
    secondary_foreground: c.fg,
    muted: c.raised,
    muted_foreground: c.muted,
    accent: c.raised,
    accent_foreground: c.fg,
    destructive: c.bad,
    destructive_foreground: "#ffffff",
    border: c.line,
    input: c.lineStrong,
    ring: c.accent,
    selection: c.selection,
  },
  radius: { sm: radius.small, md: radius.control, lg: radius.box },
  typography: { sans, mono, md: { size: type.body } },
});

/**
 * A space's own look, which the whole window wears while the space is open, and a space within it too unless it has
 * one of its own. The space's `main.js` exports it as `theme` and names only what differs from the app's:
 *
 *   export const theme = { dark: { accent: "#e5709b", window: "#2a1822c4" }, light: { accent: "#c94f7c" }, radius: { card: 24 } };
 *
 * `dark` and `light` take any of the colours above. What was in the accent's colour (`accentSoft`, the series colour
 * that is the accent, the glow of the main action and of focus) takes a new accent's unless it is given too.
 * `shadows` takes lists like `depth`'s, by appearance. `radius`, `sans` and `mono` replace the app's. A value that
 * is not a colour, a number or a name is left out. `shape` changes how the parts are drawn (see `shape` above).
 *
 * `backdrop` names a page of the space's `web/` folder, `"backdrop.html"`, that is the background of the space's
 * sheet: a photograph, a gradient of many stops, a shader on a WebGL canvas, a video, cut to the sheet's corners.
 * `{ page: "backdrop.html", window: true }` puts it behind the whole window instead, the sidebar's glass included.
 * It is a background, not a view: it takes no clicks, and the sheet's `pane` colour (and for the whole window the
 * `window` colour) lies over it, so the look makes those as see-through as it should show, keeping text readable
 * over it. The page includes `spaces.js` like any page and is told the look the same way, light and dark. A space
 * within takes it along unless it names its own, or `"none"`.
 * @typedef {{ dark?: Partial<typeof dark>, light?: Partial<typeof light>,
 *   shadows?: { dark?: Partial<typeof darkDepth>, light?: Partial<typeof lightDepth> },
 *   radius?: Partial<typeof radius>, sans?: string, mono?: string, shape?: Partial<typeof shape>,
 *   backdrop?: string | { page: string, window?: boolean } }} Look
 */

const COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** @param {unknown} value @returns {value is string} */
const isColor = (value) => typeof value === "string" && COLOR.test(value);
/** A colour in `to`'s hue if it is in `from`'s, keeping its own opacity. @param {string} value @param {string} from @param {string} to */
const follow = (value, from, to) => (value.slice(0, 7).toLowerCase() === from.slice(0, 7).toLowerCase() ? to.slice(0, 7) + value.slice(7) : value);

/** One appearance's colours with a look's laid over them. @param {typeof dark} base @param {unknown} given */
function paint(base, given) {
  /** @type {Record<string, any>} */
  const look = given !== null && typeof given === "object" ? given : {};
  const accent = isColor(look.accent) ? look.accent : base.accent;
  /** @type {Record<string, any>} */
  const next = { ...base };
  for (const [name, value] of Object.entries(base)) {
    if (name === "series") continue;
    if (isColor(look[name])) next[name] = look[name];
    else if (typeof value === "string") next[name] = follow(value, base.accent, accent);
  }
  next.series =
    Array.isArray(look.series) && look.series.length > 0 && look.series.every(isColor)
      ? [...look.series]
      : base.series.map((/** @type {string} */ value) => follow(value, base.accent, accent));
  return /** @type {typeof dark} */ (next);
}

/** One appearance's shadows for a look: those in the accent's colour take the new accent's, and the look's own replace them. */
function lift(/** @type {Record<string, any[]>} */ base, /** @type {string} */ from, /** @type {string} */ to, /** @type {unknown} */ given) {
  /** @type {Record<string, any[]>} */
  const next = {};
  for (const [name, list] of Object.entries(base)) next[name] = list.map((shadow) => (isColor(shadow.color) ? { ...shadow, color: follow(shadow.color, from, to) } : shadow));
  if (given !== null && typeof given === "object")
    for (const [name, list] of Object.entries(given))
      if (name in base && Array.isArray(list) && list.every((shadow) => shadow !== null && typeof shadow === "object" && isColor(shadow.color))) next[name] = list;
  return next;
}

/** A look's shape laid over another, each value only when it is of the same kind. @param {typeof shape} base @param {unknown} given */
function shaped(base, given) {
  /** @type {Record<string, any>} */
  const next = { ...base };
  if (given !== null && typeof given === "object")
    for (const [name, value] of Object.entries(given)) if (name in base && typeof value === typeof next[name]) next[name] = value;
  return /** @type {typeof shape} */ (next);
}

/** The key under which the look worn now was handed to the host, so the same look is not handed over twice. */
let handed = "";

/**
 * The look the window would wear with `layers` laid over the app's own, worked out but not put on: for `between`.
 * @param {(Look | undefined)[]} layers
 */
export function compose(layers) {
  let next = own;
  for (const layer of layers) {
    if (layer === null || typeof layer !== "object") continue;
    const darkColors = paint(next.dark, layer.dark);
    const lightColors = paint(next.light, layer.light);
    /** @type {Record<string, number>} */
    const corners = { ...next.radius };
    for (const [name, value] of Object.entries(layer.radius ?? {})) if (name in corners && typeof value === "number" && value >= 0) corners[name] = value;
    const family = (/** @type {unknown} */ value, /** @type {string} */ fallback) => (typeof value === "string" && value.trim() !== "" ? value : fallback);
    next = {
      dark: darkColors,
      light: lightColors,
      darkDepth: /** @type {typeof darkDepth} */ (lift(next.darkDepth, next.dark.accent, darkColors.accent, layer.shadows?.dark)),
      lightDepth: /** @type {typeof lightDepth} */ (lift(next.lightDepth, next.light.accent, lightColors.accent, layer.shadows?.light)),
      radius: /** @type {typeof radius} */ (corners),
      sans: family(layer.sans, next.sans),
      mono: family(layer.mono, next.mono),
      shape: shaped(next.shape, layer.shape),
    };
  }
  return next;
}

/** The look worn now, as `compose` gives it: where a change of look starts from. */
export const wornNow = () => worn;

/** A colour's red, green, blue and opacity, 0 to 255. @param {string} color */
const channels = (color) => [1, 3, 5, 7].map((at) => (at < color.length ? parseInt(color.slice(at, at + 2), 16) : 255));
/** The colour `share` of the way from `from` to `to`. @param {string} from @param {string} to @param {number} share */
const mix = (from, to, share) => {
  if (!isColor(from) || !isColor(to)) return share < 0.5 ? from : to;
  const a = channels(from);
  const b = channels(to);
  const out = a.map((value, at) => Math.round(value + (b[at] - value) * share));
  // An opaque colour keeps six digits: a view may add its own opacity to one (`${colors.ok}24`).
  return `#${(out[3] === 255 ? out.slice(0, 3) : out).map((value) => value.toString(16).padStart(2, "0")).join("")}`;
};
/** Shadows on their way: the same shapes mix, others change half way. @param {any[]} from @param {any[]} to @param {number} share */
const mixShadows = (from, to, share) =>
  from.length === to.length && from.every((one, at) => Boolean(one.inset) === Boolean(to[at].inset))
    ? from.map((one, at) => {
        const other = to[at];
        /** @type {Record<string, any>} */
        const out = { ...other, color: mix(one.color, other.color, share) };
        for (const name of ["x", "y", "blur", "spread"]) out[name] = (one[name] ?? 0) + ((other[name] ?? 0) - (one[name] ?? 0)) * share;
        return out;
      })
    : share < 0.5
      ? from
      : to;

/**
 * A look `share` of the way from one composed look to another: colours, shadows and corners in between, the families
 * changing half way. What the introduction wears while one look becomes the next, so the window changes rather than
 * cuts. @param {ReturnType<typeof compose>} from @param {ReturnType<typeof compose>} to @param {number} share
 */
export function between(from, to, share) {
  /** @param {Record<string, any>} a @param {Record<string, any>} b */
  const colors = (a, b) => {
    /** @type {Record<string, any>} */
    const out = { ...b };
    for (const [name, value] of Object.entries(b))
      out[name] = name === "series" ? value.map((/** @type {string} */ one, /** @type {number} */ at) => mix(a.series[at] ?? one, one, share)) : mix(a[name], value, share);
    return out;
  };
  /** @param {Record<string, any[]>} a @param {Record<string, any[]>} b */
  const shadows = (a, b) => Object.fromEntries(Object.entries(b).map(([name, list]) => [name, mixShadows(a[name] ?? list, list, share)]));
  return {
    dark: /** @type {typeof dark} */ (colors(from.dark, to.dark)),
    light: /** @type {typeof light} */ (colors(from.light, to.light)),
    darkDepth: /** @type {typeof darkDepth} */ (shadows(from.darkDepth, to.darkDepth)),
    lightDepth: /** @type {typeof lightDepth} */ (shadows(from.lightDepth, to.lightDepth)),
    radius: /** @type {typeof radius} */ (Object.fromEntries(Object.entries(to.radius).map(([name, value]) => [name, Math.round((from.radius[name] ?? value) + (value - (from.radius[name] ?? value)) * share)]))),
    sans: share < 0.5 ? from.sans : to.sans,
    mono: share < 0.5 ? from.mono : to.mono,
    shape: share < 0.5 ? from.shape : to.shape,
  };
}

/**
 * Puts on a look: the app's own, with each of `layers` laid over it in turn (the looks of the spaces the open one
 * is within, the outermost first, then its own). With none, or none with a look, the app's own. Every view is
 * drawn again, so call it from `init`, an event handler or a task, never from `render`, and only when the place
 * changes: the same look twice does nothing. `native` false leaves the native controls (text fields, markdown,
 * menus, charts) as they are: their colours are the whole app's at once, so the picture `look.js` takes of a space
 * must not change them under the person's window.
 * @param {(Look | undefined)[]} layers @param {boolean} [native]
 */
export function wear(layers, native = true) {
  wearComposed(compose(layers), native);
}

/** Puts on a look `compose` or `between` worked out. @param {ReturnType<typeof compose>} next @param {boolean} [native] */
export function wearComposed(next, native = true) {
  const key = `${native}:${JSON.stringify(next)}`;
  if (key === handed) return;
  handed = key;
  worn = next;
  // The sizes and families are read where they are imported, so they change in place.
  Object.assign(radius, next.radius);
  sans = next.sans;
  mono = next.mono;
  Object.assign(shape, next.shape);
  if (native) applyTheme({ light: tokens(next.light), dark: tokens(next.dark) });
}

/** Hands the app's own look to the host, which keeps it in step with the system's appearance. Call it from `init`. */
export function installTheme() {
  wear([]);
}
