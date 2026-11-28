// Settings › Updates: the spaces that keep themselves up to date, and whether each runs by itself. Whether they may
// show notifications is Settings › Notifications.

import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { updates } from "../lib/brain.js";
import { ago } from "../lib/format.js";
import { toggle } from "../parts.js";
import { space } from "../theme.js";
import { iconButton, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Updates";
export const icon = "refresh-cw";

export default class UpdateSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Record<string, import("../lib/brain.js").Updating & { name: string, paused: boolean }>} */
    this.updates = {};
    updates.follow(cx, (bySpace) => (this.updates = bySpace));
  }

  /** @param {Context} cx */
  render(cx) {
    const spaces = Object.entries(this.updates).sort(([, a], [, b]) => a.name.localeCompare(b.name));
    /** How a space's updates are going, in a few words. @param {(typeof spaces)[number][1]} state */
    const how = (state) => {
      if (state.error !== null) return `Failing: ${state.error.split("\n")[0]}`;
      const cadence = state.cadence === null ? "" : `Updates ${state.cadence}`;
      const last = state.okAt === null ? "not updated yet" : ago(state.okAt) === "now" ? "updated just now" : `updated ${ago(state.okAt)} ago`;
      return state.paused ? `Paused · ${last}` : `${cadence} · ${last}`;
    };
    return page(name, "Spaces that keep themselves up to date, while Spaces is open.", cx).child(
        settingsGroup(
          "Spaces",
          spaces.length === 0
            ? [setting({ title: "None yet", words: "Ask for a space that keeps itself up to date, such as “follow the weather in Milan”." }, cx)]
            : spaces.map(([id, state]) =>
                setting(
                  {
                    title: state.name,
                    words: how(state),
                    control: h_flex()
                      .gap(space.sm)
                      .items_center()
                      .child(iconButton(`update-now-${id}`, "refresh-cw", () => updates.run(id), cx).tooltip("Update now"))
                      .child(toggle(`update-on-${id}`, !state.paused, (on) => updates.pause(id, !on), cx)),
                  },
                  cx,
                ),
              ),
          cx,
        ),
      );
  }
}
