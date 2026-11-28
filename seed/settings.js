// Settings: what the person changes without asking the agent. While it is open the sidebar lists its sections
// (`main.js`), and the sheet shows the one chosen.
//
// A section is a view of its own in `settings/`: a file that default-exports a `View` and exports `name` and `icon`,
// like a space, and is listed in `SECTIONS` below. A space can add a section too, about itself: a `settings.js`
// beside its `main.js`, listed under the space's name. Draw a section with `page`, `settingsGroup` and `setting`
// from ui.js, and its controls with `toggle`, `picker`, `segmented` and `stepper` from parts.js.
//
// What a setting changes is kept where the thing it changes reads it: an option of the app under a data key
// `settings/<name>`, an option of a space under its own key, `<space>/settings`. The view that is changed follows
// that key with `data.follow`, so a change applies at once, and the agent reads and writes the same value.

import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { tone, type } from "./theme.js";
import { phone } from "host";
import * as agent from "./settings/agent.js";
import * as app from "./settings/app.js";
import * as keys from "./settings/keys.js";
import * as model from "./settings/model.js";
import * as notifications from "./settings/notifications.js";
import * as phoneSection from "./settings/phone.js";
import * as updates from "./settings/updates.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, name: string, icon: string, View: import("gpui-kit").ViewClass }} Section */

/** @param {string} id @param {{ name: string, icon: string, default: import("gpui-kit").ViewClass }} module @returns {Section} */
const section = (id, module) => ({ id, name: module.name, icon: module.icon, View: module.default });

/** The sections of the app, in the order the sidebar lists them. To add one: a file in `settings/`, and a line here. */
export const SECTIONS = [
  section("model", model),
  section("agent", agent),
  section("updates", updates),
  section("notifications", notifications),
  // Pairing a phone is done on the Mac.
  ...(phone() === null ? [section("phone", phoneSection)] : []),
  section("keys", keys),
  section("app", app),
];

/** Sections that were merged into another, by their old id: Providers is part of Models. */
const MOVED = /** @type {Record<string, string>} */ ({ providers: "model" });
/** The section an id opens, the old ids too. @param {string} id */
export const sectionOf = (id) => MOVED[id] ?? id;

/** The name a space's own section is shown under: `space:<id>`. */
export const spaceSection = (/** @type {string} */ space) => `space:${space}`;

export default class Settings extends View {
  /** @param {{ section?: string } | undefined} props @param {Context} cx */
  init(props, cx) {
    /** The view of each section, made the first time it is shown, and kept. @type {Record<string, import("gpui-kit").Entity>} */
    this.views = Object.fromEntries(SECTIONS.map((one) => [one.id, cx.new(one.View)]));
    /** Why a space's section could not be loaded. @type {Record<string, string>} */
    this.failed = {};
    /** The spaces' sections being loaded. @type {Set<string>} */
    this.loading = new Set();
    this.update(props);
  }

  /** @param {{ section?: string } | undefined} props */
  update(props) {
    /** The section shown. */
    this.section = props?.section ?? SECTIONS[0].id;
  }

  /** Loads the section a space adds, the first time it is shown. @param {string} id @param {Context} cx */
  load(id, cx) {
    if (this.loading.has(id)) return;
    this.loading.add(id);
    const space = id.slice("space:".length);
    cx.spawn(async (cx) => {
      try {
        const module = await import(`./spaces/${space}/settings.js`);
        this.views[id] = cx.new(module.default);
      } catch (error) {
        this.failed[id] = String(error);
      }
      cx.notify();
    });
  }

  /** @param {Context} cx */
  render(cx) {
    const view = this.views[this.section];
    if (view !== undefined) return v_flex().w_full().child(view);
    if (this.section.startsWith("space:")) this.load(this.section, cx);
    const failure = this.failed[this.section];
    return v_flex()
      .w_full()
      .items_center()
      .pt(96)
      .child(div().text_size(type.ui).text_color(tone(cx).muted).child(failure === undefined ? "" : `This section could not be loaded: ${failure}`));
  }
}
