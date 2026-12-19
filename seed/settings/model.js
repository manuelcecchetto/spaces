// Settings › Models: what conversations, spaces and their buttons run on, how long it thinks, and the accounts the
// models come from (`providers.js`). Its id stays "model"; "providers", the page the accounts had, opens it too.

import { View } from "gpui-kit";
import { follow, settings } from "../lib/brain.js";
import { picker, pickerState } from "../parts.js";
import { page, setting, settingsGroup } from "../ui.js";
import Accounts from "./providers.js";
import { LOCAL_MODEL } from "../marks.js";
import { THINKING } from "../layout.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Models";
export const icon = "sparkles";

/** How the levels of thinking read. */
// The names of the thinking levels are `THINKING` in layout.js.

export default class ModelSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {{ model: string | null, thinkingLevel: string, thinkingLevels: string[], models: { id: string, name: string, provider: string, providerName?: string }[] }} */
    this.settings = { model: null, thinkingLevel: "medium", thinkingLevels: [], models: [] };
    this.which = pickerState();
    this.effort = pickerState();
    this.accounts = cx.new(Accounts, {});
    follow(cx, "settings", (value) => (this.settings = value ?? this.settings));
  }

  /** @param {Context} cx */
  render(cx) {
    const group = (/** @type {{ provider: string, providerName?: string }} */ model) => model.providerName ?? model.provider;
    const models = [...this.settings.models]
      .sort((a, b) => group(a).localeCompare(group(b)))
      .map((model) => ({ id: model.id, label: model.name, group: group(model) }));
    const offline = this.settings.model === LOCAL_MODEL;
    const levels = this.settings.thinkingLevels.map((level) => ({ id: level, label: THINKING[level] ?? level }));
    return page(name, "What Spaces thinks with, and the accounts it signs in to.", cx).child(
      settingsGroup(
        null,
        [
          setting(
            {
              title: "Model",
              words: offline
                ? "Offline text answers. Build lists from Home on your Mac. For file access, choose another model."
                : "What new conversations, spaces and their buttons start on. The menu under the prompt changes one conversation.",
              control: picker("settings-model", this.which, models, this.settings.model, (id) => settings.set({ model: id }), cx, {
                placeholder: "No model",
                width: 300,
              }),
            },
            cx,
          ),
          ...(offline ? [] : [setting(
            {
              title: "Thinking",
              words: "How long it thinks before it answers, unless a conversation picked its own. Longer is better at hard work, and slower.",
              control: picker("settings-thinking", this.effort, levels, this.settings.thinkingLevel, (id) => settings.set({ thinkingLevel: id }), cx, {
                width: 160,
              }),
            },
            cx,
          )]),
        ],
        cx,
      ),
    ).child(this.accounts);
  }
}
