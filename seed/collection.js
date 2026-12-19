// The same controls serve any combination of fields. A layout change never writes the records.
import { View, div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { randomUUID } from "crypto";
import { liveChart } from "./live-chart.js";
import { segmented } from "./parts.js";
import { app, data, local } from "./lib/brain.js";
import { away, emit, saying } from "./lib/bus.js";
import { button, group, page, row, rule } from "./ui.js";
import { space, tone, type } from "./theme.js";

export function designer(cx, id) {
  const request = InputState.new({ placeholder: id ? "Group by a field, show unfinished items or sum a number" : "What should each entry contain?" });
  let active = false, busy = false, message = "";
  function send(cx) {
    if (busy) return;
    const prompt = request.value().trim();
    if (!prompt) { message = "Describe what you want first."; cx.notify(); return; }
    busy = true;
    message = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await app.designList(prompt, id);
        active = false;
        request.set_value("");
        if (!id) emit("open", result.space);
      } catch (e) { message = saying(e); }
      busy = false;
      cx.notify();
    });
  }
  request.on("submit", (_, cx) => send(cx));
  return cx => {
    const box = v_flex().w_full().gap(space.sm);
    if (away()) return box;
    if (active) box.child(group(cx).child(row(cx).child(Input.new(request).flex_1().h(32).text_size(type.body).text_color(tone(cx).fg))));
    if (message) box.child(div().text_size(type.ui).text_color(tone(cx).bad).child(message));
    const actions = h_flex().gap(space.sm).items_center();
    if (active && !busy) actions.child(button({ id: "cancel-design", label: "Cancel", onClick: (_, cx) => {
      active = false; message = ""; cx.notify();
    } }, cx));
    actions.child(button({ id: "design-list", disabled: busy, label: busy ? "Working on this Mac…" :
      active ? (id ? "Apply" : "Create") : (id ? "Change layout" : "Build a list"),
      onClick: (_, cx) => { if (active) send(cx); else { active = true; cx.notify(); } } }, cx));
    return box.child(actions);
  };
}

export class Collection extends View {
  setup(id, design, cx) {
    this.design = design;
    this.key = id + "/items";
    this.change = designer(cx, id);
    this.records = [];
    this.error = "";
    this.busy = false;
    this.all = false;
    this.fields = design.fields.map((field, i) => {
      const input = InputState.new({ placeholder: field.kind === "number" ? "0.00" : "Enter " + field.label.toLowerCase() });
      input.on("submit", (_, cx) => this.add(cx));
      return { ...field, key: "f" + i, input };
    });
    this.chart = liveChart(cx, id + "/chart", this.fields);
    local.follow(cx, this.key + "/mode", value => { this.mode = value === "chart" ? value : "list"; });
    data.follow(cx, this.key, value => { this.records = value ?? []; });
  }

  edit(item, cx) {
    this.editing = item;
    this.error = "";
    for (const f of this.fields) f.input.set_value(String((item ?? this.draft)?.[f.key] ?? ""));
    cx.notify();
  }

  add(cx) {
    if (this.busy) return;
    const original = this.editing;
    const record = { id: original?.id ?? randomUUID() };
    this.error = "";
    for (const { key, kind, input, label } of this.fields) {
      const value = input.value().trim();
      if (kind === "status") record[key] = false;
      else if (kind === "number") {
        if (!/^-?\d{1,10}([.,]\d{1,2})?$/.test(value)) {
          this.error = label + " needs a number with up to two decimal places."; cx.notify(); return;
        }
        record[key] = Number(value.replace(",", "."));
      } else record[key] = value;
    }
    if (!this.fields.some(f => f.kind === "number" || (f.kind === "text" && record[f.key]))) {
      this.error = "Enter a value first."; cx.notify(); return;
    }
    this.busy = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        if (original) {
          const set = {};
          for (const f of this.fields) if (f.kind !== "status" && original[f.key] !== record[f.key])
            set[f.key] = record[f.key];
          if (Object.keys(set).length) await data.edit(this.key, { id: original.id, set });
          this.edit(null, cx);
        } else {
          await data.add(this.key, record);
          for (const f of this.fields) if (f.input.value().trim() === record[f.key] ||
            (f.kind === "number" && Number(f.input.value().replace(",", ".")) === record[f.key])) f.input.set_value("");
        }
      } catch (e) { this.error = saying(e); }
      this.busy = false;
      cx.notify();
    });
  }

  render(cx) {
    const c = tone(cx), { title, layout } = this.design;
    const status = this.fields.find(f => f.kind === "status");
    const by = this.fields.find(f => f.label === layout.group);
    const sum = this.fields.find(f => f.label === layout.sum);
    const visible = this.records.filter(item => this.all || !layout.unfinished || !item[status.key]);
    const total = items => {
      const observed = items.filter(item => Number.isFinite(item[sum.key]));
      return observed.length ? (observed.reduce((n, item) => n + Math.round(item[sum.key] * 100), 0) / 100).toFixed(2) : "—";
    };
    const count = layout.unfinished && !this.all ? visible.length + " unfinished"
      : visible.length + (visible.length === 1 ? " entry" : " entries");
    const detail = this.mode === "chart" ? ["Tap a bar to see its entries"]
      : [by && "By " + by.label, sum && sum.label + " total " + total(visible)];
    const subtitle = [count, ...detail].filter(Boolean).join("  ·  ");
    const root = page(title, this.editing ? "Edit entry" : subtitle, cx);
    if (this.editing) return root.child(this.form(cx));
    root.child(h_flex().child(segmented("mode", [{id:"list",label:"List"},{id:"chart",label:"Chart"}], this.mode,
      (mode, cx) => { local.set(this.key + "/mode", mode); cx.notify(); }, cx)));
    if (this.mode === "list") root.child(this.form(cx, status));
    if (this.error) root.child(div().text_color(c.bad).child(this.error));
    if (layout.unfinished) root.child(h_flex().child(button({ id: "filter", label: this.all ? "Only unfinished" : "Show all (" + this.records.length + ")",
      onClick: (_, cx) => { this.all = !this.all; cx.notify(); } }, cx)));
    if (this.mode === "chart") return root.child(this.chart(visible, (item, cx) => this.entry(item, cx), cx));
    for (const block of this.lists(visible, by, sum, total, status, cx)) root.child(block);
    return root.child(this.change(cx));
  }

  form(cx, status) {
    const c = tone(cx), form = group(cx);
    for (const f of this.fields) if (f.kind !== "status") {
      form.child(row(cx).child(div().w(100).truncate().text_color(c.muted).child(f.label))
        .child(Input.new(f.input).flex_1().h(32).text_size(type.body).text_color(c.fg))).child(rule(cx));
    }
    const actions = row(cx).justify_end();
    if (this.editing) actions.child(button({ id: "cancel-edit", label: "Cancel", disabled: this.busy,
      onClick: (_, cx) => this.edit(null, cx) }, cx));
    else if (status) actions.child(div().flex_1().text_size(type.ui).text_color(c.muted).child(status.label + ": Unfinished"));
    form.child(actions.child(button({ id: "add-entry", label: this.editing ? "Save" : "Add", kind: "main", disabled: this.busy, onClick: (_, cx) => this.add(cx) }, cx)));
    if (this.editing && this.error) form.child(row(cx).text_color(c.bad).child(this.error));
    return form;
  }

  entry(item, cx, by, sum, status, i = 0) {
    const values = this.fields.filter(f => f.kind !== "status" && f !== by && f !== sum && item[f.key] !== "").map(f => item[f.key]);
    const line = row(cx).py(space.sm).child(div().flex_1().min_w_0().child(values.join("  ·  ") || "Entry " + (i + 1)));
    if (sum) line.child(Number.isFinite(item[sum.key]) ? item[sum.key].toFixed(2) : "—");
    if (status) line.child(button({ id: "status-" + item.id, label: item[status.key] ? "Finished" : "Unfinished",
      onClick: (_, cx) => cx.spawn(async cx => {
        try { await data.edit(this.key, { id: item.id, set: { [status.key]: !item[status.key] } }); }
        catch (e) { this.error = saying(e); cx.notify(); }
      }) }, cx));
    return line.child(button({ id: "edit-" + item.id, label: "Edit", disabled: this.busy, onClick: (_, cx) => {
      this.draft = Object.fromEntries(this.fields.map(f => [f.key, f.input.value()]));
      this.edit(item, cx);
    } }, cx));
  }

  lists(visible, by, sum, total, status, cx) {
    const c = tone(cx), blocks = [];
    const groups = new Map();
    for (const item of visible) {
      const key = !by ? "" : by === status ? (item[by.key] ? "Finished" : "Unfinished") : String(item[by.key] ?? "") || "No " + by.label;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    for (const [heading, items] of groups) {
      const block = v_flex().w_full().gap(space.sm);
      if (by) block.child(h_flex().items_center().text_color(c.fg).text_size(type.body).font_semibold()
        .child(div().flex_1().child(heading)).child(sum ? total(items) : String(items.length)));
      const list = group(cx);
      items.forEach((item, i) => {
        if (i) list.child(rule(cx));
        list.child(this.entry(item, cx, by, sum, status, i));
      });
      blocks.push(block.child(list));
    }
    return blocks;
  }
}
