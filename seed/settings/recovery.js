// A host-only panel in Data & history. Opening a result never writes; only the last, reviewed press does.
import { div } from "gpui-kit";
import { h_flex, Input, InputState } from "gpui-base";
import { data } from "../lib/brain.js";
import { radius, space, tone, type } from "../theme.js";
import { button, page, setting, settingsGroup } from "../ui.js";

const stamp = (at) => new Date(at).toISOString().replace("T", " ").slice(0, 19) + " UTC";
const line = () => h_flex().flex_wrap().gap(space.sm).items_center();

export class Recovery {
  constructor() {
    this.open = false;
    this.search = InputState.new({ placeholder: "Search names, fields or values" });
    this.search.on("submit", (_, cx) => this.load(cx));
    this.state = { items: [], rules: [], keys: [] };
    this.notice = "";
    this.limit = 12;
    this.manage = false;
    this.busy = false;
  }

  load(cx, request) {
    if (this.busy) return;
    this.open = true;
    this.busy = true;
    this.notice = "";
    this.preview = null;
    this.pair = null;
    this.confirm = null;
    this.limit = 12;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (request?.action === "compare") {
          this.pair = await data.recovery(request);
          this.target = request;
          this.choices = {};
          if (!this.pair) this.notice = "No more matching pairs in " + request.key + ".";
        } else if (request?.action === "preview") {
          this.preview = await data.recovery(request);
          this.target = request;
        } else {
          if (request) {
            await data.recovery(request);
            if (request.action === "merge") this.notice = "Merged. You can undo it in View history.";
            if (request.action === "separate") this.notice = "Kept both records. This pair stays separate unless it changes.";
            if (request.action === "restore") this.notice = "Restored. Other records were left alone.";
            if (request.action === "forget") this.notice = "History cleared and recording stopped.";
          }
          this.state = await data.recovery({ action: "browse", query: this.search.value().trim() });
        }
      } catch (error) {
        this.notice = error.message ?? String(error);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  render(cx) {
    const { items, rules, keys } = this.state;
    const press = (id, label, work, kind = "quiet", disabled = false) =>
      button({ id: "history-" + id, label, kind, disabled: this.busy || disabled, onClick: (_, cx) => { work(cx); cx.notify(); } }, cx);
    const row = (title, words, control, below) => setting({ title, words, control, below }, cx);
    const group = (title, rows) => settingsGroup(title, rows, cx);
    const back = press("back", "Data & history", () => {
      this.open = this.manage = false;
      this.pair = this.preview = this.confirm = null;
      this.state = { items: [], rules: [], keys: [] };
      this.search.set_value("");
    });
    const panel = page("Record recovery", "Only on this computer. History starts when you turn it on for a list.", cx, { actions: [back] });
    if (this.notice || this.busy) panel.child(group(null, [row(this.busy ? "Checking history…" : this.notice)]));
    if (this.pair) {
      const { left, right, reason, receipt, join } = this.pair;
      const key = this.target.key;
      const choose = (action) => cx => this.load(cx, { action, key, receipt, choices: this.choices });
      const names = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(k => k !== "id");
      const value = (record, name) => Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined;
      const cell = (text) => div().flex_1().min_w(0).text_size(type.body).text_color(tone(cx).fg).child(text);
      let missing = 0;
      const rows = names.map((name, i) => {
        const a = value(left, name), b = value(right, name);
        const conflict = a !== undefined && b !== undefined && JSON.stringify(a) !== JSON.stringify(b);
        const picked = value(this.choices, name);
        if (conflict && !picked) missing++;
        const option = (id, label) => press("pick-" + i + "-" + id, label, () => {
          this.choices = { ...this.choices, [name]: id };
        }, picked === id ? "main" : "quiet");
        const controls = conflict ? line().child(option("left", "Left")).child(option("right", "Right")) : null;
        if (controls && join.includes(name) && typeof a === "string" && typeof b === "string")
          controls.child(option("both", "Keep both"));
        const cells = h_flex().w_full().gap(space.md)
          .child(cell(JSON.stringify(a) ?? "—")).child(cell(JSON.stringify(b) ?? "—"));
        return row(name, null, controls, cells);
      });
      return panel.child(group(key, [row(reason, "The left record keeps its ID. Fields on just one side carry over.",
        press("cancel", "Cancel", () => { this.pair = null; }),
        h_flex().w_full().gap(space.md).child(cell("Left · " + left.id)).child(cell("Right · " + right.id)))]))
        .child(group(null, rows))
        .child(group(null, [row(missing ? "Choose a value for each difference" : "Merge these records?",
          "Undo is available while history retains this merge.",
          line().child(press("separate", "Keep separate", choose("separate")))
            .child(press("merge", "Merge records", choose("merge"), "main", missing > 0)))]));
    }
    if (this.preview) {
      const p = this.preview;
      const cancel = press("cancel", "Cancel", () => { this.preview = null; });
      const restore = press("restore", p.undo ? "Undo merge" : p.conflict ? "Overwrite current values" : "Restore", cx =>
        this.load(cx, { ...this.target, action: "restore", receipt: p.receipt, overwrite: p.conflict }), p.conflict ? "danger" : "main");
      return panel
        .child(group((p.append ? "Add to the end of " : "") + p.key + " · " + p.id, p.changes.map(change =>
          p.append ? row(change.name, change.to) : row(change.name, "Now: " + change.from + "\nRestore: " + change.to))))
        .child(group(null, [row(p.undo ? "Undo this merge?" : p.conflict ? "Changed again since this edit" : "Apply this change?",
          p.conflict ? "Restoring replaces the newer values shown above." : "Only the changes shown above will be made.",
          line().child(cancel).child(restore))]));
    }
    const switchMode = press("mode", this.manage ? "View history" : "Manage lists", cx => {
      this.manage = !this.manage;
      this.load(cx);
    });
    if (this.manage) {
      const enabled = new Set(rules.map(r => r.key));
      const available = keys.filter(key => !enabled.has(key));
      const more = press("more-keys", "Show more", () => { this.limit += 20; });
      panel.child(group(null, [row("Personal lists only", "Choose lists with unique IDs. Avoid sensitive data. This computer keeps up to 300 changes or 1 MiB in total. Large changes may be skipped.", switchMode)]));
      if (rules.length) panel.child(group("Recording", rules.map(r => {
        if (this.confirm === r.key) return row("Permanently clear " + r.key + "?", "Stops recording too. Current records stay.",
          line().child(press("cancel", "Cancel", () => { this.confirm = null; }))
            .child(press("forget", "Clear permanently", cx => this.load(cx, { action: "forget", key: r.key }), "danger")));
        return row(r.key, r.days + " days · " + (r.bytes / 1024) + " KiB",
          line().child(press("duplicates-" + r.key, "Compare duplicates…", cx => this.load(cx, { action: "compare", key: r.key })))
            .child(press("clear-" + r.key, "Stop and clear…", () => { this.confirm = r.key; })));
      })));
      const rows = available.slice(0, this.limit).map(key => row(key, "30 days · 256 KiB",
        press("enable-" + key, "Turn on", cx => this.load(cx, { action: "enable", key, days: 30, bytes: 262144 }))));
      if (available.length > this.limit) rows.push(row("More keys", null, more));
      return panel.child(group("Available data", rows.length ? rows : [row("No other personal data keys")]));
    }
    const input = Input.new(this.search).flex_1().h(32).px(10).rounded(radius.control).border(1)
      .border_color(tone(cx).line).bg(tone(cx).sunken).text_size(type.body).text_color(tone(cx).fg);
    panel.child(group(null, [row(rules.length ? "Recording " + rules.length + (rules.length === 1 ? " list" : " lists") : "Recording is off",
      null, switchMode, h_flex().w_full().gap(space.sm).child(input).child(press("search", "Search", cx => this.load(cx))))]));
    const rows = items.slice(0, this.limit).map(item => {
      const preview = (field) => cx => this.load(cx, { action: "preview", uid: item.uid, field });
      const details = item.key + " · " + stamp(item.at) + " · " + item.by;
      const fields = item.deleted || item.merged ? null : line().children(item.fields.map((field, i) =>
        press(item.uid + "-" + i, field, preview(field))));
      return row((item.merged ? "Merged · " : item.deleted ? "Deleted · " : "Edited · ") + item.title, details,
        press(item.uid, item.merged ? "Preview undo" : item.deleted ? "Preview" : "Preview all", preview()), fields);
    });
    if (items.length > this.limit) rows.push(row("More results", null, press("more", "Show more", () => { this.limit += 12; })));
    return panel.child(group("Newest first · Choose a field to preview it alone", rows.length ? rows : [row("No saved changes found")]));
  }
}
