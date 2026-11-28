// The notch in the Mac's menu bar: what the panel under the Spaces icon shows (`src/tray.rs` opens it and mounts this
// file as a copy of the app of its own). It is the notch (`notch.js`) standing alone, open, as wide as the panel; the
// panel is as tall as it is. Esc closes the panel, and so does a click anywhere else, which the kernel sees.
//
// It writes to a conversation that is no space's, the one it was last used with from here; New chat starts another.
// "Open the conversation" brings the window to the front with it.

import { View, div } from "gpui-kit";
import * as host from "host";
/** @param {"close" | "open"} what */
const tray = (what) => /** @type {any} */ (host).tray?.(what);
import Notch from "./notch.js";
import { emit } from "./lib/bus.js";
import { installTheme } from "./theme.js";

/** @typedef {import("gpui-kit").Context} Context */

export default class Tray extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    installTheme();
    this.notch = cx.new(Notch, { tray: true });
    this.focus = cx.focus_handle();
    // Once the panel is drawn, the keyboard goes to the field.
    cx.timer.after(60, () => emit("tray-type"));
  }

  /** @param {Context} cx */
  render(cx) {
    return div()
      .w_full()
      .track_focus(this.focus)
      .on_key_down((event) => {
        if (event.keystroke === "escape") tray("close");
      })
      .child(this.notch);
  }
}
