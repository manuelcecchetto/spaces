// The Keys group of Settings › Spaces (spaces.js draws it as a view of its own): the secrets spaces sign in to
// services with, such as an API key. Their values are never shown, here or to the agent: a key is replaced or
// removed, not read.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { follow, secrets, updates } from "../lib/brain.js";
import { away, emit } from "../lib/bus.js";
import { depth, mono, radius, space, tone, type } from "../theme.js";
import { button, dialog, dialogActions, dialogButton, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export default class KeySettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {string[]} */
    this.names = [];
    /** @type {Record<string, { name: string, secrets: string[] }>} */
    this.updates = {};
    /** The key being replaced. @type {string | null} */
    this.replacing = null;
    this.field = InputState.new({ placeholder: "Paste the new key" });
    this.field.set_masked(true);
    this.field.on("submit", (_event, cx) => this.replace(cx));
    this.field.on("change", (_event, cx) => cx.notify());
    follow(cx, "secrets", (names) => (this.names = names ?? []));
    updates.follow(cx, (bySpace) => (this.updates = bySpace));
  }

  /** Saves the new key; the field stays open with it when that fails, and a toast says why. @param {Context} cx */
  replace(cx) {
    const value = this.field.value().trim();
    const key = this.replacing;
    if (key === null || value === "") return;
    cx.spawn(async (cx) => {
      try {
        await secrets.set(key, value);
        if (this.replacing === key) {
          this.field.set_value("");
          this.replacing = null;
        }
      } catch (error) {
        emit("action-error", { text: `${key} was not saved: ${error?.message ?? error}` });
      }
      cx.notify();
    });
  }

  /** @param {string} key @param {Context} cx */
  remove(key, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, `Remove ${key}?`, "A space that signs in with it stops updating until it is given again.").child(
        dialogActions([
          dialogButton(look, { id: "remove-key-cancel", label: "Cancel", onClick: () => window.close_dialog() }),
          dialogButton(look, {
            id: "remove-key",
            label: "Remove",
            kind: "danger",
            onClick: () => {
              window.close_dialog();
              secrets.remove(key).catch((error) => emit("action-error", { text: `${key} was not removed: ${error?.message ?? error}` }));
            },
          }),
        ]),
      ),
    );
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    /** The spaces that sign in with a key. @param {string} key */
    const users = (key) =>
      Object.values(this.updates)
        .filter((state) => (state.secrets ?? []).includes(key))
        .map((state) => state.name);
    // Keys are kept on the computer Spaces runs on, and only it may change them (the brain refuses another device).
    const there = away();
    return v_flex().w_full().gap(space.sm).child(
      settingsGroup(
        "Keys",
        this.names.length === 0
          ? [setting({ title: "None yet", words: "When a space needs a key for a service, the agent asks for it on a card, and it is kept here." }, cx)]
          : this.names.map((key) => {
              const by = users(key);
              const open = this.replacing === key;
              return setting(
                {
                  title: key,
                  words: by.length === 0 ? "No space uses it now" : `Used by ${by.join(", ")}`,
                  control: there
                    ? null
                    : h_flex()
                    .gap(space.sm)
                    .child(
                      button(
                        {
                          id: `key-replace-${key}`,
                          label: open ? "Cancel" : "Replace",
                          onClick: (_event, cx) => {
                            this.replacing = open ? null : key;
                            this.field.set_value("");
                            cx.notify();
                          },
                        },
                        cx,
                      ),
                    )
                    .child(button({ id: `key-remove-${key}`, label: "Remove", onClick: (_event, cx) => this.remove(key, cx) }, cx)),
                  below: open && !there
                    ? h_flex()
                        .w_full()
                        .gap(space.sm)
                        .child(
                          Input.new(this.field)
                            .flex_1()
                            .h(32)
                            .px(10)
                            .rounded(radius.control)
                            .border(1)
                            .border_color(colors.line)
                            .bg(colors.sunken)
                            .text_size(type.body)
                            .text_color(colors.fg),
                        )
                        .child(
                          button(
                            { id: `key-save-${key}`, label: "Save", kind: "main", disabled: this.field.value().trim() === "", onClick: (_event, cx) => this.replace(cx) },
                            cx,
                          ),
                        )
                    : null,
                },
                cx,
              );
            }),
        cx,
      ),
    ).child(
      div()
        .px(space.xs)
        .text_size(type.small)
        .text_color(colors.faint)
        .child(there ? "Kept on the computer Spaces runs on, and changed there." : "Kept on this Mac, and never shown, not even to the agent."),
    );
  }
}
