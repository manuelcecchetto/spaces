// A button that runs a command the space declares in its `commands.json` (`brain/src/commands.ts`), and shows how
// the run goes: running with the time and a Stop, then done or failed, with the last lines it printed a click away.
// The state lives in the app's data, so it is the same in every view and after a reload, and the agent can read it.
//
//   import { Command } from "../../lib/command.js";
//   init(props, cx) {
//     this.test = cx.new(Command, { space: "atlas", name: "test", label: "Run tests", glyph: "play" });
//     this.message = InputState.new({ placeholder: "What changed" });   // a field whose text the command takes
//     this.commit = cx.new(Command, { space: "atlas", name: "commit", label: "Commit",
//       inputs: () => ({ message: this.message.value() }), confirm: "Commit every change?" });
//   }
//   render(cx) { return v_flex().gap(space.sm).child(this.test).child(Input.new(this.message)).child(this.commit); }
//
// `inputs` is called when the button is pressed, so it gives what the fields hold then. The command gets each as an
// environment variable (`message` as `$INPUT_MESSAGE`), never in its command line. `confirm` asks first, for a
// command that cannot be taken back. `kind` is the button's ("main" for the one filled action, "quiet" otherwise).
// `onDone(state, cx)` is called when a run this button started ends.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { Spinner } from "gpui-component";
import { commands, data } from "./brain.js";
import { depth, mono, radius, space, tone, type } from "../theme.js";
import { button, dialog, dialogActions, dialogButton, icon } from "../ui.js";

/** @typedef {{ status: "running" | "ok" | "failed" | "stopped", exit: number | null, startedAt: number, endedAt: number | null, tail: string[], log: string }} CommandState */

/** A duration as "0:42" or "12:05". @param {number} ms */
const clock = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export class Command extends View {
  /**
   * @param {{ space: string, name: string, label: string, glyph?: string, kind?: "main" | "quiet",
   *   inputs?: () => Record<string, unknown>, confirm?: string, onDone?: (state: CommandState, cx: import("gpui-kit").Context) => void }} props
   * @param {import("gpui-kit").Context} cx
   */
  init(props, cx) {
    this.props = props;
    /** @type {CommandState | null} */
    this.state = null;
    /** Why the last press did not start a run. @type {string | null} */
    this.refused = null;
    this.open = false;
    /** A run this button started, so `onDone` is called for it and not for one started elsewhere. */
    this.mine = 0;
    data.follow(cx, commands.key(props.space, props.name), (value, cx) => {
      const before = this.state;
      this.state = value;
      if (this.mine !== 0 && value?.startedAt === this.mine && value.status !== "running" && before?.status === "running") {
        this.mine = 0;
        this.props.onDone?.(value, cx);
      }
    });
    // While it runs, the time on it moves once a second.
    cx.timer.every(1000, (cx) => this.state?.status === "running" && cx.notify());
  }

  /** @param {import("gpui-kit").Context} cx */
  start(cx) {
    const { space: id, name, inputs } = this.props;
    let values = {};
    try {
      values = inputs?.() ?? {};
    } catch (error) {
      this.refused = String(error?.message ?? error);
      cx.notify();
      return;
    }
    this.refused = null;
    cx.spawn(async (cx) => {
      try {
        const state = await commands.run(id, name, values);
        this.mine = state.startedAt;
      } catch (error) {
        this.refused = String(error?.message ?? error).replace(/^Error: /, "");
      }
      cx.notify();
    });
  }

  /** @param {import("gpui-kit").Context} cx */
  press(cx) {
    const confirm = this.props.confirm;
    if (confirm === undefined) return this.start(cx);
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, confirm, null).child(
        dialogActions([
          dialogButton(look, { id: `command-${this.props.name}-cancel`, label: "Cancel", onClick: () => void window.close_dialog() }),
          dialogButton(look, {
            id: `command-${this.props.name}-go`,
            label: this.props.label,
            kind: "main",
            onClick: (_event, cx) => {
              window.close_dialog();
              this.start(cx);
            },
          }),
        ]),
      ),
    );
  }

  /** @param {import("gpui-kit").Context} cx */
  render(cx) {
    const colors = tone(cx);
    const { name, label, glyph, kind } = this.props;
    const state = this.state;
    const running = state?.status === "running";
    const took = state === null ? 0 : (state.endedAt ?? Date.now()) - state.startedAt;
    const said =
      state === null
        ? null
        : running
          ? `Running · ${clock(took)}`
          : state.status === "ok"
            ? `Done in ${clock(took)}`
            : state.status === "stopped"
              ? "Stopped"
              : `Failed${state.exit === null ? "" : ` (exit ${state.exit})`}`;
    const tint = state?.status === "ok" ? colors.ok : state?.status === "failed" ? colors.bad : colors.muted;
    const lines = state?.tail ?? [];
    return v_flex()
      .w_full()
      .gap(space.sm)
      .child(
        h_flex()
          .gap(space.md)
          .items_center()
          .child(
            running
              ? button({ id: `command-${name}-stop`, label: "Stop", glyph: "square", onClick: () => void commands.stop(this.props.space, name) }, cx)
              : button({ id: `command-${name}`, label, glyph: glyph ?? "play", kind: kind ?? "quiet", onClick: (_event, cx) => this.press(cx) }, cx),
          )
          .when(said !== null, (el) =>
            el.child(
              h_flex()
                .id(`command-${name}-state`)
                .gap(6)
                .items_center()
                .text_size(type.small)
                .text_color(tint)
                .when(running, (el) => el.child(Spinner.new().size("xsmall").color(colors.muted)))
                .when(!running, (el) => el.child(icon(state?.status === "ok" ? "check" : state?.status === "failed" ? "x" : "square", 13)))
                .child(said ?? "")
                .when(lines.length > 0, (el) =>
                  el
                    .cursor_pointer()
                    .on_click((_event, cx) => ((this.open = !this.open), cx.notify()))
                    .child(div().text_color(colors.faint).child(this.open ? "Hide output" : "Output")),
                ),
            ),
          )
          .when(this.refused !== null, (el) => el.child(div().text_size(type.small).text_color(colors.bad).child(this.refused ?? ""))),
      )
      .when(this.open && lines.length > 0, (el) =>
        el.child(
          v_flex()
            .w_full()
            .p(space.md)
            .rounded(radius.box)
            .bg(colors.sunken)
            .font_family(mono)
            .text_size(type.small)
            .text_color(colors.muted)
            .children(lines.slice(-14).map((line, index) => div().id(`command-${name}-line-${index}`).whitespace_nowrap().overflow_hidden().child(line || " "))),
        ),
      );
  }
}
