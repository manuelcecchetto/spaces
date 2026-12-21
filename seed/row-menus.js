// The menus of the sidebar's rows: a space's (open, rename, move, runs on, export, settings, Hold to delete, and the
// space's own `actions`) and a conversation's (rename, delete), the dialogs they open, and a deleted space falling
// apart in pieces.
//
// It is a part of the window (`main.js`), not a view of its own: `RowMenus(Base)` adds these methods to the window's
// class, so `this` is the window, with its state set in its `init`.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Popover } from "gpui-base";
import { Dissolve } from "gpui-component";
import { RAIL } from "./layout.js";
import { rowActions } from "./lib/rows.js";
import Settings, { spaceSection } from "./settings.js";
import { openShare } from "./share.js";
import { reviewRelease } from "./explore.js";
import { app, chats, commands } from "./lib/brain.js";
import { away, emit, on } from "./lib/bus.js";
import { call } from "brain";
import { phone } from "host";
import { arrived, motion } from "./motion.js";
import { depth, frame, radius, space, tone, type } from "./theme.js";
import { ROW, button, dialog, dialogActions, dialogButton, icon, menu, menuItem, pressed, rule } from "./ui.js";
import { INDENT, MENU, same } from "./chrome.js";
import { nameShown, placeShown, shownPlaces } from "./shown.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("./main.js").Space} Space */
/** @typedef {import("./main.js").ChatRow} ChatRow */
const GUTTER = frame.gutter;
const HOLD = 1000;
/** A space deleted falls apart (`Dissolve`): its rows and its page in pieces this size, in points. */
const DUST = { row: 3, page: 4 };

/** @param {any} Base */
export const RowMenus = (Base) =>
  class extends Base {
    /**
     * "Hold to delete" in a space's menu: pressed, a wash fills it in a second, and the space goes when it is full.
     * Let go, or moved off it, and nothing happens. @param {Space} entry @param {Space[]} within @param {Context} cx
     */
    deleteRow(entry, within, cx) {
      const colors = tone(cx);
      const look = { colors, shadows: depth(cx) };
      const held = this.deleting?.space === entry.id;
      const release = (/** @type {Context} */ cx) => {
        if (this.deleting?.space !== entry.id) return;
        this.deleting = undefined;
        cx.notify();
      };
      return div()
        .id(`space-delete-${entry.id}`)
        .relative()
        .w_full()
        .h(30)
        .rounded(radius.control)
        .overflow_hidden()
        .cursor_pointer()
        .hover((style) => style.bg(colors.badSoft))
        .on_mouse_down("left", (_event, cx) => {
          cx.stop_propagation();
          const n = ++this.presses;
          const ids = [entry.id, ...within.map((kid) => kid.id)];
          this.deleting = { space: entry.id, n };
          // The window is pictured now, with the menu above the rows, so they can fall apart when the press is held.
          this.picture = { n };
          cx.spawn(async (cx) => {
            const taken = await app.snapshot().catch(() => undefined);
            if (this.picture?.n !== n || taken === undefined) return;
            this.picture.src = taken.src;
            cx.notify();
          });
          cx.notify();
          cx.timer.after(HOLD, (cx) => {
            if (this.deleting?.n !== n) return;
            this.deleting = undefined;
            this.spaceMenu = undefined;
            this.fallApart(entry, ids, n, look, cx);
          });
        })
        .on_mouse_up("left", (_event, cx) => release(cx))
        .on_hover((hovered, cx) => (hovered ? undefined : release(cx)))
        .child(
          div()
            .id(`space-delete-fill-${entry.id}`)
            .absolute()
            .top_0()
            .left_0()
            .h_full()
            .bg(colors.bad)
            .opacity(0.24)
            .w(held ? MENU - 12 : 0)
            .transition("width", held ? { duration: HOLD, easing: "linear" } : { duration: 160, easing: "ease-out" }),
        )
        .child(
          h_flex()
            .relative()
            .size_full()
            .px(space.sm)
            .gap(space.sm)
            .items_center()
            .text_size(type.ui)
            .text_color(colors.bad)
            .child(icon("trash", 15).text_color(colors.bad))
            .child(div().flex_1().min_w_0().truncate().child(held ? "Keep holding" : within.length > 0 ? "Hold to delete all" : "Hold to delete")),
        );
    }

    /**
     * Deletes spaces held to be deleted: their rows fall apart and close up, the page in sight of one of them falls
     * apart over what was open before it, and then they are deleted. If they cannot be, the rows come back and the
     * person is told why.
     * @param {Space} entry @param {string[]} ids @param {number} n
     * @param {{ colors: ReturnType<typeof tone>, shadows: ReturnType<typeof depth> }} look @param {Context} cx
     */
    fallApart(entry, ids, n, look, cx) {
      const src = this.picture?.n === n ? this.picture.src : undefined;
      this.picture = undefined;
      const shown = this.spaceId;
      const size = window.viewport_size();
      const page = shown !== undefined && ids.includes(shown) && { width: size.width - (this.rail ? RAIL : this.sideWidth) - GUTTER };
      this.dissolving = { n, ids, shown, going: false, closed: false, src, page, pane: tone(cx).pane };
      this.leaveSpaces((space) => ids.includes(space), cx);
      cx.notify();
      const mine = (/** @type {Context} */ cx, /** @type {() => void} */ then) => {
        if (this.dissolving?.n !== n) return;
        then();
        cx.notify();
      };
      // Drawn in place once, the pieces go from the next frame.
      cx.timer.after(24, (cx) => mine(cx, () => this.dissolving && (this.dissolving.going = true)));
      cx.timer.after(motion.dissolve.total - 300, (cx) => mine(cx, () => this.dissolving && (this.dissolving.closed = true)));
      cx.timer.after(motion.dissolve.total, (cx) =>
        mine(cx, () => {
          if (this.dissolving) this.dissolving.page = false;
          // The publish that deletes them loads the app anew, without their rows.
          app.deleteSpace(entry.id).catch((error) => {
            if (this.dissolving?.n === n) this.dissolving = undefined;
            cx.notify();
            window.open_dialog(() =>
              dialog(look, `${entry.name} was not deleted`, String(error?.message ?? error)).child(
                dialogActions([dialogButton(look, { id: "space-delete-ok", label: "OK", kind: "main", onClick: () => void window.close_dialog() })]),
              ),
            );
          });
        }),
      );
    }

    /**
     * The row of a space falling apart, then closing up: `Dissolve` paints it from the picture taken as the press began,
     * the highlight of a chosen row fading under it. Without a picture, it only closes up.
     * @param {Space} entry @param {number} depth @param {Context} cx
     */
    dissolvingRow(entry, depth, cx) {
      const colors = tone(cx);
      const going = this.dissolving;
      const rail = this.rail;
      return div()
        .id(`slot-space-${entry.id}`)
        .w_full()
        .flex_none()
        .relative()
        .h(going?.closed ? 0 : ROW)
        .transition("height", motion.glide)
        .when(going?.shown === entry.id, (el) =>
          el.child(
            div()
              .id(`dust-chosen-${going?.n}-${entry.id}`)
              .absolute()
              .top_0()
              .bottom_0()
              .right_0()
              .left(rail ? 0 : depth * INDENT)
              .rounded(radius.control)
              .bg(colors.glass)
              .opacity(going?.going ? 0 : 1)
              .transition("opacity", { duration: motion.dissolve.sweep, easing: "ease-out" }),
          ),
        )
        .when(going?.src !== undefined, (el) =>
          el.child(Dissolve.new(`dust-${going?.n}-${entry.id}`, going?.src ?? "").piece(DUST.row).absolute().top_0().left_0().w_full().h(ROW)),
        );
    }

    /**
     * What the page of a deleted space showed, falling apart over what took its place: `Dissolve` lets go of what
     * stands out on it, and its background is wiped away from the left just ahead of the pieces.
     * @param {Context} cx
     */
    dust(cx) {
      const going = this.dissolving;
      if (going?.src === undefined || !going.page) return div();
      return div()
        .absolute()
        .top_0()
        .left_0()
        .size_full()
        .child(
          // The page's background, held at the right edge and narrowing from the left, so what took its place shows
          // where the pieces have gone.
          div()
            .id(`dust-wipe-${going.n}`)
            .absolute()
            .top_0()
            .bottom_0()
            .right_0()
            .bg(going.pane)
            .w(going.going ? 0 : going.page.width)
            .transition("width", { duration: motion.dissolve.sweep, easing: "linear" }),
        )
        .child(Dissolve.new(`dust-page-${going.n}`, going.src).piece(DUST.page).absolute().top_0().left_0().size_full());
    }

    /** The button a conversation's row brings out, and its menu. @param {ChatRow} chat @param {Context} cx */
    more(chat, cx) {
      const colors = tone(cx);
      const close = (/** @type {Context} */ cx) => {
        this.menuFor = undefined;
        cx.notify();
      };
      if (this.menuFor !== chat.id) arrived(`chat-${chat.id}-menu`, cx, { shown: false });
      return Popover.new(`chat-menu-${chat.id}`)
        .open(this.menuFor === chat.id)
        .on_open_change((open, cx) => {
          this.menuFor = open ? chat.id : undefined;
          cx.notify();
        })
        .anchor("top_left")
        .trigger(
          h_flex()
            .id(`chat-more-${chat.id}`)
            .size(22)
            .items_center()
            .justify_center()
            .rounded(radius.small)
            .text_color(colors.muted)
            .cursor_pointer()
            .hover((style) => style.bg(colors.raised).text_color(colors.fg))
            .child(icon("ellipsis", 15)),
        )
        .when(this.menuFor === chat.id, (el) => el.content(
          menu(cx, { id: `chat-${chat.id}`, open: true })
            .w(168)
            .mt(space.xs)
            .child(
              menuItem(
                { id: `chat-rename-${chat.id}`, glyph: "pencil", label: "Rename", onClick: (_event, cx) => (close(cx), this.rename(chat, cx)) },
                cx,
              ),
            )
            .child(
              menuItem(
                {
                  id: `chat-delete-${chat.id}`,
                  glyph: "trash",
                  label: "Delete",
                  danger: true,
                  onClick: (_event, cx) => (close(cx), this.remove(chat, cx)),
                },
                cx,
              ),
            ),
        ));
    }

    /**
     * What the menu of a space's row offers above deleting it: a new name, a new place, its settings and its folder
     * when it has them, and a PDF of it. @param {Space} entry @param {Context} cx
     */
    spaceActions(entry, cx) {
      /** Closes the menu, then acts. @param {(cx: Context) => void} act */
      const then = (act) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => {
        this.spaceMenu = undefined;
        cx.notify();
        act(cx);
      };
      // A space shown from another computer: only a name of this window's own (`shown.js`); the rest is its owner's.
      if (entry.remote)
        return [
          menuItem({ id: `space-rename-${entry.id}`, glyph: "pencil", label: "Rename here…", onClick: then((cx) => this.renameSpace(entry, cx)) }, cx),
          menuItem({ id: `space-move-${entry.id}`, glyph: "folder-input", label: "Move into…", onClick: (_event, cx) => ((this.moving = true), cx.notify()) }, cx),
        ];
      // What the space adds itself (`actions` in its main.js, `lib/rows.js`), first.
      const own = rowActions(entry.actions).map((item, at) =>
        menuItem({ id: `space-own-${entry.id}-${at}`, glyph: item.glyph, label: item.label, onClick: then((cx) => this.rowAction(entry, item, cx)) }, cx),
      );
      return [
        ...own,
        ...(own.length > 0 ? [rule(cx)] : []),
        menuItem({ id: `space-rename-${entry.id}`, glyph: "pencil", label: "Rename…", onClick: then((cx) => this.renameSpace(entry, cx)) }, cx),
        menuItem(
          {
            id: `space-move-${entry.id}`,
            glyph: "folder-input",
            label: "Move into…",
            onClick: (_event, cx) => {
              this.moving = true;
              cx.notify();
            },
          },
          cx,
        ),
        // Only once there is more than one account to choose from.
        ...(this.accounts.length > 1
          ? [
              menuItem(
                {
                  id: `space-runs-on-${entry.id}`,
                  glyph: "sparkles",
                  label: "Runs on…",
                  onClick: (_event, cx) => {
                    this.choosingModel = true;
                    cx.notify();
                  },
                },
                cx,
              ),
            ]
          : []),
        // A paired device sees nothing until shared; this shares the space with some of them (`spaces.showOn`).
        ...(!away() && (this.pairedDevices ?? []).length > 0
          ? [menuItem({ id: `space-seen-${entry.id}`, glyph: "eye", label: "Share with…", onClick: (_event, cx) => ((this.choosingSeen = true), this.loadSeen(cx), cx.notify()) }, cx)]
          : []),
        ...(this.spaceSettings.includes(entry.id)
          ? [menuItem({ id: `space-settings-${entry.id}`, glyph: "settings", label: "Settings", onClick: then(() => emit("settings", spaceSection(entry.id))) }, cx)]
          : []),
        // The folder is on the computer Spaces runs on, and so is its Finder: not offered from another device.
        ...(typeof this.placed[entry.id]?.folder === "string" && !away()
          ? [menuItem({ id: `space-folder-${entry.id}`, glyph: "folder-open", label: "Show folder", onClick: then((cx) => this.attempt(() => app.revealSpace(entry.id), "The folder was not shown", { colors: tone(cx), shadows: depth(cx) })) }, cx)]
          : []),
        ...(!away() && phone() === null
          ? [menuItem({ id: `space-phone-${entry.id}`, glyph: "smartphone", label: "Phone Preview", onClick: then((cx) => this.attempt(() => app.previewPhone(entry.id), "Couldn’t open Phone Preview", { colors: tone(cx), shadows: depth(cx) })) }, cx)]
          : []),
        // A link anyone can open (share.js): made on this Mac, which keeps it live, so not offered from another device.
        ...(!away() ? [menuItem({ id: `space-share-${entry.id}`, glyph: "share-2", label: "Share…", onClick: then((cx) => this.share(entry, cx)) }, cx)] : []),
        ...(!away() ? [menuItem({ id: `space-connect-${entry.id}`, glyph: "plug", label: "Connect here…", onClick: then(cx => this.openSources(cx, { within: entry.id })) }, cx)] : []),
        ...(!away() && entry.id !== "explore" && entry.id !== "shared"
          ? [menuItem({ id: `publish-${entry.id}`, glyph: "globe", label: "Publish to Explore…", onClick: then((cx) => reviewRelease(entry, cx)) }, cx)]
          : []),
        // The PDF is kept and opened on the device the person is at; a phone has no Downloads, so it is offered in
        // the system's share sheet there (`app.exportPdf`).
        phone() === null
          ? menuItem({ id: `space-export-${entry.id}`, glyph: "file-down", label: "Export as PDF", onClick: then((cx) => this.exportPdf(cx, entry.id)) }, cx)
          : menuItem({ id: `space-export-${entry.id}`, glyph: "share", label: "Share as PDF", onClick: then((cx) => this.exportPdf(cx, entry.id)) }, cx),
      ];
    }

    /** Opens Share… for a space (`share.js`). @param {Space} entry @param {Context} cx */
    share(entry, cx) {
      openShare({ space: entry.id, name: entry.name }, { colors: tone(cx), shadows: depth(cx) });
    }

    /**
     * Does what an item a space added to its row's menu says: a link, a message, or one of its commands, after asking
     * when the item has `confirm`. @param {Space} entry @param {ReturnType<typeof rowActions>[number]} item @param {Context} cx
     */
    rowAction(entry, item, cx) {
      const look = { colors: tone(cx), shadows: depth(cx) };
      const act = () => {
        if (item.go !== undefined) return emit("go", { space: entry.id, ...item.go });
        if (item.emit !== undefined) return emit(item.emit.name, item.emit.value);
        if (item.command !== undefined) this.attempt(() => commands.run(entry.id, /** @type {string} */ (item.command), item.inputs), `${item.label} did not start`, look);
      };
      if (item.confirm === undefined) return act();
      window.open_dialog(() =>
        dialog(look, item.confirm ?? "", "").child(
          dialogActions([
            dialogButton(look, { id: "space-own-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
            dialogButton(look, { id: "space-own-go", label: item.label, kind: "main", onClick: () => (window.close_dialog(), act()) }),
          ]),
        ),
      );
    }

    /**
     * The menu turned into the accounts a space can run on: the person's own model, which a space within another takes
     * from it, or one account, whose model of the same name it then uses. @param {Space} entry @param {Context} cx
     */
    modelRows(entry, cx) {
      const own = this.placed[entry.id]?.model ?? null;
      const provider = own === null ? null : own.split("/")[0];
      const parentId = this.placed[entry.id]?.within ?? null;
      const parentName = parentId === null ? null : (this.spaces.find((one) => one.id === parentId)?.name ?? parentId);
      /** @param {string | null} model */
      const choose = (model) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => {
        this.spaceMenu = undefined;
        this.choosingModel = false;
        cx.notify();
        this.attempt(() => app.setSpaceModel(entry.id, model), `${entry.name} was not changed`, { colors: tone(cx), shadows: depth(cx) });
      };
      return [
        menuItem(
          {
            id: `space-model-back-${entry.id}`,
            glyph: "chevron-left",
            label: `${entry.name} runs on`,
            onClick: (_event, cx) => {
              this.choosingModel = false;
              cx.notify();
            },
          },
          cx,
        ),
        menuItem({ id: `space-model-own-${entry.id}`, label: parentName === null ? "Your model" : `As ${parentName}`, chosen: own === null, onClick: choose(null) }, cx),
        ...this.accounts.map((account) =>
          menuItem({ id: `space-model-${entry.id}-${account.id}`, label: account.name, chosen: provider === account.id, onClick: choose(account.id) }, cx),
        ),
      ];
    }

    /** What each paired device sees, read when "Seen on…" opens. @param {Context} cx */
    loadSeen(cx) {
      cx.spawn(async (cx) => {
        try {
          const list = await call("spaces.sharing", {});
          this.seenRules = Object.fromEntries((Array.isArray(list) ? list : []).map((/** @type {any} */ one) => [one.device, one]));
          cx.notify();
        } catch {}
      });
    }

    /**
     * The menu turned into the paired devices, each ticked when the space is shared with it; a press shares or stops.
     * @param {Space} entry @param {Context} cx
     */
    seenRows(entry, cx) {
      const rules = this.seenRules ?? {};
      const sees = (/** @type {string} */ device) => {
        const rule = rules[device];
        // Nothing until shared: a device with no rule sees nothing.
        if (rule === undefined) return false;
        return rule.only !== undefined ? rule.only.includes(entry.id) : !(rule.hidden ?? []).includes(entry.id);
      };
      return [
        menuItem({ id: `space-seen-back-${entry.id}`, glyph: "chevron-left", label: `Share ${entry.name} with`, onClick: (_event, cx) => ((this.choosingSeen = false), cx.notify()) }, cx),
        ...(this.pairedDevices ?? []).map((/** @type {{ id: string, name: string }} */ device) =>
          menuItem(
            {
              id: `space-seen-${entry.id}-${device.id}`,
              label: device.name,
              chosen: sees(device.id),
              onClick: (_event, cx) => {
                const method = sees(device.id) ? "spaces.hideFrom" : "spaces.showOn";
                this.attempt(
                  async () => (await call(method, { space: entry.id, device: device.id }), this.loadSeen(cx), emit("sharing", null)),
                  `${entry.name} was not changed`,
                  { colors: tone(cx), shadows: depth(cx) },
                );
              },
            },
            cx,
          ),
        ),
      ];
    }

    /**
     * The menu turned into the places a space can move to: the top of the sidebar, and every space but itself, those
     * within it and the one it is in now. @param {Space} entry @param {Space[]} inside @param {string | null} now
     * @param {Context} cx
     */
    moveRows(entry, inside, now, cx) {
      const out = new Set([entry.id, ...inside.map((kid) => kid.id)]);
      const side = entry.remote ? entry.side : undefined;
      const grouping = !!side && this.movingAll === true;
      const current = grouping ? shownPlaces()[`side:${side}`] ?? null : now;
      /** @param {string | null} within */
      const go = (within) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => {
        this.spaceMenu = undefined;
        this.moving = this.movingAll = false;
        cx.notify();
        // A computer's default groups roots, without erasing individual moves.
        if (grouping) return void placeShown(`side:${side}`, within);
        if (entry.remote) return void placeShown(entry.id, within);
        this.attempt(() => app.moveSpace(entry.id, within), `${entry.name} was not moved`, { colors: tone(cx), shadows: depth(cx) });
      };
      return [
        menuItem(
          {
            id: `space-move-back-${entry.id}`,
            glyph: "chevron-left",
            label: grouping ? "Group spaces under" : `Move ${entry.name} into`,
            onClick: (_event, cx) => {
              this.moving = this.movingAll = false;
              cx.notify();
            },
          },
          cx,
        ),
        ...(side === undefined
          ? []
          : [
              menuItem(
                {
                  id: `space-move-all-${entry.id}`,
                  glyph: "layers",
                  label: `Group from ${entry.sideName ?? "this computer"}`,
                  chosen: this.movingAll === true,
                  onClick: (_event, cx) => ((this.movingAll = !this.movingAll), cx.notify()),
                },
                cx,
              ),
            ]),
        div()
          .id(`space-move-list-${entry.id}`)
          .max_h(280)
          .overflow_y_scroll()
          .child(
            v_flex()
              .w_full()
              .when(entry.remote && !grouping && shownPlaces()[entry.id] !== undefined, (el) =>
                el.child(menuItem({ id: `space-move-auto-${entry.id}`, glyph: "rotate-ccw", label: "Follow original placement", onClick: go(null) }, cx)))
              .when(current !== null || (!!entry.remote && !grouping && shownPlaces()[entry.id] !== ""), (el) =>
                el.child(menuItem({ id: `space-move-top-${entry.id}`, glyph: "arrow-up-to-line", label: grouping ? "Remove group" : "The top of the sidebar", onClick: go(entry.remote && !grouping ? "" : null) }, cx)))
              .children(
                this.navSpaces
                  // No group inside its own computer. A local SPACE.md can only name a local parent.
                  .filter((other) => !out.has(other.id) && other.id !== current && other.failure === undefined &&
                    (grouping ? other.side !== side : entry.remote || !other.remote))
                  .map((other) => menuItem({ id: `space-move-to-${entry.id}-${other.id}`, glyph: other.glyph, label: other.name, onClick: go(other.id) }, cx)),
              ),
          ),
      ];
    }

    /** Asks for a space's new name, which is published at once. @param {Space} entry @param {Context} cx */
    renameSpace(entry, cx) {
      const look = { colors: tone(cx), shadows: depth(cx) };
      const name = this.name;
      name.set_value(entry.name);
      const save = (this.named = () => {
        window.close_dialog();
        const next = name.value().trim();
        if (entry.remote) return void (next !== entry.name && nameShown(entry.id, next));
        if (next !== "" && next !== entry.name) this.attempt(() => app.renameSpace(entry.id, next), `${entry.name} was not renamed`, look);
      });
      window.open_dialog(() =>
        dialog(look, "Rename space", null)
          .child(
            Input.new(name)
              .w_full()
              .h(34)
              .px(10)
              .rounded(radius.control)
              .border(1)
              .border_color(look.colors.lineStrong)
              .bg(look.colors.sunken)
              .text_size(type.body)
              .text_color(look.colors.fg),
          )
          .child(
            dialogActions([
              dialogButton(look, { id: "rename-space-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
              dialogButton(look, { id: "rename-space-save", label: "Rename", kind: "main", onClick: save }),
            ]),
          ),
      );
      cx.timer.after(60, () => window.focus_next());
    }

    /**
     * Runs what the space menu asked for, and says in a dialog why it did not happen, if it did not.
     * @param {() => Promise<unknown>} work @param {string} failed The dialog's title
     * @param {{ colors: ReturnType<typeof tone>, shadows: ReturnType<typeof depth> }} look The colours, taken by the
     *   caller while its `cx` was valid: a dialog's button runs later, and a `cx` kept from when the dialog opened
     *   throws ("cx is no longer valid"), which stopped every rename.
     */
    attempt(work, failed, look) {
      work().catch((error) =>
        window.open_dialog(() =>
          dialog(look, failed, String(error?.message ?? error)).child(
            dialogActions([dialogButton(look, { id: "space-action-ok", label: "OK", kind: "main", onClick: () => void window.close_dialog() })]),
          ),
        ),
      );
    }

    /** Asks for a conversation's new name. @param {ChatRow} chat @param {Context} cx */
    rename(chat, cx) {
      const look = { colors: tone(cx), shadows: depth(cx) };
      const name = this.name;
      name.set_value(chat.title);
      const save = (this.named = () => {
        window.close_dialog();
        const title = name.value();
        if (title.trim() !== "") this.attempt(() => chats.rename(chat.id, title), "The conversation was not renamed", look);
      });
      window.open_dialog(() =>
        dialog(look, "Rename conversation", null)
          .child(
            Input.new(name)
              .w_full()
              .h(34)
              .px(10)
              .rounded(radius.control)
              .border(1)
              .border_color(look.colors.lineStrong)
              .bg(look.colors.sunken)
              .text_size(type.body)
              .text_color(look.colors.fg),
          )
          .child(
            dialogActions([
              dialogButton(look, { id: "rename-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
              dialogButton(look, { id: "rename-save", label: "Rename", kind: "main", onClick: save }),
            ]),
          ),
      );
      // The field is the dialog's first stop, so this puts the keyboard in it once the dialog is drawn.
      cx.timer.after(60, () => window.focus_next());
    }

    /** Asks before a conversation is taken off the list. @param {ChatRow} chat @param {Context} cx */
    remove(chat, cx) {
      const look = { colors: tone(cx), shadows: depth(cx) };
      window.open_dialog(() =>
        dialog(look, "Delete this conversation?", `"${chat.title}" will be taken off the list. This cannot be undone.`).child(
          dialogActions([
            dialogButton(look, { id: "delete-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
            dialogButton(look, {
              id: "delete-confirm",
              label: "Delete",
              kind: "danger",
              onClick: () => {
                window.close_dialog();
                // Once it is gone the list says so, and the window leaves it if it is what the sheet shows (`listed`).
                this.attempt(() => chats.remove(chat.id), "The conversation was not deleted", look);
              },
            }),
          ]),
        ),
      );
    }
  };
