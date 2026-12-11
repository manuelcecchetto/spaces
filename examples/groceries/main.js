// Groceries: what to buy, ticked off in the shop.
//
// Keys it owns:
//   groceries/items  [{ id: string, name: string, done: boolean, at: number }]  oldest first; `at` is when it was added
//
// What the person comes for is the list still to buy, so it is first and the next thing is typed at its end.
// What was ticked falls under it and is cleared in one press.

import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { data } from "../../lib/brain.js";
import { plural } from "../../lib/format.js";
import { action, addRow, card, check, empty, heading, item } from "../../parts.js";
import { tone, type } from "../../theme.js";
import { iconButton, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, name: string, done: boolean, at: number }} Item */

export const name = "Groceries";
export const icon = "shopping-cart";

const KEY = "groceries/items";
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export default class Groceries extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Item[]} */
    this.items = [];
    this.field = InputState.new({ placeholder: "Add oat milk, eggs…" });
    this.field.on("submit", (_event, cx) => this.add(cx));
    data.follow(cx, KEY, (value) => {
      this.items = Array.isArray(value) ? value.filter((one) => one && typeof one.name === "string") : [];
    });
  }

  /** Every line typed is one thing; "eggs, bread" is two. @param {Context} cx */
  add(cx) {
    const names = this.field.value().split(/[,\n]/).map((one) => one.trim()).filter(Boolean);
    if (names.length === 0) return;
    const records = names.map((name) => ({ id: newId(), name, done: false, at: Date.now() }));
    this.items = [...this.items, ...records];
    this.field.set_value("");
    data.add(KEY, ...records);
    cx.notify();
  }

  /** @param {Item} one @param {Context} cx */
  toggle(one, cx) {
    this.items = this.items.map((it) => (it.id === one.id ? { ...it, done: !it.done } : it));
    data.edit(KEY, { id: one.id, set: { done: !one.done } });
    cx.notify();
  }

  /** @param {string[]} ids @param {Context} cx */
  remove(ids, cx) {
    if (ids.length === 0) return;
    this.items = this.items.filter((it) => !ids.includes(it.id));
    data.edit(KEY, ids.map((id) => ({ id, remove: true })));
    cx.notify();
  }

  /** @param {Item} one @param {Context} cx */
  row(one, cx) {
    return item(
      {
        id: `groceries-${one.id}`,
        leading: check(`groceries-check-${one.id}`, one.done, (_event, cx) => this.toggle(one, cx), cx),
        title: one.name,
        done: one.done,
        actions: [iconButton(`groceries-remove-${one.id}`, "x", (_event, cx) => this.remove([one.id], cx), cx).tooltip("Remove")],
      },
      cx,
    );
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const open = this.items.filter((one) => !one.done);
    const done = this.items.filter((one) => one.done);
    const list = card(cx, "to-buy").child(
      heading("To buy", cx, {
        trailing: open.length > 0 ? [div().text_size(type.small).text_color(colors.muted).child(plural(open.length, "thing"))] : [],
      }),
    );
    if (this.items.length === 0)
      list.child(empty({ glyph: "shopping-cart", title: "Nothing to buy", words: "Write what you need below, one thing or several with commas." }, cx));
    else if (open.length === 0) list.child(empty({ glyph: "check", title: "All bought" }, cx));
    list.children(open.map((one) => this.row(one, cx))).child(addRow(this.field, cx));

    const body = page(name, null, cx).child(list);
    if (done.length > 0)
      body.child(
        card(cx, "in-the-basket")
          .child(
            heading("In the basket", cx, {
              trailing: [action({ id: "groceries-clear", label: "Clear", glyph: "eraser", onClick: (_event, cx) => this.remove(done.map((one) => one.id), cx) }, cx)],
            }),
          )
          .children(done.map((one) => this.row(one, cx))),
      );
    return body;
  }
}
