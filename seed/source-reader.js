// One reader for a sidebar pin, a still-unpinned connection, and the open inset in a local space.
// Evidence is plain text. No markdown, links, module paths, guest handlers or model calls.
import { View, div } from "gpui-kit";
import { phone } from "host";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { follow, sources } from "./lib/brain.js";
import { away, emit, linked, on } from "./lib/bus.js";
import { humanRead, sharedPage } from "./lib/source-pins.js";
import { renderPage } from "./lib/shared-document.js";
import { item, searchField } from "./parts.js";
import { button, icon, margin, muted, pressed, rule } from "./ui.js";
import { radius, space, type, tone } from "./theme.js";

export const sourceIcon = (kind) => (kind === "brain" ? "brain" : kind === "shared" ? "link-2" : "layout-grid");
const glyph = (kind) => (kind === "chat" ? "message-circle" : kind === "agent" ? "bot" : "layout-grid");
const BATCH = 40;

export default class SourceReader extends View {
  init(props, cx) {
    this.ref = props?.ref;
    this.filter = InputState.new({ placeholder: "Filter by title or kind" });
    this.filter.on("change", (_, cx) => {
      this.limit = BATCH;
      cx.notify();
    });
    this.draft = InputState.new({ placeholder: "Message" });
    this.draft.on("change", (_, cx) => cx.notify());
    this.limit = BATCH;
    this.request = 0;
    if (!this.ref) return;
    on(cx, "link", (event, cx) => {
      if (event?.up === false) this.clear();
      if (event?.up === true) this.refresh(cx);
    });
    if (this.ref.kind === "shared") {
      this.pending = true;
      follow(cx, "connections", (links) => {
        this.pending = false;
        this.shared = linked() ? sharedPage(links, this.ref) : null;
      });
    } else {
      this.refresh(cx);
      // Only a mounted reader checks freshness, at most one periodic read at a time. Stop on failure.
      cx.timer.every(20_000, (cx) => {
        if (!this.edit && !this.pending && this.result && linked()) this.refresh(cx, true);
      });
    }
  }
  clear() {
    this.request++;
    this.edit = this.notice = this.shared = this.result = null;
    this.pending = false;
  }
  refresh(cx, background = false) {
    if (!this.ref || this.ref.kind === "shared" || !linked()) return;
    const request = ++this.request;
    this.pending = true;
    if (!background) this.result = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let result;
      try {
        result = await humanRead(sources, this.ref, this.selected);
      } catch {
        result = null;
      }
      if (request !== this.request) return;
      this.pending = false;
      this.result = linked() ? result : null;
      cx.notify();
    });
  }
  start(block, cx) {
    this.edit = block ?? {};
    this.notice = null;
    this.draft.set_value(block?.text ?? "");
    cx.notify();
  }
  prepare(cx) {
    const edit = this.edit,
      result = this.result;
    if (away() || !linked() || this.pending || !edit || !result) return;
    const value = this.draft.value();
    const input = edit.edit
      ? { tool: "data_set", key: edit.edit, previous: edit.text, value }
      : { tool: "continue", chat: Number(result.item.id.slice(2)), text: value };
    this.pending = true;
    this.request++;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await sources({ op: "stage", anchor: this.ref.anchor, input });
        this.edit = null;
        this.notice = "Not sent yet. Open Connections to review and send.";
      } catch {
        this.notice = "Could not prepare this request. Check access and refresh.";
      }
      this.pending = false;
      cx.notify();
    });
  }
  render(cx) {
    const out = v_flex().w_full().min_w_0().gap(space.md);
    const line = h_flex().w_full().items_center().gap(space.sm).flex_wrap();
    const ref = this.ref,
      result = this.result;
    const unavailable = () => muted("Source unavailable. Check the connection or ask for access again.", cx);
    if (!ref || !linked()) return out.child(unavailable());
    if (this.selected != null)
      line.child(
        button(
          {
            id: "source-up",
            glyph: "arrow-left",
            label: "All items",
            onClick: (_, cx) => {
              this.edit = this.notice = this.selected = null;
              this.refresh(cx);
            },
          },
          cx,
        ),
      );
    if (ref.kind !== "shared")
      line.child(
        button(
          {
            id: "source-refresh",
            glyph: "refresh-cw",
            label: this.pending ? "Refreshing…" : "Refresh",
            disabled: this.pending || !!this.edit,
            onClick: (_, cx) => this.refresh(cx),
          },
          cx,
        ),
      );
    if (!away() && this.selected != null && result?.item)
      line.child(
        button(
          {
            id: "pin-item",
            glyph: "pin",
            label: "Place item…",
            onClick: () => emit("source-place", { anchor: ref.anchor, item: result.item.id, title: result.item.title }),
          },
          cx,
        ),
      );
    if (result?.item && !away()) {
      const part = result.item.kind === "chat" ? "chats" : "data";
      const permission = result.rules?.[part] ?? "deny";
      if (result.item.kind !== "agent")
        line.child(muted({ allow: "Allowed by owner", review: "Owner reviews changes", deny: "Read only" }[permission], cx));
    }
    out.child(line);
    if (ref.kind === "shared") {
      if (!this.shared) return out.child(this.pending ? muted("Opening…", cx) : unavailable());
      const { page, room, layout } = this.shared;
      if (!page.program || page.document.sections.length) out.child(renderPage(page.document, room, layout, cx));
      // For a portable program show its current records, never run it just to display a pin.
      if (page.program) {
        const entries = Object.entries(page.data?.values ?? {});
        if (!entries.length) out.child(muted("No shared records yet.", cx));
        for (const [title, value] of entries) out.child(this.block(title, JSON.stringify(value, null, 2), cx));
      }
      return out;
    }
    if (!result) return out.child(this.pending ? muted("Opening…", cx) : unavailable());
    if (result.items) {
      const q = this.filter.value().trim().toLowerCase();
      const rows = result.items.filter((i) => !q || `${i.kind} ${i.title}`.toLowerCase().includes(q));
      out.child(
        h_flex()
          .w_full()
          .flex_wrap()
          .gap(space.sm)
          .items_center()
          .child(searchField("filter-source", this.filter, cx))
          .child(muted(`${rows.length} of ${result.items.length}`, cx)),
      );
      if (!rows.length) out.child(muted(q ? "Nothing matches." : "No items available yet.", cx));
      const list = v_flex().w_full();
      for (const [index, entry] of rows.slice(0, this.limit).entries())
        list.child(
          item(
            {
              id: `source-entry-${index}`,
              title: entry.title,
              meta: entry.kind,
              leading: icon(glyph(entry.kind)).text_color(tone(cx).muted),
              trailing: icon("chevron-right", 14).text_color(tone(cx).muted),
              onClick: (_, cx) => {
                this.notice = null;
                this.selected = entry.id;
                this.refresh(cx);
              },
            },
            cx,
          ),
        );
      out.child(list);
      if (rows.length > this.limit)
        out.child(
          button(
            {
              id: "more-items",
              label: "Show more",
              onClick: (_, cx) => {
                this.limit += BATCH;
                cx.notify();
              },
            },
            cx,
          ),
        );
    } else {
      out.child(div().text_size(type.body).font_semibold().text_color(tone(cx).fg).child(result.item.title));
      if (!result.blocks.length) out.child(muted("No content yet.", cx));
      for (const [i, block] of result.blocks.entries()) {
        out.child(rule(cx)).child(this.block(block.title, block.text, cx));
        if (!away() && !this.edit && block.edit && result.rules?.data !== "deny")
          out.child(
            h_flex().child(button({ id: `record-${i}`, label: "Edit original…", onClick: (_, cx) => this.start(block, cx) }, cx)),
          );
      }
      if (!away() && !this.edit && result.item.kind === "chat" && result.rules?.chats !== "deny")
        out.child(
          h_flex().child(
            button({ id: "continue-original", label: "Continue conversation…", onClick: (_, cx) => this.start(null, cx) }, cx),
          ),
        );
      if (!away() && this.edit) {
        const value = this.draft.value();
        out
          .child(muted(this.edit.edit ?? "Message to this conversation", cx))
          .child(
            h_flex()
              .w_full()
              .h(36)
              .px(space.sm)
              .items_center()
              .rounded(radius.control)
              .border(1)
              .border_color(tone(cx).lineStrong)
              .bg(tone(cx).sunken)
              .child(Input.new(this.draft).flex_1().h(32).text_size(type.body).text_color(tone(cx).fg)),
          )
          .child(
            h_flex()
              .flex_wrap()
              .gap(space.sm)
              .child(
                button(
                  {
                    id: "cancel-edit",
                    label: "Cancel",
                    disabled: this.pending,
                    onClick: (_, cx) => {
                      this.edit = this.notice = null;
                      cx.notify();
                    },
                  },
                  cx,
                ),
              )
              .child(
                button(
                  {
                    id: "prepare",
                    label: "Prepare request",
                    kind: "main",
                    disabled: this.pending || value === this.edit.text || !value.trim() || value.length > 3000,
                    onClick: (_, cx) => this.prepare(cx),
                  },
                  cx,
                ),
              ),
          );
      }
      if (this.notice) out.child(muted(this.notice, cx));
    }
    if (result.more)
      out.child(
        muted(result.items ? "Only part of this catalogue is available here." : "Only part of this item is available here.", cx),
      );
    return out;
  }
  block(title, text, cx) {
    return v_flex()
      .w_full()
      .gap(space.xs)
      .child(muted(title, cx))
      .child(div().w_full().text_size(type.prose).line_height(1.6).text_color(tone(cx).fg).child(text));
  }
}

// Keep the original in the same sheet (including a fill space) and give the inset its own scroll.
// A closed row makes no source request. Only the expanded reader is mounted.
export function withSources(win, id, original, cx) {
  const pins = win.sourcePins.filter((p) => p.within === id);
  if (!pins.length) return original;
  const colors = tone(cx);
  const view = win.inset?.view;
  const tabs = h_flex().w_full().flex_wrap().gap(space.xs);
  for (const pin of pins) {
    const open = win.inset?.pin.id === pin.id;
    tabs.child(
      h_flex()
        .id(`inset-${pin.id}`)
        .items_center()
        .gap(space.sm)
        .px(space.sm)
        .h(36)
        .max_w_full()
        .rounded(radius.control)
        .text_size(type.ui)
        .text_color(open ? colors.fg : colors.muted)
        .when(open, (el) => el.bg(colors.raised))
        .cursor_pointer()
        .hover((s) => s.bg(colors.hover))
        .active(pressed)
        .on_click((_, cx) => win.toggleInset(pin, cx))
        .child(icon(sourceIcon(pin.kind), 16))
        .child(div().min_w_0().truncate().child(pin.name))
        .child(icon(open ? "chevron-down" : "chevron-right", 14)),
    );
  }
  const height = Math.max(100, Math.round((window.viewport_size().height - (phone()?.keyboard ?? 0) - (win.room ?? 0)) * 0.4));
  const tray = v_flex()
    .w_full()
    .max_w(760)
    .mx_auto()
    .px(margin())
    .py(space.xs)
    .gap(space.sm)
    .child(
      div()
        .id(`inset-tabs-${id}`)
        .w_full()
        .max_h(view ? 72 : 108)
        .overflow_y_scrollbar()
        .child(tabs),
    );
  if (view) tray.child(div().id(`inset-body-${win.inset.pin.id}`).w_full().h(height).overflow_y_scrollbar().child(view));
  return v_flex()
    .size_full()
    .child(div().w_full().flex_1().min_h_0().relative().child(original))
    .child(rule(cx))
    .child(
      div()
        .w_full()
        .flex_none()
        .pb(win.room ?? 0)
        .child(tray),
    );
}
