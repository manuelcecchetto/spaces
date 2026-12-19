// Call once in init. Each render takes the current filtered records and the owner's normal row/editor.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { local } from "./lib/brain.js";
import { buckets, day } from "./lib/buckets.js";
import { picker, pickerState, segmented } from "./parts.js";
import { radius, space, tone, type } from "./theme.js";
import { row, rule, icon } from "./ui.js";

export function liveChart(cx, id, fields) {
  let prefs = {}, opened;
  const menus = { measure: pickerState(), group: pickerState(), date: pickerState() };
  local.follow(cx, id, value => { prefs = value ?? {}; });
  const numbers = fields.filter(f => f.kind === "number");
  const groups = fields.filter(f => f.kind !== "number");
  return (records, source, cx) => {
    const dates = groups.filter(f => f.kind === "date" || records.some(r => day(r[f.key]) !== null));
    const date = dates.find(f => f.key === prefs.date)?.key ?? dates[0]?.key;
    const measure = numbers.some(f => f.key === prefs.measure) || prefs.measure === "" ? prefs.measure : numbers[0]?.key ?? "";
    const group = groups.find(f => f.key === prefs.group)?.key ?? date ?? groups[0]?.key ?? "";
    const ranges = [7, 31, 90, 0];
    const days = !date ? 0 : ranges.includes(prefs.days) ? prefs.days : 31;
    const spec = { measure, group, date, days };
    const { bins, missing, start, end } = buckets(records, spec);
    const colors = tone(cx);
    const out = v_flex().w_full().gap(space.sm);
    function control(key, options, tabs = false) {
      const choose = (value, cx) => {
        opened = undefined;
        local.set(id, { ...spec, [key]: key === "days" ? Number(value) : value });
        cx.notify();
      };
      return tabs ? segmented(id + key, options, String(spec[key]), choose, cx)
        : picker(id + key, menus[key], options, spec[key], choose, cx);
    }
    const filters = h_flex().w_full().flex_wrap().gap(space.sm).items_center();
    filters.child(control("measure", [{id:"", label:"Count"}, ...numbers.map(f => ({id:f.key,label:"Sum of " + f.label}))]));
    if (groups.length) filters.child(control("group", groups.map(f => ({id:f.key,label:"By " + f.label}))));
    if (dates.length > 1) filters.child(control("date", dates.map(f => ({id:f.key,label:"Range on " + f.label}))));
    if (date) filters.child(control("days", ranges.map(n => ({id:String(n),label:n ? n + " days" : "All"})), true));
    out.child(filters);
    const note = [start && start + "  –  " + end, missing && missing + " missing", !bins.length && "No observations"].filter(Boolean);
    if (note.length) out.child(div().text_size(type.ui).text_color(colors.muted).child(note.join("  ·  ")));
    let low = 0, high = 0;
    for (const {value} of bins) {
      low = Math.min(low, value ?? 0);
      high = Math.max(high, value ?? 0);
    }
    const width = n => (100 * n / (high - low || 1)) + "%";
    const formatted = value => value === null ? "—" : measure ? value.toFixed(2) : String(value);
    const digits = Math.max(formatted(low).length, formatted(high).length);
    const valueWidth = Math.max(68, digits * type.body * 0.62);
    const plot = v_flex().w_full();
    bins.forEach(({key, value, rows}, i) => {
      const token = JSON.stringify([group, key]);
      const open = token === opened && rows.length > 0;
      const label = !group ? "All entries" : key === null || key === "" ? "Unspecified" : String(key);
      const mark = row(cx).rounded(radius.small).py(space.xs);
      const track = h_flex().flex_1().min_w_0().items_center();
      if (value !== null) {
        track.child(div().w(width(Math.min(0, value) - low)).flex_none());
        if (value) track.child(div().w(width(Math.abs(value))).h(12).rounded(radius.small / 2)
          .bg(value < 0 ? colors.series[1] : colors.series[0]));
      }
      mark.child(div().w(96).flex_none().text_size(type.ui).child(label)).child(track)
        .child(div().w(valueWidth).flex_none().text_right().text_size(type.body).font_medium().text_color(value === null ? colors.muted : colors.fg)
          .child(formatted(value)))
        .child(icon(open ? "chevron-down" : "chevron-right", 14).text_color(colors.muted).opacity(rows.length ? 1 : 0));
      if (rows.length) mark.id(id + "-bin-" + i).cursor_pointer().hover(s => s.bg(colors.hover))
        .on_click((_, cx) => { opened = open ? undefined : token; cx.notify(); });
      if (open) mark.bg(colors.hover);
      plot.child(mark);
      if (open) {
        for (const record of rows) plot.child(source(record, cx));
        plot.child(rule(cx));
      }
    });
    return out.child(plot);
  };
}
