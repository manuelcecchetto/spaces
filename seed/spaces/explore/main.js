// Explore: independent copies of public spaces. No data keys: the signed catalogue is read on demand,
// and a copy's pin is inside its own folder. A publisher's code is never loaded to draw this view.
import { div, View } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { call } from "brain";
import { away, emit, saying } from "../../lib/bus.js";
import { reviewCopy } from "../../explore.js";
import { enter } from "../../motion.js";
import { empty, photo, searchField } from "../../parts.js";
import { radius, space, tone, type } from "../../theme.js";
import { button, iconButton, margin, page, sheetWidth } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
export const name = "Explore";
export const icon = "compass";

export default class Explore extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {any[]} */ this.cards = [];
    /** @type {number | null} */ this.before = null;
    this.error = "";
    this.origin = "";
    this.skipped = 0;
    this.loading = false;
    this.query = InputState.new({ placeholder: "Search spaces" });
    this.query.on("change", (_event, cx) => cx.notify());
    if (!away()) this.load(cx);
  }

  /** @param {Context} cx @param {boolean} more */
  load(cx, more = false) {
    if (this.loading) return;
    this.loading = true;
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        const result = await call("explore.list", { before: more ? this.before : null });
        if (more && result.origin !== this.origin) throw new Error("The relay changed. Refresh Explore.");
        this.cards = more ? this.cards.concat(result.cards) : result.cards;
        this.origin = result.origin;
        this.skipped = (more ? this.skipped : 0) + result.skipped;
        this.before = result.before;
      } catch (e) { this.error = saying(e); }
      this.loading = false;
      cx.notify();
    });
  }

  /** @param {any} card @param {number} index @param {Context} cx */
  tile(card, index, cx) {
    const c = tone(cx);
    const id = `explore-${index}-${card.version}`;
    return v_flex().flex_1().min_w_0().gap(space.md).map(enter(id, cx, { order: index }))
      .child(div().w_full().rounded(radius.box).border(1).border_color(c.lineStrong).overflow_hidden()
        .child(photo(card.src, cx, { ratio: 2, round: radius.box })))
      .child(h_flex().gap(space.md).items_center()
        .child(v_flex().flex_1().min_w_0().gap(space.xs)
          .child(div().text_size(type.body).font_semibold().text_color(c.fg).truncate().child(card.name))
          .child(div().text_size(type.small).text_color(c.muted).truncate().child(`Key ${card.author.slice(0, 10)}… · ${card.version.slice(0, 8)}`)))
        .child(button({ id: `take-${id}`, label: card.copy ? "Open copy" : "Get a copy", glyph: card.copy ? "arrow-up-right" : "arrow-down-to-line",
          onClick: (_e, cx) => card.copy ? emit("open", card.copy) : reviewCopy(card, this.origin, cx) }, cx)));
  }

  /** @param {Context} cx */
  render(cx) {
    if (away()) return page(name, null, cx).child(empty({ glyph: icon, title: "Open Explore on your computer", words: "Publish and install spaces where your files live." }, cx));
    const term = this.query.value().trim().toLowerCase();
    const shown = this.cards.filter((card) => `${card.name} ${card.space} ${card.author}`.toLowerCase().includes(term));
    const subtitle = this.loading ? "Loading spaces…" : this.origin ? `${shown.length} of ${this.cards.length} · ${this.origin.replace(/^https?:\/\//, "")}` : null;
    const actions = [h_flex().gap(space.sm).items_center().child(searchField("filter", this.query, cx))
      .child(iconButton("refresh-explore", "refresh-cw", (_e, cx) => { this.load(cx); cx.notify(); }, cx).tooltip("Refresh Explore"))];
    const root = page(name, subtitle, cx, { wide: true, actions });
    if (this.error) root.child(div().text_size(type.ui).text_color(tone(cx).bad).child(this.error));
    if (this.skipped) root.child(div().text_size(type.ui).text_color(tone(cx).warn).child(`Couldn’t verify ${this.skipped}. Those spaces are hidden.`));
    if (!shown.length && !this.loading && !this.error) root.child(empty({ glyph: icon, title: term ? "No matching spaces" : "No spaces published here yet",
      words: term ? "Try a different name." : "Choose Publish to Explore… in a space’s menu to share an empty copy." }, cx));
    const count = sheetWidth() - 2 * margin() >= 680 ? 2 : 1;
    for (let i = 0; i < shown.length; i += count) {
      const row = h_flex().w_full().items_start().gap(space.lg);
      for (let j = 0; j < count; j++) row.child(shown[i + j] ? this.tile(shown[i + j], i + j, cx) : div().flex_1());
      root.child(row);
    }
    if (this.before) root.child(button({ id: "more-spaces", label: "Load more", disabled: this.loading, onClick: (_e, cx) => { this.load(cx, true); cx.notify(); } }, cx));
    return root;
  }
}
