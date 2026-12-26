// What a space is built from, beyond the page and its columns in `ui.js`.
//
// A space is a few cards. A card holds one thing: a figure with what explains it, a list, a chart. Everything in
// a card is drawn with the card's ink at a few strengths (`fg`, `muted`, `faint`) on a faint `wash`; colour is
// kept for data. These parts are that language, so a space is good without each one being designed from nothing:
//
//   card, heading            the box, and the line it opens with
//   stat, tiles              a figure that matters; a few small ones side by side
//   split, legend, chip      one bar divided among kinds; what the colours mean
//   kpis, delta              the strip of figures a space opens with; how a figure moved, as a badge
//   table, searchField       a dense table whose header sorts; the field that narrows it as the person types
//   meter, ring, bars        how far along; a few values over time
//   steps                    the numbered steps of a piece of work: done, under way, to come
//   item, thumb, figure      a row of a list: its picture, a title, one line under it, a value; with `opens`, a
//                            link to a page or another space, as a card's `heading` can be
//   check, addRow            a tick, and the last row of a list where the next one is typed
//   action, segmented        a button that is a pill; a choice among a few
//   stepper, dateField       a number nudged, a date picked: never typed
//   toggle, picker           on or off; a choice from a list too long to lay out
//   dropzone, empty          where a file goes; what a card shows while it holds nothing
//   loading                  the place of something whose data has not come yet
//
// Data that is not there yet is `null`, and a part given null draws its own place, breathing, at the size it will
// have: `table(cols, null, cx)`, `bars(null, cx)`, a `kpis` cell, a `stat` or a tile whose `value` is null. So a
// space whose values come one after the other (an updater's first run, a slow connection, a long query) shows each
// card as its data arrives, with the rest already usable. `[]` and 0 are answers: they draw the empty state.
//
// They are plain functions that return elements and take every colour from the theme. A space still draws
// whatever else it needs directly. `skills/space-design/SKILL.md` says how to put them together.
//
// They move (see `motion.js`). What has an `id` remembers where it was: a card and a row come in, a bar grows
// to its value and follows it when the data changes, a figure counts up, a tick lands. So give each card and
// each mark of data an `id`; without one it is drawn where it belongs and stays still.

import { div, image, PathBuilder } from "gpui-kit";
import { h_flex, v_flex, Button, Input, Popover } from "gpui-base";
import { go } from "./lib/bus.js";
import { day, dayName, number, shiftDay } from "./lib/format.js";
import { arrived, calm, count, enter, motion, tween } from "./motion.js";
import { depth, dim, mono, radius, sans, shape, space, tone, type } from "./theme.js";
import { icon, iconButton, margin, menu, menuItem, menuLabel, narrow, pressed, sheetWidth } from "./ui.js";
import { phone } from "host";

/** A card's room inside: less on a narrow sheet (`narrow` in ui.js), a phone's or a narrow window's. */
const pad = () => (narrow() ? Math.min(space.md, shape.pad) : shape.pad);

/** A label as the look writes it: as given, or in small capitals. @param {string} words */
const labelled = (words) => (shape.label === "caps" ? words.toUpperCase() : words);
/** The family figures are set in: the look's own, or the fixed-width face so they line up. */
const figures = () => (shape.numbers === "mono" ? mono : undefined);
/** An element set in the figures' family. @template {import("gpui-kit").Element} E @param {E} el @returns {E} */
// Figures of one width always, so a figure that counts up or updates does not change width and push what is beside it.
const numeric = (el) => (figures() ? el.font_family(figures() ?? "") : el).font_features("tnum");

/** Words for a line of one line: a newline someone pasted into a name would double the row. @param {string} words */
const oneLine = (words) => String(words ?? "").replace(/\s*\n\s*/g, " ");

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */

/** One breath of a placeholder, in milliseconds, and how faint it gets. */
const BREATH = { span: 1600, low: 0.45 };
/** When the views that draw placeholders were last asked to draw again, by context. @type {WeakMap<object, number>} */
const breathing = new WeakMap();

/**
 * How strong a placeholder is drawn now: it breathes while it waits, all of them together. Asks for the next frame
 * itself, 20 a second, and stops when nothing draws one any more. Still when the person asked for less motion.
 * @param {Context} cx
 */
const breath = (cx) => {
  if (calm()) return 1;
  const now = Date.now();
  if (now - (breathing.get(cx) ?? 0) > 40) {
    breathing.set(cx, now);
    cx.timer.after(50, (cx) => cx.notify());
  }
  return BREATH.low + (1 - BREATH.low) * (0.5 + 0.5 * Math.cos((2 * Math.PI * (now % BREATH.span)) / BREATH.span));
};

/** A bar of the faint fill where words or a figure will be. @param {Context} cx @param {number | string} width @param {number} height */
const ghost = (cx, width, height) => div().flex_none().w(width).max_w_full().h(height).rounded(Math.min(radius.chip, height / 2)).bg(tone(cx).raised).opacity(breath(cx));

/**
 * The place of something whose data has not come yet, for what a space draws itself (a chart of "gpui-component", a
 * drawing): a faint block of that height, breathing. The parts here draw their own when their data is null.
 *
 *   this.trend === null ? loading(cx, { height: 180 }) : LineChart.new(…)
 *
 * @param {Context} cx @param {{ height?: number, lines?: number }} [options] `lines` draws that many lines of
 *   words instead of a block, the last one shorter.
 */
export const loading = (cx, options) => {
  if (options?.lines === undefined) return div().w_full().h(options?.height ?? 96).rounded(radius.control).bg(tone(cx).raised).opacity(breath(cx));
  const lines = Math.max(1, options.lines);
  return v_flex().w_full().gap(10).py(space.xs).children(Array.from({ length: lines }, (_, at) => ghost(cx, at === lines - 1 && lines > 1 ? "55%" : "100%", 10)));
};
/** @typedef {(event: import("gpui-kit").ClickEvent, cx: Context) => void} OnClick */

/**
 * A box for one thing a space shows: a figure with what explains it, a list, a chart. Add its content with
 * `.child(...)`. It has a fill and no border. One level only: never a card in a card.
 * @param {Context} cx @param {string} [id] Its name in the space ("today", "week"). With it the card comes in
 *   when the space opens, each a little after the one before.
 */
export const card = (cx, id) =>
  v_flex()
    .w_full()
    .gap(space.md)
    .when(shape.card === "fill", (el) => el.p(pad()).rounded(radius.card).bg(tone(cx).panel))
    .when(shape.card === "outline", (el) => el.p(pad()).rounded(radius.card).border(1).border_color(tone(cx).line))
    .when(shape.card === "none", (el) => el.py(space.sm))
    .when(id !== undefined, (el) => el.map(enter(`card-${id}`, cx)));

/** Where a link leads, as `go` in `lib/bus.js` takes it. @typedef {{ space?: string, page?: string, id?: string | number, title?: string }} Place */

/** A name for the element of a link, from where it leads. @param {Place} to */
const linkId = (to) => `link-${to.space ?? ""}-${to.page ?? ""}-${to.id ?? ""}`;

/**
 * The line a card opens with: what it is, a quieter line under that when it needs one, and at the right what can
 * be done about it (an `action`, a `segmented`). With `opens`, the title is a link with a chevron after it, to a
 * page or another space (`go` in `lib/bus.js`): the card stands for what it leads to, as on an overview.
 * @param {string} title @param {Context} cx @param {{ sub?: string, trailing?: Element[], opens?: Place }} [options]
 */
export const heading = (title, cx, options) => {
  const colors = tone(cx);
  const to = options?.opens;
  const name = div()
    .truncate()
    .text_size(shape.label === "caps" ? type.small : type.body)
    .font_weight(shape.heading)
    .text_color(shape.ink === "fg" ? colors.fg : colors.muted)
    .child(labelled(oneLine(title)));
  return h_flex()
    .w_full()
    .min_h(28)
    .when(shape.card === "none", (el) => el.pb(space.sm).border_b(1).border_color(colors.lineStrong))
    .items_center()
    .gap(space.sm)
    .child(
      v_flex()
        .flex_1()
        .min_w_0()
        .gap(2)
        .child(
          to === undefined
            ? name
            : h_flex()
                .id(linkId(to))
                .max_w_full()
                .items_center()
                .gap(2)
                .cursor_pointer()
                .active(pressed)
                .on_click(() => go(to))
                .child(name)
                .child(icon("chevron-right", 15).text_color(colors.faint)),
        )
        .when(Boolean(options?.sub), (el) =>
          el.child(div().truncate().text_size(type.small).text_color(colors.muted).child(options?.sub ?? "")),
        ),
    )
    .children(options?.trailing ?? []);
};

/**
 * A figure that matters, large, with its unit small and quiet beside it: "1,240 of 2,100 kcal". `label` is a
 * quiet line over it when the card's heading does not already say what it counts; `hint` one under it; `color`
 * tints the figure when it is a state (over, done).
 * @param {{ value: string | number | null, unit?: string, label?: string, hint?: string, color?: string, size?: number,
 *   id?: string, decimals?: number }} spec A `value` of null is a figure that has not come yet. `size` is the figure's text size: `type.stat` (30) as it comes,
 *   `type.hero` (44) for the one a space is about. Give a number as `value` and an `id`, and the figure counts up
 *   to it, and on to each new value; it is written with `decimals` (0) and the thousands apart.
 * @param {Context} cx
 */
export const stat = ({ value: given, unit, label, hint, color, size = type.stat, id, decimals = 0 }, cx) => {
  const colors = tone(cx);
  const value =
    typeof given === "number" ? number(id !== undefined ? count(id, given, cx, { decimals }) : given, decimals) : given;
  return v_flex()
    .min_w_0()
    .gap(space.xs)
    .when(Boolean(label), (el) => el.child(div().text_size(type.small).text_color(colors.muted).child(label ?? "")))
    .child(
      h_flex()
        .items_baseline()
        .gap(6)
        .when(given === null, (el) => el.items_center().h((size === type.stat ? shape.figure : size) * 1.2).child(ghost(cx, 72, (size === type.stat ? shape.figure : size) * 0.7)))
        .min_w_0()
        .when(given !== null, (el) => el.child(numeric(div().min_w_0().truncate().text_size(size === type.stat ? shape.figure : size).font_weight(shape.weight).line_height(1.2).text_color(color ?? colors.fg).child(String(value)))))
        .when(Boolean(unit), (el) => el.child(div().flex_none().text_size(type.ui).text_color(colors.muted).child(unit ?? ""))),
    )
    .when(Boolean(hint), (el) => el.child(div().text_size(type.small).text_color(colors.muted).child(hint ?? "")));
};

/**
 * A few small figures side by side, each in a tile of its own: "Active days 150", "Best day 40", "Streak 13d".
 * For what supports the main figure; three or four at most.
 * @param {{ label: string, value: string | number | null, color?: string }[]} items @param {Context} cx
 *   A `value` of null is one that has not come yet.
 */
export const tiles = (items, cx) => {
  const colors = tone(cx);
  return h_flex()
    .w_full()
    .gap(6)
    .children(
      items.map((item) =>
        v_flex()
          .flex_1()
          .min_w_0()
          .gap(2)
          .px(10)
          .py(8)
          .rounded(radius.control)
          .bg(colors.wash)
          .child(
            item.value === null
              ? h_flex().h(type.body * 1.5).items_center().child(ghost(cx, 40, 10))
              : numeric(div().truncate().text_size(type.body).text_color(item.color ?? colors.fg)).child(typeof item.value === "number" ? number(item.value) : String(item.value)),
          )
          .child(div().truncate().text_size(type.small).text_color(colors.muted).child(item.label)),
      ),
    );
};

/**
 * A few words in a pill: a kind, a state, a tag. With `color` it opens with a small square of it, which is how a
 * colour used in a chart is named. Add nothing to it; for something to press use `action`.
 * @param {{ label: string, color?: string, glyph?: string, value?: string }} spec `value` is a quiet figure after
 *   the label: "Protein 70 g".
 * @param {Context} cx
 */
export const chip = ({ label, color, glyph, value }, cx) => {
  const colors = tone(cx);
  return h_flex()
    .flex_none()
    // A tag longer than its card is cut at its end, not drawn past the card.
    .max_w_full()
    .items_center()
    .gap(6)
    .h(24)
    .px(8)
    .rounded(radius.small)
    .bg(colors.wash)
    .text_size(type.small)
    .text_color(colors.fg)
    .when(Boolean(color), (el) => el.child(div().flex_none().size(7).rounded(2).bg(color ?? colors.fg)))
    .when(Boolean(glyph), (el) => el.child(icon(glyph ?? "", 12).text_color(colors.muted)))
    .child(div().min_w_0().truncate().child(oneLine(label)))
    .when(Boolean(value), (el) => el.child(div().flex_none().text_color(colors.muted).child(value ?? "")));
};

/**
 * What the colours of a `split` or of stacked `bars` mean, as a row of chips that wraps.
 * @param {{ label: string, color: string, value?: string }[]} kinds @param {Context} cx
 */
export const legend = (kinds, cx) => h_flex().w_full().flex_wrap().gap(6).children(kinds.map((kind) => chip(kind, cx)));

/**
 * How a figure moved against the one before, as a small tinted badge: "+14%". Green when it went the good way,
 * red when the bad way, quiet when it held. `worse` says that more is bad (errors, failures).
 * @param {number} now @param {number | null | undefined} before @param {Context} cx @param {{ worse?: boolean }} [options]
 */
export const delta = (now, before, cx, options) => {
  const colors = tone(cx);
  if (!before) return before === 0 && now > 0 ? badge("new", colors.muted, colors.wash) : div();
  // Against the size of the figure before, so a negative one that rose (−10 to −5) reads as a rise.
  const change = Math.round(((now - before) / Math.abs(before)) * 100);
  if (change === 0) return badge("0%", colors.muted, colors.wash);
  const good = change > 0 !== Boolean(options?.worse);
  // Past a thousand percent the figure says nothing more and only takes room: "+999%+" (from 3 to 1,284,567).
  const words = Math.abs(change) > 999 ? `${change > 0 ? "+" : "−"}999%+` : `${change > 0 ? "+" : ""}${number(change)}%`;
  return badge(words, good ? colors.ok : colors.bad, good ? colors.okSoft : colors.badSoft);
};

/** @param {string} words @param {string} ink @param {string} fill */
const badge = (words, ink, fill) =>
  div().flex_none().px(6).py(1).rounded(radius.small).bg(fill).text_size(type.small).font_medium().font_features("tnum").text_color(ink).child(words);

/**
 * The figures a space is about, in one strip across the top: each a tile with its value, a `delta` against the
 * period before (of `now` when `value` is words), and what it counts under it. The most important first. Wraps in a narrow window.
 * @param {{ label: string, value: number | string | null, now?: number, before?: number | null, worse?: boolean, color?: string,
 *   hint?: string, tip?: string, onClick?: OnClick }[]} cells   `tip` is shown when the pointer rests on the tile.
 *   A `value` of null is a figure that has not come yet: its place is drawn, and the others are there meanwhile.
 * @param {Context} cx @param {{ id?: string, min?: number }} [options] With an `id` the figures count up.
 */
export const kpis = (cells, cx, options) => {
  const colors = tone(cx);
  return h_flex()
    .w_full()
    .flex_wrap()
    .items_stretch()
    .gap(shape.card === "none" ? space.lg : Math.min(shape.gap, 8))
    .when(options?.id !== undefined, (el) => el.map(enter(`kpis-${options?.id}`, cx)))
    .children(
      cells.map((cell, at) => {
        const shown =
          typeof cell.value === "number"
            ? number(options?.id !== undefined ? count(`${options?.id}-${at}`, cell.value, cx) : cell.value)
            : cell.value;
        return v_flex()
          .id(`${options?.id ?? "kpi"}-cell-${at}`)
          .flex_1()
          // Two to a row on a phone: three at 120 leave a figure of a million no room.
          .min_w(options?.min ?? (narrow() ? 150 : 120))
          .gap(4)
          .when(shape.card === "fill", (el) => el.px(shape.pad).py(shape.pad - 2).rounded(radius.card).bg(colors.panel))
          .when(shape.card === "outline", (el) => el.px(shape.pad).py(shape.pad - 2).rounded(radius.card).border(1).border_color(colors.line))
          .when(shape.card === "none", (el) => el.pl(space.md).py(space.xs).border_l(1).border_color(colors.lineStrong))
          .when(cell.onClick !== undefined, (el) =>
            el.cursor_pointer().hover((style) => style.bg(colors.hover)).active(pressed).on_click(cell.onClick ?? (() => {})),
          )
          .when(Boolean(cell.tip), (el) => el.tooltip(cell.tip ?? ""))
          .child(div().truncate().text_size(shape.label === "caps" ? type.tiny : type.body).text_color(colors.muted).child(labelled(cell.label)))
          .child(
            h_flex()
              .items_center()
              .flex_wrap()
              .gap_x(8)
              .when(cell.value === null, (el) => el.h(shape.figure * 1.2).child(ghost(cx, 64, shape.figure * 0.7)))
              .min_w_0()
              // A figure is cut only when it is wider than its cell alone: the change beside it goes under it first.
              .when(cell.value !== null, (el) => el.child(numeric(div().min_w_0().truncate().text_size(shape.figure).font_weight(shape.weight).line_height(1.2).text_color(cell.color ?? colors.fg).child(String(shown)))))
              .when(cell.value !== null && cell.before !== undefined, (el) => el.child(delta(cell.now ?? (Number(cell.value) || 0), cell.before, cx, { worse: cell.worse }))),
          )
          .when(Boolean(cell.hint), (el) => el.child(div().truncate().text_size(type.tiny).text_color(colors.faint).child(cell.hint ?? "")));
      }),
    );
};

/**
 * A dense table: a quiet header and rows 32 high with a hairline between them. A column has a `width` (or takes
 * what is left), and `align: "right"` for numbers. A table whose columns do not fit across the sheet (a phone's, or a
 * narrow window's) scrolls sideways, its first column keeping room for its words. A cell is words or an element; a row is pressed to open its
 * page (`opens`) or to do something (`onClick`). For a list of things with figures, in place of a row of `item`s.
 * @param {{ label: string, width?: number, align?: "right" }[]} cols
 * @param {{ id: string, cells: (string | number | Element)[], quiet?: boolean, tip?: string, opens?: Place, onClick?: OnClick }[] | null} rows
 *   null while they have not come yet: the header and a few rows' places are drawn (`waiting` of them, 4).
 * @param {Context} cx
 * @param {{ id?: string, sort?: { col: number, desc: boolean }, onSort?: (col: number, cx: Context) => void, waiting?: number, empty?: string }} [options]
 *   `empty` is the line shown when there are no rows ("Nothing here yet.").
 *   With `onSort` a press on a column's label sorts by it (`onSort` is told which; press it again to turn the order),
 *   and `sort` says which column the rows are in the order of, which its label shows with an arrow. The table draws
 *   the rows in the order given: the space sorts them, by what `sort` says.
 */
export const table = (cols, rows, cx, options) => {
  const colors = tone(cx);
  const gap = narrow() ? space.sm : space.md;
  const wide = across(cols, gap);
  // Two tables on one page must not share an id: their sideways scrolls would be one, each stopping where the
  // narrower one ends. Without an `id` the table is named after its columns.
  const key = options?.id ?? `table-${cols.map((col) => col.label).join("-")}`;
  /** @param {{ width?: number, align?: "right" }} col */
  const box = (col) => {
    const el = col.width ? div().w(col.width).flex_none() : div().flex_1().min_w_0();
    return col.align === "right" ? el.flex().justify_end().text_right() : el;
  };
  const body = v_flex()
    .when(wide === undefined, (el) => el.w_full())
    .when(wide !== undefined, (el) => el.w(wide ?? 0).flex_none())
    .child(
      h_flex()
        .w_full()
        .h(34)
        .px(space.sm)
        .gap(gap)
        .items_center()
        .border_b(1)
        .border_color(colors.line)
        .children(
          cols.map((col, at) => {
            const sorted = options?.sort?.col === at;
            const label = box(col).truncate().text_size(shape.label === "caps" ? type.tiny : type.ui).text_color(sorted ? colors.fg : colors.muted);
            if (options?.onSort === undefined) return label.child(labelled(col.label));
            const onSort = options.onSort;
            return label.child(
              h_flex()
                .id(`${key}-sort-${at}`)
                .gap(2)
                .items_center()
                .when(col.align === "right", (el) => el.justify_end())
                .cursor_pointer()
                .hover((style) => style.text_color(colors.fg))
                .active(pressed)
                .on_click((_event, cx) => onSort(at, cx))
                .child(labelled(col.label))
                .when(sorted, (el) => el.child(icon(options?.sort?.desc ? "chevron-down" : "chevron-up", 12))),
            );
          }),
        ),
    )
    .when(rows === null, (el) =>
      el.children(
        Array.from({ length: options?.waiting ?? 4 }, (_, index) =>
          h_flex()
            .w_full()
            .min_h(shape.row)
            .px(space.sm)
            .gap(gap)
            .items_center()
            .when(index > 0, (row) => row.border_t(1).border_color(colors.line))
            // Each place a little shorter or longer than the one above, as words are.
            .children(cols.map((col, at) => box(col).child(ghost(cx, col.width ? Math.min(col.width, 48) : `${[62, 44, 70, 52][(index + at) % 4]}%`, 10)))),
        ),
      ),
    )
    // A table with no rows says so under its header, rather than ending at it as if cut off.
    .when(rows !== null && rows.length === 0, (el) =>
      el.child(div().w_full().px(space.sm).py(space.md).text_size(type.ui).text_color(colors.muted).child(options?.empty ?? "Nothing here yet.")),
    )
    .children(
      (rows ?? []).map((row, index) => {
        const press = row.opens !== undefined ? () => go(row.opens ?? {}) : row.onClick;
        return h_flex()
          .map(enter(`row-${row.id}`, cx, { rise: 4, order: index }))
          .w_full()
          .min_h(shape.row)
          .px(space.sm)
          .gap(gap)
          .items_center()
          .when(index > 0, (el) => el.border_t(1).border_color(colors.line))
          .when(Boolean(row.tip), (el) => el.id(`row-tip-${row.id}`).tooltip(row.tip ?? ""))
          .when(press !== undefined, (el) =>
            el.cursor_pointer().hover((style) => style.bg(colors.hover)).active(pressed).on_click(press ?? (() => {})),
          )
          .children(
            cols.map((col, at) => {
              const cell = row.cells[at];
              const el = box(col).text_size(type.ui).text_color(at === 0 && !row.quiet ? colors.fg : colors.muted);
              if (col.align === "right") numeric(el);
              return typeof cell === "string" || typeof cell === "number"
                ? el.child(div().truncate().child(oneLine(String(cell))))
                : el.child(cell ?? div());
            }),
          );
      }),
    );
  // Wider than the sheet, it scrolls sideways under the finger; a scroller that moves keeps the pan, so a pan from
  // the left edge goes back only once it is back at its start.
  return wide === undefined ? body : div().id(`${key}-across`).w_full().overflow_x_scroll().child(body);
};

/** The narrowest a table's column without a width is drawn, when the table does not fit across the sheet. */
const WORDS = 140;

/**
 * How wide a table is drawn, when that is wider than it has room for: the sheet less a page's margins, a card's room
 * inside and the table's own. Undefined when it fits. On a phone, in a narrow window with the sidebar open and in a
 * look at a phone's width alike: it used to scroll only on a phone, and squeezed its words to nothing elsewhere.
 * @param {{ width?: number }[]} cols @param {number} gap
 */
const across = (cols, gap) => {
  const room = sheetWidth() - 2 * (margin() + pad() + space.sm);
  const need = cols.reduce((sum, col) => sum + (col.width ?? WORDS), 0) + (cols.length - 1) * gap + 2 * space.sm;
  return need > room + 2 * space.sm ? need : undefined;
};
/**
 * One bar divided among kinds, each as long as its share, with what is left of `total` as a faint tail: a day's
 * calories by meal, a budget by category. Name the colours with a `legend` under it.
 * @param {{ value: number, color: string }[]} kinds @param {Context} cx
 * @param {{ total?: number, height?: number, id?: string }} [options] `height` of the bar (36). With an `id` the
 *   kinds grow into the bar, and move when their values change.
 */
export const split = (kinds, cx, options) => {
  const id = options?.id;
  const whole = kinds.reduce((sum, kind) => sum + Math.max(0, kind.value), 0);
  if (id !== undefined) kinds = kinds.map((kind, index) => ({ ...kind, value: tween(`${id}-${index}`, Math.max(0, kind.value), cx) }));
  const used = kinds.reduce((sum, kind) => sum + Math.max(0, kind.value), 0);
  const room = Math.max(0, (options?.total ?? whole) - used);
  const segment = (/** @type {number} */ value, /** @type {string} */ color) =>
    div().h_full().min_w(3).flex_basis(0).flex_grow(value).rounded(radius.small).bg(color);
  return h_flex()
    .w_full()
    .h(options?.height ?? 36)
    .gap(3)
    .children(kinds.filter((kind) => kind.value > 0).map((kind) => segment(kind.value, kind.color)))
    .when(room > 0 || used === 0, (el) => el.child(segment(room || 1, tone(cx).wash)));
};

/**
 * How far along, as a thin bar. Past the end it is full. With an `id` it fills to its value, and follows it.
 * @param {number} value @param {number} max @param {Context} cx @param {{ color?: string, id?: string }} [options]
 */
export const meter = (value, max, cx, options) => {
  const end = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const share = options?.id === undefined ? end : tween(options.id, end, cx);
  return div()
    .w_full()
    .h(8)
    .rounded_full()
    .bg(tone(cx).raised)
    .overflow_hidden()
    .child(
      div()
        .h_full()
        .w(`${Math.round(share * 1000) / 10}%`)
        .rounded_full()
                .bg(options?.color ?? tone(cx).accent),
    );
};

/**
 * The steps of a piece of work, in order: a ticked node for each one done, its number for the one under way and the
 * ones to come, joined by a line that is filled as far as the work got, each with its words under it. Across a wide
 * place; under each other on a narrow sheet, or when there are more than seven. For the steps of a task, a
 * release, a recipe. A diagram of how something behaves is `diagram` (diagram.js), not this.
 * @param {{ id?: string, title: string, done?: boolean }[]} list In order. The first not done is the one under way.
 * @param {Context} cx @param {{ state?: "working" | "waiting" | "done" | "failed" }} [options] What the one under
 *   way is doing: `waiting` marks it amber (it needs the person), `failed` red.
 */
export const steps = (list, cx, options) => {
  const colors = tone(cx);
  const at = list.findIndex((step) => !step.done);
  const ink = options?.state === "waiting" ? colors.warn : options?.state === "failed" ? colors.bad : colors.accent;
  const node = (/** @type {number} */ index) => {
    const done = list[index].done === true;
    const now = index === at;
    return h_flex()
      .size(26)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded_full()
      .bg(done ? colors.okSoft : colors.wash)
      .when(now, (el) => el.border(1).border_color(ink))
      .child(
        done
          ? icon("check", 13).text_color(colors.ok)
          : div().text_size(type.small).font_medium().text_color(now ? ink : colors.faint).child(String(index + 1)),
      );
  };
  const words = (/** @type {number} */ index) =>
    div()
      .text_size(index === at ? type.ui : type.small)
      .line_height(1.4)
      .when(index === at, (el) => el.font_medium())
      .text_color(index === at ? colors.fg : list[index].done ? colors.muted : colors.faint)
      .child(list[index].title);
  if (narrow() || list.length > 7)
    return v_flex()
      .w_full()
      .gap(6)
      .children(list.map((_step, index) => h_flex().w_full().items_start().gap(10).child(node(index)).child(words(index).flex_1().min_w_0().pt(4))));
  const line = (/** @type {boolean} */ shown, /** @type {boolean} */ filled) => div().flex_1().h(2).when(shown, (el) => el.bg(filled ? colors.ok : colors.line));
  return h_flex()
    .w_full()
    .items_start()
    .children(
      list.map((_step, index) =>
        v_flex()
          .flex_1()
          .min_w_0()
          .gap(8)
          .items_center()
          .child(
            h_flex()
              .w_full()
              .items_center()
              .child(line(index > 0, list[index - 1]?.done === true))
              .child(node(index))
              .child(line(index < list.length - 1, list[index].done === true)),
          )
          .child(words(index).w_full().px(6).text_center()),
      ),
    );
};

/**
 * How far along, as a ring with something in its middle: the number, or a `stat`. The one figure a space is
 * about reads best this way.
 * @param {number} value @param {number} max @param {Context} cx
 * @param {{ size?: number, width?: number, color?: string, center?: Element, id?: string }} [options] `size` is
 *   the ring's diameter (148), `width` the thickness of its line (12). With an `id` it closes to its value, and
 *   follows it.
 */
export const ring = (value, max, cx, options) => {
  const colors = tone(cx);
  const size = options?.size ?? 148;
  const width = options?.width ?? 12;
  const middle = size / 2;
  const radius = (size - width) / 2;
  const end = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const share = options?.id === undefined ? end : tween(options.id, end, cx);
  /** A point on the ring, `turn` of the way round from the top. @param {number} turn */
  const at = (turn) => [middle + radius * Math.sin(turn * 2 * Math.PI), middle - radius * Math.cos(turn * 2 * Math.PI)];
  /** The line from the top clockwise to `turn`, in at most two arcs so that each is less than a whole circle. @param {number} turn */
  const arc = (turn) => {
    const path = PathBuilder.stroke(width).move_to(middle, middle - radius);
    const half = at(Math.min(turn, 0.5));
    path.arc_to(radius, radius, 0, false, true, half[0], half[1]);
    if (turn > 0.5) {
      const end = at(Math.min(turn, 0.9999));
      path.arc_to(radius, radius, 0, false, true, end[0], end[1]);
    }
    return path.build();
  };
  return div()
    .relative()
    .flex_none()
    .size(size)
    .child(window.paint_path(arc(1), colors.raised).absolute().top_0().left_0().size(size))
    .when(share > 0.004, (el) =>
      el.child(window.paint_path(arc(share), options?.color ?? colors.accent).absolute().top_0().left_0().size(size)),
    )
    .when(options?.center !== undefined, (el) =>
      el.child(v_flex().absolute().top_0().left_0().size(size).items_center().justify_center().child(options?.center ?? div())),
    );
};

/**
 * A few values over time as bars, such as the days of a week. A row is one `value`, or `parts` stacked from the
 * bottom (name their colours with a `legend`). One row can be `marked` (today, the one chosen): it keeps its
 * strength and the others fall back. A `target` draws a hairline across at that value. For many points, or a
 * line, use the charts of "gpui-component".
 * @param {{ label: string, value?: number, parts?: { value: number, color: string }[], marked?: boolean, tip?: string }[] | null} rows
 *   `tip` is shown when the pointer rests on the bar. null while they have not come yet: the chart's place is drawn.
 * @param {Context} cx
 * @param {{ height?: number, color?: string, target?: number, labels?: "all" | "ends", id?: string }} [options]
 *   `height` of the bars (96); `labels: "ends"` names only the first and the last, for more than about ten. With
 *   an `id` the bars grow from the line, one after the other, and move when their values change.
 */
export const bars = (rows, cx, options) => {
  const colors = tone(cx);
  const height = options?.height ?? 96;
  if (rows === null) {
    // Bars of no data: a quiet rise and fall, so the place reads as a chart and not as a hole.
    const shape7 = [0.35, 0.55, 0.45, 0.7, 0.5, 0.8, 0.6];
    return v_flex()
      .w_full()
      .gap(space.sm)
      .child(h_flex().w_full().h(height).items_end().gap(8).opacity(breath(cx)).children(shape7.map((share) => div().flex_1().h(Math.round(share * height)).rounded(Math.min(shape.bar, 8)).bg(colors.raised))))
      .child(div().h(type.small * 1.5));
  }
  const id = options?.id;
  const up = id === undefined || arrived(id, cx);
  /** A bar, or a part of one: as tall as its value once it is up. */
  const bar = (/** @type {number} */ value, /** @type {string} */ color, /** @type {number} */ round, /** @type {number} */ index, /** @type {number} */ part) => {
    const box = div().w_full().rounded(round).bg(color);
    if (id === undefined) return box.h(tall(value));
    return box
      .id(`${id}-${index}-${part}`)
      .h(up ? tall(value) : 0)
      .transition("height", { duration: motion.grow, easing: "ease-out", delay: Math.min(index * 20, 200) });
  };
  const sum = (/** @type {typeof rows[number]} */ row) => row.parts?.reduce((total, part) => total + part.value, 0) ?? row.value ?? 0;
  const top = Math.max(1, options?.target ?? 0, ...rows.map(sum));
  const marked = rows.some((row) => row.marked);
  const tall = (/** @type {number} */ value) => Math.max(value > 0 ? 3 : 0, Math.round((value / top) * height));
  const ends = options?.labels === "ends";
  return v_flex()
    .w_full()
    .gap(space.sm)
    .child(
      h_flex()
        .relative()
        .w_full()
        .h(height)
        .items_end()
        .gap(rows.length > 12 ? 4 : 8)
        .children(
          rows.map((row, index) =>
            v_flex()
              .when(Boolean(row.tip), (el) => el.id(`${id ?? "bars"}-tip-${index}`).tooltip(row.tip ?? ""))
              .flex_1()
              .h_full()
              .justify_end()
              .gap(2)
              .rounded(Math.min(shape.bar, rows.length > 12 ? 4 : 8))
              .when(shape.track, (el) => el.bg(colors.raised))
              .overflow_hidden()
              .children(
                row.parts
                  ? row.parts.map((part, at) => bar(part.value, part.color, 3, index, at)).reverse()
                  : [
                      // Stacked bars keep their colours, which the legend names; plain ones fall back around the marked one.
                      bar(row.value ?? 0, options?.color ?? colors.accent, Math.min(shape.bar, rows.length > 12 ? 4 : 8), index, 0).when(marked && !row.marked, (el) => el.opacity(0.55)),
                    ],
              ),
          ),
        )
        .when(options?.target !== undefined, (el) =>
          el.child(div().absolute().left_0().right_0().bottom(tall(options?.target ?? 0)).h(1).bg(colors.muted).opacity(0.7)),
        )
        .when(!shape.track, (el) => el.child(div().absolute().left_0().right_0().bottom_0().h(1).bg(colors.lineStrong))),
    )
    .child(
      ends
        ? h_flex()
            .w_full()
            .justify_between()
            .text_size(type.tiny)
            .text_color(colors.faint)
            .child(rows[0]?.label ?? "")
            .child(rows.at(-1)?.label ?? "")
        : h_flex()
            .w_full()
            .gap(rows.length > 12 ? 4 : 8)
            .children(
              rows.map((row) =>
                div().flex_1().min_w_0().truncate().text_center().text_size(type.small).text_color(row.marked ? colors.fg : colors.muted).child(oneLine(row.label)),
              ),
            ),
    );
};

/**
 * What stands at the start of a row of a list: the picture of the thing when it has one (an upload's `tile`),
 * otherwise an icon on a quiet tile.
 * @param {{ src?: string, glyph?: string, color?: string, size?: number }} spec `size` of the tile (36).
 * @param {Context} cx
 */
export const thumb = ({ src, glyph, color, size = 28 }, cx) =>
  src
    ? image(src).flex_none().size(size).rounded(radius.control).object_fit("cover")
    : div()
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .size(size)
        .rounded(radius.control)
        .bg(tone(cx).raised)
        .text_color(color ?? tone(cx).muted)
        .child(icon(glyph ?? "circle", Math.round(size * 0.44)));

/**
 * A photo as wide as the place it is put in, with rounded corners: a place of a trip, a dish, a product. It keeps
 * its shape at any width, which a bare `image(src).w_full()` does not: an image given only a relative width is laid
 * out as tall as its file is. `ratio` is the shape it is shown in, width over height; a file of another shape (an
 * upload as it came) fills it, cropped at its edges, never shown small with bars. Put it in a `column` to size it.
 * @param {string} src "assets/<file>", or an upload's `src`.
 * @param {Context} _cx
 * @param {{ ratio?: number, round?: number }} [options] `ratio` 3 / 2; `round`, the corners (`radius.box`).
 */
export const photo = (src, _cx, { ratio = 3 / 2, round = radius.box } = {}) =>
  // Padding in percent is a share of the width, so the box is as tall as its width says, and the image fills it.
  div()
    .relative()
    .w_full()
    .flex_none()
    .pb(`${Math.round(10000 / ratio) / 100}%`)
    .child(image(src).absolute().top(0).left(0).size_full().rounded(round).object_fit("cover"));

/**
 * A value at the end of a row, with its unit quiet beside it: "420 kcal".
 * @param {string | number} value @param {string} unit @param {Context} cx
 */
export const figure = (value, unit, cx) =>
  h_flex()
    .flex_none()
    .items_baseline()
    .gap(space.xs)
    .child(div().text_size(type.body).font_medium().text_color(tone(cx).fg).child(String(value)))
    .child(div().text_size(type.small).text_color(tone(cx).muted).child(unit));

/**
 * A row of a list: what it is, one quiet line under it, and at the end its value. The line under the title is
 * one line, cut short when it is long: a time, a count, a tag. Anything longer (notes, how a figure was worked
 * out) does not belong in the row: it is on the thing's page, which the row opens. `actions` appear under the
 * pointer, and always on a phone, which has none: hidden there, they would still take a tap. A row comes in when it is added, and the rows of a list one after the other when the space opens.
 * @param {{ id: string, leading?: Element, title: string, meta?: string, trailing?: Element, actions?: Element[],
 *   done?: boolean, onClick?: OnClick, opens?: Place }} spec `done` strikes the title out and lets the row fall
 *   back. `opens` is where pressing the row leads, as `go` in `lib/bus.js` takes it (`{ page, id, title }`, or a
 *   `space`), and the row then ends with a chevron; `onClick` is for a row pressed to do something else.
 * @param {Context} cx
 */
export const item = ({ id, leading, title, meta, trailing, actions, done = false, onClick, opens }, cx) => {
  const colors = tone(cx);
  const press = opens !== undefined ? () => go(opens) : onClick;
  return h_flex()
    .map(enter(`item-${id}`, cx, { rise: 6 }))
    .group(id)
    .w_full()
    .min_h(shape.row)
    .px(space.sm)
    .py(4)
    .gap(10)
    .items_center()
    .rounded(radius.control)
    .hover((style) => style.bg(colors.wash))
    .when(press !== undefined, (el) => el.cursor_pointer().active(pressed).on_click(press ?? (() => {})))
    .when(leading !== undefined, (el) => el.child(leading ?? div()))
    .child(
      v_flex()
        .flex_1()
        .min_w_0()
        .gap(2)
        .child(
          div()
            .id(`item-${id}-title`)
            .truncate()
            .text_size(type.ui)
            .text_color(colors.fg)
            // Done, it falls back rather than vanishing: the ink thins out under the line through it.
            .opacity(done ? 0.42 : 1)
            .transition("opacity", motion.fade)
            .when(done, (el) => el.line_through())
            .child(oneLine(title)),
        )
        .when(Boolean(meta), (el) => el.child(div().truncate().text_size(type.tiny).text_color(colors.muted).child(oneLine(meta ?? "")))),
    )
    .when((actions?.length ?? 0) > 0, (el) =>
      el.child(
        h_flex()
          .flex_none()
          .gap(2)
          .when(phone() === null, (row) => row.opacity(0).group_hover(id, (style) => style.opacity(1)))
          .children(actions ?? []),
      ),
    )
    .when(trailing !== undefined, (el) => el.child(div().flex_none().child(trailing ?? div())))
    .when(opens !== undefined, (el) => el.child(icon("chevron-right", 14).flex_none().text_color(colors.faint)));
};

/**
 * A field that narrows what a list shows as the person types: a search of its names, its notes, whatever it holds.
 * Listen to the state's "change" and draw the list again; the cross at its end empties it. The placeholder says what
 * is searched ("Search transactions"). It stands in the row of a list's filters, beside its `segmented` and `picker`s.
 * @param {string} id @param {import("gpui-base").InputState} state Made in `init`. @param {Context} cx
 * @param {{ width?: number }} [options]
 */
export const searchField = (id, state, cx, options) => {
  const colors = tone(cx);
  return h_flex()
    .id(id)
    .flex_none()
    .w(options?.width ?? 220)
    .h(32)
    .px(10)
    .gap(6)
    .items_center()
    .rounded(radius.control)
    .border(1)
    .border_color(colors.lineStrong)
    .bg(colors.raised)
    .child(icon("search", 14).text_color(colors.faint))
    .child(Input.new(state).flex_1().h(30).text_size(type.ui).text_color(colors.fg))
    .when(state.value() !== "", (el) =>
      // Emptied as an edit, not with `set_value`, which tells no one: the space's "change" handler must hear it.
      el.child(
        iconButton(
          `${id}-clear`,
          "x",
          (_event, cx) => {
            state.set_selected_range({ start: 0, end: state.value().length });
            state.replace("");
            cx.notify();
          },
          cx,
        ).tooltip("Clear"),
      ),
    );
};

/**
 * A tick box, as the `leading` of an `item` that can be done. Ticked, it fills from its middle and lands.
 * @param {string} id @param {boolean} done @param {OnClick} onToggle @param {Context} cx
 */
export const check = (id, done, onToggle, cx) => {
  const colors = tone(cx);
  const side = 18;
  return Button.new(id)
    .relative()
    .flex_none()
    .size(side)
    .rounded(radius.small)
    .cursor_pointer()
    .active(pressed)
    .on_click(onToggle)
    .child(div().absolute().top_0().left_0().size(side).rounded(radius.small).border(1).border_color(colors.lineStrong))
    .child(
      // The fill: nothing in the middle of the box, or all of it.
      div()
        .id(`${id}-fill`)
        .absolute()
        .flex()
        .items_center()
        .justify_center()
        .overflow_hidden()
        .rounded(radius.small)
        .bg(colors.accent)
        .text_color(colors.onAccent)
        .left(done ? 0 : side / 2)
        .top(done ? 0 : side / 2)
        .w(done ? side : 0)
        .h(done ? side : 0)
        .spring("left", motion.land)
        .spring("top", motion.land)
        .spring("width", motion.land)
        .spring("height", motion.land)
        .child(icon("check", 13)),
    );
};

/**
 * The last row of a list, where the next one is typed: it looks like a row that is not there yet, not like a form.
 * Enter adds it, and so does its button (listen to the state's "submit"); pressed while nothing is typed, the button
 * puts the keyboard in the field. The placeholder says what goes there in the person's own words ("Add a task", "two
 * eggs and toast"), never how to use the field.
 * `plain` is for a field that adds nothing by itself (a reason sent by a button elsewhere): a mark, no button.
 * @param {import("gpui-base").InputState} state Made in `init`, with its placeholder.
 * @param {Context} cx @param {{ glyph?: string, plain?: boolean }} [options] The icon the row opens with ("plus").
 */
export const addRow = (state, cx, options) => {
  const colors = tone(cx);
  const mark = icon(options?.glyph ?? "plus", 16);
  // A device whose app is older than this has no `submit` on a field: there the mark must not look like a button.
  const plain = options?.plain || typeof state.submit !== "function";
  const box = (/** @type {any} */ el) => el.flex().flex_none().items_center().justify_center().size(32).text_color(colors.muted).child(mark);
  return h_flex()
    .w_full()
    .h(40)
    .px(space.sm)
    .gap(10)
    .items_center()
    .child(
      plain
        ? box(div())
        : box(Button.new(`add-${/** @type {any} */ (state).__handle}`))
            .rounded(radius.control)
            .bg(colors.raised)
            .cursor_pointer()
            .hover((style) => style.bg(colors.accent).text_color(colors.onAccent))
            .active(pressed)
            .on_click(() => (state.value().trim() === "" ? state.focus() : state.submit())),
    )
    .child(Input.new(state).flex_1().h(32).text_size(type.ui).text_color(colors.fg));
};

/**
 * A button of a card, as a pill. `kind: "ink"` is the one thing the card is for ("From a photo", "Start"): filled
 * with the text colour, at most one in sight. The others are quiet. Its words say what it does.
 * @param {{ id: string, label: string, glyph?: string, kind?: "ink" | "quiet", disabled?: boolean, onClick: OnClick }} spec
 * @param {Context} cx
 */
export const action = ({ id, label, glyph, kind = "quiet", disabled = false, onClick }, cx) => {
  const colors = tone(cx);
  return Button.new(id)
    .disabled(disabled)
    .flex()
    .flex_none()
    .items_center()
    .justify_center()
    .gap(6)
    .h(32)
    .px(12)
    .rounded(radius.control)
    .text_size(type.body)
    .border(1)
    .border_color(kind === "ink" ? colors.accent : colors.lineStrong)
    .bg(kind === "ink" ? colors.accent : colors.raised)
    .text_color(kind === "ink" ? colors.onAccent : colors.fg)
    .when(disabled, (el) => el.opacity(dim.disabled))
    .when(!disabled, (el) => el.cursor_pointer().hover((style) => style.opacity(dim.hover)).active(pressed).on_click(onClick))
    .when(Boolean(glyph), (el) => el.child(icon(glyph ?? "", 14)))
    .child(label);
};

/**
 * A choice among a few that are all in sight: a view (Day, Week), a kind, a filter. The choices are equally
 * wide, and the one chosen is marked by a thumb that slides to it. For more than five, or long names, use a
 * `Select` from "gpui-component" instead.
 * @param {string} id @param {{ id: string, label: string, glyph?: string }[]} options @param {string} chosen
 * @param {(id: string, cx: Context) => void} onChoose @param {Context} cx
 */
export const segmented = (id, options, chosen, onChoose, cx) => {
  const colors = tone(cx);
  // As wide as the longest of them needs, its words measured as the window sets them. On a phone each is as wide as
  // its own words, so more of them fit across the narrow sheet; when they still do not, the row scrolls sideways.
  const words = (/** @type {string} */ label) => Math.ceil(window.measure_text(label, { size: type.ui, family: sans }).width);
  const own = options.map((option) => words(option.label) + (option.glyph ? 20 : 0) + (narrow() ? 16 : 22));
  const widths = narrow() ? own : own.map(() => Math.max(...own));
  const at = options.findIndex((option) => option.id === chosen);
  const left = widths.slice(0, Math.max(0, at)).reduce((sum, width) => sum + width, 0);
  return h_flex()
    .id(id)
    .relative()
    .flex_none()
    .max_w_full()
    .overflow_x_scroll()
    .h(32)
    .p(2)
    .rounded(radius.control)
    .border(1)
    .border_color(colors.lineStrong)
    .when(at >= 0, (el) =>
      el.child(
        div()
          .id(`${id}-thumb`)
          .absolute()
          .top(2)
          .left(2 + left)
          .w(widths[at] ?? 0)
          .h(26)
          .rounded(radius.small)
          .bg(colors.raised)
          .spring("left", motion.land),
      ),
    )
    .children(
      options.map((option, index) =>
        Button.new(`${id}-${option.id}`)
          .flex()
          .flex_none()
          .items_center()
          .justify_center()
          .gap(6)
          .w(widths[index])
          .h_full()
          .rounded(radius.small)
          .text_size(type.ui)
          .cursor_pointer()
          .when(option.id === chosen, (el) => el.text_color(colors.fg))
          .when(option.id !== chosen, (el) => el.text_color(colors.muted).hover((style) => style.text_color(colors.fg)).active(pressed))
          .on_click((_event, cx) => onChoose(option.id, cx))
          .when(Boolean(option.glyph), (el) => el.child(icon(option.glyph ?? "", 14)))
          .child(option.label),
      ),
    );
};

/**
 * A number nudged up and down, never typed: a weight, servings, minutes. The number is large; the two buttons
 * take one `step` each.
 * @param {string} id @param {number} value @param {(next: number, cx: Context) => void} onChange @param {Context} cx
 * @param {{ step?: number, min?: number, max?: number, unit?: string, decimals?: number }} [options]
 */
export const stepper = (id, value, onChange, cx, options) => {
  const colors = tone(cx);
  const step = options?.step ?? 1;
  // As many decimals as the step has: 0.25 gives 2, so a fine step is not rounded away.
  const [digits, power] = String(step).split("e-");
  const decimals = options?.decimals ?? Math.min(10, (digits.split(".")[1]?.length ?? 0) + Number(power ?? 0));
  const to = (/** @type {number} */ next) => Math.min(options?.max ?? Infinity, Math.max(options?.min ?? -Infinity, Number(next.toFixed(decimals))));
  const nudge = (/** @type {string} */ glyph, /** @type {number} */ by) => {
    // At a limit the button is drawn spent and does nothing, rather than pressing and saving the same value.
    const next = to(value + by);
    const spent = next === value;
    return Button.new(`${id}-${glyph}`)
      .disabled(spent)
      .flex()
      .flex_none()
      .items_center()
      .justify_center()
      .size(32)
      .rounded(radius.control)
      .border(1)
      .border_color(colors.lineStrong)
      .bg(colors.raised)
      .text_color(colors.fg)
      .when(spent, (el) => el.opacity(dim.disabled))
      .when(!spent, (el) => el.cursor_pointer().active(pressed).on_click((_event, cx) => onChange(next, cx)))
      .child(icon(glyph, 15));
  };
  return h_flex()
    .flex_none()
    .items_center()
    .gap(space.xs)
    .child(nudge("minus", -step))
    .child(
      h_flex()
        .min_w(72)
        .justify_center()
        .items_baseline()
        .gap(space.xs)
        .child(div().text_size(type.title).text_color(colors.fg).child(value.toFixed(decimals)))
        .when(Boolean(options?.unit), (el) => el.child(div().text_size(type.small).text_color(colors.muted).child(options?.unit ?? ""))),
    )
    .child(nudge("plus", step));
};

/**
 * Where a file goes: press it to choose one (call `files.pick` in `onClick`). A file can also be dropped anywhere
 * on the window, which this says in its second line. Never a field for a path.
 * @param {{ id: string, title: string, hint?: string, glyph?: string, onClick: OnClick }} spec @param {Context} cx
 */
export const dropzone = ({ id, title, hint, glyph, onClick }, cx) => {
  const colors = tone(cx);
  return Button.new(id)
    .flex()
    .flex_col()
    .w_full()
    .items_center()
    .justify_center()
    .gap(space.sm)
    .py(space.lg)
    .rounded(radius.box + 2)
    .border(1)
    .border_dashed()
    .border_color(colors.lineStrong)
    .cursor_pointer()
    .hover((style) => style.bg(colors.wash))
    .active(pressed)
    .on_click(onClick)
    .child(thumb({ glyph: glyph ?? "upload", size: 38 }, cx))
    .child(div().text_size(type.ui).font_medium().text_color(colors.fg).child(title))
    .when(Boolean(hint), (el) => el.child(div().text_size(type.small).text_color(colors.muted).child(hint ?? "")));
};

/**
 * What a space shows while it holds nothing: what belongs here, in a few words, and the one thing to do about it.
 * Never a chart of zeros or an empty table.
 * @param {{ glyph: string, title: string, words?: string, action?: Element }} spec @param {Context} cx
 */
export const empty = ({ glyph, title, words, action }, cx) => {
  const colors = tone(cx);
  return v_flex()
    .w_full()
    .items_center()
    .gap(space.sm)
    .py(space.xl)
    .child(
      div()
        .flex()
        .items_center()
        .justify_center()
        .size(44)
        .mb(space.xs)
        .rounded_full()
        .bg(colors.wash)
        .text_color(colors.muted)
        .child(icon(glyph, 20)),
    )
    .child(div().text_size(type.body).font_medium().text_color(colors.fg).child(title))
    .when(Boolean(words), (el) =>
      el.child(div().max_w(320).text_center().text_size(type.ui).line_height(1.5).text_color(colors.muted).child(words ?? "")),
    )
    .when(action !== undefined, (el) => el.child(div().pt(space.sm).child(action ?? div())));
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

/**
 * What a `dateField` remembers between renders. Make one in `init` for each field and keep it on the view.
 * @param {string | null} [value] The day chosen, as "YYYY-MM-DD".
 * @returns {{ value: string | null, open: boolean, month: string }}
 */
export const dateState = (value = null) => ({ value, open: false, month: (value ?? day()).slice(0, 7) });

/**
 * A date, chosen from a calendar: the field shows the day in words ("Today", "Sat 14 Nov") and opens a month to
 * pick from, with Today and Tomorrow one press away. A date is never typed. Read the choice from `state.value`
 * ("YYYY-MM-DD" or null), or take it in `onChange`.
 * @param {string} id @param {ReturnType<typeof dateState>} state @param {Context} cx
 * @param {{ placeholder?: string, clearable?: boolean, onChange?: (value: string | null, cx: Context) => void }} [options]
 */
export const dateField = (id, state, cx, options) => {
  const colors = tone(cx);
  const [year, month] = state.month.split("-").map(Number);
  /** Moves the month shown. @param {number} by */
  const turn = (by) => (_event, /** @type {Context} */ cx) => {
    const shown = new Date(year, month - 1 + by, 1);
    state.month = day(shown).slice(0, 7);
    cx.notify();
  };
  /** @param {string | null} value */
  const choose = (value) => (_event, /** @type {Context} */ cx) => {
    state.value = value;
    state.open = false;
    if (value !== null) state.month = value.slice(0, 7);
    options?.onChange?.(value, cx);
    cx.notify();
  };

  // The month as weeks that start on Monday; the days before the first are blank.
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const length = new Date(year, month, 0).getDate();
  const cells = [...Array(lead).fill(0), ...Array.from({ length }, (_unused, index) => index + 1)];
  const weeks = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  const today = day();

  const quick = (/** @type {string} */ label, /** @type {string | null} */ value) =>
    Button.new(`${id}-quick-${label}`)
      .flex()
      .items_center()
      .h(26)
      .px(space.sm)
      .rounded(radius.small)
      .text_size(type.small)
      .text_color(colors.muted)
      .cursor_pointer()
      .hover((style) => style.bg(colors.hover).text_color(colors.fg))
      .on_click(choose(value))
      .child(label);

  return Popover.new(id)
    .open(state.open)
    .on_open_change((open, cx) => {
      state.open = open;
      if (open) state.month = (state.value ?? day()).slice(0, 7);
      cx.notify();
    })
    .anchor("top_left")
    .trigger(
      h_flex()
        .id(`${id}-field`)
        .flex_none()
        .items_center()
        .gap(space.sm)
        .h(32)
        .px(space.md)
        .rounded(radius.control)
        .border(1)
        .border_color(colors.lineStrong)
        .bg(state.open ? colors.hover : colors.raised)
        .text_size(type.ui)
        .font_medium()
        .text_color(state.value === null ? colors.muted : colors.fg)
        .cursor_pointer()
        .hover((style) => style.bg(colors.raised))
        .active(pressed)
        .child(icon("calendar", 14).text_color(colors.muted))
        .child(state.value === null ? (options?.placeholder ?? "No date") : dayName(state.value)),
    )
    .content(
      menu(cx, { id, open: state.open })
        .mt(space.xs)
        .p(space.md)
        .gap(space.sm)
        .child(
          h_flex()
            .items_center()
            .child(div().flex_1().pl(6).text_size(type.body).font_semibold().child(`${MONTHS[month - 1]} ${year}`))
            .child(iconButton(`${id}-earlier`, "chevron-left", turn(-1), cx))
            .child(iconButton(`${id}-later`, "chevron-right", turn(1), cx)),
        )
        .child(
          h_flex().children(
            WEEKDAYS.map((name) =>
              div().w(32).text_center().text_size(type.tiny).text_color(colors.faint).child(name),
            ),
          ),
        )
        .children(
          weeks.map((week) =>
            h_flex().children(
              week.map((date, index) => {
                if (date === 0) return div().size(32);
                const iso = `${state.month}-${String(date).padStart(2, "0")}`;
                const chosen = iso === state.value;
                return Button.new(`${id}-${iso}`)
                  .flex()
                  .items_center()
                  .justify_center()
                  .size(32)
                  .rounded_full()
                  .text_size(type.ui)
                  .cursor_pointer()
                  .when(chosen, (el) => el.bg(colors.fg).text_color(colors.panel).font_medium())
                  .when(!chosen, (el) =>
                    el
                      .text_color(iso === today ? colors.accent : index > 4 ? colors.muted : colors.fg)
                      .when(iso === today, (el) => el.font_semibold())
                      .hover((style) => style.bg(colors.hover)),
                  )
                  .active(pressed)
                  .on_click(choose(iso))
                  .child(String(date));
              }),
            ),
          ),
        )
        .child(
          h_flex()
            .pt(space.xs)
            .gap(2)
            .border_t(1)
            .border_color(colors.line)
            .child(quick("Today", today))
            .child(quick("Tomorrow", shiftDay(today, 1)))
            .when(options?.clearable !== false && state.value !== null, (el) => el.child(div().flex_1()).child(quick("Clear", null))),
        ),
    );
};

/**
 * A switch: something on or off, a setting or a thing a space turns on. The knob slides across and the track fills.
 * @param {string} id @param {boolean} on @param {(on: boolean, cx: Context) => void} onChange @param {Context} cx
 */
export const toggle = (id, on, onChange, cx) => {
  const colors = tone(cx);
  return div()
    .id(id)
    .relative()
    .flex_none()
    .w(38)
    .h(22)
    .rounded_full()
    .bg(colors.lineStrong)
    .cursor_pointer()
    .active(pressed)
    .on_click((_event, cx) => onChange(!on, cx))
    .child(
      div()
        .id(`${id}-track`)
        .absolute()
        .top_0()
        .left_0()
        .size_full()
        .rounded_full()
        .bg(colors.accent)
        .opacity(on ? 1 : 0)
        .transition("opacity", motion.fade),
    )
    .child(
      div()
        .id(`${id}-knob`)
        .absolute()
        .top(2)
        .left(on ? 18 : 2)
        .size(18)
        .rounded_full()
        .bg(colors.onAccent)
        .shadow(depth(cx).action)
        .spring("left", motion.land),
    );
};

/** The state of a `picker`: whether its menu is open. Make it in `init`. */
export const pickerState = () => ({ open: false });

/**
 * A choice from a list too long for `segmented`: a pill that says what is chosen and opens a menu of every option,
 * under headings when the options have a `group`. Nothing is typed.
 * @param {string} id @param {ReturnType<typeof pickerState>} state
 * @param {{ id: string, label: string, group?: string }[]} options @param {string | null} chosen
 * @param {(id: string, cx: Context) => void} onChoose @param {Context} cx
 * @param {{ placeholder?: string, width?: number }} [more] `placeholder` while nothing is chosen; `width` of the menu.
 */
export const picker = (id, state, options, chosen, onChoose, cx, more) => {
  const colors = tone(cx);
  const picked = options.find((option) => option.id === chosen);
  const rows = [];
  let group;
  for (const option of options) {
    if (option.group !== undefined && option.group !== group) rows.push(menuLabel((group = option.group), cx));
    rows.push(
      menuItem(
        {
          id: `${id}-${option.id}`,
          label: option.label,
          chosen: option.id === chosen,
          onClick: (_event, cx) => {
            state.open = false;
            onChoose(option.id, cx);
            cx.notify();
          },
        },
        cx,
      ),
    );
  }
  return Popover.new(id)
    .open(state.open)
    .on_open_change((open, cx) => {
      state.open = open;
      cx.notify();
    })
    .anchor("top_right")
    .trigger(
      h_flex()
        .id(`${id}-field`)
        .flex_none()
        .items_center()
        .gap(6)
        .h(32)
        .pl(space.md)
        .pr(10)
        .rounded(radius.control)
        .border(1)
        .border_color(colors.lineStrong)
        .bg(state.open ? colors.hover : colors.raised)
        .text_size(type.ui)
        .font_medium()
        .text_color(picked === undefined ? colors.muted : colors.fg)
        .cursor_pointer()
        .hover((style) => style.bg(colors.raised))
        .active(pressed)
        .child(div().max_w(240).truncate().child(picked?.label ?? more?.placeholder ?? "Choose"))
        .child(icon("chevron-down", 14).text_color(colors.muted)),
    )
    .content(
      menu(cx, { id, open: state.open })
        .mt(space.xs)
        .child(v_flex().id(`${id}-options`).w(more?.width ?? 240).max_h(340).overflow_y_scrollbar().children(rows)),
    );
};
