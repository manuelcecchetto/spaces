// The sidebar, on the glass: the spaces as a tree (the lines that tie a space to those within it, folding, the
// flyout of a rail), the conversations and the runs they started, the marks at a row's end (updating, unread,
// waiting on an answer, just published) and the switcher between computers. While Settings is open it lists
// Settings' sections instead. The menus of a row are `row-menus.js`.
//
// It is a part of the window (`main.js`), not a view of its own: `Sidebar(Base)` adds these methods to the window's
// class, so `this` is the window, with its state (`this.spaces`, `this.chats`, `this.rail`, …) set in its `init`.

import { div } from "gpui-kit";
import { h_flex, v_flex, Popover } from "gpui-base";
import { Spinner } from "gpui-component";
import { RAIL } from "./layout.js";
import Settings, { SECTIONS, spaceSection } from "./settings.js";
import { app, kept, updates } from "./lib/brain.js";
import { away, computers, emit, on } from "./lib/bus.js";
import { ago, period, plural } from "./lib/format.js";
import { SHOWN, family, runCost, runLabel } from "./runs.js";
import * as host from "host";
import { phone } from "host";
import { arrived, enter, hold, motion, moving } from "./motion.js";
import { depth, frame, radius, space, tone, type } from "./theme.js";
import { ROW, icon, menu, menuItem, menuLabel, navLabel, navRow, pressed, rule, shortcut } from "./ui.js";
import { INDENT, MENU, WINDOWS, names, key, toward } from "./chrome.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("./main.js").Space} Space */
const GUTTER = frame.gutter;
const BAND = frame.band;
/**
 * A solid colour `t` of the way from `b` to `a`, both `#rrggbb` or `#rrggbbaa` (the opacity is left out): a line
 * that stays the same where pieces of it meet. @param {string} a @param {string} b @param {number} t
 */
const blend = (a, b, t) => {
  const rgb = (/** @type {string} */ hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((value, at) => Math.round(value * t + y[at] * (1 - t)).toString(16).padStart(2, "0")).join("")}`;
};
/** How long the pointer may rest on its way to a space's flyout before what is under it counts (`aim`). */
const AIM = 300;

/** @param {any} Base */
export const Sidebar = (Base) =>
  class extends Base {
    /** The sidebar, on the glass. While Settings is open it lists Settings' sections instead. @param {Context} cx */
    side(cx) {
      const rail = this.rail;
      const configuring = this.section !== undefined;
      const inChat = this.spaceId === undefined && !configuring;
      // Closed, Settings' rows are forgotten, so they come in again the next time it opens.
      if (!configuring) for (const key of this.navKeys ?? []) arrived(`settings-nav-${key}`, cx, { shown: false });
      // Conversations have no icon, so a rail has nothing to show of them. They stay until it has narrowed.
      const narrowing = moving("sidebar", rail, motion.glide.duration, cx);
      return v_flex()
        .id("sidebar")
        .w(rail ? RAIL : this.sideWidth)
        .transition("width", this.glide())
        .h_full()
        .flex_none()
        .overflow_hidden()
        // The row of the traffic lights, which the window is dragged by. The window's buttons stand over it (`lead`).
        // A phone has no traffic lights: the sidebar beside its sheet starts under the status bar.
        .when(phone() === null, (el) => el.child(div().id("lights").flex_none().w_full().h(BAND).when(!WINDOWS, (el) => el.window_control_area("drag"))))
        .when(phone() !== null, (el) => el.child(div().flex_none().h(space.sm)))
        .child(
          v_flex()
            .flex_none()
            .px(GUTTER)
            .when(!configuring, (el) => el.child(this.switcher(rail, cx)))
            .child(
              configuring
                ? navRow({ id: "settings-back", glyph: "arrow-left", label: "Back", rail, onClick: (_event, cx) => this.leave(cx) }, cx)
                : navRow(
                    {
                      id: "new-chat",
                      glyph: "square-pen",
                      label: "New chat",
                      rail,
                      selected: inChat && this.chatId === undefined && this.newIn === undefined,
                      trailing: shortcut("⌘N", cx),
                      onClick: () => emit("select", undefined),
                    },
                    cx,
                  ),
            ),
        )
        .child(
          v_flex()
            .id("sidebar-lists")
            .flex_1()
            .min_h_0()
            .overflow_y_scrollbar()
            .px(GUTTER)
            .pb(GUTTER)
            .gap(2)
            .when(configuring, (el) => el.children(this.sections(cx)))
            .when(!configuring && this.spaces.length > 0, (el) =>
              el.child(this.slot("label-spaces", navLabel("Spaces", cx, rail), cx)).children(this.spaceRows(narrowing, cx)),
            )
            .when(!configuring && (!rail || narrowing), (el) => el.children(this.conversations(inChat, cx))),
        )
        .when(!configuring, (el) =>
          el.child(
            v_flex()
              .flex_none()
              .px(GUTTER)
              .pb(GUTTER)
              .child(
                navRow(
                  {
                    id: "open-settings",
                    glyph: "settings",
                    label: "Settings",
                    rail,
                    trailing:
                      this.behind === null
                        ? shortcut("⌘,", cx)
                        : h_flex().gap(space.sm).items_center().child(this.waiting(cx)).child(shortcut("⌘,", cx)),
                    onClick: () => emit("settings", this.behind === null ? undefined : "app"),
                  },
                  cx,
                ),
              ),
          ),
        );
    }

    /**
     * The spaces in the sidebar, each under the space it is within (`SPACE.md`), standing in a little further. A
     * space with spaces within it folds them away with the chevron its row brings out under the pointer, and shows
     * one while they are folded; the choice outlives the window. A rail shows only the spaces at the top, as icons; the
     * spaces within one fly out beside it under the pointer (`flyout`). Those stay in the column until it has narrowed.
     * `keep` picks the spaces at the top, and `from` lists those within one space instead (a phone's tab, `phone.js`).
     * @param {boolean} narrowing @param {Context} cx @param {(id: string) => boolean} [keep] @param {string | null} [from]
     */
    spaceRows(narrowing, cx, keep = () => true, from = null) {
      const rail = this.rail;
      const colors = tone(cx);
      const ids = new Set(this.spaces.map((entry) => entry.id));
      const parent = (/** @type {string} */ id) => {
        const within = this.placed[id]?.within ?? null;
        return within !== null && ids.has(within) ? within : null;
      };
      // Each space's children, found once: filtering every space for each row and each space within it was most of
      // the sidebar's time with ninety spaces (16 ms of each window render; docs/notes/window.md, 2026-12-11).
      /** @type {Map<string | null, Space[]>} */
      const children = new Map();
      for (const entry of this.spaces) {
        const up = parent(entry.id);
        const kids = children.get(up);
        if (kids) kids.push(entry);
        else children.set(up, [entry]);
      }
      const under = (/** @type {string | null} */ id) => children.get(id) ?? [];
      /**
       * `lines` says, for each level above the row's parent, whether that level's line goes on past the row; `last`,
       * whether the row is its parent's last (`guides`).
       * @type {{ entry: Space, depth: number, kids: number, folded: boolean, lines: boolean[], last: boolean }[]}
       */
      const rows = [];
      const walk = (/** @type {Space} */ entry, /** @type {number} */ depth, /** @type {boolean} */ hidden, /** @type {boolean[]} */ lines, /** @type {boolean} */ last) => {
        const kids = under(entry.id);
        const folded = this.folded.has(entry.id) && kids.length > 0;
        // Folded away, a row is forgotten, so its place opens again when it comes back.
        if (hidden || (rail && !narrowing && depth > 0)) arrived(`slot-space-${entry.id}`, cx, { shown: false });
        else rows.push({ entry, depth, kids: kids.length, folded, lines, last });
        const below = depth === 0 ? [] : [...lines, !last];
        if (depth < 8) kids.forEach((kid, at) => walk(kid, depth + 1, hidden || folded, below, at === kids.length - 1));
      };
      for (const entry of under(from).filter((entry) => keep(entry.id))) walk(entry, 0, false, [], false);
      // A folded space stands for the one open within it.
      const holds = (/** @type {string} */ id) => {
        // At most a few steps up: a stale or circular `within` must never hold the sidebar in a loop.
        let steps = 0;
        for (let at = this.spaceId === undefined ? null : parent(this.spaceId); at !== null && steps < 16; at = parent(at), steps++) if (at === id) return true;
        return false;
      };
      return rows.map(({ entry, depth, kids, folded, lines, last }, index) => {
        if (this.dissolving?.ids.includes(entry.id)) return this.dissolvingRow(entry, depth, cx);
        // The menu opens above its row, except for the first rows: there it would rise over New chat and Search, and
        // past the window's top with the sidebar scrolled up.
        const menuDown = index < 4;
        /** @type {Space[]} */
        const inside = [];
        for (let at = under(entry.id); at.length > 0; at = at.flatMap((kid) => under(kid.id))) inside.push(...at);
        // In the rail a space's icon is marked for a change to the spaces in its flyout too.
        const mark = this.mark(`space-${entry.id}`, [entry, ...(rail ? inside : [])].some((one) => this.changed({ space: one.id })), cx);
        // A question waits here, or, folded away or in the flyout, in a space within it.
        const waiting = this.asks(entry.id) || ((folded || rail) && inside.some((kid) => this.asks(kid.id)));
        const flies = rail && depth === 0 && kids > 0;
        // The agent is working in a conversation of the space, or, folded away or in the flyout, of one within it.
        const working = new Set([entry.id, ...(folded || rail ? inside.map((kid) => kid.id) : [])]);
        const busy = this.chats.some((chat) => chat.busy && chat.space !== undefined && working.has(chat.space));
        if (!waiting) arrived(`waits-space-${entry.id}`, cx, { shown: false });
        const row = navRow(
          {
            id: `space-${entry.id}`,
            glyph: entry.glyph,
            label: entry.name,
            rail,
            // A flyout names its spaces itself.
            tip: !flies,
            busy,
            selected: this.spaceId === entry.id || ((folded || rail) && holds(entry.id)),
            trailing: waiting
              ? this.waits(`space-${entry.id}`, cx)
              : this.exporting === entry.id
                ? Spinner.new().size("xsmall").color(colors.muted)
                : mark.drawn
                ? this.done(`space-${entry.id}`, mark.on, cx)
                : (this.fresh(entry.id, cx) ?? this.badge(entry.id, cx) ?? (folded ? icon("chevron-right", 14).text_color(colors.faint) : null)),
            actions:
              kids === 0
                ? null
                : h_flex()
                    .id(`fold-${entry.id}`)
                    .size(22)
                    .items_center()
                    .justify_center()
                    .rounded(radius.small)
                    .text_color(colors.muted)
                    .cursor_pointer()
                    .hover((style) => style.bg(colors.raised).text_color(colors.fg))
                    .active(pressed)
                    .tooltip(folded ? `Show what's in ${entry.name}` : `Hide what's in ${entry.name}`)
                    .on_click((_event, cx) => {
                      // The row under it would open the space too.
                      cx.stop_propagation();
                      this.fold(entry.id, under(entry.id), cx);
                    })
                    .child(icon(folded ? "chevron-right" : "chevron-down", 15)),
            onClick: () => emit("open", entry.id),
          },
          cx,
        );
        // A right click on the row opens its menu: deleting the space, held to be sure.
        const within = inside.map((kid) => kid.name);
        // Closed, its menu is not built (below): forgotten as `menu` would have it, so it comes in again when it opens.
        if (this.spaceMenu !== entry.id) arrived(`space-${entry.id}-menu`, cx, { shown: false });
        const withMenu = Popover.new(`space-menu-${entry.id}`)
          .mouse_button("right")
          .anchor(menuDown ? "top_left" : "bottom_left")
          .open(this.spaceMenu === entry.id)
          .on_open_change((open, cx) => {
            this.spaceMenu = open ? entry.id : undefined;
            if (!open) ((this.deleting = undefined), (this.moving = false), (this.choosingModel = false));
            cx.notify();
          })
          .trigger(row)
          // Built only while open: every row's menu built at each render was most of the rest.
          .when(this.spaceMenu === entry.id, (el) => el.content(
            menu(cx, { id: `space-${entry.id}`, open: this.spaceMenu === entry.id, above: !menuDown })
              .w(MENU)
              .when(!menuDown, (el) => el.mb(space.xs))
              .when(menuDown, (el) => el.mt(space.xs))
              .children(
                this.moving && this.spaceMenu === entry.id
                  ? this.moveRows(entry, inside, parent(entry.id), cx)
                  : this.choosingModel && this.spaceMenu === entry.id
                    ? this.modelRows(entry, cx)
                    : [
                      ...this.spaceActions(entry, cx),
                      this.deleteRow(entry, inside, cx),
                      ...(within.length > 0
                        ? [div().px(space.sm).pt(space.xs).pb(2).text_size(type.small).text_color(colors.faint).child(`With ${names(within)}`)]
                        : []),
                    ],
              ),
          ));
        const placed = h_flex()
          .id(`placed-${entry.id}`)
          .w_full()
          .relative()
          .when(flies, (el) => el.on_mouse_move((event) => (this.hit = { id: entry.id, y: event.bounds.y })))
          .when(!rail, (el) => el.children(this.guides(depth, lines, last, kids > 0 && !folded, cx)))
          .child(div().id(`indent-${entry.id}`).flex_none().h(1).w(rail ? 0 : depth * INDENT).transition("width", motion.glide))
          .child(
            div()
              .flex_1()
              .min_w_0()
              .relative()
              .child(withMenu)
              .when(waiting, (el) => el.child(this.tint(`space-${entry.id}`, cx)))
              .when(mark.drawn, (el) => el.child(this.wash(`space-${entry.id}`, mark.on, cx)))
              // In the rail the row's end is hidden: the mark sits on the icon's corner, a question's over news, and
              // stands for the spaces in the flyout too.
              .when(rail && (waiting || [entry, ...inside].some((one) => this.news(one.id) && this.spaceId !== one.id)), (el) =>
                el.child(div().absolute().top(6).left(30).size(8).rounded_full().border(1.5).border_color(colors.panel).bg(waiting ? colors.warn : colors.accent)),
              ),
          );
        return this.slot(`space-${entry.id}`, placed, cx, this.opening.has(entry.id));
      });
    }

    /**
     * The pointer moved, somewhere in the window. While the sidebar is a rail, a space with spaces within it shows them
     * in a flyout beside its icon, and the flyout goes when the pointer goes elsewhere. On its way from the icon to the
     * flyout the pointer may cross other icons: while it stays in the triangle between where it left the icon and the
     * flyout's near edge, the flyout stays, and only a rest of `AIM` there lets what is under it count.
     * @param {import("gpui-kit").Point} at @param {Context} cx
     */
    aim(at, cx) {
      const hit = this.hit;
      const inFly = this.inFly;
      this.hit = undefined;
      this.inFly = false;
      const fly = this.fly;
      if (fly === undefined && hit === undefined) return;
      const tick = ++this.aimed;
      if (!this.rail) return this.flyTo(undefined, cx);
      if (inFly) return;
      if (fly !== undefined && hit?.id === fly.id) return void (fly.from = at);
      if (fly?.from !== undefined && fly.box !== undefined && toward(fly.from, at, fly.box))
        return void cx.timer.after(AIM, (cx) => this.aimed === tick && this.flyTo(hit, cx));
      this.flyTo(hit, cx);
    }

    /** Shows the flyout of a space, or none. @param {{ id: string, y: number } | undefined} hit @param {Context} cx */
    flyTo(hit, cx) {
      if (hit?.id === this.fly?.id) return;
      // Forgotten, the next flyout comes in again.
      if (this.fly !== undefined) arrived(`fly-${this.fly.id}`, cx, { shown: false });
      this.fly = hit === undefined ? undefined : { id: hit.id, y: hit.y };
      cx.notify();
    }

    /** What a row of a flyout ends with, as the wide sidebar's row: a question, an export, a publish, or news. @param {string} id @param {Context} cx */
    flyMark(id, cx) {
      if (this.asks(id)) return this.waits(`fly-${id}`, cx);
      if (this.exporting === id) return Spinner.new().size("xsmall").color(tone(cx).muted);
      const mark = this.mark(`fly-${id}`, this.changed({ space: id }), cx);
      if (mark.drawn) return this.done(`fly-${id}`, mark.on, cx);
      return this.fresh(id, cx) ?? div();
    }

    /**
     * The spaces within a space, beside its icon in the rail: the space itself first, which the rail shows no name of,
     * then the spaces within it, each under the one it is within.
     * @param {Context} cx
     */
    flyout(cx) {
      const fly = this.fly;
      const top = this.spaces.find((entry) => entry.id === fly?.id);
      if (fly === undefined || top === undefined) return div();
      /** @type {{ entry: Space, depth: number }[]} */
      const rows = [];
      const walk = (/** @type {string} */ id, /** @type {number} */ depth) => {
        if (depth > 8) return;
        for (const entry of this.spaces.filter((entry) => this.placed[entry.id]?.within === id)) {
          rows.push({ entry, depth });
          walk(entry.id, depth + 1);
        }
      };
      walk(top.id, 1);
      const item = (/** @type {Space} */ entry, /** @type {number} */ depth) =>
        div()
          .w_full()
          .pl(Math.max(0, depth - 1) * 14)
          .child(
            menuItem(
              {
                id: `fly-item-${entry.id}`,
                glyph: entry.glyph,
                label: entry.name,
                chosen: this.spaceId === entry.id,
                onClick: (_event, cx) => {
                  emit("open", entry.id);
                  this.flyTo(undefined, cx);
                },
              },
              cx,
            ).child(this.flyMark(entry.id, cx)),
          );
      // Its first row stands beside the icon, as far as the window has room under it.
      const height = 12 + 30 * (rows.length + 1) + 9;
      const y = Math.max(GUTTER, Math.min(fly.y - 6 + 1, window.viewport_size().height - GUTTER - height));
      // Until the pointer has been on it, the triangle aims at where it is drawn.
      fly.box ??= { x: RAIL, y, width: MENU, height };
      return div()
        .absolute()
        .top(y)
        .left(RAIL)
        .child(
          menu(cx)
            .map(enter(`fly-${top.id}`, cx, { rise: 0, slide: -6 }))
            .w(MENU)
            .on_mouse_move((event) => {
              this.inFly = true;
              fly.box = event.bounds;
            })
            .on_mouse_down_out((_event, cx) => this.flyTo(undefined, cx))
            .child(item(top, 1))
            .child(div().px(space.sm).py(4).child(rule(cx)))
            .children(rows.map(({ entry, depth }) => item(entry, depth))),
        );
    }

    /**
     * The lines that tie the spaces within a space to it, drawn on a row: one down from under each space's icon, past
     * the spaces within it, curving into each of them (as BoardUI's sidebar tree does). A row at `depth` gets the line
     * of each level above whose space has more within it below this row (`lines`), its parent's line curving in and
     * going on unless it is the last (`last`), and the start of its own line under its icon when spaces within it
     * show (`opens`). Rows stand `GAP` apart, which every piece reaches over upwards, so the lines are unbroken.
     * @param {number} depth @param {boolean[]} lines @param {boolean} last @param {boolean} opens @param {Context} cx
     */
    guides(depth, lines, last, opens, cx) {
      const colors = tone(cx);
      // Solid, as BoardUI's: where two pieces meet, a see-through colour would be drawn twice and show the seam. The
      // grey between the faint text and the window's own colour reads as quiet as the icons are loud.
      const line = blend(colors.faint, colors.window, 0.45);
      /**
       * As thick as the icons' strokes read. Every place below is on a whole pixel of a 2x display. A straight piece is
       * a filled bar: a left border on a square box is drawn a single pixel thin, whatever its width; only the curve,
       * which has a radius, is a border.
       */
      const STROKE = 1.5;
      const GAP = 2;
      const middle = ROW / 2;
      const RADIUS = 5;
      /** The left of the line under the icon of a row at `level`: its indent, the row's padding, half the icon. */
      const at = (/** @type {number} */ level) => level * INDENT + space.md + 8 - 0.5;
      const piece = (/** @type {number} */ x, /** @type {number} */ top, /** @type {number} */ height) =>
        div().absolute().left(x).top(top).h(height).border_color(line);
      /** @type {Element[]} */
      const pieces = [];
      lines.forEach((goes, level) => {
        if (goes) pieces.push(piece(at(level), -GAP, ROW + GAP).w(STROKE).bg(line));
      });
      if (depth > 0) {
        const x = at(depth - 1);
        const end = middle + 1;
        // Into the row: down, a curve, and across to just before its icon.
        pieces.push(piece(x, -GAP, end + GAP).w(INDENT - 10.5).border_l(STROKE).border_b(STROKE).rounded_bl(RADIUS));
        // On to the next row, from where the curve leaves the line.
        if (!last) pieces.push(piece(x, end - RADIUS, ROW - end + RADIUS).w(STROKE).bg(line));
      }
      if (opens) pieces.push(piece(at(depth), middle + 10, ROW - middle - 10).w(STROKE).bg(line));
      return pieces;
    }

    /**
     * Folds away the spaces within a space, or shows them again, opening their places.
     * @param {string} id @param {Space[]} kids @param {Context} cx
     */
    fold(id, kids, cx) {
      if (this.folded.has(id)) {
        this.folded.delete(id);
        for (const kid of kids) this.opening.add(kid.id);
      } else this.folded.add(id);
      window.localStorage.setItem("folded", JSON.stringify([...this.folded]));
      cx.notify();
    }

    /**
     * Settings' sections, as the sidebar lists them while Settings is open: the app's, then those the spaces add.
     * They come in one after the other each time Settings opens. @param {Context} cx
     */
    sections(cx) {
      const rail = this.rail;
      const spaces = this.spaces.filter((entry) => this.spaceSettings.includes(entry.id));
      const rows = [
        { key: "label", row: navLabel("Settings", cx, rail) },
        ...SECTIONS.map((one) => ({ key: one.id, glyph: one.icon, label: one.name, section: one.id })),
        ...(spaces.length === 0 ? [] : [{ key: "label-spaces", row: navLabel("Your spaces", cx, rail) }]),
        ...spaces.map((entry) => ({ key: `space-${entry.id}`, glyph: entry.glyph, label: entry.name, section: spaceSection(entry.id) })),
      ];
      this.navKeys = rows.map((item) => item.key);
      return rows.map((item, index) =>
        div()
          .w_full()
          .flex_none()
          .map(enter(`settings-nav-${item.key}`, cx, { keep: true, order: index, rise: 6 }))
          .child(
            "row" in item
              ? item.row
              : navRow(
                  {
                    id: `settings-${item.key}`,
                    glyph: item.glyph,
                    label: item.label,
                    rail,
                    selected: this.section === item.section,
                    trailing: item.section === "app" && this.behind !== null ? this.waiting(cx) : null,
                    onClick: () => emit("settings", item.section),
                  },
                  cx,
                ),
          ),
      );
    }

    /** The dot of a row that leads to a new version waiting to be taken in. @param {Context} cx */
    waiting(cx) {
      return div().flex_none().w(7).h(7).rounded_full().bg(tone(cx).accent);
    }

    /**
     * The place of a row or a label in the sidebar's lists. When the app starts they come in one after the other.
     * A conversation started later makes room for itself: its place opens, and it fades in.
     * @param {string} id @param {import("gpui-kit").Element} row @param {Context} cx @param {boolean} [late]
     */
    slot(id, row, cx, late = false) {
      const place = div().w_full().flex_none().child(row);
      if (late) {
        const here = arrived(`slot-${id}`, cx, { keep: true });
        const opening = moving(`slot-${id}`, here, motion.glide.duration, cx);
        // Open, it is a plain box again, so the shadow of a chosen row is not cut off.
        if (here && !opening) return place.id(`slot-${id}`);
        return place
          .id(`slot-${id}`)
          .overflow_hidden()
          .h(here ? ROW : 0)
          .opacity(here ? 1 : 0)
          .transition("height", motion.glide)
          .transition("opacity", motion.enter);
      }
      return this.launch ? place.map(enter(`slot-${id}`, cx, { keep: true, rise: 6 })) : place.id(`slot-${id}`);
    }

    /**
     * The conversations, newest first, under the part of the recent past each was last active in. Those of a space
     * carry its icon, and open beside it.
     */
    conversations(/** @type {boolean} */ inChat, /** @type {Context} */ cx, /** @type {(chat: { space?: string }) => boolean} */ mine = () => true) {
      const colors = tone(cx);
      const rows = [];
      let heading = "";
      // Once a conversation of a space is listed with its icon, the others keep an icon's room, so the names line up.
      const inset = this.chats.some((chat) => chat.space !== undefined);
      const started = family(this.runs, this.chats);
      for (const chat of this.chats.filter(mine)) {
        const runs = started.under.get(chat.id) ?? [];
        const home = chat.space === undefined ? undefined : this.spaces.find((entry) => entry.id === chat.space);
        const when = period(chat.updatedAt);
        if (when !== heading) rows.push(this.slot(`label-${when}`, navLabel((heading = when), cx, this.rail), cx));
        const read = !this.unread.has(chat.id);
        const mark = this.mark(`chat-${chat.id}`, this.changed({ chat: chat.id }), cx);
        const waiting = this.asked.some((asked) => asked.chat === chat.id);
        if (!waiting) arrived(`waits-chat-${chat.id}`, cx, { shown: false });
        rows.push(
          this.slot(
            `chat-${chat.id}`,
            div().w_full().relative().child(navRow(
            {
              id: `chat-${chat.id}`,
              glyph: chat.space === undefined ? undefined : (home?.glyph ?? "layout-grid"),
              inset,
              label: chat.title,
              rail: this.rail,
              selected: chat.space === undefined ? inChat && this.chatId === chat.id : this.spaceId === chat.space && this.along() === chat.id,
              actions: this.more(chat, cx),
              engaged: this.menuFor === chat.id,
              // A question waiting comes first: the work is held up on the person.
              trailing: waiting
                ? this.waits(`chat-${chat.id}`, cx)
                : chat.busy
                  ? Spinner.new().size("xsmall").color(colors.muted)
                  : mark.drawn
                    ? this.done(`chat-${chat.id}`, mark.on, cx)
                    : read
                      ? div().text_size(type.small).text_color(colors.faint).child(ago(chat.updatedAt))
                      : this.dot(chat.id, cx),
              onClick: () => (chat.space === undefined ? emit("select", chat.id) : this.visit(chat)),
            },
            cx,
            )).when(waiting, (el) => el.child(this.tint(`chat-${chat.id}`, cx))).when(mark.drawn, (el) => el.child(this.wash(`chat-${chat.id}`, mark.on, cx)))
              .when(runs.length > 0 && !this.rail, (el) => el.children(this.guides(0, [], false, true, cx))),
            cx,
            this.first !== undefined && !this.first.has(chat.id),
          ),
        );
        if (read) arrived(`unread-${chat.id}`, cx, { shown: false });
        rows.push(...this.runRows(`chat-${chat.id}`, runs, 1, inChat, cx));
      }
      if (started.loose.length > 0) {
        rows.push(this.slot("label-background", navLabel("Background", cx, this.rail), cx));
        rows.push(...this.runRows("background", started.loose, 0, inChat, cx));
      }
      return rows;
    }

    /**
     * The conversations other work started, under the row they belong to (`key`): one row that counts them and folds
     * them away, then each run, tied to it with the lines the spaces within a space have (`guides`). They show while
     * one of them works, unless the person folded them, and stay folded once all ended, unless the person opened them.
     * @param {string} key @param {import("./runs.js").Run[]} list @param {number} depth @param {boolean} inChat @param {Context} cx
     */
    runRows(key, list, depth, inChat, cx) {
      if (list.length === 0 || this.rail) return [];
      const colors = tone(cx);
      const running = list.filter((run) => run.status === "running").length;
      const failed = list.filter((run) => run.status === "failed").length;
      const open = this.runsOpen.get(key) ?? (depth > 0 && running > 0);
      const place = (/** @type {string} */ id, /** @type {number} */ level, /** @type {boolean[]} */ lines, /** @type {boolean} */ last, /** @type {boolean} */ opens, /** @type {import("gpui-kit").Element} */ row) =>
        this.slot(
          id,
          h_flex()
            .w_full()
            .relative()
            .children(this.guides(level, lines, last, opens, cx))
            .child(div().flex_none().h(1).w(level * INDENT))
            .child(div().flex_1().min_w_0().child(row)),
          cx,
        );
      const head = navRow(
        {
          id: `runs-${key}`,
          glyph: depth === 0 ? "layers" : "bot",
          label: depth === 0 ? plural(list.length, "run", "runs") : plural(list.length, "agent", "agents"),
          trailing: h_flex()
            .gap(6)
            .items_center()
            .text_size(type.small)
            .when(running > 0, (el) => el.child(Spinner.new().size("xsmall").color(colors.muted)))
            .when(running === 0 && failed > 0, (el) => el.child(div().text_color(colors.warn).child(`${failed} failed`)))
            .child(icon(open ? "chevron-down" : "chevron-right", 14).text_color(colors.faint)),
          onClick: (_event, cx) => {
            this.runsOpen.set(key, !open);
            kept.save("runs-open", [...this.runsOpen]);
            cx.notify();
          },
        },
        cx,
      );
      const rows = [place(`runs-${key}`, depth, [], true, open, head)];
      if (!open) return rows;
      const shown = list.slice(0, SHOWN);
      const lines = depth === 0 ? [] : [false];
      shown.forEach((run, at) => {
        const last = at === shown.length - 1 && list.length <= SHOWN;
        const home = run.space === null ? undefined : this.spaces.find((entry) => entry.id === run.space);
        rows.push(
          place(
            `run-${run.chat}`,
            depth + 1,
            lines,
            last,
            false,
            navRow(
              {
                id: `run-${run.chat}`,
                glyph: depth === 0 ? (home?.glyph ?? "bot") : undefined,
                label: runLabel(run),
                selected: inChat && this.chatId === run.chat,
                trailing:
                  run.status === "running"
                    ? Spinner.new().size("xsmall").color(colors.muted)
                    : div()
                        .text_size(type.small)
                        .text_color(run.status === "failed" ? colors.warn : colors.faint)
                        .child(run.status === "failed" ? "failed" : run.status === "stopped" ? "stopped" : runCost(run) || ago(run.endedAt ?? run.startedAt)),
                onClick: () => emit("select", run.chat),
              },
              cx,
            ),
          ),
        );
      });
      if (list.length > SHOWN)
        rows.push(this.slot(`runs-${key}-more`, div().pl((depth + 1) * INDENT + space.md).py(6).text_size(type.small).text_color(colors.faint).child(`and ${list.length - SHOWN} earlier`), cx));
      return rows;
    }

    /**
     * What a space's row ends with, for a space that updates itself: that it is updating, or that its updater
     * changed something the person has not seen. @param {string} id @param {Context} cx
     */
    fresh(id, cx) {
      const state = this.updates[id];
      const news = this.news(id) && this.spaceId !== id;
      if (!news) arrived(`unread-space-${id}`, cx, { shown: false });
      if (state?.running) return Spinner.new().size("xsmall").color(tone(cx).muted);
      return news ? this.dot(`space-${id}`, cx) : null;
    }

    /** Whether a question waits for the person in the space `id`: from its conversation, or one shown beside it. @param {string} id */
    asks(id) {
      return this.asked.some((asked) => asked.space === id || this.attached[id] === asked.chat);
    }

    /**
     * The mark of a question waiting for the person, in the notch's colour for it, on the row of its conversation and
     * of its space. It lands when the question comes; a row without one forgets it (`arrived` with `shown: false`), so
     * the next lands again. @param {string} id @param {Context} cx
     */
    waits(id, cx) {
      const here = arrived(`waits-${id}`, cx, { keep: true });
      return h_flex()
        .id(`waits-${id}-mark`)
        .size(9)
        .items_center()
        .justify_center()
        .tooltip("Needs your answer")
        .child(
          div()
            .id(`waits-${id}`)
            .size(here ? 8 : 0)
            .rounded_full()
            .bg(tone(cx).warn)
            .spring("width", motion.land)
            .spring("height", motion.land),
        );
    }

    /** The mark of something that changed out of sight: a conversation that finished, a space that was updated. It lands. @param {number | string} id @param {Context} cx */
    dot(id, cx) {
      const here = arrived(`unread-${id}`, cx, { keep: true });
      return h_flex()
        .size(9)
        .items_center()
        .justify_center()
        .child(
          div()
            .id(`unread-${id}`)
            .size(here ? 7 : 0)
            .rounded_full()
            .bg(tone(cx).accent)
            .spring("width", motion.land)
            .spring("height", motion.land),
        );
    }

    /**
     * Whether the last publish changed what a row stands for: the spaces whose files it touched; for a change outside
     * every space, the space whose conversation made it, or else the conversation that made it.
     * @param {{ space?: string, chat?: number }} row
     */
    changed(row) {
      const done = this.published;
      if (done === null) return false;
      if (done.spaces.length > 0) return row.space !== undefined && done.spaces.includes(row.space);
      const mine = this.chats.find((chat) => chat.id === done.chat)?.space;
      if (mine !== undefined) return row.space === mine;
      return row.chat !== undefined && row.chat === done.chat;
    }

    /**
     * How a row marked by the last publish stands now: drawn while its mark comes and goes, and `on` while it is
     * green. It is first drawn off, so the green eases in when the window has just loaded the change.
     * @param {string} key @param {boolean} hit @param {Context} cx
     */
    mark(key, hit, cx) {
      const age = this.published === null ? Infinity : Date.now() - this.published.at;
      if (!hit || age >= motion.mark.hold + motion.mark.out.duration) return { drawn: false, on: false };
      const here = arrived(`mark-${key}-${this.published?.commit}`, cx);
      return { drawn: true, on: here && age < motion.mark.hold };
    }

    /**
     * The tint a row eases into while it is marked: the theme's `ok` colour laid over the row, so it shows whatever
     * the theme draws a chosen row with. It takes no pointer, so the row under it is still pressed and hovered.
     * @param {string} key @param {boolean} on @param {Context} cx
     */
    wash(key, on, cx) {
      return div()
        .id(`wash-${key}`)
        .absolute()
        .top_0()
        .bottom_0()
        .left_0()
        .right_0()
        .rounded(radius.control)
        .bg(tone(cx).ok)
        .opacity(on ? motion.mark.strength : 0)
        .transition("opacity", on ? motion.mark.in : motion.mark.out);
    }

    /** The amber that stays on a row while a question waits in it, under its dot (`waits`). @param {string} key @param {Context} cx */
    tint(key, cx) {
      return div().id(`tint-${key}`).absolute().top_0().bottom_0().left_0().right_0().rounded(radius.control).bg(tone(cx).warn).opacity(0.14);
    }

    /** The green dot that lands at the end of a marked row, and goes again. @param {string} key @param {boolean} on @param {Context} cx */
    done(key, on, cx) {
      return h_flex()
        .size(9)
        .items_center()
        .justify_center()
        .child(
          div()
            .id(`done-${key}`)
            .size(on ? 7 : 0)
            .rounded_full()
            .bg(tone(cx).ok)
            .spring("width", motion.land)
            .spring("height", motion.land),
        );
    }

    /**
     * Which Spaces the window shows, when this device knows more than one (Settings › Devices): this computer's own,
     * or any computer it is paired with, picked from a menu at the top of the sidebar. The window swaps in place: the
     * other Spaces loads behind this one and takes the window once it has drawn, where it was left (`host.show`). This
     * computer's own Spaces keeps running whatever the window shows. Nothing is drawn while there is only one.
     * @param {boolean} rail @param {Context} cx
     */
    switcher(rail, cx) {
      const all = computers();
      if (all === null || all.list.length < 2) return div();
      const colors = tone(cx);
      const shown = all.list.find((one) => one.id === all.showing);
      const glyph = (/** @type {{ kind: string }} */ one) => (one.kind === "here" ? "laptop" : "monitor-smartphone");
      return Popover.new("sides-menu")
        .open(this.sidesOpen)
        .on_open_change((open, cx) => {
          this.sidesOpen = open;
          cx.notify();
        })
        .anchor("top_left")
        .trigger(
          navRow(
            { id: "sides", glyph: glyph(shown ?? all.list[0]), label: shown?.name ?? "Spaces", rail, trailing: icon("chevrons-up-down", 14).text_color(colors.faint), onClick: () => undefined },
            cx,
          ),
        )
        .content(
          menu(cx, { id: "sides", open: this.sidesOpen })
            .w(240)
            .mt(space.xs)
            .child(menuLabel("Show the Spaces of", cx))
            .children(
              all.list.map((one, index) =>
                menuItem(
                  {
                    id: `side-${index}`,
                    glyph: glyph(one),
                    // One that does not answer now says so: picking it shows what it needs.
                    label: one.connected || one.kind === "here" ? one.name : `${one.name} (not reachable)`,
                    chosen: one.id === all.showing,
                    onClick: (_event, cx) => {
                      this.sidesOpen = false;
                      if (one.id !== all.showing) all.show(one.id);
                      cx.notify();
                    },
                  },
                  cx,
                ),
              ),
            ),
        );
    }
  };
