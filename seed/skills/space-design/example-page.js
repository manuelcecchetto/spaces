// The page a row of `example.js` opens: one payment, with everything its row leaves out. In a real space it is the
// file `spaces/spending/pages/payment.js`, the row is `{ ..., opens: { page: "payment", id: payment.id, title } }`,
// and the page finds its payment in `spending/payments` by the `id` it is given.
//
// What to take from it:
// - A page is laid out like a space: the record's own name as the title, its figures in a strip, a few cards. It is
//   not a form of the record's fields.
// - What the row could not say is here: the note, and every other payment to the same payee, in a table of its own.
// - What is done to this one thing is one press, at the right of the title.
// - No back button and no trail: the window draws both at the top.
// - It renders with no `id` and before its data arrives, as `publish` checks it: an empty card, not an error.

import { View } from "gpui-kit";
import { agent } from "../../lib/brain.js";
import { number, plural } from "../../lib/format.js";
import { action, card, empty, heading, kpis, table } from "../../parts.js";
import { column, columns, muted, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */

const SPACE = "spending";
/** The payments of `example.js` this page can show. A real page reads `spending/payments` with `data.follow`. */
const SAMPLE = [
  { id: "p1", at: "2026-11-16", payee: "Corner market", category: "Groceries", account: "Card", amount: 23.4, note: "Bread, eggs and coffee." },
  { id: "p6", at: "2026-11-12", payee: "Corner market", category: "Groceries", account: "Card", amount: 41.75, note: "" },
  { id: "p12", at: "2026-10-29", payee: "Corner market", category: "Groceries", account: "Card", amount: 37.8, note: "" },
];

/** @param {number} value */
const euros = (value) => `€${number(value, 2)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A day as the space writes it: "16 Nov". @param {string} iso */
const shortDay = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

export default class PaymentPage extends View {
  /** @param {{ id?: string } | undefined} props @param {Context} _cx */
  init(props, _cx) {
    // The id of the payment this page shows.
    this.id = props?.id;
  }

  /** @param {Context} cx */
  render(cx) {
    const payment = SAMPLE.find((one) => one.id === this.id);
    if (payment === undefined)
      return page("Payment", null, cx).child(card(cx, "missing").child(empty({ glyph: "receipt", title: "This payment is gone", words: "It was taken off the list." }, cx)));
    const same = SAMPLE.filter((one) => one.payee === payment.payee);
    const spent = same.reduce((sum, one) => sum + one.amount, 0);
    return page(payment.payee, null, cx, {
      wide: true,
      actions: [
        action(
          {
            id: "payment-rule",
            label: "Always file as…",
            glyph: "repeat",
            onClick: () => agent.here(SPACE, `From now on, file every payment to "${payment.payee}" under a category I choose. Ask me which.`, { shown: "Always file as…" }),
          },
          cx,
        ),
      ],
    })
      .child(
        kpis(
          [
            { label: "Amount", value: euros(payment.amount) },
            { label: "Paid on", value: shortDay(payment.at) },
            { label: `All to ${payment.payee}`, value: euros(spent), hint: plural(same.length, "payment") },
          ],
          cx,
          { id: "payment" },
        ),
      )
      .child(
        columns([
          column({ min: 400, grow: 3 }).child(
            card(cx, "same-payee")
              .child(heading(`Every payment to ${payment.payee}`, cx))
              .child(
                table(
                  [
                    { label: "Date", width: 110 },
                    { label: "Account", width: 90 },
                    { label: "Amount", align: "right" },
                  ],
                  same.map((one) => ({ id: `same-${one.id}`, cells: [shortDay(one.at), one.account, euros(one.amount)], quiet: one.id !== payment.id })),
                  cx,
                ),
              ),
          ),
          // What the row of the list never shows.
          column({ min: 280, grow: 2 }).child(
            card(cx, "note")
              .child(heading("Note", cx))
              .child(muted(payment.note || "No note.", cx)),
          ),
        ]),
      );
  }
}
