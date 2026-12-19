// design-reference/web-clips: [{ id, at, kind, material (text or upload src), url, note, tag }]
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { Page } from "../../lib/page.js";
import { fillTitle } from "../../ui.js";
import { space } from "../../theme.js";

export const name = "Design references";
export const icon = "image";
export const fill = true;

export default class References extends View {
  init(_, cx) {
    this.page = cx.new(Page, { space: "design-reference" });
  }
  render(cx) {
    return v_flex().size_full()
      .child(fillTitle(name, null, cx))
      .child(div().flex_1().min_h_0().relative().mx(space.xl).mb(56).child(this.page));
  }
}
