// A space's own web page, shown in the space: for what a view cannot draw, such as pixels to change (a photo
// editor), video, strokes painted with a brush, or WebGL.
//
// The page is `spaces/<id>/web/index.html`, with what it loads beside it; the brain serves it (`brain/src/pages.ts`)
// and `lib/spaces.js` is its bridge to the app. The view holds the page where it goes, as a child view:
//
//   import { Page } from "../../lib/page.js";
//   init(props, cx) { this.page = cx.new(Page, { space: "photos" }); }
//   render(cx) { return v_flex().size_full().child(header).child(div().flex_1().child(this.page)); }
//
// The page is a native view laid over the window's content: it covers whatever of the content is under it. The
// notch, popovers, menus and dialogs are drawn in the layer above, so they stay over it. A computer that is a window of
// another one's Spaces (a desktop client, a phone) shows them too: its kernel answers a page's requests from that
// computer over its own link (`src/pages_proxy.rs`: a URL scheme of the app's on a Mac and an iPhone, a server on its own
// 127.0.0.1 elsewhere), and `pages.root` answers with that address. Such a page can fail to arrive, and then the view
// says so with a way to try again, instead of a white sheet. A phone has no layer above a native
// view, so there the page steps aside while what the app draws should be over it: the list of a tab (`drawer-shown` on the
// bus) and the open Ask panel (`notch-shown`); `COVERS` names them. The page is given the app's colours, fonts and
// corners, and is told again when they change (light and dark), so it looks like the rest of the app.

import { View, div } from "gpui-kit";
import { WebView, WebViewState } from "gpui-component";
import { call } from "brain";
import { mono, radius, sans, space, tone } from "../theme.js";
import { MENU_BUTTON, button, dockFoot } from "../ui.js";
import { phone } from "host";
import { away, on } from "./bus.js";
import { follow } from "./brain.js";

/** The CSS families for a family of the theme: the system's own has no name a page knows. @param {string} family @param {string} fallback */
const families = (family, fallback) => (family.startsWith(".") ? fallback : `"${family}", ${fallback}`);

/** What a page is told of the app's look, which `spaces.js` turns into CSS variables. @param {import("gpui-kit").Context} cx */
export function looks(cx) {
  const colors = tone(cx);
  const { series, ...rest } = colors;
  const flat = Object.fromEntries(Object.entries(rest).filter(([, value]) => typeof value === "string"));
  return {
    dark: cx.theme().is_dark,
    // The sheet the page sits on, solid: a page cannot see the glass behind the window.
    page: colors.pane.slice(0, 7),
    colors: flat,
    series,
    font: families(sans, "-apple-system, BlinkMacSystemFont, system-ui, sans-serif"),
    mono: families(mono, "ui-monospace, Menlo, monospace"),
    radius,
  };
}

/**
 * On a phone, how far below the top of its place a page starts: the menu button and the closed Ask button float in
 * the sheet's top corners, and a native page would stand over them, leaving no way out of the space. 0 lets the page
 * take that band too (a pan from the screen's left edge still goes back).
 */
export const PHONE_TOP = MENU_BUTTON.inset + MENU_BUTTON.box + space.xs;

/** The bus messages that say something the app draws covers the page on a phone, with `true` while it does. */
export const COVERS = ["drawer-shown", "notch-shown"];

/** How long a page of another computer may take to load before the view says it did not arrive. */
const REACH = 10_000;
/** Run in a document that finished loading: says whether it is a page or an error answered in its place. */
const ARRIVED = `window.ipc && window.ipc.postMessage(document.contentType === "application/json" ? "spaces:failed" : "spaces:ready")`;
/** How long the lookup of a page's address may take before the view says it is waiting. */
const SLOW = 2000;

export class Page extends View {
  /** @param {{ space: string, file?: string }} props @param {import("gpui-kit").Context} cx */
  init(props, cx) {
    this.space = props.space;
    this.file = props.file ?? "index.html";
    /** The URL includes both the current brain's token and the revision of this space's web folder. */
    this.address = undefined;
    this.lookup = 0;
    this.retrying = false;
    /** @type {any} */
    this.state = undefined;
    /** The look the page was last told, as JSON. */
    this.told = "";
    /** Whether the page's document loaded, and whether it failed to or the wait ran out (a page of another computer). */
    this.ready = false;
    this.unreached = false;
    this.waits = 0;
    /** On a phone, what covers the page now (see above), which it steps aside for. @type {Set<string>} */
    this.covered = new Set();
    if (phone() !== null)
      for (const name of COVERS)
        on(cx, name, (open) => {
          if (open === true) this.covered.add(name);
          else this.covered.delete(name);
        });
    this.refresh(cx);
    on(cx, "link", (link, cx) => {
      if (!link?.up) return;
      this.refresh(cx);
      // A page that never arrived is asked for again now that the other computer can answer.
      if (this.unreached) this.again(cx);
    });
    follow(cx, "app", (value, cx) => {
      if (value?.web?.includes(this.space)) this.refresh(cx);
    });
  }

  /** A lookup and its retry sleep belong to the view. A newer reconnect or publish supersedes an older reply. */
  refresh(cx) {
    const lookup = ++this.lookup;
    // An answer that is only slow (the other computer is there but busy, or its link is half open) says so too.
    cx.timer.after(SLOW, (cx) => {
      if (lookup !== this.lookup || this.address !== undefined || this.retrying) return;
      this.retrying = true;
      cx.notify();
    });
    cx.spawn(async (cx) => {
      while (lookup === this.lookup) {
        let address;
        try {
          // `schemes`: this copy's bridge can be loaded from a scheme of the window's own (`src/pages_proxy.rs`).
          const [{ root }, { stamp }] = await Promise.all([call("pages.root", { schemes: true }), call("pages.stamp", { space: this.space })]);
          address = `${root}/spaces/${this.space}/web/${this.file}?v=${encodeURIComponent(stamp)}`;
        } catch {
          if (lookup !== this.lookup) return;
          this.retrying = true;
          cx.notify();
          await cx.sleep(1000);
          continue;
        }
        if (lookup !== this.lookup) return;
        this.retrying = false;
        if (address !== this.address) {
          this.address = address;
          // WebViewState adopts by URL across publishes. Keep that key in step with what is actually shown.
          this.state = undefined;
        }
        cx.notify();
        return;
      }
    });
  }

  /**
   * Waits for the page's document to load. Only for a page of another computer, which comes over a link that can be
   * down: without it a page that never arrived was a white sheet with nothing to say why.
   * @param {import("gpui-kit").Context} cx
   */
  expect(cx) {
    this.ready = false;
    this.unreached = false;
    if (!away()) return;
    const wait = ++this.waits;
    cx.timer.after(REACH, (cx) => {
      if (wait !== this.waits || this.ready) return;
      this.unreached = true;
      cx.notify();
    });
  }

  /** Asks for the page again. @param {import("gpui-kit").Context} cx */
  again(cx) {
    if (this.state === undefined) return this.refresh(cx);
    this.expect(cx);
    this.state.reload();
    cx.notify();
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    const look = JSON.stringify(looks(cx));
    if (this.state === undefined && this.address !== undefined) {
      this.state = WebViewState(`${this.address}#theme=${encodeURIComponent(look)}`);
      this.told = look;
      // A page taken over from the copy before has loaded already and will not say so again.
      if (typeof this.state.adopted === "function" && this.state.adopted()) (this.ready = true), (this.unreached = false);
      else this.expect(cx);
      // A copy of the app loaded anew (a publish) takes over the page the copy before showed, as it was: what is open
      // in it, what can be undone, a call. It loads again only when that publish changed its own files.
      // A page cannot be told anything while the view draws: just after.
      if (typeof this.state.adopted === "function" && this.state.adopted()) {
        const state = this.state;
        cx.timer.after(0, () => {
          state.evaluate_script(`window.spaces && window.spaces.retheme(${look})`);
        });
      }
    } else if (this.state !== undefined && look !== this.told) {
      this.told = look;
      this.state.evaluate_script(`window.spaces && window.spaces.retheme(${look})`);
    }
    const state = this.state;
    // It fills the element it is put in, at whatever size that ends up: a percentage of a height that is only known
    // once the layout is done resolves to nothing, and a page of no size is not shown.
    // Covered on a phone, it is put out of its own bounds, where it is not drawn: the native view hides and keeps its page.
    // A page that did not arrive is put aside too: a native page stands over everything drawn here on a phone.
    const aside = this.covered.size > 0 || this.unreached;
    return div()
      .absolute()
      .inset_0()
      .overflow_hidden()
      .when(!state && this.retrying, (el) => el.flex().items_center().justify_center().text_color(tone(cx).muted).child("Waiting for the Mac…"))
      .when(state !== undefined && this.unreached, (el) =>
        el
          .flex()
          .flex_col()
          .items_center()
          .justify_center()
          .gap(space.md)
          .px(space.lg)
          .child(div().text_color(tone(cx).muted).text_center().child("This page did not arrive from the other computer."))
          .child(button({ id: `page-again-${this.space}`, label: "Try again", glyph: "refresh-cw", onClick: (_event, cx) => this.again(cx) }, cx)),
      )
      .when(state !== undefined, (el) =>
        el.child(
          div()
            .absolute()
            .left_0()
            .right_0()
            .when(aside, (el) => el.h_full().top(100_000))
            // On a phone it stops above the bar of tabs, which a native page would cover (`dockFoot`).
            .when(!aside, (el) => el.bottom(phone() === null ? 0 : dockFoot().lift).top(phone() === null ? 0 : PHONE_TOP))
            .child(
              WebView.new(state)
                .size_full()
                // A document loaded: the page itself, or the error the link answered in its place, which is JSON.
                // Any page is asked, with or without the bridge.
                .on_load(() => state.evaluate_script(ARRIVED))
                .on_message((message, cx) => {
                  if (message !== "spaces:ready" && message !== "spaces:failed") return;
                  this.ready = message === "spaces:ready";
                  if (this.unreached === this.ready && away()) (this.unreached = !this.ready), cx.notify();
                }),
            ),
        ),
      );
  }
}
