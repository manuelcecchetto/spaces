// A local lens on a permissioned collection. No copied list, no agent access,
// no optimistic replay: every write uses the key and version that were shown.
import { View, div } from "gpui-kit";
import { InputState, h_flex } from "gpui-base";
import { randomUUID } from "crypto";
import { connections, follow, local } from "../../../lib/brain.js";
import { addRow, check, picker, pickerState, segmented } from "../../../parts.js";
import { space, type, tone } from "../../../theme.js";
import { button, page, setting, settingsGroup } from "../../../ui.js";
import { project, tick } from "../collection-view.js";

export default class Collection extends View {
  init(props, cx) {
    const id = props?.id ?? "";
    const [room, anchor, collection] = id.split("/");
    this.source = { room, anchor, collection };
    this.key = "shared/collection/" + id;
    this.prefs = local.get(this.key) ?? {};
    this.title = InputState.new({ placeholder: "New item" });
    this.destination = "";
    this.menus = { match: pickerState(), equals: pickerState(), add: pickerState(), group: pickerState(), label: pickerState() };
    this.serial = 0;
    this.editing = false;
    this.busy = false;
    this.online = false;
    if (!room || !anchor || !collection) return;
    follow(cx, "connections", (links, cx) => {
      const w = links?.find(l => l.id === room && l.anchor === anchor);
      const online = !!w?.room && !w.paused;
      if (online === this.online) return;
      this.online = online;
      if (online) this.load(cx);
      else {
        this.serial++;
        this.snapshot = null;
        this.busy = this.loading = false;
      }
    });
    // Collections intentionally have no shared change stream.
    cx.timer.every(3000, cx => {
      if (this.online && this.snapshot && !this.loading && !this.busy) this.load(cx);
    });
  }
  load(cx, change, adding = false) {
    if (!this.online || this.busy) return;
    const seq = ++this.serial;
    this.loading = true;
    this.busy = !!change;
    const send = (action, data) => connections({ ...this.source, op: "collection", action, ...data });
    cx.spawn(async cx => {
      if (change) {
        this.problem = "";
        try {
          await send("put", change);
          if (seq !== this.serial) return;
          if (adding && this.title.value().trim() === change.value.title) this.title.set_value("");
        } catch {
          if (seq !== this.serial) return;
          this.problem = "Save not confirmed. Check the latest list before trying again.";
        }
      }
      try {
        const response = await send("get");
        if (seq !== this.serial) return;
        this.snapshot = response;
        this.unavailable = false;
      } catch {
        if (seq !== this.serial) return;
        this.snapshot = null;
        this.unavailable = true;
      }
      this.loading = this.busy = false;
      cx.notify();
    });
    cx.notify();
  }
  render(cx) {
    const s = this.snapshot, p = this.prefs;
    const { fields, values, total, checked, sections } = project(s?.items ?? [], p);
    const out = page(this.source.collection ?? "Collection", s ? checked + " of " + total + " checked" : "", cx);
    const act = (id, label, fn, kind = "quiet") =>
      button({ id, label, kind, disabled: this.busy, onClick: (_, cx) => fn(cx) }, cx);
    const note = title => div().text_color(tone(cx).muted).text_size(type.ui).child(title);
    if (!s) {
      if (this.unavailable && this.online) return out.child(note("Collection unavailable."))
        .child(act("retry", "Retry", cx => this.load(cx)));
      return out.child(note(this.online ? "Loading…" : "Not connected"));
    }
    const save = (patch, cx) => {
      if (!patch || "group" in patch) this.destination = "";
      this.prefs = patch ? { ...this.prefs, ...patch } : {};
      local.set(this.key, patch ? this.prefs : null);
      cx.notify();
    };
    const line = (...children) => h_flex().flex_wrap().items_center().gap(space.sm).children(children);
    const choose = (key, labels) => segmented("choose-" + key,
      labels.map(([id,label]) => ({ id, label })), p[key] || "default",
      (id,cx) => save({ [key]: id === "default" ? "" : id }, cx), cx);
    out.child(line(choose("filter", [["default","All"],["open","Open"],["done","Checked"]]),
      act("settings", this.editing ? "Close" : "My view", cx => { this.editing = !this.editing; cx.notify(); })));
    if (this.editing) {
      const field = (key, label) => picker("pick-" + key, this.menus[key],
        ["", ...new Set([...fields, ...(p[key] ? [p[key]] : [])])].map(id => ({ id, label: id || label })),
        p[key] || "", (id,cx) => save(key === "group" ? { group: id, order: [] } : key === "match" ? { match: id, equals: "" } : { label: id }, cx), cx);
      const option = (title, control) => setting({ title, control }, cx);
      out.child(settingsGroup("Only on this device", [
        option("Order", choose("sort", [["default","Original"],["asc","A–Z"],["desc","Z–A"]])),
        option("Show", choose("details", [["default","Checklist"],["yes","Details"]])),
        option("Title", field("label","Automatic")),
        option("Group by", field("group","None")),
        ...(!p.group ? [] : sections.slice(1).map(({name},i) =>
          option(name || "No value", act("first-" + i, "Move to top", cx => {
            const order = [...new Set([name, ...(p.order ?? []), ...sections.map(x => x.name)])];
            save({ order }, cx);
          })))),
        option("Filter by", field("match","None")),
        ...(!p.match ? [] : [option("Equals", picker("equals", this.menus.equals,
          ["", ...new Set([...values, ...(p.equals ? [p.equals] : [])])].map(id => ({ id, label: id || "Any value" })),
          p.equals || "", (id,cx) => save({ equals: id }, cx), cx))]),
        option("Default view", act("reset", "Reset", cx => save(null, cx))),
      ], cx));
    }
    const writable = s.writable && !s.leaseMs;
    if (this.problem) out.child(note(this.problem));
    if (writable) {
      const add = (cx, name) => {
        const title = this.title.value().trim();
        if (!title) return;
        const value = { title, done: false };
        if (name) value[p.group] = name;
        this.load(cx, { key: randomUUID(), version: 0, value }, true);
      };
      const names = p.group && !["title","done","id","key"].includes(p.group)
        ? sections.filter(x => x.name && x.rows.every(r => typeof r.item.value?.[p.group] === "string")).map(x => x.name)
        : [];
      const destination = names.includes(this.destination) ? this.destination : "";
      const composer = h_flex().items_center().gap(space.sm)
        .child(div().flex_1().min_w_0().child(addRow(this.title,cx)));
      if (names.length) composer.child(picker("destination", this.menus.add,
        ["", ...names].map(id => ({ id, label: id || "No " + p.group })), destination,
        (id,cx) => { this.destination = id; cx.notify(); }, cx));
      out.child(composer.child(act("add", "Add", cx => add(cx,destination), "main")));
    } else out.child(note(s.leaseMs ? "Read only · lease required" : "Read only"));
    if (!sections.length) out.child(note(total ? "No matching items" : "No items yet"));
    for (const { name, rows } of sections) {
      out.child(settingsGroup(p.group ? name || "No value" : null, rows.map(row => {
        const { item, label, done, canCheck } = row;
        const words = !canCheck ? JSON.stringify(item.value) : !p.details ? null :
          Object.entries(item.value)
            .filter(([k,v]) => k !== "done" && k !== p.group && v !== label)
            .map(([k,v]) => k + ": " + (typeof v === "string" ? v : JSON.stringify(v))).join(" · ");
        return setting({
          title: label, words,
          leading: writable && canCheck ? check("tick-" + item.key + ":" + item.version, done, (_,cx) => this.load(cx,tick(row)), cx) : null,
          control: !writable && canCheck ? note(done ? "Checked" : "Open") : null,
        }, cx);
      }), cx));
    }
    return out;
  }
}
