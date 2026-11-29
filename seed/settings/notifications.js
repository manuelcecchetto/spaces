// Settings › Notifications: whether spaces may tell the person when something they follow changes, and the agent when
// its work ends or waits on them; whether macOS lets Spaces show it; and which spaces may.

import { View, div } from "gpui-kit";
import { phone } from "host";
import { away } from "../lib/bus.js";
import { follow, settings, updates } from "../lib/brain.js";
import { toggle } from "../parts.js";
import { button, page, setting, settingsGroup } from "../ui.js";
import { dim } from "../theme.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Notifications";
export const icon = "bell";

/** What macOS allows Spaces, in words, by `notifier` of the `settings` topic. */
const SYSTEM = /** @type {Record<string, string>} */ ({
  allowed: "Allowed. They show at the top right, and in Notification Center.",
  denied: "Turned off for Spaces in System Settings, so none show.",
  unasked: "macOS asks the first time a space has something to tell you, or when you send a test.",
  script: "This build shows them as Script Editor's.",
});

export default class NotificationSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.on = true;
    this.agent = true;
    /** @type {string[]} */
    this.quiet = [];
    /** @type {string | null} */
    this.notifier = null;
    /** The spaces that update themselves, the ones that can notify, by id. @type {Record<string, { name: string }>} */
    this.spaces = {};
    follow(cx, "settings", (value) => {
      this.on = value?.notifications !== false;
      this.agent = value?.agentNotifications !== false;
      this.quiet = Array.isArray(value?.quietSpaces) ? value.quietSpaces : [];
      this.notifier = typeof value?.notifier === "string" ? value.notifier : null;
    });
    updates.follow(cx, (bySpace) => (this.spaces = bySpace));
  }

  /** @param {string} id @param {boolean} on */
  quieten(id, on) {
    const quiet = new Set(this.quiet);
    if (on) quiet.delete(id);
    else quiet.add(id);
    settings.set({ quietSpaces: [...quiet].sort() });
  }

  /**
   * A switch that only counts while notifications are on: it keeps its own value, faded and not pressable while they
   * are off. It drew off and wrote "on" at every press, which showed only once notifications were on again.
   * @param {string} id @param {boolean} on @param {(on: boolean) => void} onChange @param {Context} cx
   */
  under(id, on, onChange, cx) {
    if (this.on) return toggle(id, on, onChange, cx);
    return div().flex_none().opacity(dim.disabled).child(toggle(id, on, () => undefined, cx).cursor_default());
  }

  /** @param {Context} cx */
  render(cx) {
    const spaces = Object.entries(this.spaces).sort(([, a], [, b]) => a.name.localeCompare(b.name));
    const denied = this.notifier === "denied";
    return page(name, "Spaces tell you when something they follow changes, and the agent when its work needs you.", cx)
      .child(
        settingsGroup(
          null,
          [
            setting(
              {
                title: "Notifications",
                words: "Let Spaces show notifications.",
                control: toggle("notify-on", this.on, (on) => settings.set({ notifications: on }), cx),
              },
              cx,
            ),
            setting(
              {
                title: "Agent",
                words: this.on ? "When work finishes or asks you something, while you look elsewhere." : "When work finishes or asks you something. Turn on notifications first.",
                control: this.under("notify-agent", this.agent, (on) => settings.set({ agentNotifications: on }), cx),
              },
              cx,
            ),
            // What macOS allows is the Mac's to say: a phone shows it only once the Mac has told.
            ...(phone() !== null && SYSTEM[this.notifier ?? ""] === undefined ? [] : [setting(
              {
                title: "macOS",
                words: SYSTEM[this.notifier ?? ""] ?? "Looking at what macOS allows…",
                // System Settings and the test are that computer's: not offered from a window of another device.
                control: away()
                  ? null
                  : denied
                  ? button({ id: "notify-system", label: "Open System Settings", kind: "main", onClick: () => settings.notificationSettings() }, cx)
                  : button({ id: "notify-test", label: "Send a test", disabled: !this.on, onClick: () => settings.testNotification() }, cx),
              },
              cx,
            )]),
          ],
          cx,
        ),
      )
      .child(
        settingsGroup(
          "Spaces",
          spaces.length === 0
            ? [setting({ title: "None yet", words: "A space that keeps itself up to date, such as one that follows the weather, can tell you when it changes." }, cx)]
            : spaces.map(([id, state]) =>
                setting(
                  {
                    title: state.name,
                    words: this.quiet.includes(id) ? "Stays quiet." : "Can tell you when something changes.",
                    control: this.under(`notify-space-${id}`, !this.quiet.includes(id), (on) => this.quieten(id, on), cx),
                  },
                  cx,
                ),
              ),
          cx,
        ),
      );
  }
}
