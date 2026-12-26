// Window-local actions layered over the brain's confirmed state, never written into its watch/patch ledger.
// A send's reference is echoed in the turn/note id: identical text is not a receipt. A lost reply is retried only with the same operation id.
// Kept independent of GPUI so delayed, failed and reordered replies can be tested without a window.
import { randomUUID } from "crypto";

/** The brain's reason, as a sentence: without the "Error: " a thrown error is printed with. Exported for the tests. */
export const said = (error) => {
  const text = String(error?.message ?? error ?? "").replace(/^Error: /, "").trim();
  return text === "" ? "Try again." : /[.!?]$/.test(text) ? text : `${text}.`;
};

export const connectionLost = (error) => /connection was lost|not reachable|brain stopped/i.test(String(error?.message ?? error));
export const liveRun = (view) => view?.run ?? view?.turns.findLast((turn) => turn.live && !turn.queued)?.id;

export class ChatActions {
  /** @param {Function} call @param {Function} changed @param {Function} event @param {() => unknown} [place] @param {() => boolean} [linked] */
  constructor(call, changed, event, place = () => undefined, linked = () => true) {
    this.place = place;
    this.linked = linked;
    this.reconnect = new Set();
    this.generation = 0;
    this.call = call;
    this.changed = changed;
    this.event = event;
    // The menu-bar panel has its own runtime but shares the bus: local ids must not collide with its ids.
    this.next = -Math.floor(Math.random() * Number.MAX_SAFE_INTEGER / 2) - 2;
    this.pending = new Map();
    this.created = new Map();
    this.aliases = new Map();
    this.views = new Map();
    this.revisions = new Map();
    this.readers = new Map();
    this.stops = new Map();
    this.answers = new Map();
  }

  link(up) {
    if (!up) return;
    this.generation++;
    for (const resume of this.reconnect) resume();
    this.reconnect.clear();
  }

  // A disconnect does not tell us whether the Mac acted. Preserve the request (including the place and target)
  // until its receipt or an explicit refusal. The link can come back before the failed call wakes this window.
  async operation(method, params, op = randomUUID(), receipt = () => undefined) {
    const request = { ...params, op };
    let triedUp = -1;
    for (;;) {
      const generation = this.generation;
      try { return await this.call(method, request); }
      catch (error) {
        const accepted = receipt();
        if (accepted !== undefined) return accepted;
        if (!connectionLost(error)) throw error;
        if (this.linked() && (this.generation !== generation || triedUp !== generation)) {
          triedUp = this.generation;
        } else await new Promise((resume) => this.reconnect.add(resume));
        const placed = receipt();
        if (placed !== undefined) return placed;
      }
    }
  }

  resolve(chat) { return this.aliases.get(chat) ?? chat; }

  ready(chat) {
    return this.created.get(chat)?.sent ?? Promise.resolve(this.resolve(chat));
  }

  retain(chat) { this.readers.set(chat, (this.readers.get(chat) ?? 0) + 1); }

  release(chat) {
    const count = (this.readers.get(chat) ?? 1) - 1;
    if (count) this.readers.set(chat, count);
    else this.readers.delete(chat);
    const id = this.resolve(chat);
    if (![...this.readers.keys()].some((key) => this.resolve(key) === id)) {
      this.views.delete(id);
      this.revisions.delete(id);
    }
  }

  send(chat, text, more = {}) {
    const fresh = chat === undefined || (chat < 0 && !this.aliases.has(chat) && !this.created.get(chat)?.sent);
    chat ??= this.next--;
    if (fresh && this.created.has(chat)) more = { ...this.created.get(chat).retry, ...more };
    const ref = more.op ?? `ui:${randomUUID()}`;
    const here = this.place();
    const view = this.view(chat);
    // How it meets work under way (`whenBusy`, `whenIdle`, `onAbort` of chat.send): by default it steers that work.
    const mode = { ...(more.whenBusy ? { whenBusy: more.whenBusy } : {}), ...(more.whenIdle ? { whenIdle: more.whenIdle } : {}), ...(more.onAbort ? { onAbort: more.onAbort } : {}) };
    const busyWay = more.whenBusy ?? "steer";
    const entry = { chat, ref, text: more.shown ?? text, files: more.files ?? [], at: Date.now(), steer: view.busy && busyWay === "steer", followUp: view.busy && busyWay === "followUp", keep: more.onAbort === "keep", returnTo: more.returnTo };
    this.pending.set(ref, entry);
    if (more.op && this.views.has(chat)) this.receive(chat, this.views.get(chat));
    if (fresh) this.created.set(chat, { id: chat, retry: { space: more.space, model: more.model, thinkingLevel: more.thinkingLevel }, title: entry.text.split("\n")[0].slice(0, 80) || "New chat", updatedAt: entry.at, busy: true, ...(more.space ? { space: more.space } : {}) });
    const stopping = this.stops.get(this.resolve(chat));
    // New-chat followups wait for its id; a send after Stop waits for cancellation, so Stop cannot abort the new run.
    const creating = this.created.get(chat)?.sent;
    const sent = Promise.resolve(stopping?.sent ?? creating).then(() => {
      const id = this.resolve(chat);
      if (this.stops.get(id)?.done) this.stops.delete(id);
      return this.operation("chat.send", {
        ...(here ? { here } : {}),
        text, reference: ref, files: entry.files.map((file) => file.src),
        ...(fresh ? (more.space ? { space: more.space } : {}) : { chat: this.resolve(chat) }),
        ...(more.model ? { model: more.model } : {}), ...(more.thinkingLevel ? { thinkingLevel: more.thinkingLevel } : {}),
        ...(more.shown ? { shown: more.shown } : {}),
        ...mode,
      }, ref, () => entry.receipt);
    }).then((id) => {
      entry.acknowledged = true;
      if (fresh) {
        this.aliases.set(chat, id);
        for (const pending of this.pending.values()) if (pending.chat === chat) pending.chat = id;
        this.created.delete(chat);
        if (this.stops.has(chat)) {
          const state = this.stops.get(chat);
          this.stops.delete(chat);
          this.stops.set(id, state);
        }
        if (this.views.has(id)) this.receive(id, this.views.get(id));
        this.event("chat-resolved", { before: chat, chat: id });
      }
      // Keep the local bubble until its exact receipt arrives, even if RPC completed before watch.
      this.changed();
      return id;
    }, (error) => {
      this.pending.delete(ref);
      if (fresh && this.created.has(chat)) this.created.get(chat).sent = undefined;
      // A field holding its own copy restores that exact version on rejection.
      if (!more.held) this.event("unsent", { chat: this.resolve(chat), text: entry.text, files: entry.files, ...(entry.returnTo ? { place: entry.returnTo } : {}) });
      this.event("action-error", { text: `The message was not sent; it is back in the field. ${said(error)}` });
      this.changed();
      throw error;
    });
    if (fresh) this.created.get(chat).sent = sent;
    entry.sent = sent;
    // UI callers may fire-and-forget. The failure is already shown and the draft restored.
    void sent.catch(() => {});
    this.changed();
    return Object.assign(sent, { chat, op: ref });
  }

  receive(chat, view, revision) {
    const before = this.revisions.get(chat);
    if (revision && before?.epoch === revision.epoch && before.rev > revision.rev) return;
    if (revision) this.revisions.set(chat, revision);
    this.views.set(chat, view);
    const stop = this.stops.get(chat);
    if (stop && view.run && stop.run.startsWith("said:") && view.turns.some((t) => t.live && t.id === stop.run)) stop.run = view.run;
    let changed = false;
    if (stop && ((!view.busy && stop.done) || (view.busy && liveRun(view) && liveRun(view) !== stop.run))) {
      this.stops.delete(chat);
      changed = true;
    }
    for (const [ref, entry] of this.pending) {
      const id = this.resolve(entry.chat);
      if (id >= 0 && id !== chat) continue;
      const turn = view.turns.find((one) => one.id === `said:${ref}`);
      let note;
      if (!turn) for (const one of view.turns) {
        note = one.steps.find((step) => step.id === `note:${ref}`);
        if (note) break;
      }
      if ((turn && !turn.queued) || (note && !note.queued)) entry.receipt = chat;
      // A new conversation still needs its local bubble until the real id resolves. A queued note is useful for
      // drawing, but cannot prove acceptance: it may be the brain's own overlay while submit is still pending.
      if (id === chat && (turn || note)) {
        this.pending.delete(ref);
        changed = true;
      }
    }
    if (changed) this.changed();
  }

  view(chat) {
    const id = this.resolve(chat);
    const raw = this.views.get(id) ?? { turns: [], busy: false, context: null, question: null };
    let turns = raw.turns;
    const pending = [...this.pending.values()].filter((entry) => this.resolve(entry.chat) === id);
    for (const entry of pending) {
      // A steer belongs to the work under way: the last turn that is not a follow-up waiting after it.
      const working = turns.findLastIndex((turn) => !turn.queued);
      if (entry.steer && working >= 0) {
        const last = turns[working];
        turns = [...turns.slice(0, working), { ...last, steps: [...last.steps, { id: `note:${entry.ref}`, kind: "note", text: entry.text, files: entry.files, queued: true, pending: true }] }, ...turns.slice(working + 1)];
      } else if (entry.followUp) turns = [...turns, { id: `said:${entry.ref}`, text: entry.text, files: entry.files, at: entry.at, steps: [], live: false, queued: true, pending: true }];
      else turns = [...turns, { id: `said:${entry.ref}`, text: entry.text, files: entry.files, at: entry.at, steps: [], live: true, pending: true }];
    }
    const stopped = this.stops.get(id);
    const stopping = stopped !== undefined && !stopped.done;
    if (stopped && turns.length) turns = turns.map((turn) => turn.live ? { ...turn, live: false, stopping } : turn);
    const answered = raw.question && this.answers.has(`${id}/${raw.question.id}`);
    return { ...raw, turns, busy: !stopped && (raw.busy || pending.length > 0), stopping, question: stopped || answered ? null : raw.question };
  }

  topic(topic, value) {
    if (topic === "questions") return (value ?? []).filter((one) => {
      const stop = this.stops.get(one.chat);
      return !(stop && (stop.question === one.id || (one.run && stop.run === one.run))) && !this.answers.has(`${one.chat}/${one.id}`);
    });
    if (topic === "assistants") {
      const next = { ...(value ?? {}) };
      for (const row of this.created.values()) if (row.space && row.sent) next[row.space] = row.id;
      return next;
    }
    if (topic !== "chats") return value;
    const rows = [...(value ?? [])];
    // A new conversation whose first send failed is kept only for its retry: no row stands for it meanwhile.
    for (const row of this.created.values()) if (row.sent) rows.unshift({ id: row.id, title: row.title, updatedAt: row.updatedAt, busy: this.view(row.id).busy, ...(row.space ? { space: row.space } : {}) });
    const sending = new Set([...this.pending.values()].filter((entry) => !entry.acknowledged).map((entry) => this.resolve(entry.chat)));
    return rows.map((row) => {
      const stop = this.stops.get(row.id);
      return stop && !stop.done && (!row.run || row.run === stop.run) ? { ...row, busy: false } : sending.has(row.id) ? { ...row, busy: true } : row;
    });
  }

  stop(chat, place, target) {
    const id = this.resolve(chat);
    const held = this.stops.get(id);
    const raw = this.views.get(id);
    const run = target ?? raw?.run ?? liveRun(this.view(chat));
    if (held && (!run || held.run === run)) return held.sent;
    if (target && raw?.run && target !== raw.run && !target.startsWith("question:") && !target.startsWith("said:")) return Promise.resolve();
    if (!run) return Promise.resolve(); // No observed work: never send an unqualified Stop.
    const state = { run, question: raw?.question?.id };
    this.stops.set(id, state);
    const entries = [...this.pending.values()].filter((entry) => this.resolve(entry.chat) === id);
    const sent = Promise.allSettled(entries.map((entry) => entry.sent)).then(() => this.resolve(chat) < 0 ? null : this.operation("chat.stop", { chat: this.resolve(chat), run })).then((back) => {
      state.done = true;
      // A message sent with onAbort "keep" stays queued in the brain for the next run: it stays in sight here too.
      for (const entry of entries) if (!entry.keep) this.pending.delete(entry.ref);
      // Only the brain knows which steers were unread and really aborted. Do not resurrect consumed messages.
      if (back && (back.text || back.files?.length)) this.event("unsent", { chat: this.resolve(chat), text: back.text ?? "", files: back.files ?? [], ...(place ? { place } : {}) });
      const real = this.resolve(chat);
      const view = this.views.get(real);
      // Keep masking late busy patches until an idle snapshot confirms the stop (or a new send starts).
      if (!view?.busy && this.stops.get(real) === state) this.stops.delete(real);
    }).catch((error) => {
      if (this.stops.get(this.resolve(chat)) === state) this.stops.delete(this.resolve(chat));
      this.event("action-error", { text: `Could not stop the work. ${said(error)}` });
      throw error;
    }).finally(() => { this.changed(); });
    state.sent = sent;
    void sent.catch(() => {});
    this.changed();
    return sent;
  }

  answer(chat, question, text) {
    const key = `${chat}/${question}`;
    if (this.answers.has(key)) return this.answers.get(key);
    const sent = Promise.resolve().then(() => this.operation("chat.answer", { chat, question, text })).then((value) => {
      this.event("answer-confirmed", { chat, question });
      return value;
    }).catch((error) => {
      this.answers.delete(key);
      this.event("action-error", { text: `The answer was not sent. ${said(error)}` });
      this.changed();
      throw error;
    });
    this.answers.set(key, sent);
    if (this.answers.size > 200) this.answers.delete(this.answers.keys().next().value);
    void sent.catch(() => {});
    this.changed();
    return sent;
  }
}
