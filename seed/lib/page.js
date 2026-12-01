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
// another one's Spaces (a desktop client, a phone) shows them too: its kernel serves them on its own 127.0.0.1 from that
// computer (`src/pages_proxy.rs`), and `pages.root` answers with that address. A phone has no layer above a native
// view, so there the page steps aside while what the app draws should be over it: the drawer (`drawer-shown` on the
// bus) and the open Ask panel (`notch-shown`); `COVERS` names them. The page is given the app's colours, fonts and
// corners, and is told again when they change (light and dark), so it looks like the rest of the app.

import { View, div } from "gpui-kit";
import { WebView, WebViewState } from "gpui-component";
import { call } from "brain";
import { mono, radius, sans, space, tone } from "../theme.js";
import { MENU_BUTTON } from "../ui.js";
import { phone } from "host";
import { on } from "./bus.js";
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
 * take that band too (the drawer still comes out with a pan from the screen's left edge).
 */
export const PHONE_TOP = MENU_BUTTON.inset + MENU_BUTTON.box + space.xs;

/** The bus messages that say something the app draws covers the page on a phone, with `true` while it does. */
export const COVERS = ["drawer-shown", "notch-shown"];

export class Page extends View {
  /** @param {{ space: string, file?: string }} props @param {import("gpui-kit").Context} cx */
  init(props, cx) {
    this.space = props.space;
    this.file = props.file ?? "index.html";
    /** Where the brain serves the pages, once it said. @type {string | undefined} */
    this.root = undefined;
    /** @type {any} */
    this.state = undefined;
    /** The look the page was last told, as JSON. */
    this.told = "";
    /** On a phone, what covers the page now (see above), which it steps aside for. @type {Set<string>} */
    this.covered = new Set();
    if (phone() !== null)
      for (const name of COVERS)
        on(cx, name, (open) => {
          if (open === true) this.covered.add(name);
          else this.covered.delete(name);
        });
    // A publish that changed only this space's page does not load the app anew (`reach` in the brain's app.ts): the
    // page loads its new files alone, and everything else in the window stays as it was.
    /** The newest change of the app seen, so the first value (the one before this page opened) reloads nothing. */
    this.seen = undefined;
    /** Whether the change this copy of the app was loaded for also changed this page's files. */
    this.stale = false;
    follow(cx, "app", (value) => {
      const commit = value?.commit ?? null;
      const first = this.seen === undefined;
      if (commit === this.seen) return;
      this.seen = commit;
      const mine = Array.isArray(value?.web) && value.web.includes(this.space);
      if (first) {
        this.stale = mine;
        // The page was already taken over before this arrived: it loads its new files now.
        if (mine && this.state?.adopted?.() && !this.refreshed) (this.refreshed = true), this.state.reload();
        return;
      }
      if (this.state && mine) this.state.reload();
    });
    cx.spawn(async (cx) => {
      try {
        this.root = (await call("pages.root", {})).root;
        cx.notify();
      } catch (error) {
        console.log(`the page of ${this.space} cannot be shown: ${String(error)}`);
      }
    });
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    const look = JSON.stringify(looks(cx));
    if (this.state === undefined && this.root !== undefined) {
      this.state = WebViewState(`${this.root}/spaces/${this.space}/web/${this.file}#theme=${encodeURIComponent(look)}`);
      this.told = look;
      // A copy of the app loaded anew (a publish) takes over the page the copy before showed, as it was: what is open
      // in it, what can be undone, a call. It loads again only when that publish changed its own files.
      // A page cannot be told anything while the view draws: just after.
      if (typeof this.state.adopted === "function" && this.state.adopted()) {
        const state = this.state;
        cx.timer.after(0, () => {
          if (this.stale && !this.refreshed) (this.refreshed = true), state.reload();
          else state.evaluate_script(`window.spaces && window.spaces.retheme(${look})`);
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
    const aside = this.covered.size > 0;
    return div()
      .absolute()
      .inset_0()
      .overflow_hidden()
      .when(state !== undefined, (el) =>
        el.child(
          div()
            .absolute()
            .left_0()
            .right_0()
            .when(aside, (el) => el.h_full().top(100_000))
            .when(!aside, (el) => el.bottom_0().top(phone() === null ? 0 : PHONE_TOP))
            .child(WebView.new(state).size_full()),
        ),
      );
  }
}
