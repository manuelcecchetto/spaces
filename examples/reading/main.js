// Reading: books being read, to read, and read.
//
// Keys it owns:
//   reading/books  [{ id: string, title: string, author: string, status: "reading" | "want" | "read", at: number,
//                     finished?: string }]   `at` when added (ms); `finished` the day it was marked read ("YYYY-MM-DD")
//   reading/view   (local, this window) { shelf: "reading" | "want" | "read" }   the shelf shown
//
// What the person comes for is what they are reading now, so that shelf opens first; a book moves on with one press
// at its end. A book typed as "Title by Author" is split in two.

import { View, div } from "gpui-kit";
import { h_flex, InputState } from "gpui-base";
import { data, local } from "../../lib/brain.js";
import { day, dayName, plural } from "../../lib/format.js";
import { addRow, card, empty, item, segmented, thumb } from "../../parts.js";
import { tone, type } from "../../theme.js";
import { iconButton, page } from "../../ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, title: string, author: string, status: "reading" | "want" | "read", at: number, finished?: string }} Book */

export const name = "Reading";
export const icon = "book-open";

const KEY = "reading/books";
const VIEW = "reading/view";
const SHELVES = [
  { id: "reading", label: "Reading", empty: "Nothing on the go", words: "Add the book you are reading now." },
  { id: "want", label: "To read", empty: "No books waiting", words: "Add a book you want to read next." },
  { id: "read", label: "Read", empty: "None finished yet", words: "Books you finish land here." },
];
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export default class Reading extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Book[]} */
    this.books = [];
    /** @type {"reading" | "want" | "read"} */
    this.shelf = "reading";
    this.field = InputState.new({ placeholder: "Add a book: Middlemarch by George Eliot" });
    this.field.on("submit", (_event, cx) => this.add(cx));
    data.follow(cx, KEY, (value) => {
      this.books = Array.isArray(value) ? value.filter((one) => one && typeof one.title === "string") : [];
    });
    local.follow(cx, VIEW, (value) => {
      if (SHELVES.some((one) => one.id === value?.shelf)) this.shelf = value.shelf;
    });
  }

  /** @param {string} shelf @param {Context} cx */
  choose(shelf, cx) {
    this.shelf = /** @type {Book["status"]} */ (shelf);
    local.set(VIEW, { shelf });
    cx.notify();
  }

  /** Onto the shelf in sight. @param {Context} cx */
  add(cx) {
    const words = this.field.value().trim();
    if (words === "") return;
    const at = words.toLowerCase().lastIndexOf(" by ");
    const book = {
      id: newId(),
      title: at > 0 ? words.slice(0, at).trim() : words,
      author: at > 0 ? words.slice(at + 4).trim() : "",
      status: this.shelf,
      at: Date.now(),
      ...(this.shelf === "read" ? { finished: day() } : {}),
    };
    this.books = [...this.books, book];
    this.field.set_value("");
    data.add(KEY, book);
    cx.notify();
  }

  /** @param {Book} book @param {Book["status"]} status @param {Context} cx */
  move(book, status, cx) {
    const set = { status, finished: status === "read" ? day() : null };
    this.books = this.books.map((one) => (one.id === book.id ? { ...one, status, ...(status === "read" ? { finished: day() } : { finished: undefined }) } : one));
    data.edit(KEY, { id: book.id, set });
    cx.notify();
  }

  /** @param {Book} book @param {Context} cx */
  remove(book, cx) {
    this.books = this.books.filter((one) => one.id !== book.id);
    data.edit(KEY, { id: book.id, remove: true });
    cx.notify();
  }

  /** What moves a book on from its shelf. @param {Book} book @param {Context} cx */
  next(book, cx) {
    if (book.status === "want") return [iconButton(`reading-start-${book.id}`, "book-open", (_e, cx) => this.move(book, "reading", cx), cx).tooltip("Start reading")];
    if (book.status === "reading") return [iconButton(`reading-finish-${book.id}`, "book-check", (_e, cx) => this.move(book, "read", cx), cx).tooltip("Finished")];
    return [iconButton(`reading-again-${book.id}`, "rotate-ccw", (_e, cx) => this.move(book, "reading", cx), cx).tooltip("Read again")];
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const shelf = SHELVES.find((one) => one.id === this.shelf) ?? SHELVES[0];
    const shown = this.books
      .filter((one) => one.status === this.shelf)
      .sort((a, b) => (this.shelf === "read" ? String(b.finished ?? "").localeCompare(String(a.finished ?? "")) || b.at - a.at : b.at - a.at));
    const count = (/** @type {string} */ id) => this.books.filter((one) => one.status === id).length;
    const list = card(cx, "shelf").child(
      h_flex()
        .w_full()
        .flex_wrap()
        .items_center()
        .gap(8)
        .child(segmented("reading-shelf", SHELVES.map((one) => ({ id: one.id, label: count(one.id) > 0 ? `${one.label} ${count(one.id)}` : one.label })), this.shelf, (id, cx) => this.choose(id, cx), cx))
        .child(div().flex_1())
        .when(shown.length > 0, (el) => el.child(div().text_size(type.small).text_color(colors.muted).child(plural(shown.length, "book")))),
    );
    if (shown.length === 0) list.child(empty({ glyph: "book-open", title: shelf.empty, words: shelf.words }, cx));
    list
      .children(
        shown.map((book) =>
          item(
            {
              id: `reading-${book.id}`,
              leading: thumb({ glyph: book.status === "read" ? "book-check" : "book-open" }, cx),
              title: book.title,
              meta: [book.author, book.status === "read" && book.finished ? `finished ${dayName(book.finished).replace(/^(Today|Yesterday)$/, (word) => word.toLowerCase())}` : ""].filter(Boolean).join(" · ") || undefined,
              actions: [...this.next(book, cx), iconButton(`reading-remove-${book.id}`, "x", (_e, cx) => this.remove(book, cx), cx).tooltip("Remove")],
            },
            cx,
          ),
        ),
      )
      .child(addRow(this.field, cx));
    return page(name, null, cx).child(list);
  }
}
