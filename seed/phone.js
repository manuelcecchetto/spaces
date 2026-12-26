// The window on a phone: the sheet under the status bar, the bar of tabs floating over its bottom (or the sidebar
// beside the sheet on a phone wide enough, a foldable open), the list a tab shows over the sheet, the floating
// buttons, and a finger's pan from the left edge that goes back.
//
// It is a part of the window (`main.js`), not a view of its own: `Phone(Base)` adds these methods to the window's
// class, so `this` is the window, with its state set in its `init`.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { HANG } from "./notch.js";
import { SIDE } from "./layout.js";
import Settings from "./settings.js";
import { app, follow, kept } from "./lib/brain.js";
import { emit, linked, on } from "./lib/bus.js";
import * as host from "host";
import { phone } from "host";
import { enter } from "./motion.js";
import { depth, frame, paper, shape, space, tone, type } from "./theme.js";
import { DOCK, MENU_BUTTON, ROW, afloat, dockFoot, sheetFoot, icon, iconButton, navLabel, navRow, pressed, solid } from "./ui.js";
import { ROOM } from "./chrome.js";

/** @typedef {import("gpui-kit").Context} Context */
const GUTTER = frame.gutter;
/** A phone's screen at least this wide shows the sidebar beside the sheet instead of the bar of tabs (a foldable sideways). */
const DOCKED = 820;
/** How far in from the screen's left edge a pan that goes back starts, in points. */
const EDGE = 28;
/**
 * The tabs of the bar at the bottom of a phone's sheet, after Chats and before More: how many of the spaces at the top
 * of the sidebar have a tab, in the sidebar's order (`order:` in a space's SPACE.md moves one up). The rest are in More.
 * Which tabs there are is the person's: name spaces in `TABS` instead ("put Diet and Groceries in the bar").
 */
const TABBED = 3;
/** Spaces named here are the bar's tabs instead of the first `TABBED`, in this order. Empty: the first `TABBED`. @type {string[]} */
const TABS = [];
/**
 * The Lucide icons of the tabs as SF Symbols, for iOS's own bar (`shape.dock = "native"` in theme.js), which draws only
 * those. A name not here takes its first word's, else a square.
 */
const SYMBOLS = {
  "message-circle": "message", ellipsis: "ellipsis", house: "house", home: "house", "book-open": "book", book: "book",
  wallet: "wallet.bifold", sprout: "leaf", leaf: "leaf", "shopping-cart": "cart", heart: "heart", calendar: "calendar",
  "graduation-cap": "graduationcap", "list-checks": "checklist", "chart-line": "chart.xyaxis.line", dumbbell: "dumbbell",
  folder: "folder", briefcase: "briefcase", music: "music.note", map: "map", camera: "camera", image: "photo",
  "file-text": "doc.text", mail: "envelope", users: "person.2", settings: "gearshape", hash: "number", search: "magnifyingglass",
  sparkles: "sparkles", rocket: "paperplane", smartphone: "iphone", globe: "globe", "layout-grid": "square.grid.2x2",
};
/** @param {string} glyph */
const symbolOf = (glyph) => SYMBOLS[glyph] ?? SYMBOLS[glyph.split("-")[0]] ?? "square.grid.2x2";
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
     * navigation is the bar of tabs floating over its bottom (`dock`): a tab shows its list over the sheet (`listPage`),
     * and a row in it opens what it names. There is no drawer. A pan to the right from the screen's left edge goes back
     * (`swipe`). The sheet paints to the screen edges. Its content keeps the same gutter and stays clear of
     * the status bar and the home bar (`edges`); while the keyboard is up it ends a gutter above it instead, so the
     * field being typed in and what is sent from it stay in sight. The notch of an open space rises from the bottom of
     * the sheet, where a thumb is, not from the camera's island (`notch.js`).
     * @param {{ top: number, bottom: number, left: number, right: number, cornerTop: number, cornerBottom: number }} edges @param {Context} cx
     */
    phone(edges, cx) {
      const colors = tone(cx);
      this.barColors = colors;
      this.rail = false;
      // Wide enough (a foldable open and sideways), the sidebar stands beside the sheet as on a Mac, and there is no bar.
      const docked = this.docked();
      const wide = SIDE + edges.left;
      const at = `${this.spaceId}|${this.chatId}|${this.section}`;
      // A list has done its work once a row in it opened something else.
      if (this.listing !== undefined && this.listingAt !== at) this.listing = undefined;
      this.listingAt = at;
      if (this.listing !== this.listingKept) kept.save("phone-listing", { tab: (this.listingKept = this.listing) ?? null, at });
      if (docked) this.listing = undefined;
      // A space's web page stands over what the app draws on a phone: it steps aside while a list is over it (`lib/page.js`).
      const over = this.listing !== undefined;
      if (over !== Boolean(this.drawerShown)) cx.timer.after(0, () => emit("drawer-shown", (this.drawerShown = over)));
      const swipe = (/** @type {import("gpui-kit").ScrollWheelEvent} */ event, /** @type {Context} */ cx) => this.swipe(event, cx);
      const typing = edges.keyboard > 0;
      // The home bar, inside the bottom of the sheet; the keyboard covers it while it is up.
      const { home } = sheetFoot();
      const current = this.section === undefined ? this.spaces.find((entry) => entry.id === this.spaceId) : undefined;
      const mine = this.section !== undefined ? undefined : current === undefined ? this.chatId : this.along();
      const asking = this.asked.some((asked) => asked.chat !== mine);
      // The bar floats over the bottom of the sheet; it is away under the keyboard, an open notch and the preview.
      const barred = !docked && !typing && !this.previewOpen && !(current !== undefined && this.notchOpen && this.listing === undefined);
      // The native bar stays over the window until iOS is told to remove it, even when there is no drawn bar.
      const navigation = !docked && !over && !this.previewOpen;
      const up = navigation ? this.tabOf() : undefined;
      const back = this.wayBackTitle();
      const ask = current !== undefined && current.notch !== "none" && !this.notchOpen;
      const glass = this.glassControls && shape.dock === "native" && host.barActions?.() === true;
      const native = this.nativeBar(barred, glass, navigation && (up !== undefined || back !== null), navigation && ask);
      const controls = native && glass && navigation;
      const lift = barred ? Math.max(home, dockFoot().lift) : home;
      // A space's end scrolls clear of the bar, and of a question pinned over it.
      this.room = (asking ? ROOM : 0) + lift - home;
      const statusHeight = linked() ? 0 : space.lg;
      const computers = statusHeight ? host.spaces?.() : null;
      const name = computers?.list.find((one) => one.id === computers.showing)?.name ?? "Your computer";
      const sheet = div()
        .flex_1()
        .min_h_0()
        .w_full()
        .pt(statusHeight)
        .pb(home)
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
        .child(this.parking(cx))
        .child(this.pinned(asking, cx, lift + (current !== undefined ? HANG : 0)))
        // Closed, the notch is a button in the sheet's top-right corner; open, it takes the sheet's width.
        // A space that asks for no notch (`export const notch = false`) has none; a phone keeps its corner whatever place it names.
        .when(current !== undefined && current.notch !== "none", (el) => el.child(v_flex().absolute().inset_0().justify_end().items_end().when(controls && ask, (el) => el.opacity(0)).child(this.notch)))
        // The list of a tab, over what the sheet shows: a row in it opens something, and the list goes.
        .when(this.listing !== undefined, (el) => el.child(this.listPage(this.listing ?? "chats", lift, cx)))
        .when(statusHeight > 0, (el) => el.child(div().absolute().top_0().left_0().right_0().h(statusHeight)
          .flex().justify_center().items_center().text_size(type.small).text_color(colors.muted).child(`${name} is asleep or out of reach.`)));
      // From the top of a space, a conversation or Settings, the arrow in the corner goes to the list of its tab; a page
      // deeper has the way back's pill instead.
      return div()
        .size_full()
        .relative()
        // Paint one continuous surface. Gutters below are content padding, not a second frame.
        .bg(colors.pane.slice(0, 7))
        .track_focus(this.focus)
        .on_action("go_back", (_event, cx) => this.back(cx))
        // A pan to the right from the left edge, that nothing in the sheet took, goes back: a step, or to the tab's list.
        .on_scroll_wheel(swipe)
        .child(
          v_flex()
            .absolute()
            .inset_0()
            // The content starts just under the status bar: the buttons float in its corners rather than taking a band
            // of the screen's height above it. Sideways there is no status bar above it, so it keeps its gutter.
            .pt(Math.max(edges.top, docked ? GUTTER : 0) + TOP)
            .pb(typing ? edges.keyboard + GUTTER : GUTTER)
            .pl(docked ? wide : edges.left + GUTTER)
            .pr(edges.right + GUTTER)
            .child(sheet),
        )
        .when(!controls && up !== undefined && back === null, (el) =>
          el.child(
            afloat(MENU_BUTTON.box, cx)
              .absolute()
              .top(edges.top + TOP + statusHeight + MENU_BUTTON.inset)
              .left(edges.left + GUTTER + MENU_BUTTON.inset)
              .child(
                iconButton("phone-up", "arrow-left", (_event, cx) => this.phoneUp(up, cx), cx, { box: MENU_BUTTON.box, mark: MENU_BUTTON.mark })
                  .rounded_full()
                  .text_color(colors.fg)
                  .bg(colors.raised),
              ),
          ),
        )
        // The way back, as ChatGPT's switch: a pill in the middle of the top, level with the corner buttons. Its band
        // across the top also takes a pull down: a space's conversation in full goes back into the notch it came from.
        .when(this.wayBackTitle() !== null && !this.previewOpen && this.listing === undefined, (el) =>
          el.child(
            h_flex()
              .id("phone-back-band")
              .absolute()
              .top(0)
              // The band reaches a little under the pill and takes every touch there (`occlude`): the conversation's
              // scroller under it would take the pull in its capture phase and scroll instead of going back.
              .occlude()
              .h(edges.top + TOP + statusHeight + MENU_BUTTON.inset * 3 + MENU_BUTTON.box + 24)
              .items_start()
              .pt(edges.top + TOP + statusHeight + MENU_BUTTON.inset + Math.min(48, (this.pulling ?? 0) / 2))
              .left(docked ? wide : 0)
              .right(0)
              .justify_center()
              .on_scroll_wheel((event, cx) => this.pullDown(event, cx))
              .when(!controls, (band) => band.child(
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
                      .child(div().min_w_0().truncate().child(back ?? "")),
                  ),
              )),
          ),
        )
        .when(barred && !native, (el) => el.child(this.dock(edges, cx)))
        // Wide enough, the sidebar beside the sheet.
        .when(docked, (el) =>
          el.child(
            div()
              .absolute()
              .top_0()
              .bottom_0()
              .left_0()
              .w(wide)
              .bg(colors.window)
              .pt(edges.top)
              .pl(edges.left)
              .pb(edges.bottom)
              .child(div().size_full().child(this.side(cx))),
          ),
        );
    }

    /** @param {string | undefined} up @param {Context} cx */
    phoneUp(up, cx) {
      this.refreshPull.reset();
      this.listing = up;
      cx.notify();
    }

    /**
     * With Liquid Glass controls enabled, hands the tabs to iOS's own bar (`host.tabBar`) and answers whether it shows; it
     * takes the bar away while it should not show. False on a desktop and before iOS 26: the drawn bar shows instead.
     * @param {boolean} shown
     */
    nativeBar(shown, glass = false, back = false, ask = false) {
      // A press on a tab of the system's bar comes back as `tab-bar` on the bus (main.js `init`).
      if (typeof host.tabBar !== "function") return false;
      const want = glass && (shown || back || ask);
      if (!want) {
        if (this.barTold !== "null") ((this.barTold = "null"), host.tabBar(null));
        return false;
      }
      const here = this.listing ?? this.tabOf() ?? "chats";
      const action = { id: "new", label: "New chat", icon: "icons/square-pen.svg", symbol: "square.and.pencil" };
      const previous = back ? this.wayBackTitle() : null;
      const bar = {
        items: this.tabs().map((tab) => {
          const badge = this.tabBadge(tab.id, this.barColors);
          // The app's own icon, as the drawn bar shows it (a space's own SVG too); the SF Symbol when it cannot be drawn.
          const icon = tab.glyph.endsWith(".svg") ? tab.glyph.replace(/#original$/, "") : `icons/${tab.glyph}.svg`;
          return { id: tab.id, label: tab.label, icon, symbol: symbolOf(tab.glyph), ...(badge !== null ? { badge: badge.n > 0 ? String(badge.n) : "" } : {}) };
        }),
        action, inset: space.lg, hidden: !shown,
        ...(back ? { leading: { id: previous === null ? "navigation:up" : "navigation:back", label: previous === null ? "Back" : "Back to " + previous, symbol: "chevron.backward" } } : {}),
        ...(ask ? { trailing: { id: "navigation:ask", label: "Ask Spaces", icon: "assets/ask.svg", symbol: "bubble.left" } } : {}),
        selected: here,
      };
      const told = JSON.stringify(bar);
      if (told !== this.barTold) {
        this.barTold = told;
        this.barNative = host.tabBar(bar) === true;
      }
      return this.barNative === true;
    }

    /**
     * The tabs of the bar: Chats, the first spaces at the top of the sidebar (`TABBED`, or those `TABS` names), and
     * More. @returns {{ id: string, label: string, glyph: string }[]}
     */
    tabs() {
      const visible = this.navSpaces;
      const top = visible.filter((entry) => {
        const within = this.placed[entry.id]?.within ?? null;
        return within === null || !visible.some((one) => one.id === within);
      });
      const picked = TABS.length > 0 ? TABS.flatMap((id) => top.filter((entry) => entry.id === id)) : top.slice(0, TABBED);
      return [
        { id: "chats", label: "Chats", glyph: "message-circle" },
        ...picked.map((entry) => ({ id: `space:${entry.id}`, label: entry.name, glyph: entry.glyph })),
        { id: "more", label: "More", glyph: "ellipsis" },
      ];
    }

    /** The space at the top of those a space is within. @param {string} id */
    topOf(id) {
      let at = id;
      for (let steps = 0; steps < 16; steps++) {
        const up = this.placed[at]?.within;
        if (up === undefined || up === null || !this.navSpaces.some((entry) => entry.id === up)) break;
        at = up;
      }
      return at;
    }

    /**
     * The tab of the bar that what is in sight belongs to: its top space's when the bar has one, else More; Chats for
     * a conversation of no space; none on a new chat. @returns {string | undefined}
     */
    tabOf() {
      const ids = this.tabs().map((tab) => tab.id);
      const of = (/** @type {string} */ id) => (ids.includes(`space:${this.topOf(id)}`) ? `space:${this.topOf(id)}` : "more");
      if (this.section !== undefined || this.trail.at(-1)?.live) return "more";
      if (this.spaceId !== undefined) return of(this.spaceId);
      if (this.chatId === undefined) return this.newIn === undefined ? undefined : of(this.newIn);
      const home = this.chats.find((chat) => chat.id === this.chatId)?.space;
      return home === undefined ? "chats" : of(home);
    }

    /**
     * On a phone, the bar floating over the bottom of the sheet, which is all of its navigation: a pill of tabs and a
     * round button beside it for a new chat. A tab shows its list over the sheet (`listPage`), and a tap on it again
     * puts the list away; the tab of what is in sight is marked. @param {{ left: number, right: number }} edges @param {Context} cx
     */
    dock(edges, cx) {
      const colors = tone(cx);
      const here = this.listing ?? this.tabOf() ?? "chats";
      const tabs = this.tabs();
      const item = (/** @type {{ id: string, label: string, glyph: string }} */ tab) => {
        const badge = this.tabBadge(tab.id, colors);
        return v_flex()
          .id(`dock-${tab.id}`)
          .relative()
          .flex_1()
          .min_w_0()
          .max_w(72)
          .h(DOCK.tall - 8)
          .px(2)
          .items_center()
          .justify_center()
          .gap(2)
          .rounded_full()
          .text_color(here === tab.id ? colors.fg : colors.muted)
          .when(here === tab.id, (el) => el.bg(colors.hover))
          .cursor_pointer()
          .active(pressed)
          .on_click((_event, cx) => {
            this.refreshPull.reset();
            this.listing = this.listing === tab.id ? undefined : tab.id;
            cx.notify();
          })
          .child(icon(tab.glyph, 20))
          .child(div().max_w_full().truncate().text_size(type.tiny).line_height(1.2).when(here === tab.id, (el) => el.font_weight(500)).child(tab.label))
          .when(badge !== null, (el) =>
            el.child(
              h_flex()
                .absolute()
                .top(2)
                .right(6)
                .h(badge && badge.n > 0 ? 16 : 10)
                .min_w(badge && badge.n > 0 ? 16 : 10)
                .when(badge !== null && badge.n > 0, (el) => el.px(4))
                .items_center()
                .justify_center()
                .rounded_full()
                .bg(badge?.colour ?? colors.accent)
                .text_color(colors.onAccent)
                .text_size(type.tiny)
                .font_weight(600)
                .when(badge !== null && badge.n > 0, (el) => el.child(badge && badge.n > 99 ? "99+" : String(badge?.n ?? ""))),
            ),
          );
      };
      const pill = (/** @type {import("gpui-kit").Element} */ inner) =>
        solid(div()).h(DOCK.tall).rounded_full().border(1).border_color(colors.line).bg(paper(cx)).shadow(depth(cx).glass).child(inner);
      return h_flex()
        .absolute()
        .left(edges.left + space.lg)
        .right(edges.right + space.lg)
        .bottom(dockFoot().bottom)
        .items_center()
        .gap(DOCK.actionGap)
        .child(pill(h_flex().h_full().w_full().items_center().px(3).rounded_full().bg(colors.glass).children(tabs.map(item))).flex_1().min_w_0())
        .child(
          pill(
            h_flex()
              .id("dock-new-chat")
              .h_full()
              .w(DOCK.tall - 2)
              .items_center()
              .justify_center()
              .rounded_full()
              .bg(colors.glass)
              .text_color(colors.fg)
              .cursor_pointer()
              .active(pressed)
              .on_click((_event, cx) => {
                this.listing = undefined;
                emit("select", undefined);
                cx.notify();
              })
              .child(icon("square-pen", 22)),
          ).flex_none(),
        );
    }

    /**
     * The count on a tab: its conversations the agent works in or waits on the person in. Amber while any of them
     * waits on an answer; More shows a dot while a new version of the app waits.
     * @param {string} tab @param {ReturnType<typeof tone>} colors @returns {{ n: number, colour: string } | null}
     */
    tabBadge(tab, colors) {
      const ids = this.tabs().map((one) => one.id);
      const tabOfChat = (/** @type {{ space?: string }} */ chat) =>
        chat.space === undefined ? "chats" : ids.includes(`space:${this.topOf(chat.space)}`) ? `space:${this.topOf(chat.space)}` : "more";
      const asking = (/** @type {{ id: number }} */ chat) => this.asked.some((asked) => asked.chat === chat.id);
      const live = this.chats.filter((chat) => (chat.busy || asking(chat)) && tabOfChat(chat) === tab);
      if (live.some(asking)) return { n: live.length, colour: colors.warn };
      if (live.length > 0) return { n: live.length, colour: colors.accent };
      return tab === "more" && this.behind !== null ? { n: 0, colour: colors.accent } : null;
    }

    /**
     * What a tab shows over the sheet: Chats, the conversations; a space's tab, the space itself first, the spaces within
     * it and its conversations; More, the other spaces and then Settings' sections.
     * @param {string} tab @param {number} lift @param {Context} cx
     */
    listPage(tab, lift, cx) {
      const colors = tone(cx);
      const inChat = this.spaceId === undefined && this.section === undefined && !this.trail.at(-1)?.live;
      const root = tab.startsWith("space:") ? tab.slice("space:".length) : undefined;
      const entry = root === undefined ? undefined : this.spaces.find((one) => one.id === root);
      const ids = this.tabs().map((one) => one.id);
      const title = tab === "more" ? "More" : tab === "chats" ? "Chats" : (entry?.name ?? "Spaces");
      // More names its spaces only when some have no tab of their own.
      const pins = tab === "more" ? this.sourceRows(cx) : [];
      const visible = this.navSpaces;
      const rest = pins.length || visible.some((one) => {
        const within = this.placed[one.id]?.within ?? null;
        return (within === null || !visible.some((other) => other.id === within)) && !ids.includes(`space:${one.id}`);
      });
      const rows = tab === "chats"
        ? this.conversations(inChat, cx)
        : tab === "more"
          ? [
              ...(rest ? [
                { key: "spaces", height: 42, draw: () => navLabel("Spaces", cx) },
                ...this.spaceRows(false, cx, (id) => !ids.includes(`space:${id}`)),
                ...pins,
              ] : []),
              ...this.sections(cx),
            ]
          : [
              { key: "list-root", height: ROW, draw: () => navRow({ id: "list-root", glyph: entry?.glyph ?? "layout-grid", label: entry?.name ?? "", selected: this.spaceId === root, onClick: () => emit("open", root ?? "") }, cx) },
              ...this.spaceRows(false, cx, () => true, root ?? null),
              ...this.conversations(inChat, cx, root),
            ];
      const body = this.navigation(`list-body-${tab}`, rows);
      return solid(div())
        .id(`list-${tab}`)
        .absolute()
        .inset_0()
        // The sheet's colour without its see-through: what the list stands over does not show through it.
        .bg(colors.pane.slice(0, 7))
        .child(
          v_flex()
            .size_full()
            .pt(linked() ? 0 : space.lg)
            .pb(lift)
            .map(enter(`list-${tab}`, cx, { rise: 6 }))
            .child(
              h_flex()
                .flex_none()
                .h(MENU_BUTTON.box + 2 * MENU_BUTTON.inset)
                .pl(GUTTER + space.md)
                .pr(GUTTER + space.xs)
                .items_center()
                .child(div().flex_1().min_w_0().truncate().text_size(type.title).font_semibold().text_color(colors.fg).child(title)),
            )
            .child(body),
        );
    }

    /**
     * A pan to the right from the screen's left edge, on a phone: one step back, or from the top of a space, a
     * conversation or Settings to the list of its tab. @param {import("gpui-kit").ScrollWheelEvent} event @param {Context} cx
     */
    swipe(event, cx) {
      if (this.docked()) return;
      const pan = this.across.step(event, (toward, first) => toward === 1 && first.position.x <= EDGE);
      if (pan === undefined || !("flung" in pan) || !(pan.flung > 0 || pan.travel > 80) || this.listing !== undefined) return;
      if (this.wayBackTitle() !== null) return void this.back(cx);
      this.listing = this.tabOf();
      cx.notify();
    }

    /**
     * A pan down on the top band of a conversation in full, on a phone: one of a space goes back to the space with the
     * conversation in its notch, open, as pulling the notch up brought it here (`grip` in notch.js).
     * @param {import("gpui-kit").ScrollWheelEvent} event @param {Context} cx
     */
    pullDown(event, cx) {
      const home = this.trail.length === 0 && this.section === undefined ? this.chats.find((chat) => chat.id === this.chatId)?.space : undefined;
      if (home === undefined && this.newIn === undefined) return;
      const pan = this.downward.step(event, (toward) => toward > 0);
      if (pan === undefined) return;
      cx.stop_propagation();
      // The pill follows the finger down, so the pull is felt before it is let go.
      if (!("flung" in pan)) return void ((this.pulling = Math.max(0, pan.travel)), cx.notify());
      this.pulling = undefined;
      cx.notify();
      if (!(pan.travel > 40 || (pan.flung > 0 && pan.travel > 6))) return;
      if (typeof host.haptic === "function") host.haptic("light");
      this.back(cx);
      emit("notch", "from-full");
    }
  };
