// A space built the way `SKILL.md` describes, to read before building one and to copy from: a person's spending.
//
// It is not listed in the sidebar (it is not under `spaces/`) and it draws sample data held in memory, where a
// real space follows the app's data with `data.follow`, starts empty and holds only what the person put in. Everything
// else is as a real space does it. The publish check renders it like every view, so it always matches the parts it
// uses.
//
// What to take from it: how the parts are called, not its shape. It is a dashboard because spending is many figures
// that matter alike; a space about something else takes the shape of that thing.
// - A list that grows is narrowed (`segmented`, `picker`, `searchField`), sorted by its header, says how much of it
//   is shown, and keeps the choice in this window (`local`).
// - A row of a `table` opens the thing's page (`example-page.js`).
// - Every card and mark of data has an `id`, so it comes in and its figures move.

import { View, div } from "gpui-kit";
import { h_flex, InputState } from "gpui-base";
import { number, shiftDay } from "../../lib/format.js";
import { action, bars, card, delta, empty, heading, kpis, legend, picker, pickerState, searchField, segmented, split, table } from "../../parts.js";
import { tone, type } from "../../theme.js";
import { column, columns, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const name = "Spending";
export const icon = "wallet";

const CATEGORIES = ["Groceries", "Eating out", "Transport", "Home", "Subscriptions", "Fun"];
/** What was paid, newest first. A real space keeps this under `spending/payments` and reads it with `data.follow`. */
const SAMPLE = [
  { id: "p1", at: "2026-11-16", payee: "Corner market", category: "Groceries", account: "Card", amount: 23.4 },
  { id: "p2", at: "2026-11-15", payee: "Pho 88", category: "Eating out", account: "Card", amount: 31.0 },
  { id: "p3", at: "2026-11-15", payee: "City bikes", category: "Transport", account: "Card", amount: 4.5 },
  { id: "p4", at: "2026-11-14", payee: "Streamly", category: "Subscriptions", account: "Bank", amount: 12.99 },
  { id: "p5", at: "2026-11-13", payee: "Hardware store", category: "Home", account: "Card", amount: 58.2 },
  { id: "p6", at: "2026-11-12", payee: "Corner market", category: "Groceries", account: "Card", amount: 41.75 },
  { id: "p7", at: "2026-11-10", payee: "Cinema Lux", category: "Fun", account: "Card", amount: 26.0 },
  { id: "p8", at: "2026-11-08", payee: "Fresh & co", category: "Groceries", account: "Card", amount: 66.1 },
  { id: "p9", at: "2026-11-05", payee: "Rail pass", category: "Transport", account: "Bank", amount: 49.0 },
  { id: "p10", at: "2026-11-03", payee: "Power & gas", category: "Home", account: "Bank", amount: 88.4 },
  { id: "p11", at: "2026-11-01", payee: "Cloud drive", category: "Subscriptions", account: "Bank", amount: 2.99 },
  { id: "p12", at: "2026-10-29", payee: "Corner market", category: "Groceries", account: "Card", amount: 37.8 },
  { id: "p13", at: "2026-10-24", payee: "Noodle bar", category: "Eating out", account: "Card", amount: 18.5 },
  { id: "p14", at: "2026-10-20", payee: "Power & gas", category: "Home", account: "Bank", amount: 91.2 },
  { id: "p15", at: "2026-10-16", payee: "Concert hall", category: "Fun", account: "Card", amount: 64.0 },
  { id: "p16", at: "2026-10-15", payee: "Fresh & co", category: "Groceries", account: "Card", amount: 72.3 },
  { id: "p17", at: "2026-10-13", payee: "Rail pass", category: "Transport", account: "Bank", amount: 49.0 },
  { id: "p18", at: "2026-10-10", payee: "Pho 88", category: "Eating out", account: "Card", amount: 27.5 },
  { id: "p19", at: "2026-10-08", payee: "Corner market", category: "Groceries", account: "Card", amount: 44.6 },
  { id: "p20", at: "2026-10-05", payee: "Furniture outlet", category: "Home", account: "Card", amount: 129.0 },
  { id: "p21", at: "2026-10-03", payee: "Streamly", category: "Subscriptions", account: "Bank", amount: 12.99 },
  { id: "p22", at: "2026-10-01", payee: "Cloud drive", category: "Subscriptions", account: "Bank", amount: 2.99 },
  { id: "p23", at: "2026-09-27", payee: "Fresh & co", category: "Groceries", account: "Card", amount: 58.4 },
  { id: "p24", at: "2026-09-22", payee: "Power & gas", category: "Home", account: "Bank", amount: 86.7 },
];
/** The periods the list can show, each as how many days back from the newest payment. */
const PERIODS = [
  { id: "week", label: "7 days", days: 7 },
  { id: "month", label: "30 days", days: 30 },
  { id: "all", label: "All", days: Infinity },
];
/** The columns of the table, and what each sorts by. */
const COLS = [
  { label: "Date", width: 92, key: "at" },
  { label: "Payee", key: "payee" },
  { label: "Category", width: 150, key: "category" },
  { label: "Account", width: 80, key: "account" },
  { label: "Amount", width: 90, align: /** @type {const} */ ("right"), key: "amount" },
];

/** Euros, as the table writes them. @param {number} value */
const euros = (value) => `€${number(value, 2)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A day as the table writes it: "16 Nov". @param {string} iso */
const shortDay = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

export default class Example extends View {
  /** @param {unknown} _props @param {Context} _cx */
  init(_props, _cx) {
    this.payments = SAMPLE;
    // How the person left the list: a real space keeps it under `spending/view` with `local.set` (this window's own), and reads it back in
    // `init`, so the space opens as it was left.
    this.view = { period: "month", category: "all", sort: { col: 0, desc: true } };
    this.categoryMenu = pickerState();
    // A state made here and kept: one made in `render` forgets what it held.
    this.search = InputState.new({ placeholder: "Search payments" });
    this.search.on("change", (_event, cx) => cx.notify());
  }

  /** The payments within the period chosen, ending at the newest: `before` is the period before it. @param {boolean} [before] */
  inPeriod(before = false) {
    const days = PERIODS.find((one) => one.id === this.view.period)?.days ?? Infinity;
    if (days === Infinity) return before ? [] : this.payments;
    const newest = this.payments[0]?.at ?? "";
    const end = before ? shiftDay(newest, -days) : newest;
    const start = shiftDay(end, -days);
    return this.payments.filter((one) => one.at > start && one.at <= end);
  }

  /** What the filters leave of the period, in the order the table is sorted by. */
  shown() {
    const words = this.search.value().trim().toLowerCase();
    const { col, desc } = this.view.sort;
    const key = COLS[col].key;
    return this.inPeriod()
      .filter((one) => this.view.category === "all" || one.category === this.view.category)
      .filter((one) => words === "" || `${one.payee} ${one.category} ${one.account}`.toLowerCase().includes(words))
      .sort((a, b) => {
        const order = key === "amount" ? a.amount - b.amount : String(a[key]).localeCompare(String(b[key]));
        return desc ? -order : order;
      });
  }

  /** @param {Partial<typeof this.view>} change @param {Context} cx */
  choose(change, cx) {
    this.view = { ...this.view, ...change };
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    const shown = this.shown();
    return page(name, null, cx, {
      wide: true,
      actions: [action({ id: "spending-add", label: "Add a payment", glyph: "plus", kind: "ink", onClick: () => {} }, cx)],
    })
      .child(this.figures(shown, cx))
      .child(
        columns([
          column({ min: 460, grow: 3 }).child(this.list(shown, cx)),
          column({ min: 280, grow: 2 }).child(this.breakdown(shown, cx)).child(this.weeks(cx)),
        ]),
      );
  }

  /** The strip the space opens with: the figures of what is shown, each against the period before. @param {typeof SAMPLE} shown @param {Context} cx */
  figures(shown, cx) {
    const before = this.inPeriod(true).filter((one) => this.view.category === "all" || one.category === this.view.category);
    const total = (/** @type {typeof SAMPLE} */ list) => list.reduce((sum, one) => sum + one.amount, 0);
    const days = PERIODS.find((one) => one.id === this.view.period)?.days ?? 0;
    const top = CATEGORIES.map((name) => ({ name, sum: total(shown.filter((one) => one.category === name)) })).sort((a, b) => b.sum - a.sum)[0];
    return kpis(
      [
        // `before` gives a figure its change badge; `worse` says that more is bad, which for spending it is.
        { label: "Spent", value: euros(total(shown)), now: total(shown), before: before.length > 0 ? total(before) : null, worse: true },
        { label: "Payments", value: shown.length, before: before.length > 0 ? before.length : null, worse: true },
        { label: "Biggest category", value: top !== undefined && top.sum > 0 ? top.name : "None", hint: top !== undefined && top.sum > 0 ? euros(top.sum) : undefined },
        { label: "A day", value: Number.isFinite(days) && days > 0 ? euros(total(shown) / days) : "·" },
      ],
      cx,
      { id: "spending" },
    );
  }

  /** The list worked from: what narrows it, and the table, which sorts by its header. @param {typeof SAMPLE} shown @param {Context} cx */
  list(shown, cx) {
    const colors = tone(cx);
    const narrowed = this.view.category !== "all" || this.search.value().trim() !== "";
    return card(cx, "payments")
      .child(heading("Payments", cx, { trailing: [div().text_size(type.small).text_color(colors.muted).child(`${shown.length} of ${this.inPeriod().length}`)] }))
      .child(
        // The filters, one row: a few periods side by side, a dropdown for one of many, and a search.
        h_flex()
          .w_full()
          .flex_wrap()
          .gap(8)
          .items_center()
          .child(segmented("spending-period", PERIODS, this.view.period, (period, cx) => this.choose({ period }, cx), cx))
          .child(
            picker(
              "spending-category",
              this.categoryMenu,
              [{ id: "all", label: "All categories" }, ...CATEGORIES.map((one) => ({ id: one, label: one }))],
              this.view.category,
              (category, cx) => this.choose({ category }, cx),
              cx,
              { width: 200 },
            ),
          )
          .child(searchField("spending-search", this.search, cx)),
      )
      .child(
        shown.length === 0
          ? empty({
              glyph: "search-x",
              title: "Nothing matches",
              action: narrowed
                ? action({ id: "spending-reset", label: "Show all", onClick: (_event, cx) => (this.search.set_value(""), this.choose({ category: "all" }, cx)) }, cx)
                : undefined,
            }, cx)
          : table(
              COLS,
              shown.map((one) => ({
                id: one.id,
                cells: [
                  shortDay(one.at),
                  one.payee,
                  h_flex()
                    .gap(6)
                    .items_center()
                    .child(div().flex_none().size(7).rounded(2).bg(colors.series[CATEGORIES.indexOf(one.category)] ?? colors.faint))
                    .child(div().truncate().child(one.category)),
                  one.account,
                  euros(one.amount),
                ],
                opens: { page: "payment", id: one.id, title: one.payee },
              })),
              cx,
              {
                id: "spending-table",
                sort: this.view.sort,
                // The same column again turns the order; another sorts by it, the way people look first.
                onSort: (col, cx) =>
                  this.choose({ sort: { col, desc: this.view.sort.col === col ? !this.view.sort.desc : col === 0 || col === 4 } }, cx),
              },
            ),
      );
  }

  /** What the money went on, of what is shown. @param {typeof SAMPLE} shown @param {Context} cx */
  breakdown(shown, cx) {
    const colors = tone(cx);
    const kinds = CATEGORIES.map((name, at) => ({ name, sum: shown.filter((one) => one.category === name).reduce((sum, one) => sum + one.amount, 0), color: colors.series[at] })).filter(
      (kind) => kind.sum > 0,
    );
    if (kinds.length === 0) return card(cx, "categories").child(heading("By category", cx));
    return card(cx, "categories")
      .child(heading("By category", cx))
      .child(split(kinds.map((kind) => ({ value: kind.sum, color: kind.color })), cx, { id: "spending-split", height: 12 }))
      .child(legend(kinds.map((kind) => ({ label: kind.name, color: kind.color, value: euros(kind.sum) })), cx));
  }

  /** Every week, small: the trend, with the newest marked. @param {Context} cx */
  weeks(cx) {
    const week = [212, 184, 240, 168, 205, 251, 190, 132];
    return card(cx, "weeks")
      .child(heading("Every week", cx, { trailing: [delta(week[7], week[6], cx, { worse: true })] }))
      .child(bars(week.map((value, at) => ({ label: `W${at + 39}`, value, marked: at === 7, tip: euros(value) })), cx, { id: "spending-weeks", height: 88, labels: "ends" }));
  }
}
