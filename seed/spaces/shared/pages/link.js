// One link someone shared with you, drawn live in the window as the browser draws it: the same page of the relay,
// in the app's own web view, so its people, cursors and changes are the same. The page tells the app what the link
// is (its name, space and mode, through window.ipc), which is kept in shared/links for the list.
//
// The app may load pages of share.usespaces.app (gpui-shell.json); a link of another relay opens in the browser.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { WebView, WebViewState } from "gpui-component";
import { data } from "../../../lib/brain.js";
import { space, tone, type } from "../../../theme.js";
import { button, dockFoot } from "../../../ui.js";
import { COVERS, PHONE_TOP } from "../../../lib/page.js";
import { on } from "../../../lib/bus.js";
import { phone } from "host";
import { keep } from "../links.js";

/** @typedef {import("gpui-kit").Context} Context */

export const fill = true;

/** The relay whose pages the app may show (gpui-shell.json's grant). */
const RELAY = "share.usespaces.app";

export default class SharedLink extends View {
  /** @param {{ id?: string } | undefined} props @param {Context} cx */
  init(props, cx) {
    this.id = String(props?.id ?? "");
    /** @type {{ id: string, url: string, name: string } | null} */
    this.link = null;
    this.looked = false;
    /** @type {any} */
    this.state = undefined;
    /** On a phone, what the app draws over the page now (a tab's list, the notch), which it steps aside for. @type {Set<string>} */
    this.covered = new Set();
    if (phone() !== null)
      for (const name of COVERS)
        on(cx, name, (open, cx) => {
          if (open === true) this.covered.add(name);
          else this.covered.delete(name);
          cx.notify();
        });
    data.follow(cx, "shared/links", (value) => {
      this.looked = true;
      const found = Array.isArray(value) ? value.find((one) => one?.id === this.id) : undefined;
      this.link = found && typeof found.url === "string" ? found : null;
    });
  }

  /** What the page said about itself: kept with the link. @param {string} message */
  told(message) {
    let about;
    try {
      about = JSON.parse(message)?.spacesShare;
    } catch {
      return;
    }
    if (!about || this.link === null) return;
    void keep(this.link.url, { name: about.name, space: about.space, mode: about.mode });
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const link = this.link;
    if (link === null)
      return v_flex()
        .p(space.xl)
        .gap(space.sm)
        .child(div().text_size(type.ui).text_color(colors.muted).child(this.looked ? "This link is no longer kept here." : ""));
    if (new URL(link.url).host !== RELAY)
      return v_flex()
        .p(space.xl)
        .gap(space.md)
        .items_start()
        .child(div().text_size(type.ui).text_color(colors.muted).child(`This link is on ${new URL(link.url).host}, which Spaces does not draw inside the window.`))
        .child(button({ id: "shared-browser", label: "Open in the browser", glyph: "external-link", onClick: (_event, cx) => cx.open_url(link.url) }, cx));
    if (this.state === undefined) this.state = WebViewState(link.url);
    const state = this.state;
    // On a phone the native page stops under the menu button and above the bar of tabs, which it would cover, as a
    // space's own page does (lib/page.js). It is a native view over everything the app draws: while a tab's list or
    // the notch is drawn over it, it is put out of its own bounds, where it hides and keeps its page.
    const aside = this.covered.size > 0;
    return div()
      .absolute()
      .inset_0()
      .overflow_hidden()
      .child(
        div()
          .absolute()
          .left_0()
          .right_0()
          .when(aside, (el) => el.h_full().top(100_000))
          .when(!aside, (el) => el.top(phone() === null ? 0 : PHONE_TOP).bottom(phone() === null ? 0 : dockFoot().lift))
          .child(
            WebView.new(state)
              .size_full()
              .on_message((message) => this.told(message)),
          ),
      );
  }
}
