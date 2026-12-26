// Habits: a few things to do every day, ticked for today, with the last week beside each and its streak.
//
// Keys it owns:
//   habits/list  [{ id: string, name: string, at: number }]       the habits, in the order they were added
//   habits/done  [{ id: string, habit: string, day: string }]     one record per habit done on a day ("YYYY-MM-DD");
//                                                                 its id is `<habit>:<day>`, so a day is ticked once
//
// What the person comes for is ticking today, so each habit is one row with its tick first; the week is a strip of
// days at its end, each pressable to fix a day missed.

import { View, div } from "gpui-kit";
import { h_flex, InputState } from "gpui-base";
import { data } from "../../lib/brain.js";
import { day, dayName, plural, shiftDay } from "../../lib/format.js";
import { addRow, card, check, empty, heading, item, meter } from "../../parts.js";
import { radius, tone, type } from "../../theme.js";
import { iconButton, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, name: string, at: number }} Habit */
/** @typedef {{ id: string, habit: string, day: string }} Done */

export const name = "Habits";
export const icon = "repeat";

const LIST = "habits/list";
const DONE = "habits/done";
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export default class Habits extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Habit[]} */
    this.habits = [];
    /** @type {Done[]} */
    this.done = [];
    this.field = InputState.new({ placeholder: "Add a habit: read 20 pages" });
    this.field.on("submit", (_event, cx) => this.add(cx));
    data.follow(cx, LIST, (value) => {
      this.habits = Array.isArray(value) ? value.filter((one) => one && typeof one.name === "string") : [];
    });
    data.follow(cx, DONE, (value) => {
      this.done = Array.isArray(value) ? value.filter((one) => one && typeof one.habit === "string") : [];
    });
  }

  /** @param {Context} cx */
  add(cx) {
    const words = this.field.value().trim();
    if (words === "") return;
    const habit = { id: newId(), name: words, at: Date.now() };
    this.habits = [...this.habits, habit];
    this.field.set_value("");
    data.add(LIST, habit);
    cx.notify();
  }

  /** @param {string} habit @param {string} on */
  has(habit, on) {
    return this.done.some((one) => one.habit === habit && one.day === on);
  }

  /** Ticks or unticks a habit on a day. @param {string} habit @param {string} on @param {Context} cx */
  toggle(habit, on, cx) {
    const id = `${habit}:${on}`;
    if (this.has(habit, on)) {
      this.done = this.done.filter((one) => one.id !== id);
      data.edit(DONE, { id, remove: true });
    } else {
      const record = { id, habit, day: on };
      this.done = [...this.done, record];
      data.add(DONE, record);
    }
    cx.notify();
  }

  /** @param {Habit} habit @param {Context} cx */
  remove(habit, cx) {
    const ticks = this.done.filter((one) => one.habit === habit.id).map((one) => ({ id: one.id, remove: true }));
    this.habits = this.habits.filter((one) => one.id !== habit.id);
    this.done = this.done.filter((one) => one.habit !== habit.id);
    // One save: a habit never goes and leaves its ticks behind.
    const writes = [{ key: LIST, edit: [{ id: habit.id, remove: true }] }];
    if (ticks.length > 0) writes.push({ key: DONE, edit: ticks });
    data.commit({ writes });
    cx.notify();
  }

  /** Days in a row it was done, up to today; today not done yet does not break it. @param {string} habit */
  streak(habit) {
    let on = this.has(habit, day()) ? day() : shiftDay(day(), -1);
    let count = 0;
    while (this.has(habit, on)) {
      count += 1;
      on = shiftDay(on, -1);
    }
    return count;
  }

  /** The last seven days, oldest first, each a small square. @param {Habit} habit @param {Context} cx */
  week(habit, cx) {
    const colors = tone(cx);
    const days = Array.from({ length: 7 }, (_, at) => shiftDay(day(), at - 6));
    return h_flex()
      .gap(3)
      .children(
        days.map((on) => {
          const done = this.has(habit.id, on);
          return div()
            .id(`habits-${habit.id}-${on}`)
            .size(14)
            .rounded(radius.small / 2)
            .when(done, (el) => el.bg(colors.accent))
            .when(!done, (el) => el.bg(colors.wash).border(1).border_color(colors.line))
            .cursor_pointer()
            .tooltip(`${dayName(on)}: ${done ? "done" : "not done"}`)
            .on_click((_event, cx) => this.toggle(habit.id, on, cx));
        }),
      );
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const today = day();
    const doneToday = this.habits.filter((one) => this.has(one.id, today)).length;
    const list = card(cx, "today").child(
      heading("Today", cx, {
        trailing:
          this.habits.length > 0 ? [div().text_size(type.small).text_color(colors.muted).child(`${doneToday} of ${this.habits.length} done`)] : [],
      }),
    );
    if (this.habits.length === 0)
      list.child(empty({ glyph: "repeat", title: "No habits yet", words: "Add something you want to do every day, then tick it here." }, cx));
    else list.child(meter(doneToday, this.habits.length, cx, { id: "habits-today", color: doneToday === this.habits.length ? colors.ok : colors.accent }));
    list
      .children(
        this.habits.map((habit) => {
          const streak = this.streak(habit.id);
          return item(
            {
              id: `habits-${habit.id}`,
              leading: check(`habits-check-${habit.id}`, this.has(habit.id, today), (_event, cx) => this.toggle(habit.id, today, cx), cx),
              title: habit.name,
              meta: streak > 0 ? `${plural(streak, "day")} in a row` : "Not started",
              trailing: this.week(habit, cx),
              actions: [iconButton(`habits-remove-${habit.id}`, "x", (_event, cx) => this.remove(habit, cx), cx).tooltip("Remove")],
            },
            cx,
          );
        }),
      )
      .child(addRow(this.field, cx));
    return page(name, null, cx).child(list);
  }
}
