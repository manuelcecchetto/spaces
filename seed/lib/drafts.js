// A window owns one queue, not one per field. A conversation may appear in three fields,
// and a connection can come back long after the field has moved to another conversation.
import { randomUUID } from "crypto";

const KEY = "prompt-outbox";
export const empty = { id: "", text: "", files: [] };
export const address = (chat, space) => chat !== undefined ? `chat:${chat}` : space ? `space:${space}` : "home";

export class DraftBook {
  constructor(store, rpc, wake, warn, remote = false) {
    this.remote = remote;
    this.private = remote; // A device must hear the grant in this window.
    this.store = store;
    this.rpc = rpc;
    this.wake = wake;
    this.warn = warn;
    this.out = JSON.parse(store.getItem(KEY) ?? "null") ?? { writer: randomUUID(), seq: 0, queue: [] };
    this.out.local ??= {};
    this.slots = {};
    this.starting = new Map();
    this.failed = new Map();
    // A restart is not consent to retry chat.send. Only recover its draft.
    if (this.out.sending?.length) {
      const held = this.out.sending;
      delete this.out.sending;
      for (const draft of held) {
        this.recover(draft);
        // The original transport may still deliver this operation after switching back.
        if (draft.op) (this.out.retry ??= {})[draft.id] = draft.op;
      }
      this.keep();
    }
    // If the process ended before the new conversation acquired an id, rescue
    // its follow-up in the originating field. Never reuse a previous negative id.
    if (this.out.pending) {
      for (const draft of Object.values(this.out.pending)) this.local(draft);
      delete this.out.pending;
      this.keep();
    }
  }

  recover(draft) {
    if (!this.copies(draft.slot).some(d => d.id === draft.id)) this.local(draft);
  }

  // Hide the bubble's copy while awaiting acceptance. A held copy is not a
  // queued clear: it includes the actual words and files, even for a remote draft.
  hold(slot, draft, sent) {
    const chat = sent.chat;
    slot = this.failed.get(slot) ?? slot;
    const temporary = slot.startsWith("chat:-");
    if (temporary) {
      if (this.out.pending) delete this.out.pending[slot];
      slot = this.starting.get(chat) ?? "home";
    } else if (chat < 0) this.starting.set(chat, slot);
    const held = { slot, op: sent.op, before: temporary ? chat : undefined, id: draft.id || randomUUID(), text: draft.text, files: [...draft.files], at: draft.at ?? Date.now() };
    if (this.out.retry) delete this.out.retry[held.id];
    (this.out.sending ??= []).push(held);
    this.keep();
    const finish = accepted => {
      if (!this.out.sending.includes(held)) return;
      this.out.sending = this.out.sending.filter(d => d !== held);
      if (!accepted) {
        if (chat < 0) this.returnToOrigin(chat);
        this.recover(held);
      }
      if (accepted && !temporary) this.edit(slot, held.id, empty, { sent: [held.id] });
      else this.keep();
      this.wake();
    };
    return sent.then(() => finish(true), () => finish(false));
  }

  // A new conversation uses a window-local negative number until the brain answers.
  // Its follow-up must not land in the next new chat. A refusal returns to its origin.
  resolve(before, chat) {
    const old = address(before);
    const draft = this.out.pending?.[old];
    if (draft) delete this.out.pending[old];
    // A follow-up already pressed Send is waiting for this same id, too.
    for (const held of this.out.sending ?? []) {
      if (held.before !== before) continue;
      held.slot = address(chat);
      delete held.before;
      this.keep();
    }
    this.starting.delete(before);
    this.failed.delete(old);
    if (draft) this.edit(address(chat), "", draft, { id: draft.id, local: draft.local });
  }

  returnToOrigin(chat) {
    const slot = address(chat);
    const origin = this.starting.get(chat);
    if (origin) {
      const next = this.out.pending?.[slot];
      if (next) {
        delete this.out.pending[slot];
        this.edit(origin, "", next, { id: next.id, local: next.local });
      }
      this.failed.set(slot, origin);
    }
  }

  restore(chat, content) {
    this.returnToOrigin(chat);
    this.edit(address(chat), "", content);
  }

  // Show unacknowledged edits over the last snapshot. Never use a newer snapshot as
  // the base of an edit made while looking at the old one.
  copies(slot) {
    slot = this.failed.get(slot) ?? slot;
    if (slot?.startsWith("chat:-")) return this.out.pending?.[slot] ? [this.out.pending[slot]] : [];
    const shared = this.slots[slot] ?? [];
    const local = this.out.local[slot] ?? [];
    let copies = [...shared, ...local.filter(d => !shared.some(s => s.id === d.id))];
    for (const edit of this.out.queue) {
      if (edit.slot !== slot) continue;
      copies = this.saved(edit, copies);
    }
    return copies.filter(d => !this.out.sending?.some(held => held.id === d.id));
  }

  edit(slot, base, content, options = {}) {
    slot = this.failed.get(slot) ?? slot;
    const edit = { slot, id: randomUUID(), base, at: Date.now(), text: content.text, files: [...content.files], ...options };
    const retry = this.out.retry;
    if (retry) {
      if (edit.take && retry[edit.take]) retry[edit.id] = retry[edit.take];
      delete retry[edit.take ?? base];
    }
    if (slot.startsWith("chat:-")) {
      this.out.pending ??= {};
      if (edit.sent || (!edit.text && !edit.files.length)) delete this.out.pending[slot];
      else this.out.pending[slot] = { ...edit, local: this.private || edit.local, slot: this.starting.get(Number(slot.slice(5))) ?? "home" };
      this.keep();
      return edit;
    }
    // A grant made tomorrow is not consent to upload yesterday's private drafts.
    // Keep them available here until the person edits, chooses or sends one.
    // A confirmed send can queue just its ids before the first read. A refusal
    // below consumes that clear locally without sending it to the host.
    if (edit.local || (this.private && (this.loaded || !edit.sent))) {
      this.local(edit);
      this.keep();
      return edit;
    }
    this.removeLocal(edit);
    const queue = this.out.queue;
    // A quick Send or an offline Send need not upload interim drafts on the way to clearing them.
    if (edit.sent) {
      for (let i = queue.length - 1; i >= 0; i--) {
        const prior = queue[i];
        if (prior.slot === slot && !prior.tried && edit.sent.includes(prior.id)) {
          edit.sent.push(prior.take ?? prior.base);
          queue.splice(i, 1);
        }
      }
      edit.sent = [...new Set(edit.sent.filter(Boolean))];
    }
    const last = queue.at(-1);
    // Never rewrite an attempted operation, even when its reply is lost.
    if (last && last.slot === slot && !last.tried && !last.take && !last.sent && !edit.take && !edit.sent && last.id === base) {
      edit.base = last.base;
      queue.pop();
    }
    queue.push({ ...edit, seq: ++this.out.seq });
    this.keep();
    return edit;
  }

  forget(slot) {
    if (this.out.retry) for (const draft of this.copies(slot)) delete this.out.retry[draft.id];
    delete this.slots[slot];
    delete this.out.local[slot];
    this.out.queue = this.out.queue.filter(edit => edit.slot !== slot);
    if (this.out.sending) this.out.sending = this.out.sending.filter(edit => edit.slot !== slot);
    this.keep();
  }

  removeLocal(edit) {
    const { slot } = edit;
    const local = this.out.local[slot];
    if (!local) return;
    const rest = local.filter(d => !(edit.sent ?? [edit.take ?? edit.base]).includes(d.id));
    if (rest.length) this.out.local[slot] = rest;
    else delete this.out.local[slot];
  }

  local(edit) {
    const { slot } = edit;
    const copies = this.saved(edit, this.out.local[slot] ?? []);
    if (copies.length) this.out.local[slot] = copies;
    else delete this.out.local[slot];
  }

  keep() {
    try {
      this.store.setItem(KEY, JSON.stringify(this.out));
    } catch (error) {
      this.warn(`Could not keep the draft on this device. ${error.message}`);
    }
  }

  // Import each old address once, including attachments without words. An older short
  // notch didn't record its conversation: claim it only when that space opens.
  migrate(slot, old, session) {
    const key = `draft:${old}`;
    const kept = this.store.getItem(key);
    const text = session.getItem(key) ?? kept ?? "";
    const fileKey = `files:${old}`;
    let files;
    try { files = JSON.parse(session.getItem(fileKey) ?? this.store.getItem(fileKey) ?? "[]"); } catch { return; }
    if (!Array.isArray(files)) return;
    if (kept && kept !== text) this.edit(slot, "", { text: kept, files: [] }, { local: this.remote });
    if (text || files.length || kept) {
      if (text || files.length) this.edit(slot, "", { text, files }, { local: this.remote });
      if (this.store.getItem(KEY) !== JSON.stringify(this.out)) return;
    }
    session.removeItem(key);
    session.removeItem(fileKey);
    this.store.removeItem(fileKey);
    this.store.removeItem(key);
  }

  // The server publishes a wake-up, not a document. Serialize reads and writes so a
  // late acknowledgement can neither erase newer typing nor put a sent copy back.
  async sync() {
    this.again = true;
    if (this.running) return;
    this.running = true;
    try {
      while (this.again) {
        this.again = false;
        const snapshot = await this.rpc.read();
        this.slots = snapshot?.slots ?? {};
        this.loaded = true;
        this.private = !snapshot;
        if (!snapshot) {
          for (const edit of this.out.queue) this.local(edit);
          this.out.queue = [];
          this.keep();
          this.wake();
          continue;
        }
        this.wake();
        const first = this.out.queue[0];
        if (!first || this.paused) continue;
        if (!first.tried) first.since = snapshot.rev ?? 0;
        first.tried = true;
        this.keep();
        const receipt = await this.rpc.save({ ...first, writer: this.out.writer });
        this.again = true;
        if (this.out.queue[0] !== first) continue; // deleted while saving
        this.out.queue.shift();
        // Retain the local projection until read-back, even across a lost connection.
        if (receipt === "expired") {
          if (!first.sent && (first.text || first.files.length)) {
            this.recover(first);
            this.warn("This draft was too old to confirm. A copy is kept here.");
          }
        } else if (receipt !== null) this.slots[first.slot] = this.saved(first);
        this.keep();
      }
    } finally {
      this.running = false;
    }
  }

  saved(edit, copies = this.slots[edit.slot] ?? []) {
    if (edit.sent) return copies.filter(d => !edit.sent.includes(d.id));
    const rest = copies.filter(d => d.id !== (edit.take ?? edit.base) && d.id !== edit.id);
    const { id, text, files, at } = edit;
    return text || files.length ? [{ id, text, files, at }, ...rest] : rest;
  }
}
