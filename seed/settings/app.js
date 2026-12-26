// Settings › General, the first section: light or dark and the zoom, whether Spaces may show notifications (what
// macOS allows, the agent's own), whether it exports crash reports (off until the person says yes: brain/src/crash-reports.ts),
// Spaces' own version and its update (`update` topic, brain/src/update.ts), and a new
// version of the app that is waiting. Where the data is kept, Undo and Start over are Data & history (data.js). Its
// id stays "app"; "notifications" opens it too (settings.js, MOVED).

import { View, div } from "gpui-kit";
import { connection, phone } from "host";
import { chats, follow, local, settings, selfUpdate } from "../lib/brain.js";
import { ago } from "../lib/format.js";
import { picker, pickerState, segmented, toggle } from "../parts.js";
import { away, emit } from "../lib/bus.js";

/** What macOS allows Spaces, in words, by `notifier` of the `settings` topic. */
const SYSTEM = /** @type {Record<string, string>} */ ({
  allowed: "Allowed. They show at the top right, and in Notification Center.",
  denied: "Turned off for Spaces in System Settings, so none show.",
  unasked: "macOS asks the first time there is something to tell you, or when you send a test.",
  script: "This build shows them as Script Editor's.",
});
import * as host from "host";
import { dim, shape } from "../theme.js";
import { ZOOMS } from "../layout.js";
import { button, keys, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "General";
export const icon = "settings";


/** What the person asks the agent when a new version could not be merged by itself. */
const UPDATE = "Update the app to the new version, keeping what I changed.";

export default class AppSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** The version of Spaces, as the kernel says it. @type {string | null} */
    this.version = null;
    /** "system", "light" or "dark". */
    this.appearance = "system";
    /** Notifications at all, and the agent's (brain/alerts.mjs), and what macOS allows. */
    this.notify = true;
    this.agent = true;
    /** @type {string | null} */
    this.notifier = null;
    /** Why the new version that came with the app is not in it yet, while it is not. @type {string | null} */
    this.behind = null;
    /** What the last press here came to, when it did not work, and the row it was pressed in. @type {{ row: "update", text: string } | null} */
    this.note = null;
    /** Redraws this view later with its own cx: a press in a dialog has the dialog's (as main.js's `later`). */
    this.later = (/** @type {(cx: Context) => void} */ work) => cx.timer.after(0, work);
    /** Whether crash reports are exported locally: off unless the person said yes. */
    this.crashReports = false;
    follow(cx, "settings", (value) => {
      this.version = value?.version ?? null;
      this.appearance = value?.appearance ?? "system";
      this.notify = value?.notifications !== false;
      this.agent = value?.agentNotifications !== false;
      this.notifier = typeof value?.notifier === "string" ? value.notifier : null;
      this.crashReports = value?.crashReports === true;
    });
    /** Spaces' own update, as the brain says: `{ current, state, version?, progress?, error?, checkedAt? }`. */
    this.update = { state: "off" };
    follow(cx, "update", (value) => (this.update = value ?? { state: "off" }));
    follow(cx, "app", (value) => {
      this.behind = value?.behind ?? null;
    });
    /** The window's zoom, as ⌘= and ⌘− leave it. */
    this.zoom = 1;
    this.zoomMenu = pickerState();
    this.glassControls = false;
    if (phone() !== null) local.follow(cx, "settings/glass-controls", (value) => (this.glassControls = value === true));
    local.follow(cx, "settings/zoom", (value) => (this.zoom = typeof value === "number" ? value : 1));
  }

  /** Asks the agent to bring the new version in, in a conversation of its own, and shows it. @param {Context} cx */
  bringIn(cx) {
    cx.spawn(async () => emit("select", await chats.send(undefined, UPDATE)));
  }

  /** Runs a press's work; when it fails, its row says why. @param {() => Promise<unknown>} work @param {"update"} row */
  attempt(work, row) {
    this.note = null;
    this.later((cx) => cx.notify());
    work().catch((error) => {
      this.note = { row, text: error instanceof Error ? error.message : String(error) };
      this.later((cx) => cx.notify());
    });
  }

  /** The words of a row, or why its last press failed. @param {"update"} row @param {string} words */
  said(row, words) {
    return this.note?.row === row ? this.note.text : words;
  }

  /** The notifications rows: on or off, the agent's, and what macOS allows. @param {Context} cx */
  notifications(cx) {
    const under = (id, on, onChange) =>
      this.notify ? toggle(id, on, onChange, cx) : div().flex_none().opacity(dim.disabled).child(toggle(id, on, () => undefined, cx).cursor_default());
    return settingsGroup(
      "Notifications",
      [
        setting({ title: "Notifications", words: "Let Spaces show notifications. Which spaces may is in Settings › Spaces.", control: toggle("notify-on", this.notify, (on) => settings.set({ notifications: on }), cx) }, cx),
        setting(
          {
            title: "When the agent needs you",
            words: this.notify ? "When work finishes or asks you something, while you look elsewhere." : "When work finishes or asks you something. Turn on notifications first.",
            control: under("notify-agent", this.agent, (on) => settings.set({ agentNotifications: on })),
          },
          cx,
        ),
        // What macOS allows is the Mac's to say: a phone shows it only once the Mac has told.
        ...(phone() !== null && SYSTEM[this.notifier ?? ""] === undefined
          ? []
          : [
              setting(
                {
                  title: "macOS",
                  words: SYSTEM[this.notifier ?? ""] ?? "Looking at what macOS allows…",
                  // System Settings and the test are that computer's: not offered from a window of another device.
                  control: away()
                    ? null
                    : this.notifier === "denied"
                      ? button({ id: "notify-system", label: "Open System Settings", kind: "main", onClick: () => settings.notificationSettings() }, cx)
                      : button({ id: "notify-test", label: "Send a test", disabled: !this.notify, onClick: () => settings.testNotification() }, cx),
                },
                cx,
              ),
            ]),
      ],
      cx,
    );
  }

  /** The version of Spaces, and what its update is doing. @param {Context} cx */
  versionRow(cx) {
    // A window of another computer: the update the brain reports is that computer's, and installing it would quit
    // Spaces there. This computer's own version is the kernel's.
    const away = connection();
    if (away !== null) {
      return setting({ title: "Spaces version", words: `Spaces ${away.version} on this computer. New versions are at usespaces.app.` }, cx);
    }
    const u = this.update;
    const current = u.current ?? this.version;
    // A phone shows the computer it is paired with, and that one's version: it says so, or it reads as the phone's own.
    const name = `Spaces${current === null ? "" : ` ${current}`}${phone() === null ? "" : " on the computer this phone is paired with"}`;
    const since = u.checkedAt ? ago(u.checkedAt) : null;
    const checked = since === null ? "" : since === "now" ? "Checked just now." : `Checked ${since} ago.`;
    const words =
      u.state === "ready"
        ? `Spaces ${u.version} is ready${phone() === null ? "" : " on the computer this phone is paired with"}. Restarting takes a few seconds; your spaces and conversations stay.${u.atStart === true && phone() === null ? " Otherwise it goes in the next time you open Spaces." : ""}`
        : u.state === "downloading"
          ? `Downloading Spaces ${u.version}${u.progress ? `, ${u.progress}%` : ""}…`
          : u.state === "checking"
            ? `${name}. Looking for a newer version…`
            : u.state === "failed"
              ? `${name}. ${u.error ?? "The update could not be checked."}`
              : u.state === "current"
                ? `${name} is up to date. ${checked}`.trim()
                : u.state === "off"
                  ? `${name}. Updates come with the app installed from usespaces.app.`
                  : `${name}. Spaces looks for new versions by itself.`;
    const control =
      u.state === "ready"
        ? button({ id: "app-update-install", label: "Restart to update", kind: "main", onClick: (_event, cx) => this.attempt(() => selfUpdate.install(), "update") }, cx)
        : u.state === "off"
          ? null
          : button({ id: "app-update-check", label: "Check now", disabled: u.state === "checking" || u.state === "downloading", onClick: (_event, cx) => this.attempt(() => selfUpdate.check(), "update") }, cx);
    return setting({ title: u.state === "ready" ? "Update ready" : "Spaces version", words: this.said("update", words), control }, cx);
  }

  /** @param {Context} cx */
  render(cx) {
    const appearances = [
      { id: "system", label: "System" },
      { id: "light", label: "Light" },
      { id: "dark", label: "Dark" },
    ];
    return page(name, "How Spaces looks, when it tells you things, and its version.", cx)
      .when(phone() !== null && shape.dock === "native" && host.barActions?.() === true, (el) =>
        el.child(settingsGroup("Navigation", [
          setting({
            title: "Liquid Glass controls",
            words: "Use iOS controls for tabs, New chat, Back and Ask Spaces.",
            control: toggle("glass-controls", this.glassControls, (on) => local.set("settings/glass-controls", on), cx),
          }, cx),
        ], cx)),
      )
      // A phone follows its own system's light or dark, and keeps its own size: both are the Mac's window's.
      .when(phone() === null, (el) => el.child(
        settingsGroup(
          "Look",
          [
            ...[setting(
              {
                title: "Appearance",
                words: "Light or dark, or as the system is.",
                control: segmented("app-appearance", appearances, this.appearance, (id) => settings.set({ appearance: id }), cx),
              },
              cx,
            )],
            ...(phone() === null
              ? [
                  setting(
                    {
                      title: "Zoom",
                      words: `Everything in the window bigger or smaller. ${keys("⌘=")} and ${keys("⌘−")} change it, ${keys("⌘0")} goes back to 100%.`,
                      control: picker(
                        "app-zoom",
                        this.zoomMenu,
                        ZOOMS.map((zoom) => ({ id: String(zoom), label: `${Math.round(zoom * 100)}%` })),
                        String(this.zoom),
                        (id) => void local.set("settings/zoom", Number(id)),
                        cx,
                        { width: 120 },
                      ),
                    },
                    cx,
                  ),
                ]
              : []),
          ],
          cx,
        ),
      ))
      .when(this.behind !== null, (el) =>
        el.child(
          settingsGroup(
            null,
            [
              setting(
                {
                  title: "A new version is waiting",
                  words: `It came with this version of Spaces and could not be merged into your copy by itself: ${this.behind}. The agent can bring it in and keep what you changed.`,
                  control: button({ id: "app-update", label: "Bring it in", kind: "main", onClick: (_event, cx) => this.bringIn(cx) }, cx),
                },
                cx,
              ),
            ],
            cx,
          ),
        ),
      )
      .child(this.notifications(cx))
      .child(
        settingsGroup(
          "About",
          [
            this.versionRow(cx),
            setting(
              {
                title: "Export crash reports locally",
                words: "Append summaries to reports/outbox.jsonl on this computer. Nothing is sent.",
                control: toggle("app-crash-reports", this.crashReports, (on) => settings.set({ crashReports: on }), cx),
              },
              cx,
            ),
            setting(
              {
                title: "Introduction",
                words: "The tour Spaces opens with the first time.",
                control: button({ id: "app-introduction", label: "Show again", onClick: () => emit("onboarding", "open") }, cx),
              },
              cx,
            ),
          ],
          cx,
        ),
      );
  }
}
