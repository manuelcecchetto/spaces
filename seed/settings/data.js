// Settings › Data & history, the last section: where Spaces keeps everything, taking changes back (Undo, Start over),
// and what the app adds to the brain (`brain/` of the app, which the agent writes and publishes), so a file that did
// not load says why.

import { Recovery } from "./recovery.js";
import { View } from "gpui-kit";
import { connection } from "host";
import { app, chats, follow } from "../lib/brain.js";
import { away, emit } from "../lib/bus.js";
import { depth, tone } from "../theme.js";
import { button, dialog, dialogActions, dialogButton, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Data & history";
export const icon = "database";

/** What each of the engine's other hooks does, as the row of a file that gives it says. */
const HOOKS = {
  afterResponse: "sees every reply",
  beforeRequest: "changes requests",
  beforeProviderRequest: "changes provider requests",
  onYield: "keeps runs going",
  afterRun: "told when runs end",
  beforeCompact: "asked before compacting",
};

export default class DataSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.recovery = new Recovery();
    this.home = "";
    follow(cx, "settings", (value) => (this.home = value?.home ?? ""));
    /** What the app adds to the brain, file by file (`additions.ts` in the brain). @type {{ file: string, methods: string[], topics: string[], tools: string[], instructions: boolean, model?: boolean, afterTool?: boolean, beforeTool?: boolean, hooks?: string[], error: string | null }[]} */
    this.additions = [];
    follow(cx, "brain-additions", (list) => (this.additions = list ?? []));
    /** What the last press came to, when it did not work, and the row it was pressed in. @type {{ row: "undo" | "start-over", text: string } | null} */
    this.note = null;
    /** Redraws this view later with its own cx: a press in a dialog has the dialog's (as main.js's `later`). */
    this.later = (/** @type {(cx: Context) => void} */ work) => cx.timer.after(0, work);
  }

  /** Runs a press's work; when it fails, its row says why. @param {() => Promise<unknown>} work @param {"undo" | "start-over"} row */
  attempt(work, row) {
    this.note = null;
    this.later((cx) => cx.notify());
    work().catch((error) => {
      this.note = { row, text: error instanceof Error ? error.message : String(error) };
      this.later((cx) => cx.notify());
    });
  }

  /** @param {"undo" | "start-over"} row @param {string} words */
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
            onClick: () => {
              window.close_dialog();
              this.attempt(() => app.reset(), "start-over");
            },
          }),
        ]),
      ),
    );
  }

  /** What the app adds to the brain, file by file: what each adds, or why it did not load. @param {Context} cx */
  added(cx) {
    const rows = this.additions.map((one) => {
      const parts = [
        one.methods.length > 0 ? `${one.methods.length} method${one.methods.length === 1 ? "" : "s"}` : "",
        one.topics.length > 0 ? `${one.topics.length} topic${one.topics.length === 1 ? "" : "s"}` : "",
        one.tools.length > 0 ? `${one.tools.length} tool${one.tools.length === 1 ? "" : "s"} for the agent` : "",
        one.instructions ? "instructions" : "",
        one.model ? "chooses the model" : "",
        one.afterTool ? "notes after tool calls" : "",
        one.beforeTool ? "asked before tool calls" : "",
        ...(one.hooks ?? []).map((hook) => HOOKS[hook] ?? hook),
      ].filter(Boolean);
      return setting(
        {
          title: one.file.replace(/\.mjs$/, ""),
          words: one.error ?? (parts.join(" · ") || "Adds nothing"),
          control:
            one.error === null
              ? null
              : button({ id: `agent-addition-fix-${one.file}`, label: "Ask to fix", onClick: () => chats.send(undefined, `brain/${one.file}: ${one.error} Fix it and publish.`).then((chat) => emit("select", chat)) }, cx),
        },
        cx,
      );
    });
    return settingsGroup("Added to the agent by your app", rows, cx);
  }

  /** @param {Context} cx */
  render(cx) {
    if (!away() && this.recovery.open) return this.recovery.render(cx);
    return page(name, "Where everything is kept, and taking changes back.", cx)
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
          ],
          cx,
        ),
      )
      .child(
        settingsGroup(
          "Changes",
          [
            ...(!away() ? [setting({
              title: "Record recovery",
              words: "Compare duplicates, restore deleted records and undo changes to individual fields.",
              control: button({ id: "recover-records", label: "Browse…", onClick: (_, cx) => this.recovery.load(cx) }, cx),
            }, cx)] : []),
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
                  ? "Puts Spaces back as it shipped. It is done on the computer Spaces runs on, in Settings › Data & history."
                  : this.said("start-over", "Puts Spaces back as it shipped. Your spaces and their data stay."),
                control: away() ? null : button({ id: "app-start-over", label: "Start over…", onClick: (_event, cx) => this.startOver(cx) }, cx),
              },
              cx,
            ),
          ],
          cx,
        ),
      )
      .when(this.additions.length > 0, (el) => el.child(this.added(cx)));
  }
}
