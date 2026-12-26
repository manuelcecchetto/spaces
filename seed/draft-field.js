// Only the window writes its native input. The brain notifies us about saved copies;
// it never drives the caret, selection or an in-progress composition.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { chats, drafts, follow, SAME } from "./lib/brain.js";
import { away, emit, on } from "./lib/bus.js";
import { address, DraftBook, empty } from "./lib/drafts.js";
import { connectionLost } from "./lib/chat-actions.js";
import { button } from "./ui.js";
import { space } from "./theme.js";

let book;
const wake = () => emit("prompt-refresh");
const flush = () => { if (book?.out.queue.length) emit("prompt-save"); };

// Own the watch and the outstanding writes in the window, not in a field that may go away.
export function startDrafts(cx) {
  const warn = text => emit("action-error", { text });
  book = new DraftBook(window.localStorage, drafts, wake, warn, away());
  const session = window.sessionStorage;
  const old = new Set();
  const returns = [];
  for (const store of [session, window.localStorage]) {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      // A short notch only recorded its space. Preserve unopened ones across
      // quitting as well as a publish until that space can claim its old input.
      if (store === session && /^(draft|files):notch:(?!tray$).+$/.test(key)) {
        try { window.localStorage.setItem(key, session.getItem(key)); } catch (error) { warn(error.message); }
      }
      const slot = /^(?:draft|files):(home|(?:notch-)?chat:-?\d+|chat)$/.exec(key)?.[1];
      if (slot) old.add(slot);
      const back = store === session && /^unsent:(-?\d+):(.+)$/.exec(key);
      if (back) returns.push(back);
    }
  }
  for (const key of old) {
    const slot = key === "chat" || /chat:(-|0)/.test(key)
      ? address(undefined, JSON.parse(session.getItem("open") ?? "{}").newIn) : key.replace(/^notch-/, "");
    book.migrate(slot, key, session);
  }
  for (const [, id, place] of returns) {
    const content = chats.takeBack(Number(id), place);
    if (content.text || content.files.length) book.edit(Number(id) < 0 ? "home" : address(Number(id)), "", content);
  }
  const sync = cx => cx.spawn(async cx => {
    try {
      await book.sync();
    } catch (error) {
      // A reconnect also re-reads the wake-up topic. Do not retry an unsupported method forever.
      if (connectionLost(error)) cx.timer.after(1500, sync);
      else warn(`Drafts are kept here. ${error.message}`);
    }
  });
  follow(cx, "drafts", (_, cx) => { sync(cx); return SAME; });
  on(cx, "link", (link, cx) => { if (link?.up) sync(cx); });
  on(cx, "prompt-save", (_, cx) => {
    book.paused = false;
    sync(cx);
  });
  on(cx, "here", flush);
  // host.active updates this topic on background, even if the native field keeps focus.
  follow(cx, "here/devices", () => {
    if (!window.is_window_active()) flush();
    return SAME;
  });
  on(cx, "chat-removed", chat => { book.forget(address(chat)); wake(); });
  on(cx, "chat-resolved", ({ before, chat }) => {
    book.resolve(before, chat);
    wake();
    flush();
  });
  // A return may arrive after leaving the conversation. Restore it there immediately,
  // not in whichever field happens to be visible, and never splice it into another edit.
  on(cx, "unsent", back => {
    if (back.chat === undefined) return;
    const content = chats.takeBack(back.chat, back.place ?? "chat");
    if (!content.text && !content.files.length) return;
    book.restore(back.chat, content);
    wake();
    flush();
  });
}

export class DraftField {
  constructor(view, input, cx) {
    this.view = view;
    this.input = input;
    this.current = empty;
    this.key = `prompt-field:${view.place ?? "notch"}`;
    this.handover = JSON.parse(window.sessionStorage.getItem(this.key) ?? "null");
    on(cx, "prompt-refresh", () => this.refresh());
    on(cx, "chat-removed", chat => {
      if (this.chat === chat) this.put(empty);
    });
  }

  open(chat, space, legacy) {
    if (!book) return;
    const slot = address(chat, space);
    const returned = chat && window.sessionStorage.getItem(`return:${chat}`);
    if (slot === this.slot && !returned) return;
    if (this.chat < 0 && chat > 0 && chats.same(this.chat, chat)) {
      book.resolve(this.chat, chat);
      this.chat = chat;
      this.slot = slot;
      this.remember();
      flush();
      return;
    }
    this.chat = chat;
    this.editing = false;
    if (this.slot) flush();
    this.slot = slot;
    if (legacy) book.migrate(slot, legacy, window.sessionStorage);
    if (returned) {
      const kept = book.copies(slot)[0] ?? empty;
      book.edit(slot, kept.id, { text: [kept.text, returned].filter(Boolean).join("\n\n"), files: kept.files });
      window.sessionStorage.removeItem(`return:${chat}`);
    }
    // Native hand-over restores the value, not which version and files went with it.
    const carried = this.handover?.slot === slot && !returned ? this.handover : null;
    this.carried = !!carried;
    this.handover = null;
    this.put(carried ?? book.copies(slot)[0] ?? empty);
    flush();
  }

  remember() {
    const { id, text, files } = this.current;
    if (id && (text || files.length)) window.sessionStorage.setItem(this.key, JSON.stringify({ slot: this.slot, id, text, files }));
    else window.sessionStorage.removeItem(this.key);
  }

  put(draft) {
    this.current = draft;
    this.view.files = [...draft.files];
    this.remember();
    if (this.input.value() !== draft.text) this.input.set_value(draft.text);
  }

  refresh() {
    if (!this.slot || this.editing || (this.carried && !book.loaded)) return;
    if (this.view.focused || this.input.value() !== this.current.text) return;
    this.put(book.copies(this.slot)[0] ?? empty);
  }

  change(cx) {
    if (!this.slot) return;
    const text = this.input.value();
    if (text === this.current.text && (cx || JSON.stringify(this.view.files) === JSON.stringify(this.current.files))) return;
    this.carried = false;
    this.current = book.edit(this.slot, this.current.id, { text, files: this.view.files });
    this.remember();
    if (!cx) { wake(); return flush(); }
    // Native input can still be editing while the window itself is inactive and
    // receives no focus event. The first keystroke protects that selection too.
    this.editing = true;
    if (text) window.sessionStorage.setItem("typed", String(Date.now()));
    book.paused = true;
    const id = this.current.id;
    cx.timer.after(350, () => {
      if (this.current.id === id) { wake(); flush(); }
    });
  }

  leave() {
    this.editing = false;
    wake();
    flush();
    this.refresh();
  }

  prepareSend() {
    // The last keystroke or attachment can beat its change event. Hold the version being sent.
    const text = this.input.value(), files = this.view.files;
    if (this.slot && (text !== this.current.text || JSON.stringify(files) !== JSON.stringify(this.current.files)))
      this.current = book.edit(this.slot, this.current.id, { text, files });
    return book.out.retry?.[this.current.id];
  }

  clear(sent) {
    this.editing = false;
    if (this.slot) void book.hold(this.slot, this.current, sent).then(flush);
    this.put(empty);
    wake();
  }

  alternatives() {
    return this.slot ? book.copies(this.slot).filter(d => d.id !== this.current.id) : [];
  }

  choices(cx) {
    const slot = this.slot;
    const row = h_flex().id(`drafts-${slot}`).w_full().h(40).px(space.sm).items_center().gap(space.sm).overflow_x_scroll();
    for (const copy of this.alternatives()) {
      const preview = copy.text.trim().replace(/\s+/g, " ") || copy.files[0]?.name || "Attachment";
      const words = [...preview];
      row.child(div().flex_none().child(button({ id: `draft-${copy.id}`, label: `Use draft: ${words.length > 23 ? words.slice(0, 22).join("") + "…" : preview}`,
        onClick: (_event, cx) => {
          if (slot !== this.slot || !this.alternatives().some(d => d.id === copy.id)) return;
          this.editing = false;
          this.put(book.edit(slot, this.current.id, copy, { take: copy.id }));
          wake();
          flush();
          cx.notify();
        } }, cx)));
    }
    return row;
  }
}
