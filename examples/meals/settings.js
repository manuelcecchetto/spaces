// Settings › Meals: the daily goals, kept in meals/settings.

import { View } from "gpui-kit";
import { data } from "../../lib/brain.js";
import { stepper } from "../../parts.js";
import { page, setting, settingsGroup } from "../../ui.js";
import { GOALS, goals } from "./shared.js";

/** @typedef {import("gpui-kit").Context} Context */

export default class MealsSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.values = { ...GOALS };
    data.follow(cx, "meals/settings", (value) => {
      this.values = goals(value);
    });
  }

  /** @param {keyof typeof GOALS} key @param {string} title @param {string} words @param {{ step: number, min: number, max: number, unit: string }} range @param {Context} cx */
  row(key, title, words, range, cx) {
    return setting(
      {
        title,
        words,
        control: stepper(`meals-${key}`, this.values[key], (next, cx) => {
          this.values = { ...this.values, [key]: next };
          data.set("meals/settings", this.values);
          cx.notify();
        }, cx, range),
      },
      cx,
    );
  }

  /** @param {Context} cx */
  render(cx) {
    return page("Meals", "Your daily goals.", cx).child(
      settingsGroup(
        null,
        [
          this.row("kcal", "Calories", "The kcal a day the ring counts against.", { step: 50, min: 800, max: 6000, unit: "kcal" }, cx),
          this.row("protein", "Protein", "Grams of protein a day.", { step: 5, min: 10, max: 400, unit: "g" }, cx),
          this.row("carbs", "Carbs", "Grams of carbs a day.", { step: 5, min: 10, max: 800, unit: "g" }, cx),
          this.row("fat", "Fat", "Grams of fat a day.", { step: 5, min: 10, max: 300, unit: "g" }, cx),
        ],
        cx,
      ),
    );
  }
}
