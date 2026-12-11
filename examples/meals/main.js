// Meals: what was eaten on a day, with its calories and macros against daily goals.
//
// Keys it owns:
//   meals/log       [{ id: string, day: string, name: string, kcal: number, protein: number, carbs: number, fat: number,
//                      at: number }]   one record per meal; `day` "YYYY-MM-DD", grams for the macros, `at` when logged (ms)
//   meals/settings  { kcal: number, protein: number, carbs: number, fat: number }   the daily goals (settings.js)
//
// The person writes a meal in their own words ("two eggs and toast"); the agent estimates it and adds the record.
// What they come for is the day's total against the goal, so the ring is first and the meals under it.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { emit } from "../../lib/bus.js";
import { agent, data } from "../../lib/brain.js";
import { day, dayName, number, shiftDay } from "../../lib/format.js";
import { addRow, card, empty, figure, heading, item, meter, ring, stat } from "../../parts.js";
import { space, tone, type } from "../../theme.js";
import { iconButton, page } from "../../ui.js";
import { GOALS, goals } from "./shared.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, day: string, name: string, kcal: number, protein: number, carbs: number, fat: number, at: number }} Meal */

export const name = "Meals";
export const icon = "utensils";

const SPACE = "meals";
const LOG = "meals/log";

export default class Meals extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Meal[]} */
    this.meals = [];
    this.goals = { ...GOALS };
    this.shown = day();
    this.field = InputState.new({ placeholder: "Two eggs and toast" });
    this.field.on("submit", (_event, cx) => this.log(cx));
    data.follow(cx, LOG, (value) => {
      this.meals = Array.isArray(value) ? value.filter((one) => one && typeof one.name === "string" && typeof one.day === "string") : [];
    });
    data.follow(cx, "meals/settings", (value) => {
      this.goals = goals(value);
    });
  }

  /** Hands the words to the agent, which estimates the meal and adds it to the day shown. @param {Context} cx */
  log(cx) {
    const words = this.field.value().trim();
    if (words === "") return;
    this.field.set_value("");
    agent.here(
      SPACE,
      `Estimate the calories and macros of this meal, eaten on ${this.shown}: ${words}\n` +
        `Add one record to the data key ${LOG} with data_add: { id (a new unique string), day: "${this.shown}", name (a short name of the meal), ` +
        `kcal, protein, carbs, fat (whole numbers, grams for the macros), at: ${Date.now()} }. Then say the estimate in one line.`,
      { shown: words },
    );
    cx.notify();
  }

  /** @param {Meal} meal @param {Context} cx */
  remove(meal, cx) {
    this.meals = this.meals.filter((one) => one.id !== meal.id);
    data.edit(LOG, { id: meal.id, remove: true });
    cx.notify();
  }

  /** @param {number} by @param {Context} cx */
  step(by, cx) {
    this.shown = shiftDay(this.shown, by);
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const meals = this.meals.filter((one) => one.day === this.shown).sort((a, b) => a.at - b.at);
    const sum = (/** @type {"kcal" | "protein" | "carbs" | "fat"} */ key) => meals.reduce((total, one) => total + (Number(one[key]) || 0), 0);
    const kcal = sum("kcal");
    const left = this.goals.kcal - kcal;
    const today = this.shown === day();

    const total = card(cx, "total")
      .child(heading(dayName(this.shown), cx))
      .child(
        h_flex()
          .w_full()
          .flex_wrap()
          .items_center()
          .gap(space.lg)
          .child(
            ring(kcal, this.goals.kcal, cx, {
              id: "meals-ring",
              color: left < 0 ? colors.bad : colors.accent,
              center: stat({ value: kcal, id: "meals-kcal", unit: "kcal", hint: `of ${number(this.goals.kcal)}` }, cx),
            }),
          )
          .child(
            v_flex()
              .flex_1()
              .min_w(180)
              .gap(space.md)
              .children(
                /** @type {const} */ ([
                  ["protein", "Protein"],
                  ["carbs", "Carbs"],
                  ["fat", "Fat"],
                ]).map(([key, label]) =>
                  v_flex()
                    .gap(6)
                    .child(
                      h_flex()
                        .justify_between()
                        .child(div().text_size(type.ui).text_color(colors.fg).child(label))
                        .child(div().text_size(type.small).text_color(colors.muted).child(`${number(sum(key))} of ${number(this.goals[key])} g`)),
                    )
                    .child(meter(sum(key), this.goals[key], cx, { id: `meals-${key}` })),
                ),
              )
              .child(div().text_size(type.small).text_color(left < 0 ? colors.bad : colors.muted).child(left < 0 ? `${number(-left)} kcal over` : `${number(left)} kcal left`)),
          ),
      );

    const list = card(cx, "meals").child(heading("Meals", cx));
    if (meals.length === 0)
      list.child(empty({ glyph: "utensils", title: today ? "Nothing logged today" : "Nothing logged", words: "Write what you ate in a few words; it is estimated for you." }, cx));
    list
      .children(
        meals.map((meal) =>
          item(
            {
              id: `meals-${meal.id}`,
              title: meal.name,
              meta: `${number(meal.protein)} g protein · ${number(meal.carbs)} g carbs · ${number(meal.fat)} g fat`,
              trailing: figure(number(meal.kcal), "kcal", cx),
              actions: [iconButton(`meals-remove-${meal.id}`, "x", (_e, cx) => this.remove(meal, cx), cx).tooltip("Remove")],
            },
            cx,
          ),
        ),
      )
      .child(addRow(this.field, cx));

    return page(name, null, cx, {
      actions: [
        iconButton("meals-before", "chevron-left", (_e, cx) => this.step(-1, cx), cx).tooltip("Day before"),
        iconButton("meals-after", "chevron-right", (_e, cx) => this.step(1, cx), cx).tooltip("Day after"),
        iconButton("meals-settings", "settings", () => emit("settings", `space:${SPACE}`), cx).tooltip("Daily goals"),
      ],
    }).child(total).child(list);
  }
}
