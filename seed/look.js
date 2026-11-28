// What the agent's `look` sees of a space: the space alone on a sheet, as wide as the person's, drawn in a window of
// its own that is never on screen. So the agent checks what it built without moving the person's window to it.
//
// The window is made for one picture (`src/kernel.rs`) and mounts this file as its entry. Which space it shows, or
// which page of it (`spaces/<space>/pages/<page>.js`, given `{ id }`), is the `stage` topic, set by the brain just
// before. It draws the space at its whole height, with nothing that scrolls: the
// window is then made as tall as the space, so the picture holds all of it.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { ready } from "host";
import { follow } from "./lib/brain.js";
import { loadPele } from "./diagram.js";
import { loadMath } from "./math.js";
import { hold } from "./motion.js";
import { tone, type, wear } from "./theme.js";

/** @typedef {import("gpui-kit").Context} Context */

export default class Look extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    // The picture is of the space as it ends up, not as it comes in: nothing here moves.
    hold(true);
    /** @type {import("gpui-kit").Entity | undefined} */
    this.view = undefined;
    /** Why the space could not be drawn. @type {string | null} */
    this.failure = null;
    follow(cx, "stage", (stage, cx) => this.load(stage ?? {}, cx));
  }

  /** @param {{ space?: string, within?: string[], page?: string, id?: string, height?: number }} stage @param {Context} cx */
  load({ space, within, page, id, height }, cx) {
    if (space === undefined || this.view !== undefined) return;
    cx.spawn(async (cx) => {
      try {
        if (page !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(page)) throw new Error(`"${page}" is not the name of a page`);
        // The space in the look the window gives it: its own over those of the spaces it is within. Only the colours
        // this file and the space draw with: the native controls' are the person's window's too.
        const looks = await Promise.all(
          [...(Array.isArray(within) ? within : []), space].map((one) => import(`./spaces/${one}/main.js`).then((module) => module.theme, () => undefined)),
        );
        wear(looks, false);
        // Diagrams and formulas are laid out by scripts the window loads after it starts: a stage is pictured at once,
        // so it loads them first, or they come out as their source text.
        const [module] = await Promise.all([
          import(page === undefined ? `./spaces/${space}/main.js` : `./spaces/${space}/pages/${page}.js`),
          loadPele(),
          loadMath(),
        ]);
        this.view = cx.new(module.default, page === undefined || id === undefined ? {} : { id });
        // A space that is one screen is drawn at the sheet's height, as the person sees it.
        this.fill = module.fill === true ? (height ?? 720) : undefined;
      } catch (error) {
        this.failure = String(error);
      }
      cx.notify();
      // A moment for the space to read its data, then the picture is taken.
      cx.timer.after(80, () => ready("stage"));
    });
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    // The sheet is a little see-through, over the window's glass. Here nothing is under it, and alone it is drawn
    // over black: a light sheet comes out as grey as a card, and the cards on it disappear. So it lies on paper of
    // its own, white or black, which is what the glass under it reads as.
    const paper = cx.theme().is_dark ? "#000000" : "#ffffff";
    if (this.fill !== undefined && this.view !== undefined)
      return div()
        .w_full()
        .bg(paper)
        .child(v_flex().w_full().h(this.fill).bg(colors.pane).relative().child(div().absolute().top(8).left_0().right_0().bottom_0().child(this.view)));
    return div()
      .w_full()
      .bg(paper)
      .child(
        v_flex()
          .w_full()
          .bg(colors.pane)
          .child(this.view ?? div().p(32).text_size(type.ui).text_color(colors.bad).child(this.failure ?? "")),
      );
  }
}
