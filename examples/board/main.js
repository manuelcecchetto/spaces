// Board: a project's tasks in three columns, To do, Doing and Done, moved along with one press.
//
// Keys it owns:
//   board/tasks  [{ id: string, title: string, status: "todo" | "doing" | "done", at: number }]   `at` when added or last moved (ms)
//
// What the person comes for is what is under way and what is next, so the columns read left to right (under each
// other on a phone) and each task's arrows move it. A task is typed into To do; Done is cleared in one press.

import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { data } from "../../lib/brain.js";
import { action, addRow, card, empty, heading, item } from "../../parts.js";
import { tone, type } from "../../theme.js";
import { column, columns, iconButton, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {"todo" | "doing" | "done"} Status */
/** @typedef {{ id: string, title: string, status: Status, at: number }} Task */

export const name = "Board";
export const icon = "square-kanban";

const KEY = "board/tasks";
/** @type {{ id: Status, label: string, empty: string }[]} */
const LANES = [
  { id: "todo", label: "To do", empty: "Nothing waiting" },
  { id: "doing", label: "Doing", empty: "Nothing under way" },
  { id: "done", label: "Done", empty: "Nothing finished yet" },
];
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export default class Board extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Task[]} */
    this.tasks = [];
    this.field = InputState.new({ placeholder: "Add a task: book the venue" });
    this.field.on("submit", (_event, cx) => this.add(cx));
    data.follow(cx, KEY, (value) => {
      this.tasks = Array.isArray(value) ? value.filter((one) => one && typeof one.title === "string" && LANES.some((lane) => lane.id === one.status)) : [];
    });
  }

  /** @param {Context} cx */
  add(cx) {
    const title = this.field.value().trim();
    if (title === "") return;
    /** @type {Task} */
    const task = { id: newId(), title, status: "todo", at: Date.now() };
    this.tasks = [...this.tasks, task];
    this.field.set_value("");
    data.add(KEY, task);
    cx.notify();
  }

  /** @param {Task} task @param {Status} status @param {Context} cx */
  move(task, status, cx) {
    const at = Date.now();
    this.tasks = this.tasks.map((one) => (one.id === task.id ? { ...one, status, at } : one));
    data.edit(KEY, { id: task.id, set: { status, at } });
    cx.notify();
  }

  /** @param {string[]} ids @param {Context} cx */
  remove(ids, cx) {
    if (ids.length === 0) return;
    this.tasks = this.tasks.filter((one) => !ids.includes(one.id));
    data.edit(KEY, ids.map((id) => ({ id, remove: true })));
    cx.notify();
  }

  /** @param {typeof LANES[number]} lane @param {number} at @param {Context} cx */
  lane(lane, at, cx) {
    const colors = tone(cx);
    const tasks = this.tasks.filter((one) => one.status === lane.id).sort((a, b) => (lane.id === "done" ? b.at - a.at : a.at - b.at));
    const before = LANES[at - 1];
    const after = LANES[at + 1];
    const trailing = tasks.length > 0 ? [div().text_size(type.small).text_color(colors.muted).child(String(tasks.length))] : [];
    if (lane.id === "done" && tasks.length > 0)
      trailing.push(action({ id: "board-clear", label: "Clear", glyph: "eraser", onClick: (_e, cx) => this.remove(tasks.map((one) => one.id), cx) }, cx));
    const box = card(cx, `lane-${lane.id}`).child(heading(lane.label, cx, { trailing }));
    if (tasks.length === 0 && lane.id !== "todo") box.child(empty({ glyph: lane.id === "done" ? "circle-check-big" : "list-todo", title: lane.empty }, cx));
    if (tasks.length === 0 && lane.id === "todo" && this.tasks.length === 0)
      box.child(empty({ glyph: "square-kanban", title: "No tasks yet", words: "Write the first thing the project needs." }, cx));
    box.children(
      tasks.map((task) =>
        item(
          {
            id: `board-${task.id}`,
            title: task.title,
            done: lane.id === "done",
            actions: [
              ...(before ? [iconButton(`board-back-${task.id}`, "arrow-left", (_e, cx) => this.move(task, before.id, cx), cx).tooltip(`Back to ${before.label}`)] : []),
              ...(after ? [iconButton(`board-on-${task.id}`, "arrow-right", (_e, cx) => this.move(task, after.id, cx), cx).tooltip(`To ${after.label}`)] : []),
              iconButton(`board-remove-${task.id}`, "x", (_e, cx) => this.remove([task.id], cx), cx).tooltip("Remove"),
            ],
          },
          cx,
        ),
      ),
    );
    if (lane.id === "todo") box.child(addRow(this.field, cx));
    return column({ min: 260 }).child(box);
  }

  /** @param {Context} cx */
  render(cx) {
    return page(name, null, cx, { wide: true }).child(columns(LANES.map((lane, at) => this.lane(lane, at, cx))));
  }
}
