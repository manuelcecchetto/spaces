// Settings › Shares: every link made with a space's Share… (share.js), in one place: which space, how people use it,
// whether it is live, who came, and copy, pause, open its space, or take it back. Links taken back are folded at
// the end. shares/list is owned by brain/shares.mjs; shares/state says which links are connected now.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { call } from "brain";
import { data, follow } from "../lib/brain.js";
import { go } from "../lib/bus.js";
import { ago } from "../lib/format.js";
import { MODES } from "../share.js";
import { mono, space, tone, type } from "../theme.js";
import { button, icon as glyph, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Shares";
export const icon = "share-2";

export default class ShareSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {any[]} */
    this.shares = [];
    /** Which links are connected to the relay now: { [id]: "on" | … }. @type {Record<string, string>} */
    this.live = {};
    /** The link just copied. @type {string | null} */
    this.copied = null;
    /** What failed last, if anything. @type {string | null} */
    this.error = null;
    this.showGone = false;
    data.follow(cx, "shares/list", (value) => (this.shares = Array.isArray(value) ? value : []));
    follow(cx, "shares/state", (value) => (this.live = value?.live ?? {}));
  }

  /** @param {string} method @param {any} params @param {Context} cx */
  act(method, params, cx) {
    this.error = null;
    call(method, params).catch((error) => {
      this.error = String(error?.message ?? error);
      cx.notify();
    });
  }

  /** @param {any} one @param {Context} cx */
  row(one, cx) {
    const colors = tone(cx);
    const mode = MODES.find((m) => m.id === one.mode) ?? MODES[0];
    const live = this.live[one.id];
    const state = one.revoked ? "taken back" : one.paused ? "paused" : live === "on" ? "live" : "connecting";
    const words = [
      mode.label,
      state,
      one.visitors ? `${one.visitors} here now` : null,
      one.writes ? `${one.writes} ${one.writes === 1 ? "change" : "changes"} from people` : null,
      `made ${ago(one.created)} ago`,
    ]
      .filter(Boolean)
      .join(" · ");
    const dot = one.revoked || one.paused ? colors.faint : live === "on" ? colors.ok : colors.warn;
    return setting(
      {
        leading: div().size(8).flex_none().rounded_full().bg(dot),
        title: one.title ?? one.name ?? one.space,
        words,
        below: div().truncate().text_size(type.small).font_family(mono).text_color(colors.faint).child(String(one.url ?? "").replace(/#.*/, "#…")),
        control: one.revoked
          ? null
          : h_flex()
              .gap(space.xs)
              .items_center()
              .child(
                button({ id: `shares-copy-${one.id}`, label: this.copied === one.id ? "Copied" : "Copy", glyph: "copy", holds: ["Copied"], onClick: (_event, cx) => {
                  cx.write_to_clipboard(one.url);
                  this.copied = one.id;
                  cx.notify();
                } }, cx),
              )
              .child(button({ id: `shares-open-${one.id}`, label: "Open", onClick: () => go({ space: one.space }) }, cx))
              .child(button({ id: `shares-pause-${one.id}`, label: one.paused ? "Resume" : "Pause", holds: ["Resume"], onClick: (_event, cx) => this.act("shares.update", { id: one.id, paused: !one.paused }, cx) }, cx))
              .child(button({ id: `shares-revoke-${one.id}`, label: "Take back", kind: "danger", onClick: (_event, cx) => this.act("shares.revoke", { id: one.id }, cx) }, cx)),
      },
      cx,
    );
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const open = this.shares.filter((one) => !one.revoked).reverse();
    const gone = this.shares.filter((one) => one.revoked).reverse();
    return page(name, "Every link made with a space's Share…, live while this Mac is on.", cx)
      .when(this.error !== null, (el) =>
        el.child(
          h_flex()
            .gap(space.sm)
            .items_center()
            .text_size(type.small)
            .text_color(colors.bad)
            .child(glyph("circle-alert", 14))
            .child(div().flex_1().min_w_0().whitespace_normal().child(this.error ?? "")),
        ),
      )
      .child(
        settingsGroup(
          open.length === 0 ? "No links" : `${open.length} ${open.length === 1 ? "link" : "links"}`,
          open.length === 0
            ? [setting({ title: "Nothing shared yet", words: "Right-click a space in the sidebar and choose Share… to make a link anyone can open." }, cx)]
            : open.map((one) => this.row(one, cx)),
          cx,
        ),
      )
      .when(gone.length > 0, (el) =>
        el.child(
          v_flex()
            .gap(space.sm)
            .child(
              button({ id: "shares-gone", label: this.showGone ? `Hide ${gone.length} taken back` : `Show ${gone.length} taken back`, onClick: (_event, cx) => {
                this.showGone = !this.showGone;
                cx.notify();
              } }, cx),
            )
            .when(this.showGone, (el) => el.child(settingsGroup("Taken back", gone.map((one) => this.row(one, cx)), cx))),
        ),
      );
  }
}
