// The app's building blocks: the pieces the window and every space repeat, so a change here changes all of them.
//
// Controls come from "gpui-component" (Button, Input, Checkbox, Select, Table, charts and the rest), which draw
// from the theme in `theme.js`. What is here is layout, type and the few shapes the app has of its own.

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Button, Popover } from "gpui-base";
import { ShimmerText, Spinner } from "gpui-component";
import { arrived, enter, motion } from "./motion.js";
import { depth, dim, frame, radius, sans, shade, shape, space, tone, type } from "./theme.js";
import { back, emit, on } from "./lib/bus.js";
import { SOURCES, agent, files, updates } from "./lib/brain.js";
import { ago } from "./lib/format.js";
import { phone } from "host";
import { platform } from "os";
// The system's own menu on a phone (`host.menu`). A namespace, so a copy of the app on an older phone app, which has
// none, still loads and draws its own.
import * as host from "host";

// The timings and the ways things move are in `motion.js`.
export { motion };

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {(event: import("gpui-kit").ClickEvent, cx: Context) => void} OnClick */

/**
 * What anything that can be pressed does while it is held down: it gives, a little. Every button here has it;
 * give it to your own with `.active(pressed)`.
 * @param {import("gpui-kit").NativeElement} style
 */
export const pressed = (style) => style.opacity(dim.pressed);

/**
 * Makes a surface laid over something else take the pointer: a press or a scroll on it ends there. GPUI hands both
 * to what lies under it too, so without this a click on a panel over a space also presses the link under the panel.
 * What is inside the surface still gets them first. Put it on every panel, card or column drawn over other content,
 * and only while it is shown: what lies behind a solid surface gets no pointer at all, so one kept in the layout
 * while hidden (`invisible()`, opacity 0) leaves everything behind it dead.
 * A surface that moves with a finger takes the scroll itself (`scrolled`): on a phone a finger's pan arrives as one.
 * @template {import("gpui-kit").Element} E @param {E} el
 * @param {(event: import("gpui-kit").ScrollWheelEvent, cx: Context) => void} [scrolled] @returns {E}
 */
export const solid = (el, scrolled) => {
  const stop = (/** @type {unknown} */ _event, /** @type {Context} */ cx) => cx.stop_propagation();
  const scroll =
    scrolled === undefined
      ? stop
      : (/** @type {import("gpui-kit").ScrollWheelEvent} */ event, /** @type {Context} */ cx) => {
          scrolled(event, cx);
          cx.stop_propagation();
        };
  // What lies behind is not under the pointer at all: a scroll area there took a scroll in its capture phase before
  // this surface heard of it (a conversation behind the phone's list of a tab scrolled instead of the list).
  return el.occlude().on_mouse_down("left", stop).on_mouse_down("right", stop).on_scroll_wheel(scroll);
};

/**
 * On a phone, the bottom of the sheet: the home bar inside it (`home`, none while the keyboard covers it) and the
 * radius of its bottom corners (`round`), concentric with the screen's a gutter in. Something set into the bottom of
 * the sheet a gap in is concentric with it at `round` less the gap. On a Mac, nothing and a box's radius.
 * @returns {{ home: number, round: number }}
 */
/**
 * On a phone, how far the prompt field stands from the sheet's sides and its bottom: the same both ways, so the pill
 * is concentric with the sheet's rounded bottom corners (their radius less the pill's, 25). Its bottom is the sheet's
 * own edge, over the home bar: `mb(-sheetFoot().home)` on what holds it. With the keyboard up, the sheet's margin.
 */
export const fieldInset = () => Math.max(space.md, sheetFoot().round - 25);

/** The bar of tabs floating over the bottom of a phone's sheet (`dock` in phone.js): how tall its pill is, and the room kept over it. */
export const DOCK = { tall: 60, gap: 6, actionGap: 10 };
/** A full chat lines up with the entire dock, including a separate action. The sheet already has a gutter. */
export const composerInset = () => Math.max(0, space.lg - frame.gutter);
export const composerHeight = () => DOCK.tall;
/**
 * Where that bar stands: `bottom`, how far its pill is above the screen's bottom edge, and `lift`, how far above that
 * edge what must stay clear of it ends (a prompt field, the end of a page). Both 0 on a Mac, sideways with the sidebar
 * beside the sheet, and while the keyboard is up, when the bar is away. @returns {{ bottom: number, lift: number }}
 */
export const dockFoot = () => {
  const edges = phone();
  if (edges === null || edges.keyboard > 0 || window.viewport_size().width >= 820) return { bottom: 0, lift: 0 };
  const bottom = Math.max(space.sm, edges.bottom - space.md);
  return { bottom, lift: bottom + DOCK.tall + DOCK.gap };
};

export const sheetFoot = () => {
  const edges = phone();
  if (edges === null || edges.keyboard > 0) return { home: 0, round: radius.box };
  return { home: Math.max(0, edges.bottom - frame.gutter), round: Math.max(radius.box, edges.cornerBottom - frame.gutter) };
};

/**
 * Follows a finger's pan along one axis ("x" across, "y" up and down), from the scroll events a phone makes of it:
 * where it has got to, and on release whether it was flung and which way. GPUI locks a pan to its first direction,
 * so a pan across never moves what follows pans up and down. `begin` decides at the first step whether the pan is
 * this one's; what comes after a release (the fling's coasting) is not.
 */
export class Pan {
  /** @param {"x" | "y"} axis */
  constructor(axis) {
    this.axis = axis;
    /** The pan being followed: how far it has come, its last few steps, and whether it is known to be this one's. @type {{ travel: number, steps: [number, number][], decided: boolean } | undefined} */
    this.pan = undefined;
  }

  /**
   * @param {import("gpui-kit").ScrollWheelEvent} event
   * @param {(toward: number, event: import("gpui-kit").ScrollWheelEvent) => boolean} begin Whether a pan that starts
   * toward this side (+1 right or down, -1 left or up) is followed.
   * @returns {{ travel: number } | { travel: number, flung: number } | undefined} Where the finger is while it holds;
   * on release also `flung`: +1 or -1 for a quick flick that way, 0 for a slow let go. Undefined for what is not followed.
   */
  step(event, begin) {
    const now = Date.now();
    if (event.touch_phase === "started") this.pan = { travel: 0, steps: [], decided: false };
    const pan = this.pan;
    if (pan === undefined) return undefined;
    // A finger that catches a fling starts without moving: its first movement says which way it goes.
    if (!pan.decided) {
      const still = event.delta.x === 0 && event.delta.y === 0;
      if (still && (event.touch_phase === "started" || event.touch_phase === "moved")) return undefined;
      const along = event.delta[this.axis];
      if (along === 0 || !begin(Math.sign(along), event)) return (this.pan = undefined);
      pan.decided = true;
    }
    pan.travel += event.delta[this.axis];
    pan.steps = [...pan.steps.filter(([at]) => now - at <= FLICK_WINDOW), [now, pan.travel]];
    if (event.touch_phase === "started" || event.touch_phase === "moved") return { travel: pan.travel };
    this.pan = undefined;
    if (event.touch_phase === "cancelled") return { travel: 0, flung: 0 };
    const [first] = pan.steps;
    const speed = now > first[0] ? (pan.travel - first[1]) / (now - first[0]) : 0;
    return { travel: pan.travel, flung: Math.abs(speed) >= FLICK ? Math.sign(speed) : 0 };
  }
}

/** A release faster than this, in points a millisecond, is a flick: it goes where it was flung, however far it came. */
const FLICK = 0.35;
/** The steps a release's speed is measured over, in milliseconds. */
const FLICK_WINDOW = 90;

/**
 * An icon: a Lucide name ("trash"), tinted with the surrounding text colour; or a drawing of the app's own, by its
 * path from the app's root ending in `.svg` ("spaces/gym/icon.svg"), tinted the same way; or, ending in
 * `.svg#original`, that drawing in its own colours (a logo). A space names its own with `export const icon =
 * "./icon.svg"`, from its folder (`main.js` turns it into the path from the root).
 * @param {string} name @param {number} [size]
 */
export const icon = (name, size = 16) => {
  if (name.endsWith(".svg#original")) return image(name.slice(0, -"#original".length)).w(size).h(size).flex_none();
  return svg(name.endsWith(".svg") ? name : `icons/${name}.svg`).w(size).h(size).flex_none();
};

/** Body text. @param {string} value @param {Context} cx */
export const text = (value, cx) => div().text_size(type.body).text_color(tone(cx).fg).child(value);

/** Secondary text. @param {string} value @param {Context} cx */
export const muted = (value, cx) => div().text_size(type.ui).text_color(tone(cx).muted).child(value);

/**
 * A shortcut written as a Mac writes it ("⌘N", "⌥⌘Z"), as the keyboard in front of the person says it: unchanged on a
 * Mac, "Ctrl+N" and "Ctrl+Alt+Z" on Windows and Linux, where the app binds Ctrl for ⌘ (`secondary-`).
 * @param {string} mac
 */
export const keys = (mac) => {
  if (platform() === "macos") return mac;
  const names = { "⌃": "Ctrl", "⌘": "Ctrl", "⌥": "Alt", "⇧": "Shift" };
  const held = new Set([...mac].filter((one) => one in names).map((one) => names[one]));
  const key = [...mac].filter((one) => !(one in names)).join("");
  return ["Ctrl", "Alt", "Shift"].filter((name) => held.has(name)).concat(key).join("+");
};

/** A keyboard shortcut beside the thing it does, such as "⌘N". @param {string} mac @param {Context} cx */
export const shortcut = (mac, cx) =>
  // A phone has no keyboard to press them on.
  phone() !== null ? div() : div().flex_none().text_size(type.small).text_color(tone(cx).faint).child(keys(mac));

/** How tall a row of a navigation list is: taller on a phone, where a finger chooses it. */
export const ROW = phone() === null ? 32 : 40;

/**
 * A row of a navigation list: an icon, a label, and whatever trails it (a time, a count, a shortcut). With `inset`
 * and no icon, the row keeps an icon's room, so its label lines up with the rows of the list that have one.
 *
 * The icon keeps its place whatever the width: with `rail` the list is only as wide as its icons, the label and
 * what trails it fade out, and the label becomes the row's tooltip.
 *
 * `actions` is what the pointer brings out in place of what trails the row, such as a button that opens a menu;
 * `engaged` keeps it out while that menu is open. With `busy` the label shimmers: the agent is working there.
 *
 * @param {{ id: string, glyph?: string, inset?: boolean, label: string, selected?: boolean, rail?: boolean,
 *   trailing?: Element | null, actions?: Element | null, engaged?: boolean, busy?: boolean, remote?: boolean, onClick: OnClick }} row
 * @param {Context} cx
 */
export const navRow = (
  { id, glyph, inset = false, label, selected = false, rail = false, tip = true, trailing = null, actions = null, engaged = false, busy = false, remote = false, onClick },
  cx,
) => {
  const colors = tone(cx);
  const swap = actions !== null && !rail;
  return Button.new(id)
    .group(id)
    .flex()
    .flex_none()
    .w_full()
    .h(ROW)
    .px(space.md)
    .gap(space.sm)
    .items_center()
    .justify_start()
    .rounded(radius.control)
    .text_size(type.body)
    .text_color(colors.fg)
    .when(selected, (el) => el.bg(colors.glass).shadow(depth(cx).glass))
    .when(!selected, (el) => el.cursor_pointer().hover((style) => style.bg(colors.hover)).active(pressed))
    .when(rail && tip, (el) => el.tooltip(label))
    .on_click(onClick)
    .when(Boolean(glyph) && !remote, (el) => el.child(icon(glyph ?? "", 16).text_color(selected ? colors.fg : colors.muted)))
    // A space that lives on another computer: its own icon, with a small dot as the only hint (`shown.js`).
    .when(Boolean(glyph) && remote, (el) =>
      el.child(
        div()
          .relative()
          .flex_none()
          .size(16)
          .child(icon(glyph ?? "", 16).text_color(selected ? colors.fg : colors.muted))
          .child(div().absolute().right(-2).bottom(-2).size(7).rounded_full().bg(colors.accent)),
      ),
    )
    .when(!glyph && inset, (el) => el.child(div().flex_none().size(16)))
    .child(
      div()
        .id(`${id}-label`)
        .flex_1()
        .min_w_0()
        .truncate()
        .opacity(rail ? 0 : 1)
        .transition("opacity", motion.fade)
        // A newline pasted into a name would double the row.
        .child(busy ? ShimmerText.new(String(label).replace(/\s*\n\s*/g, " ")).id(`${id}-busy`) : String(label).replace(/\s*\n\s*/g, " ")),
    )
    .when(trailing !== null || swap, (el) =>
      el.child(
        h_flex()
          .id(`${id}-trailing`)
          .relative()
          .flex_none()
          .h(22)
          .min_w(22)
          .items_center()
          .justify_end()
          .opacity(rail ? 0 : 1)
          .transition("opacity", motion.fade)
          .when(trailing !== null, (el) =>
            el.child(
              h_flex()
                .items_center()
                .when(engaged, (el) => el.opacity(0))
                .when(swap, (el) => el.group_hover(id, (style) => style.opacity(0)))
                .child(trailing),
            ),
          )
          .when(swap, (el) =>
            el.child(
              div()
                .absolute()
                .top_0()
                .right_0()
                .opacity(engaged ? 1 : 0)
                .group_hover(id, (style) => style.opacity(1))
                .child(actions),
            ),
          ),
      ),
    );
};

/**
 * The small label over a group of navigation rows. It keeps its height in a rail, so the rows under it stay put.
 * @param {string} label @param {Context} cx @param {boolean} [rail]
 */
export const navLabel = (label, cx, rail = false) =>
  div()
    .id(`label-${label}`)
    .flex_none()
    .px(space.md)
    .pt(18)
    .pb(6)
    .truncate()
    .text_size(type.small)
    .font_medium()
    .text_color(tone(cx).faint)
    .opacity(rail ? 0 : 1)
    .transition("opacity", motion.fade)
    .child(label);

/**
 * A square button that shows only an icon. Give it a `.tooltip("…")` that says what it does. `size` makes it
 * bigger, for a thumb: the square and its icon in points.
 * @param {string} id @param {string} glyph @param {OnClick} onClick @param {Context} cx
 * @param {{ box: number, mark: number }} [size]
 */
export const iconButton = (id, glyph, onClick, cx, size = { box: 28, mark: 16 }) =>
  Button.new(id)
    .flex()
    .flex_none()
    .items_center()
    .justify_center()
    .size(size.box)
    .rounded(radius.control)
    .text_color(tone(cx).muted)
    .cursor_pointer()
    .hover((style) => style.bg(tone(cx).hover).text_color(tone(cx).fg))
    .active(pressed)
    .on_click(onClick)
    .child(icon(glyph, size.mark));

/**
 * A rounded control that holds a few words: a choice that opens a menu, a suggestion. Add its content with
 * `.child(...)`.
 * @param {string} id @param {Context} cx
 */
export const pill = (id, cx) =>
  Button.new(id)
    .flex()
    .flex_none()
    .items_center()
    .justify_center()
    .gap(6)
    .h(30)
    .px(space.md)
    .rounded_full()
    .border(1)
    .border_color(tone(cx).line)
    .bg(tone(cx).panel)
    .text_size(type.ui)
    .text_color(tone(cx).muted)
    .cursor_pointer()
    .hover((style) => style.bg(tone(cx).raised).text_color(tone(cx).fg))
    .active(pressed);

/**
 * The surface of a menu: what a `Popover` from "gpui-base" shows as its `content`. Add `menuItem`s as children.
 * Say which menu it is and whether it is open, and it comes in each time it opens: down from its trigger, or
 * with `above` up from it.
 * @param {Context} cx @param {{ id: string, open: boolean, above?: boolean }} [options]
 */
export const menu = (cx, options) =>
  v_flex()
    .p(6)
    .rounded(14)
    .bg(tone(cx).menu)
    .shadow(depth(cx).menu)
    .text_color(tone(cx).fg)
    .when(options !== undefined, (el) =>
      el.map(enter(`${options?.id}-menu`, cx, { keep: true, shown: options?.open, order: 0, rise: options?.above ? 6 : -6 })),
    );

/**
 * One choice of a menu. `chosen` marks the one in force; `danger` the one that cannot be taken back.
 * @param {{ id: string, glyph?: string, label: string, chosen?: boolean, danger?: boolean, onClick: OnClick }} item
 * @param {Context} cx
 */
export const menuItem = ({ id, glyph, label, chosen = false, danger = false, onClick }, cx) => {
  const colors = tone(cx);
  return Button.new(id)
    .flex()
    .flex_none()
    .w_full()
    .h(30)
    .px(space.sm)
    .gap(space.sm)
    .items_center()
    .justify_start()
    .rounded(radius.control)
    .text_size(type.ui)
    .text_color(danger ? colors.bad : colors.fg)
    .cursor_pointer()
    .hover((style) => style.bg(danger ? colors.badSoft : colors.raised))
    .active(pressed)
    .on_click(onClick)
    .when(Boolean(glyph), (el) => el.child(icon(glyph ?? "", 15).text_color(danger ? colors.bad : colors.muted)))
    .child(div().flex_1().min_w_0().truncate().child(label))
    .when(chosen, (el) => el.child(icon("check", 14).text_color(colors.accent)));
};

/**
 * What a field keeps of its phone attachments: a pick for each time the "+" was used and what it chose is not in yet.
 * `count` is how many files it chose, 0 while they are only being chosen; `failed` waits for Retry with the same bytes.
 * @typedef {{ count: number, failed?: boolean, upload?: (wanted: () => boolean) => Promise<import("./lib/brain.js").Upload[]> }} PhotoPick
 * @typedef {{ open: boolean, picks: PhotoPick[] }} PhotoState
 */

/** The phone says how many were chosen before it has read them: a video in iCloud is fetched first. The last pick is the
 * one whose picker was open. Call it from `init`. @param {Context} cx @param {PhotoState} state */
export const followPhotos = (cx, state) => on(cx, "photos-chosen", (message) => {
  const last = state.picks.at(-1);
  if (last?.count === 0) last.count = message?.count ?? 1;
});
/** How many files are on their way. @param {PhotoState} state */
export const photosComing = (state) => state.picks.reduce((sum, pick) => sum + (pick.failed ? 0 : pick.count), 0);
/** Gives up the pick the tile at `index` belongs to. @param {PhotoState} state @param {number} index @param {Context} cx */
export const stopPhotos = (state, index, cx) => {
  const gone = state.picks.filter((pick) => !pick.failed).find((pick) => (index -= pick.count) < 0);
  state.picks = state.picks.filter((pick) => pick !== gone);
  cx.notify();
};

/**
 * What a field's "+" does on a phone: the system's own menu (as the "+" of the Claude and ChatGPT apps) of where an
 * attachment comes from, the photo library (several at once), the camera or Files, each the system's own picker,
 * which keeps the picked bytes in the field until upload succeeds or the person discards them. Where the phone has no such menu (before iOS 17.4, or an
 * older phone app) it is drawn here instead. `state` is the view's own `{ open: false }`; `button` is the "+" itself,
 * which needs no click of its own. On a Mac the "+" opens the Mac's dialog (`files.pick`) instead: use this only where
 * `phone()` is not null. The "+" never waits for a picker or an upload: iOS says nothing of a picker that was swiped
 * away, so what is only being chosen shows nothing, and pressing "+" again starts over. What was chosen shows as tiles
 * in the field (`photosComing`) until it is in, and can be stopped there (`stopPhotos`).
 * @param {string} id @param {PhotoState} state @param {Element} button
 * @param {(files: import("./lib/brain.js").Upload[], cx: Context) => void} onPicked @param {Context} cx
 */
export const photoMenu = (id, state, button, onPicked, cx) => {
  const failed = state.picks.find((one) => one.failed);
  /** @param {PhotoPick} mine @param {Context} cx @param {"library" | "camera" | "files"} [source] none on Retry: the same bytes and receipt id, not a second camera session */
  const run = (mine, cx, source) => {
    const wanted = () => state.picks.includes(mine);
    state.open = false;
    cx.notify();
    cx.spawn(async (cx) => {
      /** @type {import("./lib/brain.js").Upload[] | undefined} */
      let picked = undefined;
      try {
        if (source) mine.upload = (await files.photoUpload(source)) ?? undefined;
        if (!mine.upload || !wanted()) return; // the picker was closed, or this pick was given up
        mine.count ||= 1;
        cx.notify();
        const kept = await mine.upload(wanted);
        if (wanted()) picked = kept;
      } catch (error) {
        if (!wanted()) return;
        if (mine.upload) mine.failed = state.open = true; // Retry beside this field; closing it keeps the selection
        else emit("action-error", { text: `Could not pick an attachment: ${error instanceof Error ? error.message : String(error)}. Tap + to try again.` });
      } finally {
        if (!mine.failed) state.picks = state.picks.filter((one) => one !== mine);
        cx.notify();
      }
      if (picked?.length) onPicked(picked, cx);
      else if (picked) emit("action-error", { text: "No file was accepted. Tap + and choose a different file." });
    });
  };
  /** @param {Context} cx @param {"library" | "camera" | "files"} source */
  const pick = (cx, source) => {
    // One still choosing is over: a phone has one picker at a time, and an older one never says it was swiped away.
    state.picks = [...state.picks.filter((one) => one.count > 0), { count: 0 }];
    run(/** @type {PhotoPick} */ (state.picks.at(-1)), cx, source);
  };
  if (failed) {
    return Popover.new(`${id}-failed`).open(state.open).anchor("bottom_left")
      .on_open_change((open, cx) => { state.open = open; cx.notify(); })
      .trigger(div().size(36).flex().items_center().justify_center().text_color(tone(cx).warn).child(icon("circle-alert", 19)))
      .content(menu(cx).w(200)
        .child(menuLabel("Attachment not added", cx))
        .child(menuItem({ id: `${id}-retry`, label: "Retry upload", onClick: (_e, cx) => {
          if (!failed.failed) return; // a second tap sends it once
          failed.failed = false;
          run(failed, cx);
        } }, cx))
        .child(menuItem({ id: `${id}-discard`, label: "Discard selection", onClick: (_e, cx) => {
          state.picks = state.picks.filter((one) => one !== failed); state.open = false; cx.notify();
        } }, cx)));
  }
  const take = (/** @type {"library" | "camera" | "files"} */ source) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => pick(cx, source);
  // A phone app with the system's menu: the Popover below only shows if that menu cannot open.
  const native = typeof host.menu === "function";
  /** The "+" pressed: the system's menu from where it is, else the one drawn here. @param {any} event @param {Context} cx */
  const press = (event, cx) => {
    const at = event?.bounds;
    if (!native || at === undefined) return;
    cx.spawn(async (cx) => {
      try {
        const chosen = await host.menu(at, SOURCES);
        if (chosen === "library" || chosen === "camera" || chosen === "files") pick(cx, chosen);
      } catch {
        state.open = true;
        cx.notify();
      }
    });
  };
  return Popover.new(id)
    .open(state.open)
    // With the system's menu it opens only when that one could not: its own trigger's click would open it over it.
    .on_open_change((open, cx) => {
      if (open && native) return;
      state.open = open;
      cx.notify();
    })
    .anchor("bottom_left")
    .trigger(div().id(`${id}-plus`).on_mouse_up("left", press).child(button))
    .content(
      menu(cx, { id, open: state.open, above: true })
        .w(200)
        .child(menuItem({ id: `${id}-library`, glyph: "image", label: "Photo library", onClick: take("library") }, cx))
        .child(menuItem({ id: `${id}-camera`, glyph: "camera", label: "Camera", onClick: take("camera") }, cx))
        .child(menuItem({ id: `${id}-files`, glyph: "folder", label: "Files", onClick: take("files") }, cx)),
    );
};

/** The small label over a group of choices in a menu. @param {string} label @param {Context} cx */
export const menuLabel = (label, cx) =>
  div().px(space.sm).pt(space.sm).pb(space.xs).text_size(type.tiny).font_medium().text_color(tone(cx).faint).child(label);

/**
 * A question in the middle of the window: what `window.open_dialog(() => …)` shows. The window draws the surface
 * and dims what is behind it; this is what goes on it. The colours are taken when the dialog is opened, because it
 * is drawn after the handler that opened it has returned: `const look = { colors: tone(cx), shadows: depth(cx) }`.
 * A field in a dialog needs a state made in `init`: one made in the handler does not live to be drawn.
 * @param {{ colors: ReturnType<typeof tone>, shadows: ReturnType<typeof depth> }} look
 * @param {string} title @param {string | null} words
 * @returns {Element} Add a field, and a `dialogActions` row with the buttons, as children.
 */
export const dialog = ({ colors }, title, words) =>
  v_flex()
    .w(360)
    .gap(space.md)
    .child(div().text_size(15).font_semibold().text_color(colors.fg).child(title))
    .when(Boolean(words), (el) =>
      el.child(div().text_size(type.ui).line_height(1.5).text_color(colors.muted).child(words ?? "")),
    );

/**
 * A button with words on it, in the app's own colours. `kind` is "main" for the one filled action of a view,
 * "danger" for one that cannot be taken back, and "quiet" for everything else.
 * @param {{ id: string, label: string, glyph?: string, kind?: "main" | "danger" | "quiet", disabled?: boolean,
 *   onClick: OnClick, holds?: string[] }} button `holds` are all the words it can say, so it keeps the widest's width.
 * @param {Context} cx
 */
export const button = (spec, cx) => dialogButton({ colors: tone(cx), shadows: depth(cx) }, spec);

/**
 * The same button for a dialog, which is drawn when the `cx` of the handler that opened it is gone: it takes the
 * colours instead (see `dialog`).
 * @param {{ colors: ReturnType<typeof tone>, shadows: ReturnType<typeof depth> }} look
 * @param {{ id: string, label: string, glyph?: string, kind?: "main" | "danger" | "quiet", disabled?: boolean,
 *   onClick: OnClick, holds?: string[] }} button `holds` are all the words it can say, so it keeps the widest's width.
 */
export const dialogButton = ({ colors, shadows }, { id, label, glyph, kind = "quiet", disabled = false, onClick, holds }) =>
  Button.new(id)
    // A button whose words change ("Copy link", then "Copied") keeps the width of the longest, so nothing beside it moves.
    .when(Boolean(holds), (el) =>
      el.min_w(Math.ceil(Math.max(...[label, ...(holds ?? [])].map((words) => window.measure_text(words, { size: type.ui, family: sans, weight: 500 }).width))) + 28 + (glyph ? 20 : 0)),
    )
    .disabled(disabled)
    .flex()
    .flex_none()
    .items_center()
    .justify_center()
    .gap(6)
    .h(30)
    .px(14)
    .rounded(radius.control)
    .text_size(type.ui)
    .font_medium()
    .when(kind === "main", (el) => el.bg(colors.accent).text_color(colors.onAccent).shadow(shadows.action))
    .when(kind === "danger", (el) => el.bg(colors.bad).text_color(colors.onAccent))
    .when(kind === "quiet", (el) => el.bg(colors.raised).text_color(colors.fg))
    .when(disabled, (el) => el.opacity(dim.disabled))
    .when(!disabled, (el) => el.cursor_pointer().hover((style) => style.opacity(dim.hover)).active(pressed).on_click(onClick))
    .when(Boolean(glyph), (el) => el.child(icon(glyph ?? "", 14)))
    .child(label);

/** The row of buttons that ends a dialog, the main one last. @param {Element[]} buttons */
export const dialogActions = (buttons) => h_flex().w_full().pt(space.xs).justify_end().gap(space.sm).children(buttons);

/**
 * The frame of a space: a column in the middle of the sheet, under a title. As it comes it is as wide as text
 * reads well (760), for a list, a form or a log. With `wide` it takes up to 1120, for a space that shows several
 * things at once: lay those out with `columns`, so they stand side by side in a wide window and under each other in
 * a narrow one. Where the title and its actions do not fit on one line, as on a phone, the actions go under it: the
 * title keeps room for its words. A phone's sheet is narrow, so the column keeps a smaller margin there.
 * @param {string} title @param {string | null} subtitle @param {Context} cx
 * @param {{ wide?: boolean, actions?: Element[] }} [options] `actions` stand at the right of the title.
 * @returns {Element} Add the space's content with `.child(...)`.
 */
/** The least room a page's title keeps beside its actions before they go under it. */
const TITLE = 200;
/**
 * A page's margin at the sides: a phone's sheet is narrow, and its own edge is already a gutter from the screen's,
 * so there the column keeps less, and starts closer to the top.
 */
export const MARGIN = phone() === null ? space.xl : space.md;

/**
 * How wide the sheet is, in points: what a space has to lay itself out in. It is the window less the sidebar, which
 * main.js knows (`setSheet`, each time it draws), and the whole window where nothing sets it (the agent's `look`,
 * which draws a space alone). Spaces sized themselves by the window before, so with the sidebar open in a narrow
 * window their columns and tables ran past the sheet's right edge, and `look` at a phone's 386 points drew the Mac's
 * layout (2026-11-20).
 * @type {number | undefined}
 */
let sheet;
/** @param {number | undefined} width */
export const setSheet = (width) => {
  sheet = width;
};
export const sheetWidth = () => sheet ?? window.viewport_size().width;
/** A sheet narrower than this is laid out as a phone's: closer columns, less room inside a card. */
const NARROW_SHEET = 520;
/** The sheet is narrow: a phone's, or a narrow window's, or a look at a phone's width. */
export const narrow = () => phone() !== null || sheetWidth() < NARROW_SHEET;
/** A page's margin at the sides, for the sheet it is on (`MARGIN` on a Mac, less on a narrow sheet). */
export const margin = () => (narrow() ? space.md : space.xl);
/**
 * On a phone the menu button floats in the sheet's top-left corner (main.js): its box, and its inset from the sheet's
 * top and left edges. A page's title stands on the same line, beside it, so no band above the sheet holds it.
 */
export const MENU_BUTTON = { box: 36, inset: 8, mark: 18 };
/**
 * The disc under a button that floats over a phone's sheet (the menu button, the closed notch): the sheet's own
 * colour, so a page's text never shows through it, with no outline and no shadow. Give it its size and position,
 * and the button inside it `colors.raised`, the light wash that makes it a soft disc. @param {number} box @param {Context} cx
 */
export const afloat = (box, cx) =>
  div()
    .flex_none()
    .size(box)
    .rounded_full()
    .bg(tone(cx).pane);
/** How far a page's first line moves right on a phone to clear the menu button. */
const LEAD = phone() === null ? 0 : MENU_BUTTON.inset + MENU_BUTTON.box + space.xs - MARGIN;

/**
 * A title on a phone: one line in the middle of the top, between the menu button and Ask, cut with an ellipsis when
 * it is longer than the room there. Never wrapped, never wider than its line, whatever the space names itself; while
 * the way back's pill takes the middle, the title stands on the line under it. @param {string} title @param {Context} cx
 */
const phoneTitle = (title, cx) =>
  h_flex()
    .w_full()
    .min_w_0()
    .justify_center()
    .when(wayBack === null, (el) => el.px(LEAD).min_h(MENU_BUTTON.box).items_center())
    .when(wayBack !== null, (el) => el.pt(MENU_BUTTON.box + space.xs))
    .child(div().min_w_0().truncate().text_size(type.body + 3).font_semibold().text_color(tone(cx).fg).child(title));

/**
 * The title of a space that fills the sheet (`fill`), which draws no `page`: the same title, in the same place, as a
 * page's, the subtitle muted beside it on a Mac and under it on a phone. Use it rather than a title of the space's own.
 * @param {string} title @param {string | null} subtitle @param {Context} cx
 */
export const fillTitle = (title, subtitle, cx) =>
  LEAD > 0
    ? v_flex()
        .w_full()
        .flex_none()
        .px(margin())
        .pt(space.sm)
        .pb(space.md)
        .gap(space.xs)
        .child(phoneTitle(title, cx))
        .when(Boolean(subtitle), (el) => el.child(h_flex().w_full().justify_center().child(div().min_w_0().truncate().child(muted(subtitle ?? "", cx)))))
    : h_flex()
        .w_full()
        .flex_none()
        .px(margin())
        .pt(28)
        .pb(space.md)
        .items_end()
        .gap(space.md)
        .child(div().flex_none().text_size(type.title).font_semibold().text_color(tone(cx).fg).child(title))
        .when(Boolean(subtitle), (el) => el.child(div().min_w_0().truncate().pb(3).child(muted(subtitle ?? "", cx))));

export const page = (title, subtitle, cx, options) =>
  v_flex()
    .w_full()
    .max_w(options?.wide ? 1120 : 760)
    .mx_auto()
    .px(margin())
    // The way back takes the room above the title, so the title stays about where it is.
    // On a phone the title's line is the menu button's: as tall as it, and level with it.
    .pt(phone() !== null ? space.sm : wayBack !== null ? 6 : 28)
    .pb(space.xl)
    .gap(phone() === null ? Math.max(shape.gap, space.lg) : space.md)
    .child(
      v_flex()
        .w_full()
        .gap(4)
        // On a phone the way back has the menu button's line, beside it, and the title the line under it.
        .when(wayBack !== null, (el) =>
          // On a phone it is the glass pill in the middle of the top (`main.js`).
          LEAD > 0 ? el : el.child(backLink(wayBack ?? "", cx)),
        )
        .child(
          h_flex()
            .w_full()
            .flex_wrap()
            .items_end()
            .gap(space.md)
            .child(
              v_flex()
                .flex_1()
                .min_w(TITLE)
                .gap(space.xs)
                .child(LEAD > 0 ? phoneTitle(title, cx) : div().text_size(type.title).font_semibold().text_color(tone(cx).fg).child(title))
                .when(Boolean(subtitle), (el) => el.child(muted(subtitle ?? "", cx))),
            )
            // How fresh a space that updates itself is: on the title's line, at its end, before the page's actions.
            // No line of its own, so a space looks the same with an updater as without.
            // On a phone the title's line has no room: an updater that fails says so under the title instead (below),
            // and a pull down updates it.
            .when(fresh !== null && LEAD === 0, (el) => el.child(div().flex_none().pb(4).child(freshness(fresh?.space ?? "", fresh?.state, cx, { compact: true }))))
            // On a phone the title's line is the menu button's and Ask's, so the actions take a line of their own.
            .when(LEAD === 0, (el) => el.children(options?.actions ?? [])),
        )
        .when(LEAD > 0 && typeof fresh?.state?.error === "string" && !fresh.state.running, (el) =>
          el.child(div().w_full().pt(space.xs).child(freshness(fresh?.space ?? "", fresh?.state, cx))),
        )
        .when(LEAD > 0 && (options?.actions?.length ?? 0) > 0, (el) =>
          el.child(h_flex().w_full().flex_wrap().gap(space.sm).pt(space.xs).children(options?.actions ?? [])),
        ),
    );

/**
 * Where the link the person followed came from, while the sheet shows where it led: the title of the step before.
 * `page` draws it above its title as the way back; `null` draws none. Set by main.js as the sheet turns.
 * @type {string | null}
 */
let wayBack = null;

/** @param {string | null} title */
export const setWayBack = (title) => {
  wayBack = title;
};

/**
 * How fresh the space in sight is, for a space that updates itself: `page` draws it beside its title, so no space
 * draws a refresh button, a "last updated" line or an updater's error of its own. Set by main.js as the sheet turns
 * and as the updater's state changes; `null` draws nothing (home, Settings, a space without an updater).
 * @type {{ space: string, state: import("./lib/brain.js").Updating } | null}
 */
let fresh = null;

/** @param {{ space: string, state: import("./lib/brain.js").Updating } | null} value */
export const setFresh = (value) => {
  fresh = value;
};

/** A failing updater's error as one readable line. @param {string} error */
const firstLine = (error) => error.charAt(0).toUpperCase() + error.split("\n")[0].slice(1, 220);

/**
 * How fresh a space that updates itself is, and the ways to update it now (also ⌘R) or to have a failing updater
 * fixed. `compact` is the one line a space of one screen shows in its corner, the error in its tooltip.
 * @param {string} id The space @param {import("./lib/brain.js").Updating | undefined} state @param {Context} cx
 * @param {{ compact?: boolean }} [options]
 */
export const freshness = (id, state, cx, options) => {
  const colors = tone(cx);
  const row = h_flex().items_center().gap(6).text_size(type.small).font_features("tnum").text_color(colors.faint);
  if (state === undefined) return row;
  if (state.running) return row.child(ShimmerText.new("Updating").id("fresh-running").text_size(type.small));
  const now = (/** @type {string} */ words, /** @type {string} */ tip) =>
    Button.new("fresh-update")
      .flex()
      .items_center()
      .gap(6)
      .px(4)
      .py(2)
      .ml(-4)
      .rounded(radius.small)
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover).text_color(colors.fg))
      .active(pressed)
      .on_click(() => updates.run(id))
      .tooltip(tip)
      .child(icon("refresh-cw", 12))
      .child(words);
  const hint = phone() === null ? `  ${keys("⌘R")}` : "";
  if (state.error === null)
    return row.child(
      now(
        state.okAt === null ? "Update now" : ago(state.okAt) === "now" ? "Updated just now" : `Updated ${ago(state.okAt)} ago`,
        `${state.cadence === null ? "Update now" : `Update now. It updates ${state.cadence}.`}${hint}`,
      ),
    );
  const stale = state.okAt === null ? "Not updating" : `Not updated for ${ago(state.okAt)}`;
  const fix = () =>
    agent.here(
      id,
      `This space's updater (spaces/${id}/update.js) fails: ${state.error}\nFind out why, fix it and run it again with run_update. If it needs something from me, such as a key, ask.`,
      { shown: "Fix the update" },
    );
  if (options?.compact)
    return row.text_color(colors.warn).child(now(stale, `${firstLine(state.error)}\nTry again${hint}`).text_color(colors.warn));
  return h_flex()
    .flex_wrap()
    .items_center()
    .gap(space.sm)
    .child(h_flex().items_center().gap(6).text_size(type.small).text_color(colors.warn).child(icon("triangle-alert", 13)).child(stale))
    .child(div().flex_1().min_w(TITLE).text_size(type.small).text_color(colors.muted).truncate().child(firstLine(state.error)))
    .child(pill("fresh-retry", cx).h(24).on_click(() => updates.run(id)).child(icon("refresh-cw", 12)).child("Try again"))
    .child(pill("fresh-fix", cx).h(24).on_click(fix).child(icon("sparkles", 12)).child("Have it fixed"));
};

/** "‹ Life": back along the trail, to where the link was followed from. @param {string} title @param {Context} cx */
export const backLink = (title, cx) =>
  h_flex()
    .id("page-back")
    .self_start()
    .h(22)
    .ml(-4)
    .pl(2)
    .pr(8)
    .gap(2)
    .items_center()
    .rounded(radius.control)
    .text_size(type.ui)
    .text_color(tone(cx).muted)
    .cursor_pointer()
    .hover((style) => style.text_color(tone(cx).fg).bg(tone(cx).raised))
    .on_click(() => back())
    .child(icon("chevron-left", 15))
    .child(div().max_w(320).truncate().child(title));

/**
 * Parts of a page side by side, as many as fit: each `column` takes an equal share and is never narrower than
 * `min`, so in a narrow window they wrap under each other. Give the main part a larger `grow`.
 * @param {Element[]} parts Made with `column(...)`.
 */
export const columns = (parts) => h_flex().w_full().flex_wrap().items_start().gap(shape.gap).children(parts);

/**
 * One part of `columns`: a stack of its own. Add its content with `.child(...)`.
 * @param {{ min?: number, grow?: number }} [options] `min` is its narrowest width (300), `grow` its share (1). A
 * sheet narrower than that (a phone's, or a narrow window's with the sidebar open) gives it what it has: the sheet's
 * width less a page's margins.
 */
export const column = (options) => {
  const min = Math.min(options?.min ?? 300, Math.max(240, sheetWidth() - 2 * (margin() + 8)));
  return v_flex()
    .flex_grow(options?.grow ?? 1)
    .flex_shrink(1)
    .flex_basis(min)
    .min_w(min)
    .gap(shape.gap);
};

/** A bordered block that holds related rows. One per group, never one inside another. @param {Context} cx */
export const group = (cx) =>
  v_flex().w_full().rounded(radius.box).border(1).border_color(tone(cx).line).bg(tone(cx).panel).overflow_hidden();

/** One row of a group. @param {Context} cx */
export const row = (cx) =>
  h_flex().w_full().min_h(44).px(space.md).gap(space.md).items_center().text_size(type.body).text_color(tone(cx).fg);

/** A hairline between rows. @param {Context} cx */
export const rule = (cx) => div().h(1).w_full().flex_none().bg(tone(cx).line);

/**
 * One line of Settings: what it is, a quiet line under it that says what it changes, and its control at the end (a
 * `toggle` or `picker` from parts.js, a `button`). Put the ones that belong together in a `settingsGroup`.
 * @param {{ title: string, words?: string | null, control?: Element | null, below?: Element | null, leading?: Element | null }} spec
 * `below` stands under the line, across its width: the steps of signing in, a field that opened. `leading` stands
 * before the title: a mark, such as a provider's.
 * @param {Context} cx
 */
/** The least room a setting's words keep beside its control before the control goes under them. */
const WORDS = 180;

export const setting = ({ title, words, control, below, leading }, cx) =>
  v_flex()
    .w_full()
    .px(space.md)
    .py(10)
    .gap(space.sm)
    .child(
      h_flex()
        .w_full()
        .min_h(30)
        .flex_wrap()
        .items_center()
        .gap(space.md)
        .when(Boolean(leading), (el) => el.child(leading ?? div()))
        .child(
          v_flex()
            .flex_1()
            // A control too wide to leave the words room beside it, on a phone, goes under them.
            .min_w(WORDS)
            .gap(2)
            .child(div().text_size(type.body).text_color(tone(cx).fg).child(title))
            .when(Boolean(words), (el) =>
              el.child(div().text_size(type.small).line_height(1.4).text_color(tone(cx).muted).child(words ?? "")),
            ),
        )
        .when(Boolean(control), (el) => el.child(h_flex().flex_none().items_center().gap(space.sm).child(control ?? div()))),
    )
    .when(Boolean(below), (el) => el.child(below ?? div()));

/**
 * Settings that belong together: a `group` of `setting`s with a hairline between them, under a title when given.
 * @param {string | null} title @param {Element[]} settings @param {Context} cx
 */
export const settingsGroup = (title, settings, cx) =>
  v_flex()
    .w_full()
    .gap(space.sm)
    .when(Boolean(title), (el) =>
      el.child(div().px(space.xs).text_size(type.small).font_medium().text_color(tone(cx).muted).child(title ?? "")),
    )
    .child(group(cx).children(settings.flatMap((one, index) => (index === 0 ? [one] : [rule(cx), one]))));

/** The icon that stands for a file, by what its name ends with. @param {string} name */
const fileGlyph = (name) => {
  const end = name.split(".").pop()?.toLowerCase() ?? "";
  if (["pdf", "doc", "docx", "txt", "md", "rtf", "pages"].includes(end)) return "file-text";
  if (["xls", "xlsx", "csv", "numbers"].includes(end)) return "table";
  if (["mp4", "mov", "m4v", "webm"].includes(end)) return "film";
  if (["mp3", "m4a", "wav", "aiff"].includes(end)) return "music";
  if (["zip", "gz", "tar", "dmg"].includes(end)) return "archive";
  return "file";
};

/**
 * Files attached to a message, as a strip of square tiles: a picture is its own tile, any other file an icon over
 * its name. With `onRemove` each tile has a cross in its corner that takes it off. It takes the colours rather
 * than `cx`, so the rows of a scroller can use it too; where a file is being attached, give it the `cx` as well,
 * and each tile lands as it is added.
 * @param {{ src: string, name: string, image: boolean, tile?: string }[]} files
 * @param {ReturnType<typeof tone>} colors
 * @param {{ size?: number, onRemove?: (index: number, cx: Context) => void, cx?: Context, waiting?: number, sending?: number, onStop?: (index: number, cx: Context) => void }} [options]
 * `size` is a tile's side, 56 as it comes; `waiting` is how many files are still being kept, each an empty tile with
 * a spinner after the others, so a paste or a drop shows at once. `sending` is how many of a phone's own are on their
 * way after those, each with a cross that gives them up (`onStop`): a long video may take minutes. `row: true` keeps them on one row (the caller scrolls it).
 */
export const attachments = (files, colors, options) => {
  const side = options?.size ?? 56;
  const cx = options?.cx;
  // In a prompt field the tiles stay on one row, which its strip scrolls sideways: wrapped, ten photos ran over the
  // field's own controls.
  return (options?.row ? h_flex().flex_nowrap() : h_flex().flex_wrap())
    .gap(space.sm)
    .children(
      files.map((file, index) =>
        div()
          .relative()
          .flex_none()
          .size(side)
          .rounded(radius.box)
          .overflow_hidden()
          .when(cx !== undefined, (el) => {
            const here = cx !== undefined && arrived(`tile-${file.src}`, cx, { keep: true });
            return el
              .id(`tile-${file.src}`)
              .size(here ? side : 0)
              .opacity(here ? 1 : 0)
              .spring("width", motion.land)
              .spring("height", motion.land)
              .transition("opacity", motion.fade);
          })
          .when(!(file.image && file.tile), (el) =>
            el
              .flex()
              .flex_col()
              .items_center()
              .justify_center()
              .gap(4)
              .px(4)
              .border(1)
              .border_color(colors.line)
              .bg(colors.sunken)
              .child(icon(file.folder ? "folder" : file.image ? "image" : fileGlyph(file.name), Math.round(side * 0.34)).text_color(colors.muted))
              .child(div().w_full().truncate().text_center().text_size(9).text_color(colors.muted).child(file.name)),
          )
          .when(Boolean(file.image && file.tile), (el) => el.child(image(file.tile ?? "").size(side).rounded(radius.box)))
          .when(options?.onRemove !== undefined, (el) =>
            el.child(
              Button.new(`detach-${file.src}`)
                .absolute()
                .top(3)
                .right(3)
                .flex()
                .items_center()
                .justify_center()
                .size(16)
                .rounded_full()
                .bg(file.image && file.tile ? shade.fill : colors.raised)
                .text_color(file.image && file.tile ? shade.ink : colors.muted)
                .cursor_pointer()
                .hover((style) => style.text_color(file.image && file.tile ? shade.ink : colors.fg))
                .on_click((_event, cx) => options?.onRemove?.(index, cx))
                .child(icon("x", 10)),
            ),
          ),
      ),
    )
    .children(
      Array.from({ length: (options?.waiting ?? 0) + (options?.sending ?? 0) }, (_, index) =>
        div()
          .relative()
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .size(side)
          .rounded(radius.box)
          .border(1)
          .border_color(colors.line)
          .bg(colors.sunken)
          .child(Spinner.new().size("xsmall").color(colors.muted))
          .when(index >= (options?.waiting ?? 0) && options?.onStop !== undefined, (el) =>
            el.child(
              Button.new(`stop-file-${index}`)
                .absolute().top(0).right(0).size(28).flex().items_center().justify_center()
                .text_color(colors.muted).cursor_pointer()
                .on_click((_event, cx) => options?.onStop?.(index - (options?.waiting ?? 0), cx))
                .child(icon("x", 12)),
            ),
          ),
      ),
    );
};
