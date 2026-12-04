// The window on a phone: the sheet under the status bar, the drawer that is the sidebar (or the sidebar beside the
// sheet on a phone wide enough, a foldable open), the floating buttons, and a finger's pan that moves the drawer.
//
// It is a part of the window (`main.js`), not a view of its own: `Phone(Base)` adds these methods to the window's
// class, so `this` is the window, with its state set in its `init`.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { HANG } from "./notch.js";
import { SIDE } from "./layout.js";
import Settings from "./settings.js";
import { app, follow } from "./lib/brain.js";
import { emit, linked, on } from "./lib/bus.js";
import { phone } from "host";
import { enter, motion } from "./motion.js";
import { depth, frame, paper, radius, scrim, space, tone, type } from "./theme.js";
import { MENU_BUTTON, afloat, sheetFoot, button, icon, iconButton, menu, pressed, solid } from "./ui.js";
import { HELD, ROOM, names, toward } from "./chrome.js";

/** @typedef {import("gpui-kit").Context} Context */
const GUTTER = frame.gutter;
/** A phone's screen at least this wide shows the sidebar beside the sheet, not as a drawer (a foldable sideways). */
const DOCKED = 820;
/** How far in from the screen's left edge a pan that pulls the drawer out starts, in points. */
const EDGE = 28;
/** On a phone, the gap between the status bar and the top of the sheet. */
const TOP = 0;

/** @param {any} Base */
export const Phone = (Base) =>
  class extends Base {
    /** On a phone wide enough for both (a foldable open and turned sideways), the sidebar stands beside the sheet. */
    docked() {
      return phone() !== null && window.viewport_size().width >= DOCKED;
    }

    /**
     * On a phone: the window as on the Mac, glass with the sheet on it, but the sheet takes the whole width and the
     * sidebar is a drawer, opened with the button at the top left and closed by choosing something in it or by a tap
     * beside it. A finger moves it too (`slide`): a pan to the right from the screen's left edge pulls it out, a pan to the left on it or
     * beside it pushes it back, and it follows the finger until it lets go. Everything stays clear of the status bar and the home bar (`edges`). The sheet ends a gutter from the
     * bottom of the screen with corners concentric with the screen's (its radius less the gutter), and what it shows
     * keeps clear of the home bar inside it; while the keyboard is up the sheet ends a gutter above it instead, so the
     * field being typed in and what is sent from it stay in sight. The notch of an open space rises from the bottom of
     * the sheet, where a thumb is, not from the camera's island (`notch.js`).
     * @param {{ top: number, bottom: number, left: number, right: number, cornerTop: number, cornerBottom: number }} edges @param {Context} cx
     */
    phone(edges, cx) {
      const colors = tone(cx);
      // The drawer is the full sidebar: a phone has the room for its labels, and no pointer to fly a rail out with.
      this.rail = false;
      // Wide enough (a foldable open and sideways), the sidebar is not a drawer: it stands beside the sheet as on a Mac.
      const docked = this.docked();
      // Choosing a space, a conversation or a section of Settings closes the drawer.
      const at = `${this.spaceId}|${this.chatId}|${this.section}`;
      if (this.drawer !== undefined && this.drawer !== at) this.drawer = undefined;
      const open = this.drawer !== undefined;
      const wide = SIDE + edges.left;
      // How much of the drawer is out, 0 to 1: where the finger holds it, or where it belongs.
      const out = docked ? 1 : this.pull === undefined ? (open ? 1 : 0) : Math.min(1, Math.max(0, this.pull / wide));
      // A space's web page stands over what the app draws on a phone: it steps aside while the drawer is out (`lib/page.js`).
      const over = out > 0 && !docked;
      if (over !== Boolean(this.drawerShown)) cx.timer.after(0, () => emit("drawer-shown", (this.drawerShown = over)));
      // Under a finger it is drawn where the finger is; let go, it glides from there to where it belongs.
      const follow = this.pull === undefined ? motion.glide : HELD;
      const slide = (/** @type {import("gpui-kit").ScrollWheelEvent} */ event, /** @type {Context} */ cx) => this.slide(event, wide, at, cx);
      const typing = edges.keyboard > 0;
      // The home bar, inside the bottom of the sheet; the keyboard covers it while it is up.
      const { home, round: bottom } = sheetFoot();
      const current = this.section === undefined ? this.spaces.find((entry) => entry.id === this.spaceId) : undefined;
      const mine = this.section !== undefined ? undefined : current === undefined ? this.chatId : this.along();
      const asking = this.asked.some((asked) => asked.chat !== mine);
      // A space's end scrolls clear of the notch, and of a question pinned over it.
      // The closed notch stands in the top right corner, so only a question pinned over the bottom needs room there.
      this.room = asking ? ROOM : 0;
      const statusHeight = linked() ? 0 : space.lg;
      const sheet = div()
        .flex_1()
        .min_h_0()
        .w_full()
        .rounded_t(radius.box)
        .rounded_b(bottom)
        .pt(statusHeight)
        .pb(home)
        .bg(colors.pane)
        .shadow(depth(cx).sheet)
        .overflow_hidden()
        .relative()
        .child(
          this.section === undefined && this.trail.length > 0
            ? this.levels(cx)
            : div()
                .size_full()
                .map(enter(`stage-${this.stage}`, cx, { order: 0, rise: 8 }))
                .child(this.section !== undefined ? this.settingsPane() : this.sheetChat()),
        )
        .when(statusHeight > 0, (el) => el.child(div().absolute().top_0().left_0().right_0().h(statusHeight)
          .flex().justify_center().items_center().text_size(type.small).text_color(colors.muted).child("Reconnecting…")))
        .child(this.parking(cx))
        .child(this.pinned(asking, cx, home + (current !== undefined ? HANG : 0)))
        // Closed, the notch is a button in the bottom-right corner; open, it takes the sheet's width.
        // A space that asks for no notch (`export const notch = false`) has none; a phone keeps its corner whatever place it names.
        .when(current !== undefined && current.notch !== "none", (el) => el.child(v_flex().absolute().inset_0().justify_end().items_end().child(this.notch)));
      return div()
        .size_full()
        .relative()
        // No desktop is blurred behind a phone's window: the glass's tint is laid over the paper of the appearance.
        .bg(paper(cx))
        .track_focus(this.focus)
        .on_action("go_back", (_event, cx) => this.back(cx))
        // A pan to the right from the left edge, that nothing in the sheet took, pulls the drawer out.
        .on_scroll_wheel(slide)
        .child(
          v_flex()
            .absolute()
            .inset_0()
            .bg(colors.window)
            // The sheet starts just under the status bar: the menu button floats in its corner rather than taking a
            // band of the screen's height above it.
            // Sideways there is no status bar above it, so it keeps the gutter it has on its other sides.
            .pt(Math.max(edges.top, docked ? GUTTER : 0) + TOP)
            .pb(typing ? edges.keyboard + GUTTER : GUTTER)
            .pl(docked ? wide : edges.left + GUTTER)
            .pr(edges.right + GUTTER)
            .child(sheet),
        )
        // Glass over what scrolls under it; a page's title stands beside it (`MENU_BUTTON` in ui.js).
        .when(!docked, (el) => el.child(
          afloat(MENU_BUTTON.box, cx)
            .absolute()
            .top(edges.top + TOP + statusHeight + MENU_BUTTON.inset)
            .left(edges.left + GUTTER + MENU_BUTTON.inset)
            .child(
              iconButton("phone-menu", "menu", (_event, cx) => {
                this.refreshPull.reset();
                this.drawer = at;
                cx.notify();
              }, cx, { box: MENU_BUTTON.box, mark: MENU_BUTTON.mark })
                .rounded_full()
                .text_color(colors.fg)
                .bg(colors.raised),
            ),
        ))
        // The way back, as ChatGPT's switch: a glass pill in the middle of the top, level with the menu button.
        .when(this.wayBackTitle() !== null, (el) =>
          el.child(
            h_flex()
              .absolute()
              .top(edges.top + TOP + statusHeight + MENU_BUTTON.inset)
              .left(docked ? wide : 0)
              .right(0)
              .justify_center()
              .child(
                div()
                  .flex_none()
                  .h(MENU_BUTTON.box)
                  .rounded_full()
                  .bg(colors.pane)
                  .child(
                    h_flex()
                      .id("phone-back")
                      .h_full()
                      .max_w(220)
                      .items_center()
                      .gap(4)
                      .pl(8)
                      .pr(14)
                      .rounded_full()
                      .bg(colors.raised)
                      .text_size(type.ui)
                      .font_medium()
                      .text_color(colors.fg)
                      .cursor_pointer()
                      .active(pressed)
                      .on_click(() => emit("back"))
                      .child(icon("arrow-left", 18))
                      .child(div().min_w_0().truncate().child(this.wayBackTitle() ?? "")),
                  ),
              ),
          ),
        )
        // A tap beside the open drawer closes it, and nothing under it.
        .child(
          // Hidden, it is still laid out (so it fades in from where it was) and must take no pointer: what is solid
          // occludes everything behind it.
          (!docked && (out > 0 || open) ? solid(div(), slide) : div())
            .id("phone-scrim")
            .absolute()
            .inset_0()
            .bg(scrim)
            .opacity(docked ? 0 : out)
            .transition("opacity", follow)
            .when(docked || (out === 0 && !open), (el) => el.invisible())
            .on_click((_event, cx) => {
              this.drawer = undefined;
              cx.notify();
            }),
        )
        // What is pressed in the drawer is not pressed on the sheet under it too.
        .child(
          solid(div(), slide)
            .id("phone-drawer")
            .absolute()
            .top_0()
            .bottom_0()
            // Closed, it is clear of the screen with its shadow.
            .left(-(wide + 24) * (1 - out))
            .transition("left", follow)
            .w(wide)
            .bg(paper(cx))
            .when(!docked, (el) => el.shadow(depth(cx).sheet))
            .child(
              v_flex()
                .size_full()
                .bg(colors.window)
                // The sidebar's own top band stands where the button that opened it is.
                .pt(edges.top)
                .pl(edges.left)
                .pb(edges.bottom)
                .child(div().size_full().child(this.side(cx))),
            ),
        );
    }

    /**
     * A finger's pan across on a phone moves the drawer. Closed, a pan to the right from the left edge pulls it out; open, a pan to the left
     * pushes it in. Let go, it stays out when it was flicked out or is more than half out, and goes back otherwise.
     * @param {import("gpui-kit").ScrollWheelEvent} event @param {number} wide @param {string} at @param {Context} cx
     */
    slide(event, wide, at, cx) {
      // Beside the sheet it is not a drawer: nothing to pull.
      if (this.docked()) return;
      const open = this.drawer !== undefined;
      // Closed, only a pan from the screen's left edge pulls it out: one across the sheet is the space's.
      const pan = this.across.step(event, (toward, first) => (open ? toward === -1 : toward === 1 && first.position.x <= EDGE));
      if (pan === undefined) return;
      const from = open ? wide : 0;
      if (!("flung" in pan)) this.pull = from + pan.travel;
      else {
        const reached = Math.min(wide, Math.max(0, from + pan.travel));
        const out = pan.flung !== 0 ? pan.flung > 0 : reached > wide / 2;
        this.pull = undefined;
        this.drawer = out ? at : undefined;
      }
      cx.notify();
    }
  };
