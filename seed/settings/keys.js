// Settings › Keys: the secrets spaces sign in to services with, such as an API key. Their values are never shown,
// here or to the agent: a key is replaced or removed, not read.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { follow, secrets, updates } from "../lib/brain.js";
import { depth, mono, radius, space, tone, type } from "../theme.js";
import { button, dialog, dialogActions, dialogButton, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Keys";
export const icon = "lock";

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
    this.field.on("submit", () => this.replace());
    this.field.on("change", (_event, cx) => cx.notify());
    follow(cx, "secrets", (names) => (this.names = names ?? []));
    updates.follow(cx, (bySpace) => (this.updates = bySpace));
  }

  replace() {
    const value = this.field.value().trim();
    if (this.replacing === null || value === "") return;
    secrets.set(this.replacing, value);
    this.field.set_value("");
    this.replacing = null;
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
              secrets.remove(key);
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
    return page(name, "What spaces sign in to services with. Kept on this Mac, and never shown, not even to the agent.", cx).child(
      settingsGroup(
        null,
        this.names.length === 0
          ? [setting({ title: "None yet", words: "When a space needs a key for a service, the agent asks for it on a card, and it is kept here." }, cx)]
          : this.names.map((key) => {
              const by = users(key);
              const open = this.replacing === key;
              return setting(
                {
                  title: key,
                  words: by.length === 0 ? "No space uses it now" : `Used by ${by.join(", ")}`,
                  control: h_flex()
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
                  below: open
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
                            { id: `key-save-${key}`, label: "Save", kind: "main", disabled: this.field.value().trim() === "", onClick: () => this.replace() },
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
    );
  }
}
