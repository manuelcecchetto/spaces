// Settings › Spaces: everything about the spaces themselves, in one place. Each space that keeps itself up to date
// (its `update.js`) is one row: how its updates go, update now, whether it may notify, whether it runs by itself.
// Then the keys spaces sign in with (keys.js). A space's own options are its own section, listed under its name.
// Spaces' own new version is Settings › General, not here.

import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { follow, settings, updates } from "../lib/brain.js";
import { ago } from "../lib/format.js";
import { toggle } from "../parts.js";
import { space } from "../theme.js";
import { iconButton, page, setting, settingsGroup } from "../ui.js";
import Keys from "./keys.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Spaces";
export const icon = "layout-grid";

export default class SpaceSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Record<string, import("../lib/brain.js").Updating & { name: string, paused: boolean }>} */
    this.updates = {};
    updates.follow(cx, (bySpace) => (this.updates = bySpace));
    /** Notifications at all (Settings › General), and the spaces that stay quiet. */
    this.notify = true;
    /** @type {string[]} */
    this.quiet = [];
    follow(cx, "settings", (value) => {
      this.notify = value?.notifications !== false;
      this.quiet = Array.isArray(value?.quietSpaces) ? value.quietSpaces : [];
    });
    this.keys = cx.new(Keys);
  }

  /** @param {string} id @param {boolean} on */
  quieten(id, on) {
    const quiet = new Set(this.quiet);
    if (on) quiet.delete(id);
    else quiet.add(id);
    settings.set({ quietSpaces: [...quiet].sort() });
  }

  /** @param {Context} cx */
  render(cx) {
    const spaces = Object.entries(this.updates).sort(([, a], [, b]) => a.name.localeCompare(b.name));
    /** How a space's updates are going, in a few words. @param {(typeof spaces)[number][1]} state */
    const how = (state) => {
      if (state.error !== null) return `Failing: ${state.error.split("\n")[0]}`;
      const cadence = state.cadence === null ? "" : `Updates ${state.cadence}`;
      const last = state.okAt === null ? "not updated yet" : ago(state.okAt) === "now" ? "updated just now" : `updated ${ago(state.okAt)} ago`;
      return [state.paused ? "Paused" : cadence, last].filter(Boolean).join(" · ");
    };
    return page(name, "The spaces that keep themselves up to date while Spaces is open, and the keys they sign in with.", cx)
      .child(
        settingsGroup(
          "Background updates",
          spaces.length === 0
            ? [setting({ title: "None yet", words: "Ask for a space that keeps itself up to date, such as “follow the weather in Milan”." }, cx)]
            : spaces.map(([id, state]) => {
                const loud = !this.quiet.includes(id);
                return setting(
                  {
                    title: state.name,
                    words: how(state),
                    control: h_flex()
                      .gap(space.xs)
                      .items_center()
                      .child(iconButton(`update-now-${id}`, "refresh-cw", () => updates.run(id), cx).tooltip("Update now"))
                      .child(
                        iconButton(`update-notify-${id}`, loud && this.notify ? "bell" : "bell-off", () => this.quieten(id, !loud), cx).tooltip(
                          !this.notify ? "Notifications are off in General" : loud ? "Can notify you · press to keep it quiet" : "Stays quiet · press to let it notify",
                        ),
                      )
                      .child(toggle(`update-on-${id}`, !state.paused, (on) => updates.pause(id, !on), cx)),
                  },
                  cx,
                );
              }),
          cx,
        ),
      )
      .child(this.keys);
  }
}
