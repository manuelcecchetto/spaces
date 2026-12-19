// A shared page can suggest presentation, never executable code or a theme. Resolve live sources locally.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { space, type, tone, frame, dim } from "../theme.js";
import { button, icon, setting, settingsGroup, pressed } from "../ui.js";

export function renderPage(doc, room, layout, cx) {
  const style = !layout || layout === "shared" ? doc.layout : layout;
  const content = v_flex()
    .w_full()
    .gap(style === "compact" ? space.sm : space.lg);
  const feeds = {
    work: room.tasks.map((t) => `${t.title} · ${t.result || t.events.at(-1)?.text || "Open"}`),
    decisions: room.notes.map((e) => e.text),
    references: (room.artifacts ?? []).map((e) => e.text),
    signals: (room.signals ?? []).map((e) => e.text),
  };
  if (!doc.sections.length) return content.child(setting({ title: "No sections yet" }, cx));
  for (const section of doc.sections) {
    const lines = [section.text, ...(feeds[section.kind] ?? [])].filter(Boolean);
    if (!lines.length) lines.push("Nothing here yet");
    if (style === "grouped")
      content.child(
        settingsGroup(
          section.title,
          lines.map((title) => setting({ title }, cx)),
          cx,
        ),
      );
    else {
      const compact = style === "compact";
      const block = v_flex()
        .w_full()
        .gap(compact ? space.xs : space.sm)
        .child(
          div()
            .text_size(compact ? type.small : type.body)
            .font_semibold()
            .text_color(tone(cx).fg)
            .child(section.title),
        );
      for (const text of lines)
        block.child(
          div()
            .text_size(compact ? type.small : type.body)
            .line_height(compact ? 1.3 : 1.55)
            .text_color(compact ? tone(cx).muted : tone(cx).fg)
            .child(text),
        );
      content.child(block);
    }
  }
  return content;
}

// Resolve contrast against the inherited surface, including translucent fills.
function over(hex, under) {
  const a = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1;
  return [1, 3, 5].map((at, i) => a * parseInt(hex.slice(at, at + 2), 16) + (1 - a) * under[i]);
}
function light(rgb) {
  const [r, g, b] = rgb.map(n => n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
}
function readable(ink, surface) {
  const a = light(over(ink, surface)), b = light(surface);
  if (Math.max(a, b) >= 4.5 * Math.min(a, b)) return ink;
  return b > 0.18 ? "#000000" : "#ffffff"; // fixed colour: contrast fallback for external palettes
}

// Closed vocabulary: never dispatch a method name, script, URL or native id supplied by a guest.
export function portableTree(tree, style, press, cx) {
  const compact = style === "compact", shared = style === "shared", colors = tone(cx);
  let index = 0;
  function draw(node, surface, inherited) {
    if (typeof node === "string") return node;
    const l = node.layout, box = div().min_w_0().max_w_full();
    const action = l.action;
    if (l.flex_col) box.flex().flex_col();
    else if (l.flex) box.flex().flex_wrap();
    if (l.items_center) box.items_center();
    if (l.items_start) box.items_start();
    if (l.items_end) box.items_end();
    if (l.self_center) box.self_center();
    if (l.justify_between) box.justify_between();
    if (l.justify_center) box.justify_center();
    if (l.justify_end) box.justify_end();
    if (l.flex_1) box.flex_1();
    if (l.w_full) box.w_full();
    if (l.font_semibold) box.font_semibold();
    if (l.font_bold) box.font_bold();
    if (l.font_medium) box.font_medium();
    if (l.italic) box.italic();
    if (l.line_through) box.line_through();
    if (l.gap) box.gap(compact ? space.xs : l.gap);
    if (l.p) box.p(compact ? space.xs : l.p);
    if (l.px) box.px(compact ? space.xs : l.px);
    if (l.py) box.py(compact ? space.xs : l.py);
    if (shared) {
      if (l.text_center) box.text_center();
      if (l.text_right) box.text_right();
      if (l.flex_basis) box.flex_basis(l.flex_basis);
      if (l.flex_grow) box.flex_grow(l.flex_grow);
      if (l.w) box.w(l.w);
      if (l.min_w) box.min_w(l.min_w);
      if (l.rounded) box.rounded(l.rounded);
      if (l.border_1 || l.border) box.border(l.border || 1);
      if (l.border_t_1 || l.border_t) box.border_t(l.border_t || 1);
      if (l.border_b_1 || l.border_b) box.border_b(l.border_b || 1);
      if (l.border_l_1 || l.border_l) box.border_l(l.border_l || 1);
      if (l.border_r_1 || l.border_r) box.border_r(l.border_r || 1);
      if (l.border_color) box.border_color(l.border_color);
      if (l.bg) {
        surface = over(l.bg, surface);
        box.bg(l.bg);
      }
    }
    const ink = readable((shared && l.text_color) || (press && action !== undefined && !(shared && l.bg) ? colors.accent : inherited), surface);
    box.text_color(ink);
    if (l.text_size) box.text_size(shared ? Math.max(type.small, l.text_size) : compact ? type.small : type.body);
    const min = Math.max(action !== undefined ? frame.band : 0, shared ? l.min_h || 0 : 0, shared ? l.h || 0 : 0);
    if (min) box.min_h(min);
    if (action !== undefined) box.min_w(Math.max(frame.band, shared ? l.min_w || 0 : 0));
    if (press && action !== undefined)
      box.id(`portable-${action.slice(0, 32)}-${index++}`).cursor_pointer().hover(s => s.opacity(dim.hover)).active(pressed)
        .on_click((_, cx) => press(cx, action));
    return box.children(node.children.map(child => draw(child, surface, ink)));
  }
  return div().w_full().overflow_hidden().child(draw(tree, over(colors.pane, [0, 0, 0]), colors.fg));
}

// Selection belongs to one draw in one window. Never carry it across a grant or data change.
const selections = new WeakMap();
export function publishedView(draw, link, style, press, cx) {
  const view = portableTree(draw.tree, style, press, cx);
  if (!draw.list) return view;
  const { items, actions, label } = draw.list;
  const colors = tone(cx);
  const picked = selections.get(draw) ?? new Set();
  const selected = items.filter(item => picked.has(item.id));
  const finished = items.filter(item => item.flag).length;
  const body = v_flex().w_full().child(view);
  const bar = h_flex().w_full().flex_wrap().gap(space.sm).min_h(frame.band);
  const action = (verb, text) => bar.child(button({
    id: "list-" + verb, label: text, kind: "main",
    onClick: (_, cx) => press(cx, actions[verb], selected.map(item => item.id)),
  }, cx));
  if (press && selected.length) {
    bar.child(div().text_size(type.ui).text_color(colors.muted).child(selected.length + " selected"));
    if (selected[0].flag) action("clear", "Clear " + label);
    else action("set", label);
  } else {
    bar.justify_between().text_size(type.body).text_color(colors.muted)
      .child(div().text_color(colors.fg).font_medium().child(label + "  " + finished + " / " + items.length));
  }
  body.child(bar);
  for (const [i, item] of items.entries()) {
    const active = picked.has(item.id);
    const enabled = press && (!selected.length || item.flag === selected[0].flag);
    const row = h_flex().w_full().gap(space.sm).min_h(frame.band).border_t_1().border_color(colors.line)
      .text_size(type.body).text_color(colors.fg);
    if (enabled) row.id("list-row-" + i).cursor_pointer().hover(s => s.bg(colors.hover)).active(pressed)
      .on_click((_, cx) => {
        if (active) picked.delete(item.id);
        else picked.add(item.id);
        selections.set(draw, picked);
        cx.notify();
      });
    if (active) row.bg(colors.raised);
    row.child(icon(active ? "square-check" : item.flag ? "circle-check" : enabled ? "square" : "circle")
      .text_color(active ? colors.accent : colors.muted))
      .child(div().flex_1().min_w_0().child(item.title));
    body.child(row);
  }
  return body;
}
