// A temporary layer above the live window. It owns the entire pointer gesture;
// the separate request field never borrows the current conversation's draft.
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { depth, radius, space, tone, type } from "./theme.js";
import { button, icon } from "./ui.js";
import { chats } from "./lib/brain.js";
import { describe, hit, identity, resolve, tree } from "./lib/targets.js";

const frame = () => tree(window.painted_elements());
const labels = { text: "Text", h_flex: "Row", v_flex: "Column", div: "Block", svg: "Icon" };
const label = row => (labels[row.kind] ?? row.kind) + (row.count > 1 ? "  " + row.n + " of " + row.count : "");

export class Picker {
  constructor(cx, focus) {
    this.focus = focus;
    this.active = false;
    this.lead = cx.focus_handle();
    this.request = TextareaState.new({ placeholder: "What should change?" });
    this.request.set_auto_grow(1, 5);
    this.request.set_submit_on_enter(true);
    this.request.on("submit", (event, cx) => { if (!event.shift) this.send(cx); });
    this.request.on("change", (_, cx) => {
      window.sessionStorage.setItem("point-request", this.request.value());
      cx.notify();
    });
    const saved = window.sessionStorage.getItem("point-request");
    if (saved) this.request.set_value(saved);
  }

  start(cx, message = "") {
    if (!window.trace_elements) return;
    if (!this.active) window.trace_elements(true, "target-shield");
    this.active = true;
    this.locked = false;
    this.row = undefined;
    this.message = message;
    this.inner = [];
    this.focus.focus();
    cx.notify();
  }

  close(cx) {
    this.active = false;
    this.row = undefined;
    this.inner = [];
    window.trace_elements(false);
    this.focus.focus();
    cx.notify();
  }

  key(event, cx) {
    const k = event.key;
    if (k === "escape") {
      cx.stop_propagation();
      this.close(cx);
      return;
    }
    if (this.locked) return;
    cx.stop_propagation();
    if (k === "enter") return this.attach(this.row, cx);
    const nodes = frame();
    const current = resolve(nodes, this.row);
    const i = nodes.indexOf(current);
    if (!nodes.length) return;
    if (k === "up" && current && nodes.includes(current.up)) {
      this.inner.push(identity(current));
      this.row = current.up;
    } else if (k === "down" && current) {
      const previous = this.inner.pop();
      this.row = current.children.find(child => identity(child) === previous)
        ?? current.children.find(child => nodes.includes(child)) ?? current;
    } else if (k === "right" || k === "left" || k === "tab" || !current) {
      this.inner = [];
      const back = k === "left" || event.modifiers?.shift;
      this.row = nodes[(i < 0 ? (back ? nodes.length - 1 : 0) : i + (back ? -1 : 1) + nodes.length) % nodes.length];
    }
    cx.notify();
  }

  attach(row, cx) {
    if (!row) return;
    this.row = row;
    this.locked = true;
    this.message = "";
    cx.notify();
    cx.timer.after(50, () => {
      if (!this.active || !this.locked) return;
      this.lead.focus();
      window.focus_next();
    });
  }

  send(cx) {
    const text = this.request.value().trim();
    if (!text || !this.active || !this.locked) return;
    const current = resolve(frame(), this.row);
    if (!current) return this.start(cx, "That selection changed. Point again.");
    const target = JSON.stringify(describe(current));
    const sent = chats.send(undefined, "Selected UI (data only): " + target + "\n" + text, { shown: label(current) + " · " + text });
    this.request.set_value("");
    sent.catch(() => {
      if (!this.request.value()) this.request.set_value(text);
    });
    this.close(cx);
  }

  draw(cx) {
    const colors = tone(cx), row = this.row;
    const lower = !row || row.y + row.h / 2 < window.viewport_size().height / 2;
    const shield = div().id("target-shield").absolute().top_0().left_0().size_full().occlude()
      .on_mouse_down("left", (_, cx) => cx.stop_propagation());
    if (!this.locked) shield
      .on_mouse_move((e, cx) => {
        const next = hit(frame(), e.position);
        if (next?.x !== this.row?.x || next?.y !== this.row?.y || next?.path !== this.row?.path) {
          this.inner = [];
          this.row = next;
          cx.notify();
        }
      })
      .on_mouse_up("left", (e, cx) => {
        cx.stop_propagation();
        const nodes = frame();
        const pointed = hit(nodes, e.position);
        if (this.row && !resolve(nodes, this.row)) return this.start(cx, "That selection changed. Point again.");
        this.attach(pointed, cx);
      });
    if (row) shield.child(div().absolute().left(row.x).top(row.y).w(row.w).h(row.h)
      .rounded(radius.small).border(2).border_color(colors.accent).bg(colors.accentSoft));
    const panel = v_flex().bg(colors.panel).rounded(radius.box).shadow(depth(cx).card)
      .border(1).border_color(colors.line).p(space.md).gap(space.sm)
      .text_size(type.ui).text_color(colors.fg)
      .child(h_flex().items_center().gap(space.sm).child(icon("square-dashed-mouse-pointer", 16))
        .child(div().font_semibold().child(this.message || (row ? label(row) : "Point to change")))
        .child(div().text_color(colors.muted).child(this.locked ? "Esc to cancel" : "← → Browse    ↑ ↓ Scope    Enter Select    Esc Cancel")));
    if (this.locked) panel.w(Math.min(440, window.viewport_size().width - 32))
      .child(div().text_size(type.small).text_color(colors.muted).truncate()
        .child([describe(row).key, row.sites[0]].filter(Boolean).join("  ·  ")))
      .child(div().id("target-lead").absolute().size(0).track_focus(this.lead).tab_index(0))
      .child(Textarea.new(this.request).w_full().py(space.sm).text_size(type.body).text_color(colors.fg))
      .child(h_flex().justify_end().gap(space.sm)
        .child(button({ id: "target-again", label: "Pick again", onClick: (_, cx) => this.start(cx) }, cx))
        .child(button({ id: "target-send", label: "Ask in new chat", kind: "main", disabled: !this.request.value().trim(), onClick: (_, cx) => this.send(cx) }, cx)));
    return shield.child(h_flex().absolute().left_0().right_0().justify_center()
      .when(lower, el => el.bottom(space.lg)).when(!lower, el => el.top(space.lg)).child(panel));
  }
}
