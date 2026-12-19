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
import { space, tone, type } from "./theme.js";
import { button } from "./ui.js";
import { chats } from "./lib/brain.js";
import { emit } from "./lib/bus.js";
import * as agent from "./settings/agent.js";
import * as app from "./settings/app.js";
import * as dataSection from "./settings/data.js";
import * as model from "./settings/model.js";
import * as phoneSection from "./settings/phone.js";
import * as spacesSection from "./settings/spaces.js";
import * as sharesSection from "./settings/shares.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, name: string, icon: string, View: import("gpui-kit").ViewClass }} Section */

/** @param {string} id @param {{ name: string, icon: string, default: import("gpui-kit").ViewClass }} module @returns {Section} */
const section = (id, module) => ({ id, name: module.name, icon: module.icon, View: module.default });

/**
 * The sections of the app, in the order the sidebar lists them: the one opened most first, by topic as a Mac's
 * settings are, and what takes changes back last. To add one: a file in `settings/`, and a line here.
 */
export const SECTIONS = [
  // Appearance, zoom, notifications, Spaces' own version and its update.
  section("app", app),
  section("model", model),
  section("agent", agent),
  // The spaces that keep themselves up to date, each with its notifications, and the keys they sign in with.
  section("spaces", spacesSection),
  // Every link made with Share…, live or taken back.
  section("shares", sharesSection),
  // On a phone it lists the computers whose spaces the phone shows: which is shown, another to scan, one to forget.
  section("phone", phoneSection),
  section("data", dataSection),
];

/**
 * Sections that were merged into another, by their old id: Providers is part of Models, Notifications of General,
 * the spaces' Updates and Keys are Spaces.
 */
const MOVED = /** @type {Record<string, string>} */ ({ providers: "model", notifications: "app", updates: "spaces", keys: "spaces" });
/** The section an id opens, the old ids too. @param {string} id */
export const sectionOf = (id) => MOVED[id] ?? id;

/** The name a space's own section is shown under: `space:<id>`. */
export const spaceSection = (/** @type {string} */ space) => `space:${space}`;

/** These built-in views also have stable space links. Load them only on demand. @param {string} id */
export const inSettings = (id) => id === "explore" || id === "shared";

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
    const file = inSettings(space) ? "main" : "settings";
    cx.spawn(async (cx) => {
      try {
        const module = await import(`./spaces/${space}/${file}.js`);
        this.views[id] = cx.new(module.default);
      } catch (error) {
        this.failed[id] = String(error?.message ?? error).replace(/^Error: /, "").replace(/([^.!?])$/, "$1.");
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
      .gap(space.md)
      .child(div().text_size(type.ui).text_color(tone(cx).muted).child(failure === undefined ? "" : `This section could not be loaded: ${failure}`))
      // As an addition that failed in Settings › Agent: the agent reads the error and fixes the file.
      .when(failure !== undefined && this.section.startsWith("space:"), (el) =>
        el.child(
          button(
            {
              id: "settings-section-fix",
              label: "Ask to fix",
              kind: "main",
              onClick: () =>
                chats.send(undefined, `spaces/${this.section.slice("space:".length)}/${inSettings(this.section.slice(6)) ? "main" : "settings"}.js could not be loaded: ${failure} Fix it and publish.`).then((chat) => emit("select", chat), () => {}),
            },
            cx,
          ),
        ),
      );
  }
}
