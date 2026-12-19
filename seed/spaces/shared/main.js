// shared/collection/<room>/<anchor>/<name> (local, this window only): filter, sort, group, order, label, details.
// Shared: spaces other people shared with you as links (Share… in their Spaces), kept here so you can come back to
// them. A link lands here when it is opened in Spaces: "Open in Spaces" on the link's page in a browser (which then
// sends every later link here by itself), or a link pasted in the field below. Each one opens as a page of this space
// (pages/link.js) that draws the link live, as the browser does, with the people in it.
//
// shared/links: [{ id, url, name, space?, mode?, added, opened }]   every link kept; `url` is the whole link, its key
//   after the # included (it is what opens it), `name` what the link's page says it is, `space` and `mode` the space it
//   shows and how you may use it, once it has been opened; `opened` when it was last opened. Newest opened first.
//   Written by this space and by lib/links.js (a spaces://share?u=<link> link opened from outside).

import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { data } from "../../lib/brain.js";
import { away, go } from "../../lib/bus.js";
import { ago } from "../../lib/format.js";
import { addRow, card, empty, item, thumb } from "../../parts.js";
import { tone, type } from "../../theme.js";
import { button, iconButton, page } from "../../ui.js";
import { keep, linkOf } from "./links.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, url: string, name: string, space?: string, mode?: string, added: number, opened: number }} Link */

export const name = "Shared";
export const icon = "inbox";

const KEY = "shared/links";
const MODES = /** @type {Record<string, string>} */ ({ watch: "Watch", collect: "Form", review: "Review", coedit: "Co-edit" });

export default class Shared extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Link[]} */
    this.links = [];
    /** Why the last pasted link was not taken, if it was not. @type {string | null} */
    this.refused = null;
    this.field = InputState.new({ placeholder: "Paste a link someone shared with you" });
    this.field.on("submit", (_event, cx) => this.paste(cx));
    data.follow(cx, KEY, (value) => {
      this.links = Array.isArray(value) ? value.filter((one) => one && typeof one.url === "string" && typeof one.id === "string") : [];
    });
  }

  /** A link pasted in the field: kept, and opened. @param {Context} cx */
  paste(cx) {
    const url = linkOf(this.field.value());
    if (url === null) {
      this.refused = "That is not a shared link: it looks like https://share.usespaces.app/s/…#…";
      return cx.notify();
    }
    this.refused = null;
    this.field.set_value("");
    void keep(url).then((link) => go({ space: "shared", page: "link", id: link.id, title: link.name }));
    cx.notify();
  }

  /** @param {Link} link @param {Context} cx */
  forget(link, cx) {
    this.links = this.links.filter((one) => one.id !== link.id);
    data.edit(KEY, { id: link.id, remove: true });
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const shown = [...this.links].sort((a, b) => (b.opened ?? 0) - (a.opened ?? 0));
    const list = card(cx, "shared-links");
    if (shown.length === 0)
      list.child(
        empty(
          {
            glyph: "inbox",
            title: "No shared links yet",
            words: "When someone sends you a link from Spaces, press Open in Spaces on its page, or paste it below.",
          },
          cx,
        ),
      );
    list.children(
      shown.map((link) =>
        item(
          {
            id: `shared-${link.id}`,
            leading: thumb({ glyph: "link" }, cx),
            title: link.name,
            meta: [MODES[link.mode ?? ""], new URL(link.url).host, `opened ${ago(link.opened)} ago`.replace("opened now ago", "opened just now")].filter(Boolean).join(" · "),
            opens: { space: "shared", page: "link", id: link.id, title: link.name },
            actions: [iconButton(`shared-forget-${link.id}`, "x", (_event, cx) => this.forget(link, cx), cx).tooltip("Forget this link")],
          },
          cx,
        ),
      ),
    );
    list.child(addRow(this.field, cx));
    if (this.refused !== null) list.child(div().px(8).text_size(type.small).text_color(colors.bad).child(this.refused));
    return page(name, null, cx)
      .when(!away(), (el) => el.child(button({
        id: "my-lists", label: "Private lists", onClick: () => go({ space: "shared", page: "lists", title: "Private lists" }),
      }, cx)))
      .when(!away(), (el) => el.child(button({
        id: "external-access", label: "Agent access", onClick: () => go({ space: "shared", page: "access", title: "Agent access" }),
      }, cx)))
      .child(list).child(button({id:'connections',label:'Manage connections',onClick:()=>go({space:'shared',page:'connections',title:'Connections'})},cx));
  }
}
