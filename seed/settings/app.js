// Settings › General: light or dark, where Spaces keeps everything, its version and its updates (`update` topic,
// brain/src/update.ts), a new version of the app that is waiting, and taking changes back. Its id stays "app".

import { View } from "gpui-kit";
import { connection, phone } from "host";
import { app, chats, data, follow, local, settings, selfUpdate } from "../lib/brain.js";
import { ago } from "../lib/format.js";
import { picker, pickerState, segmented } from "../parts.js";
import { away, emit } from "../lib/bus.js";
import { depth, tone } from "../theme.js";
import { ZOOMS } from "../layout.js";
import { button, dialog, dialogActions, dialogButton, keys, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "General";
export const icon = "settings";


/** What the person asks the agent when a new version could not be merged by itself. */
const UPDATE = "Update the app to the new version, keeping what I changed.";

export default class AppSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.home = "";
    /** The version of Spaces, as the kernel says it. @type {string | null} */
    this.version = null;
    /** "system", "light" or "dark". */
    this.appearance = "system";
    /** Why the new version that came with the app is not in it yet, while it is not. @type {string | null} */
    this.behind = null;
    /** What the last press here came to, when it did not work, and the row it was pressed in. @type {{ row: "update" | "undo" | "start-over", text: string } | null} */
    this.note = null;
    /** Redraws this view later with its own cx: a press in a dialog has the dialog's (as main.js's `later`). */
    this.later = (/** @type {(cx: Context) => void} */ work) => cx.timer.after(0, work);
    follow(cx, "settings", (value) => {
      this.home = value?.home ?? "";
      this.version = value?.version ?? null;
      this.appearance = value?.appearance ?? "system";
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
    local.follow(cx, "settings/zoom", (value) => (this.zoom = typeof value === "number" ? value : 1));
  }

  /** Asks the agent to bring the new version in, in a conversation of its own, and shows it. @param {Context} cx */
  bringIn(cx) {
    cx.spawn(async () => emit("select", await chats.send(undefined, UPDATE)));
  }

  /** Runs a press's work; when it fails, its row says why. @param {() => Promise<unknown>} work @param {"update" | "undo" | "start-over"} row */
  attempt(work, row) {
    this.note = null;
    this.later((cx) => cx.notify());
    work().catch((error) => {
      this.note = { row, text: error instanceof Error ? error.message : String(error) };
      this.later((cx) => cx.notify());
    });
  }

  /** The words of a row, or why its last press failed. @param {"update" | "undo" | "start-over"} row @param {string} words */
  said(row, words) {
    return this.note?.row === row ? this.note.text : words;
  }

  /** @param {Context} cx */
  startOver(cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, "Start over from the original app?", "The look, the chat and the rest go back to how Spaces shipped. Your spaces and their data stay, and Undo takes it back.").child(
        dialogActions([
          dialogButton(look, { id: "start-over-cancel", label: "Cancel", onClick: () => window.close_dialog() }),
          dialogButton(look, {
            id: "start-over",
            label: "Start over",
            kind: "danger",
            onClick: (_event, cx) => {
              window.close_dialog();
              this.attempt(() => app.reset(), "start-over");
            },
          }),
        ]),
      ),
    );
  }

  /** The version of Spaces, and what its update is doing. @param {Context} cx */
  versionRow(cx) {
    // A window of another computer: the update the brain reports is that computer's, and installing it would quit
    // Spaces there. This computer's own version is the kernel's.
    const away = connection();
    if (away !== null) {
      return setting({ title: "Version", words: `Spaces ${away.version} on this computer. New versions are at usespaces.app.` }, cx);
    }
    const u = this.update;
    const current = u.current ?? this.version;
    const name = current === null ? "Spaces" : `Spaces ${current}`;
    const since = u.checkedAt ? ago(u.checkedAt) : null;
    const checked = since === null ? "" : since === "now" ? "Checked just now." : `Checked ${since} ago.`;
    const words =
      u.state === "ready"
        ? `Spaces ${u.version} is ready. Restarting takes a few seconds; your spaces and conversations stay.`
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
    return setting({ title: u.state === "ready" ? "Update ready" : "Version", words: this.said("update", words), control }, cx);
  }

  /** @param {Context} cx */
  render(cx) {
    const appearances = [
      { id: "system", label: "System" },
      { id: "light", label: "Light" },
      { id: "dark", label: "Dark" },
    ];
    return page(name, null, cx)
      // A phone follows its own system's light or dark, and keeps its own size: both are the Mac's window's.
      .when(phone() === null, (el) => el.child(
        settingsGroup(
          null,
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
      .child(
        settingsGroup(
          null,
          [
            setting(
              {
                title: "Your data",
                words: `Your spaces, their data and your conversations, on ${connection()?.name ?? (away() ? "your Mac" : "this Mac")} in ${this.home.replace(/^\/Users\/[^/]+/, "~")}.`,
                // The Finder is that computer's: a window of another device only says where the data is.
                control: !away() ? button({ id: "app-reveal", label: "Show in Finder", onClick: () => app.reveal() }, cx) : null,
              },
              cx,
            ),
            this.versionRow(cx),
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
      )
      .child(
        settingsGroup(
          "Changes",
          [
            setting(
              {
                title: "Undo the last change",
                words: this.said("undo", "Takes back the last change the agent made to Spaces."),
                control: button({ id: "app-undo", label: "Undo", glyph: "undo-2", onClick: () => this.attempt(() => app.undo(), "undo") }, cx),
              },
              cx,
            ),
            setting(
              {
                title: "Start over",
                // Only the computer Spaces runs on may start over (app.reset is refused from another device).
                words: away()
                  ? "Puts Spaces back as it shipped. It is done on the computer Spaces runs on, in Settings › General."
                  : this.said("start-over", "Puts Spaces back as it shipped. Your spaces and their data stay."),
                control: away() ? null : button({ id: "app-start-over", label: "Start over…", onClick: (_event, cx) => this.startOver(cx) }, cx),
              },
              cx,
            ),
          ],
          cx,
        ),
      );
  }
}
