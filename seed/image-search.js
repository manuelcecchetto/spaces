// The same search field as lists; OCR stays in this dialog, never in kept state or space data.
import { div, image } from "gpui-kit";
import { InputState, h_flex, v_flex } from "gpui-base";
import { imageText } from "./lib/brain.js";
import { emit } from "./lib/bus.js";
import { searchField } from "./parts.js";
import { depth, radius, space, tone, type } from "./theme.js";
import { dialogButton } from "./ui.js";

export function imageFinder() {
  const field = InputState.new({ placeholder: "Words in an image" });
  let revision = 0, hits = [], status = "", preview;
  const redraw = () => window.refresh();
  const search = async (opening, navigate = false) => {
    const current = ++revision;
    const query = field.value().trim();
    status = "";
    if (!opening) {
      preview = undefined;
      hits = [];
      redraw();
    }
    if (!query) return;
    try {
      const { results, indexing } = await imageText.search(query);
      if (current !== revision) return;
      hits = results;
      if (opening) {
        preview = hits.find(h => h.chat === opening.chat && h.space === opening.space && h.id === opening.id && h.src === opening.src);
        if (navigate && preview) {
          window.close_dialog();
          emit(preview.chat ? "select" : "open", preview.chat ?? preview.space);
          return;
        }
      }
      status = indexing ? "Indexing images…" : !hits.length ? "No matching images" : "";
    } catch {
      if (current !== revision) return;
      preview = undefined;
      hits = [];
      status = "Image search is unavailable on this Mac.";
    }
    redraw();
  };
  field.on("change", (_, cx) => {
    const current = ++revision;
    hits = [];
    status = "";
    redraw();
    cx.timer.after(120, () => { if (current === revision) void search(); });
  });
  return (cx) => {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const colors = look.colors;
    const dark = cx.theme().is_dark;
    field.set_value("");
    void search();
    window.open_dialog(() => {
      const room = window.viewport_size();
      const width = Math.min(preview ? 780 : 480, room.width - 80);
      const box = v_flex().w(width).gap(space.md).text_color(colors.fg);
      const header = (label) => div().truncate().text_size(type.body).font_semibold().child(label);
      const caption = (label) => div().truncate().text_color(colors.muted).text_size(type.small).child(label);
      if (preview) {
        const { src, name, boxes } = preview;
        const scale = Math.min(width / preview.width, (room.height - 210) / preview.height);
        const w = preview.width * scale, h = preview.height * scale;
        return box.child(header(preview.note ? name + " · " + preview.note : name))
          .child(h_flex().w_full().justify_center().child(div().relative().w(w).h(h)
            .child(image(src).size_full().object_fit("contain"))
            .children(boxes.map(b => div().absolute().left(b.x*w).top(b.y*h).w(b.w*w).h(b.h*h)
              .bg(colors.selection).border(1).border_color(colors.accent)))))
          .child(h_flex().items_center().gap(space.sm)
            .child(div().min_w_0().flex_1().child(caption(boxes.map(b => b.text).join(" "))))
            .child(dialogButton(look, { id:"image-back", label:"Results", onClick:() => void search() }))
            .child(dialogButton(look, { id:"image-done", label:preview.chat ? "View chat" : "View space", kind:"main", onClick:() => void search(preview, true) })));
      }
      box.child(header("Search images"))
        .child(searchField("image-query", field, { theme: () => ({ is_dark: dark }) }, { width }));
      if (hits.length) box.child(v_flex().id("image-results").w_full().h(Math.min(hits.length*64,room.height*0.52))
        .overflow_y_scroll().children(hits.map((hit,i) => h_flex().id("image-hit-"+i).w_full().h(64).flex_none()
          .items_center().gap(space.md).px(space.sm).rounded(radius.control).cursor_pointer().hover(s=>s.bg(colors.hover))
          .on_click(()=>void search(hit))
          .child(image(hit.src).w(72).h(48).flex_none().object_fit("contain"))
          .child(v_flex().flex_1().min_w_0().gap(space.xs)
            .child(div().truncate().text_size(type.body).child(hit.boxes.map(b=>b.text).join(" ")))
            .child(caption((hit.chat ? "Chat · " : "Clip · ")+hit.name))))));
      if (status || !field.value().trim()) box.child(caption(status || "Search attachments, screenshots and clips on this Mac."));
      return box;
    });
    cx.timer.after(60, () => window.focus_next());
  };
}
