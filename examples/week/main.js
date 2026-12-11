// Week: a planner of seven days, Monday first, with what is planned for each.
//
// Keys it owns:
//   week/plans  [{ id: string, day: string, title: string, done: boolean, at: number }]   `day` "YYYY-MM-DD", `at` when added (ms)
//
// What the person comes for is the days ahead, so the week shown is one card per day, Monday to Sunday, in one
// column that reads the same on a phone; today's card says so. Something is added to a day in its
// own last row, and the arrows beside the title move a week.

import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { data } from "../../lib/brain.js";
import { day, dayName, plural, shiftDay } from "../../lib/format.js";
import { addRow, card, check, heading, item } from "../../parts.js";
import { tone, type } from "../../theme.js";
import { iconButton, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, day: string, title: string, done: boolean, at: number }} Plan */

export const name = "Week";
export const icon = "calendar-days";

const KEY = "week/plans";
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The Monday of the week a day is in. @param {string} iso */
const monday = (iso) => {
  const [year, month, date] = iso.split("-").map(Number);
  const weekday = (new Date(year, month - 1, date).getDay() + 6) % 7;
  return shiftDay(iso, -weekday);
};

export default class Week extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Plan[]} */
    this.plans = [];
    this.start = monday(day());
    /** One field per weekday (0 is Monday), made once and kept. @type {InputState[]} */
    this.fields = Array.from({ length: 7 }, (_, at) => {
      const field = InputState.new({ placeholder: "Add a plan" });
      field.on("submit", (_event, cx) => this.add(at, cx));
      return field;
    });
    data.follow(cx, KEY, (value) => {
      this.plans = Array.isArray(value) ? value.filter((one) => one && typeof one.title === "string" && typeof one.day === "string") : [];
    });
  }

  /** @param {number} weekday @param {Context} cx */
  add(weekday, cx) {
    const field = this.fields[weekday];
    const title = field.value().trim();
    if (title === "") return;
    const plan = { id: newId(), day: shiftDay(this.start, weekday), title, done: false, at: Date.now() };
    this.plans = [...this.plans, plan];
    field.set_value("");
    data.add(KEY, plan);
    cx.notify();
  }

  /** @param {Plan} plan @param {Context} cx */
  toggle(plan, cx) {
    this.plans = this.plans.map((one) => (one.id === plan.id ? { ...one, done: !one.done } : one));
    data.edit(KEY, { id: plan.id, set: { done: !plan.done } });
    cx.notify();
  }

  /** @param {Plan} plan @param {Context} cx */
  remove(plan, cx) {
    this.plans = this.plans.filter((one) => one.id !== plan.id);
    data.edit(KEY, { id: plan.id, remove: true });
    cx.notify();
  }

  /** @param {number} by Weeks, or 0 for this one. @param {Context} cx */
  turn(by, cx) {
    this.start = by === 0 ? monday(day()) : shiftDay(this.start, 7 * by);
    cx.notify();
  }

  /** @param {number} weekday @param {Context} cx */
  dayCard(weekday, cx) {
    const colors = tone(cx);
    const on = shiftDay(this.start, weekday);
    const plans = this.plans.filter((one) => one.day === on).sort((a, b) => a.at - b.at);
    const open = plans.filter((one) => !one.done).length;
    return card(cx, `day-${weekday}`)
        .child(
          heading(dayName(on), cx, {
            trailing: open > 0 ? [div().text_size(type.small).text_color(on === day() ? colors.accent : colors.muted).child(plural(open, "plan"))] : [],
          }),
        )
        .children(
          plans.map((plan) =>
            item(
              {
                id: `week-${plan.id}`,
                leading: check(`week-check-${plan.id}`, plan.done, (_e, cx) => this.toggle(plan, cx), cx),
                title: plan.title,
                done: plan.done,
                actions: [iconButton(`week-remove-${plan.id}`, "x", (_e, cx) => this.remove(plan, cx), cx).tooltip("Remove")],
              },
              cx,
            ),
          ),
        )
        .child(addRow(this.fields[weekday], cx));
  }

  /** @param {Context} cx */
  render(cx) {
    const thisWeek = this.start === monday(day());
    // The week shown in words, at the head of the page: "This week", or its Monday and Sunday.
    const label = thisWeek ? "This week" : `${dayName(this.start)} – ${dayName(shiftDay(this.start, 6))}`;
    return page(name, label, cx, {
      actions: [
        iconButton("week-before", "chevron-left", (_e, cx) => this.turn(-1, cx), cx).tooltip("Week before"),
        ...(thisWeek ? [] : [iconButton("week-today", "calendar", (_e, cx) => this.turn(0, cx), cx).tooltip("This week")]),
        iconButton("week-after", "chevron-right", (_e, cx) => this.turn(1, cx), cx).tooltip("Week after"),
      ],
    }).children(Array.from({ length: 7 }, (_, at) => this.dayCard(at, cx)));
  }
}
