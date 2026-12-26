// Settings › Devices: pairing an iPhone or another computer with this one, and the devices paired. Its id stays "phone".
//
// Pairing shows a QR code of a link that holds what the phone needs to reach this Mac and a key only the two of them
// hold (`remote.pair` in the brain). The iPhone's Camera reads it and opens Spaces with the link; from then on the
// phone shows this Mac's spaces and talks to its agent, over the Wi-Fi or Tailscale, while Spaces is open here. The
// code goes away once its phone connected. Each phone paired can be forgotten, which cuts it off at once.
//
// A computer pairs with a link instead. Devices manages trusted pairings; it does not place spaces or
// grant workspace membership. Only a client using a paired brain needs to choose its host.
//
// Each device can be renamed, so two iPhones can be told apart. Every request the brain gets knows which device sent
// it, and its `profile` holds whatever the app keeps about it (`remote.profile`); nothing here draws more than the name.

import { PathBuilder, View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { call } from "brain";
import * as host from "host";
import { connection, phone } from "host";
import { app, drafts, follow } from "../lib/brain.js";
import { toggle } from "../parts.js";
import { away, computers, emit, on } from "../lib/bus.js";
import { ago } from "../lib/format.js";
import { depth, radius, space, tone, type } from "../theme.js";
import { button, dialog, dialogActions, dialogButton, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, name: string, added: number, seen: number | null, connected: boolean, profile: Record<string, unknown> }} Device */

export const name = "Devices";
export const icon = "monitor-smartphone";

/** The light around the code that a reader needs, in modules. */
const QUIET = 4;

/**
 * The code drawn dark on white whatever the appearance, which every reader reads: each row's runs of dark modules as
 * one shape, at a whole number of points a module.
 * @param {string[]} rows
 */
const code = (rows) => {
  const module = Math.max(3, Math.floor(232 / rows.length));
  const side = rows.length * module;
  let path = PathBuilder.fill();
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      if (row[x] !== "1") {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end] === "1") end++;
      path = path.move_to(x * module, y * module).line_to(end * module, y * module).line_to(end * module, (y + 1) * module).line_to(x * module, (y + 1) * module).close();
      x = end;
    }
  });
  return div()
    .flex_none()
    .p(QUIET * module)
    .rounded(radius.card)
    .bg("#ffffff") // fixed colour: a code is read black on white, whatever the look
    .child(window.paint_path(path.build(), "#000000").size(side)); // fixed colour
};

export default class PhoneSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Device[]} */
    this.devices = [];
    /** The code on show, and the phone it pairs. @type {{ id: string, qr: string[] } | null} */
    this.shown = null;
    /** Why pairing failed, if it did. @type {string | null} */
    this.failed = null;
    /** A computer's link was just copied: the device it pairs, until it connects. @type {string | null} */
    this.copied = null;
    /** @type {string | null} */
    this.copyError = null;
    /** The field of the rename dialog. */
    this.name = InputState.new({ placeholder: "Name" });
    /** What Enter in the field does: the open dialog's save. */
    this.named = () => undefined;
    this.name.on("submit", () => this.named());
    /** What each paired device sees (`spaces.sharing`): { "<device id>": { hidden?, only?, through, drafts?, names } }. */
    this.sharing = /** @type {Record<string, { hidden?: string[], only?: string[], through?: boolean, drafts?: boolean, names?: Record<string, string> }>} */ ({});
    const sharing = (/** @type {Context} */ cx) =>
      cx.spawn(async (cx) => {
        try {
          const list = await call("spaces.sharing", {});
          this.sharing = Object.fromEntries((Array.isArray(list) ? list : []).map((/** @type {any} */ one) => [one.device, one]));
          cx.notify();
        } catch {}
      });
    // Asked again when the spaces or the devices change: hiding one from its menu shows here.
    follow(cx, "spaces", (_ids, cx) => sharing(cx));
    on(cx, "sharing", (_value, cx) => sharing(cx));
    follow(cx, "remote/devices", (list, cx) => {
      sharing(cx);
      this.devices = Array.isArray(list) ? list : [];
      // Its phone connected: the code is done with.
      if (this.devices.some((device) => device.id === this.shown?.id && device.seen !== null)) this.shown = null;
      if (this.devices.some((device) => device.id === this.copied && device.seen !== null)) this.copied = null;
    });
    on(cx, "computers", () => undefined);
    on(cx, "link", () => undefined); // Read the local connection state again, even while the Mac cannot answer.
    // "Last connected 5m ago" stays true.
    cx.timer.every(30_000, (cx) => cx.notify());
  }

  /** @param {Context} cx */
  pair(cx) {
    this.failed = null;
    cx.spawn(async (cx) => {
      try {
        const pairing = await call("remote.pair", { name: "iPhone" });
        this.shown = { id: pairing.id, qr: pairing.qr };
      } catch (error) {
        this.failed = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  /** Pairs another computer: its link goes on the clipboard, to open there. @param {Context} cx */
  pairComputer(cx) {
    this.copied = null;
    this.copyError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const pairing = await call("remote.pair", { name: "Computer" });
        cx.write_to_clipboard(pairing.link);
        this.copied = pairing.id;
        this.shown = null;
      } catch (error) {
        this.copyError = String(error?.message ?? error);
      }
      cx.notify();
    });
  }

  /** Asks for a device's new name. @param {Device} device @param {Context} cx */
  rename(device, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const field = this.name;
    field.set_value(device.name);
    const save = (this.named = () => {
      window.close_dialog();
      const next = field.value().trim();
      if (next !== "" && next !== device.name)
        call("remote.name", { id: device.id, name: next }).catch((error) => emit("action-error", { text: `${device.name} was not renamed: ${error?.message ?? error}` }));
    });
    window.open_dialog(() =>
      dialog(look, "Rename device", null)
        .child(
          Input.new(field)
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
            dialogButton(look, { id: "rename-device-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
            dialogButton(look, { id: "rename-device-save", label: "Rename", kind: "main", onClick: save }),
          ]),
        ),
    );
    cx.timer.after(60, () => window.focus_next());
  }

  /**
   * Paired computers. Older hosts replace the desktop window when a link is pasted: do not offer that here.
   * @param {Context} cx
   */
  computers(cx) {
    const all = computers();
    const others = (all?.list ?? []).filter((one) => one.kind === "there");
    const onPhone = phone() !== null;
    const client = away();
    const canAdd = onPhone || (typeof host.spaces === "function" && (client || host.spaces().personal));
    const add = setting(
      {
        title: others.length > 0 ? "Add another computer" : "Pair a computer",
        words: onPhone
          ? "On that computer, open Spaces, then Settings › Devices, and choose Pair iPhone. Scan the code it shows."
          : "On that computer, open Spaces, then Settings › Devices, and choose Copy link. Then press Paste link here.",
        control: onPhone
          ? button({ id: "devices-scan", label: "Scan a code…", onClick: () => host.scanPairing?.() }, cx)
          : button({ id: "devices-paste", label: "Paste link…", onClick: () => host.connectFromClipboard() }, cx),
      },
      cx,
    );
    // An older Spaces has no list to add to: it pairs by opening the link.
    const rows = others.map((one, index) =>
      setting(
        {
          title: one.name,
          words: !one.paired
            ? "It no longer knows this device. Pair it again, or forget it."
            : onPhone && one.id !== all?.showing ? "Not in use"
            : onPhone && one.connected ? "In use on this phone"
            : !one.connected
              ? one.id === all?.showing ? "Reconnecting…" : "Not reachable now. Spaces needs to be open there, on the same network or Tailscale."
              : one.id === all?.showing ? "This window's spaces" : "Connected · its shared spaces are in your sidebar",
          control: h_flex()
            .gap(space.sm)
            .when(onPhone && one.paired && one.id !== all?.showing, (el) => el.child(
              button({ id: `computer-use-${index}`, label: "Use this computer", onClick: () => all?.show(one.id) }, cx),
            ))
            .child(button({ id: `computer-forget-${index}`, label: "Forget", onClick: (_event, cx) => this.forget(one, cx) }, cx)),
        },
        cx,
      ),
    );
    if (!canAdd && !rows.length) return div();
    return settingsGroup(others.length > 0 ? "Paired computers" : null, canAdd ? [...rows, add] : rows, cx);
  }

  /** Asks before a paired device is forgotten: it is cut off at once, and only a new code or link pairs it again. @param {Device} device @param {Context} cx */
  unpair(device, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, `Forget ${device.name}?`, "It is disconnected now and can no longer reach your spaces. A new code or link pairs it again.").child(
        dialogActions([
          dialogButton(look, { id: "forget-device-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
          dialogButton(look, {
            id: "forget-device-go",
            label: "Forget",
            kind: "danger",
            onClick: () => {
              window.close_dialog();
              call("remote.unpair", { id: device.id }).catch((error) => emit("action-error", { text: `${device.name} was not forgotten: ${error?.message ?? error}` }));
            },
          }),
        ]),
      ),
    );
  }

  /** Asks before a paired computer is forgotten: the copy of its spaces kept here goes with it. @param {{ id: string, name: string }} one @param {Context} cx */
  forget(one, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, `Forget ${one.name}?`, phone() !== null ? "This removes the pairing, its local copy and its drafts from this phone. Save any unfinished words first. Nothing changes on that computer." : "This removes the pairing and its local copy. Nothing changes on that computer. You can pair it again with a new link or code.").child(
        dialogActions([
          dialogButton(look, { id: "forget-computer-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
          dialogButton(look, {
            id: "forget-computer-go",
            label: "Forget",
            kind: "main",
            onClick: () => {
              window.close_dialog();
              computers()?.forget(one.id);
            },
          }),
        ]),
      ),
    );
    cx.notify();
  }

  /** In a window showing another computer's spaces: which, and the computers this device is paired with. @param {Context} cx */
  connected(cx) {
    const all = computers();
    const where = all?.list.find((one) => one.id === all.showing)?.name ?? connection()?.name ?? "another computer";
    // Recovery only on an older kernel which could still replace a personal desktop via an external link.
    const back = host.spaces?.().personal === undefined && all?.list.find((one) => one.kind === "here");
    return page(name, `This device uses Spaces on ${where}. Keep Spaces open there.`, cx)
      .when(!!back, (el) => el.child(button({ id: "device-recover", label: "Return to this computer", onClick: () => back && all?.show(back.id) }, cx)))
      .child(this.computers(cx));
  }

  /** What a paired device sees, in words. Hide a space from its menu, or ask the agent. @param {string} id */
  sees(id) {
    const rule = this.sharing[id] ?? { only: [] };
    const named = (/** @type {string[]} */ ids) => ids.map((one) => rule.names?.[one] ?? one).join(", ");
    if (rule.only !== undefined) return rule.only.length === 0 ? "Nothing shared" : `Shared: ${named(rule.only)}`;
    const hidden = rule.hidden ?? [];
    return hidden.length === 0 ? "Everything shared" : `Everything shared but ${named(hidden)}`;
  }

  /** One thing a device that has everything may be given besides, off until switched on here. */
  grant(device, name, title, words, set, cx) {
    return h_flex().w_full().items_center().gap(space.md)
      .child(v_flex().flex_1().min_w_0().gap(2)
        .child(div().text_size(type.ui).child(title))
        .child(div().text_size(type.small).text_color(tone(cx).muted).child(words)))
      .child(toggle(`phone-${name}-${device.id}`, this.sharing[device.id][name] === true, (on) => {
        set(device.id, on)
          .then(() => emit("sharing", null))
          .catch((error) => emit("action-error", { text: `${device.name}: ${error?.message ?? error}` }));
      }, cx));
  }

  /** Whether everything is shared with a device. @param {string} id */
  everything(id) {
    return this.sharing[id]?.hidden !== undefined;
  }

  /** @param {Context} cx */
  render(cx) {
    if (away()) return this.connected(cx);
    const colors = tone(cx);
    const paired = this.devices.filter((device) => device.seen !== null);
    return page(name, "Pair only your own devices. A paired device sees nothing until you share: one space from its menu (Share with…), or everything here.", cx)
      .child(
        settingsGroup(
          null,
          [
            setting(
              {
                title: "Pair an iPhone",
                words: this.failed ?? "Shows a code to scan with the iPhone's Camera.",
                control:
                  this.shown === null
                    ? button({ id: "phone-pair", label: "Pair iPhone", kind: "main", onClick: (_event, cx) => this.pair(cx) }, cx)
                    : button({ id: "phone-pair-done", label: "Done", onClick: (_event, cx) => ((this.shown = null), cx.notify()) }, cx),
                below:
                  this.shown === null
                    ? undefined
                    : h_flex()
                        .w_full()
                        .gap(space.lg)
                        .pt(space.sm)
                        .pb(space.xs)
                        .items_center()
                        .child(code(this.shown.qr))
                        .child(
                          v_flex()
                            .flex_1()
                            .min_w_0()
                            .gap(space.sm)
                            .text_size(type.ui)
                            .line_height(1.5)
                            .text_color(colors.muted)
                            .child(div().text_color(colors.fg).child("Open the Camera on your iPhone and point it at the code."))
                            .child("Tap the Spaces link that shows over it. Then choose Share everything below, or share one space from its menu.")
                            .child("The code pairs one iPhone, and works until it has."),
                        ),
              },
              cx,
            ),
            setting(
              {
                title: "Connect another computer",
                words: this.copyError ?? (
                  this.copied === null
                    ? "Copy a pairing link for your other computer. Open it there while Spaces is running here."
                    : "Copied. Open it on the other computer, from a message, a note or the browser's address bar. It connects one computer, and works until it has."),
                control: button({ id: "phone-pair-computer", label: this.copied === null ? "Copy link" : "Copy again", onClick: (_event, cx) => this.pairComputer(cx) }, cx),
              },
              cx,
            ),
          ],
          cx,
        ),
      )
      .when(paired.length > 0, (el) =>
        el.child(
          settingsGroup(
            "Paired",
            paired.map((device) =>
              setting(
                {
                  title: device.name,
                  below: this.sharing[device.id]?.hidden?.length === 0
                    ? v_flex().w_full().gap(space.md)
                        .child(this.grant(device, "through", "Include spaces from other computers", "Passes on what other computers share here. Edits change the originals.", app.passOn, cx))
                        .child(this.grant(device, "drafts", "Share unsent messages", "For your own devices: what you start typing on one is there on the other.", drafts.allow, cx))
                    : undefined,
                  words: `${device.connected ? "Connected now" : `Last connected ${ago(device.seen ?? 0) === "now" ? "just now" : `${ago(device.seen ?? 0)} ago`}`} · ${this.sees(device.id)}`,
                  control: h_flex()
                    .gap(space.sm)
                    .child(
                      button(
                        {
                          id: `phone-share-all-${device.id}`,
                          label: this.everything(device.id) ? "Stop sharing all" : "Share everything",
                          onClick: (_event, cx) =>
                            void cx.spawn(async (cx) => {
                              await call("spaces.shareAll", { device: device.id, all: !this.everything(device.id) }).catch(() => undefined);
                              emit("sharing", null);
                              cx.notify();
                            }),
                        },
                        cx,
                      ),
                    )
                    .child(button({ id: `phone-rename-${device.id}`, label: "Rename", onClick: (_event, cx) => this.rename(device, cx) }, cx))
                    .child(button({ id: `phone-forget-${device.id}`, label: "Forget", onClick: (_event, cx) => this.unpair(device, cx) }, cx)),
                },
                cx,
              ),
            ),
            cx,
          ),
        ),
      )
      // The other direction: links this device has accepted.
      .when(phone() === null, (el) => el.child(this.computers(cx)));
  }
}
