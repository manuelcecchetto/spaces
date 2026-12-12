// The two boundaries of Explore: before making source public and before running someone else's code.
// A review is bound to the exact bytes in the brain. Closing it does nothing, even while the preview loads.
import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { call } from "brain";
import { emit, saying } from "./lib/bus.js";
import { depth, mono, radius, space, tone, type } from "./theme.js";
import { dialogActions, dialogButton } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @param {{ id: string, name: string }} entry @param {Context} cx */
export const reviewRelease = (entry, cx) => review(entry.name, null, call("explore.preview", { space: entry.id }), cx);
/** @param {any} card @param {string} origin @param {Context} cx */
export const reviewCopy = (card, origin, cx) => review(card.name, card, call("explore.inspect", { listing: card, origin }), cx);

/** @param {string} name @param {any} listing @param {Promise<any>} loading @param {Context} cx */
function review(name, listing, loading, cx) {
  const look = { colors: tone(cx), shadows: depth(cx) };
  const c = look.colors;
  const publish = !listing;
  const width = Math.min(460, window.viewport_size().width - 72);
  let busy = false, reading = false, error = "", done = "";
  /** @type {any} */ let draft = null;
  const redraw = () => window.refresh();
  const finish = async () => {
    if (!draft || busy) return;
    busy = true;
    error = "";
    redraw();
    try {
      const result = await (publish ? call("explore.publish", { ticket: draft.ticket, confirmed: true }) : call("explore.install", { ticket: draft.ticket, trusted: true }));
      done = result.space;
    } catch (e) { error = saying(e); }
    busy = false;
    redraw();
  };
  void loading.then((value) => { draft = value; }, (e) => { error = saying(e); }).then(redraw);
  const words = (/** @type {string} */ text, ink = c.muted) => div().whitespace_normal().text_size(type.ui).line_height(1.5).text_color(ink).child(text);
  const close = () => void window.close_dialog();
  window.open_dialog(() => {
    const title = done ? (publish ? "Published to Explore" : "Copy installed") : (publish ? "Publish to Explore?" : "Trust this publisher?");
    const box = v_flex().w(width).gap(space.md).text_color(c.fg)
      .child(div().text_size(type.body).font_semibold().child(title));
    if (draft) {
      const card = listing ?? draft;
      const count = draft.files.length;
      const toggle = dialogButton(look, { id: "inspect-files", glyph: reading ? "image" : "file-code", label: reading ? "Picture" : `Read ${count} ${count === 1 ? "file" : "files"}`,
        onClick: () => { reading = !reading; redraw(); } });
      box.child(h_flex().items_center().gap(space.sm)
        .child(v_flex().min_w_0().flex_1().gap(2)
          .child(div().truncate().font_medium().text_size(type.body).child(card.name ?? name))
          .child(div().truncate().text_size(type.small).text_color(c.muted).child(`${card.space} · ${card.version.slice(0, 12)}`)))
        .child(toggle));
      const body = v_flex().id("release-body").w_full().h(Math.min(width / 2, window.viewport_size().height * 0.32)).overflow_y_scroll()
        .rounded(radius.control).border(1).border_color(c.line).bg(c.sunken);
      if (reading) {
        for (const [file, text] of draft.files) {
          body.child(div().flex_none().px(space.md).py(space.sm).text_size(type.ui).font_semibold().bg(c.raised).child(file))
            .child(div().flex_none().p(space.md).font_family(mono).text_size(type.small).line_height(1.5).whitespace_normal().child(text));
        }
      } else body.child(image(card.src).w_full().h(width / 2).rounded(radius.control));
      box.child(body);
      if (publish) {
        box.child(words(`Public on ${draft.origin} · signed by ${card.author.slice(0, 12)}…`, c.fg));
        box.child(words(`Only the scripts and this empty picture go out. No saved data, notes or uploads.${draft.removed ? ` Removed ${draft.removed} local ${draft.removed === 1 ? "path" : "paths"}.` : ""}`));
        if (!done) box.child(words("Check the files for private details. Anyone can keep, change and redistribute this version. You can’t take it back.", c.fg));
      } else {
        box.child(v_flex().gap(3).child(words("Signing key · compare it with the author’s"))
          .child(div().text_size(type.small).font_family(mono).whitespace_normal().child(card.author)));
        box.child(words("A new space with its own data. No automatic updates."));
        if (!done) box.child(words("These scripts can read and change your other spaces and run your agent. The signature checks the files, not their safety. Only install code you trust.", c.fg));
      }
    } else if (!error) box.child(words(publish ? "Preparing an empty preview…" : "Checking the signature and files…"));
    if (error) box.child(div().id("release-error").max_h(94).overflow_y_scroll().child(words(error, c.bad)));
    const buttons = [dialogButton(look, { id: "release-close", label: done || error ? "Close" : "Cancel", disabled: busy, onClick: close })];
    if (done) buttons.push(dialogButton(look, { id: "release-open", kind: "main", label: publish ? "Open Explore" : "Open copy", onClick: () => { close(); emit("open", publish ? "explore" : done); } }));
    else if (!error) buttons.push(dialogButton(look, { id: "release-action", kind: "main", disabled: busy || !draft, glyph: publish ? "globe" : "folder-down",
      label: publish ? (busy ? "Publishing…" : "Publish to Explore") : (busy ? "Checking…" : "Trust and install"), onClick: () => void finish() }));
    return box.child(dialogActions(buttons));
  });
}
