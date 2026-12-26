// The private lists live in this brain, never under a shared data key. Only the
// revision signal is a topic. Preview and enable each require a fresh read.
import { View, div } from "gpui-kit";
import { InputState, h_flex } from "gpui-base";
import { follow, personalLists } from "../../../lib/brain.js";
import { away } from "../../../lib/bus.js";
import { addRow, check, segmented, toggle } from "../../../parts.js";
import { space, type, tone } from "../../../theme.js";
import { button, page, setting, settingsGroup } from "../../../ui.js";

const conditions = [
  { id: "mine", label: "Assigned to me" },
  { id: "dated", label: "Mine with dates" },
  { id: "all", label: "All records" },
];
const same = (a, b) => a.anchor === b.anchor && a.space === b.space && a.key === b.key;
const summary = (r) => conditions.find((c) => c.id === r.when).label + (r.deadline ? " · Titles and deadlines" : " · Titles only");

export default class Lists extends View {
  init(props, cx) {
    this.focus = props?.id;
    this.links = [];
    this.book = { rules: [], blocked: [] };
    this.name = InputState.new({ placeholder: "List name" });
    this.name.on("change", (_, cx) => this.invalidate(cx));
    this.busy = false;
    this.serial = 0;
    if (away()) return;
    follow(cx, "connections", (links) => {
      this.links = links ?? [];
      if (this.draft && !this.sources().some((s) => same(s, this.draft))) this.preview = null;
    });
    follow(cx, "personal-lists", (_, cx) => {
      const serial = ++this.serial;
      cx.spawn(async (cx) => {
        try {
          const book = await personalLists({ action: "lists" });
          if (serial === this.serial) this.book = book;
        } catch { this.error = "Could not load your lists."; }
        cx.notify();
      });
    });
  }
  sources() {
    const out = [];
    for (const w of this.links) {
      if (w.host || !w.room || w.paused) continue;
      for (const p of w.room.spaces ?? []) {
        for (const [key, rows] of Object.entries(p.data?.values ?? {})) {
          if (Array.isArray(rows)) out.push({
            room: w.id, anchor: w.anchor, space: p.id, key,
            label: w.name + " / " + p.document.title, revision: w.room.revision,
          });
        }
      }
    }
    return out;
  }
  invalidate(cx) {
    this.preview = this.error = null;
    cx.notify();
  }
  edit(source, rule, cx) {
    const { room, anchor, space, key } = source;
    const { list, when, deadline } = rule ?? this.book.proposal ?? { list: "Morning", when: "mine", deadline: true };
    this.name.set_value(list);
    this.draft = { room, anchor, space, key, when, deadline, ...(rule ? { id: rule.id, version: rule.version } : {}) };
    if (rule && rule.anchor !== anchor) this.draft.from = rule.anchor;
    this.invalidate(cx);
  }
  send(cx, action, fields) {
    if (this.busy) return;
    this.busy = true;
    this.invalidate(cx);
    cx.spawn(async (cx) => {
      try {
        const result = await personalLists({ action, ...fields });
        if (action === "preview") this.preview = result;
        if (action === "enable") this.draft = null;
        this.removing = null;
      } catch (e) { this.error = e.message ?? "Try again."; }
      this.busy = false;
      cx.notify();
    });
  }
  render(cx) {
    const d = this.draft, { rules, proposal, blocked } = this.book;
    const out = page(d ? "List rule" : "Private lists", "Only on this computer", cx);
    if (away()) return out;
    const act = (id, label, fn, kind = "quiet") =>
      button({ id, label, kind, disabled: this.busy, onClick: (_, cx) => fn(cx) }, cx);
    const line = (...children) => h_flex().flex_wrap().gap(space.sm).items_center().children(children.filter(Boolean));
    const row = (title, words, control, below) => setting({ title, words, control, below }, cx);
    const group = (title, ...rows) => out.child(settingsGroup(title, rows, cx));
    const note = (text, bad) => out.child(div().text_size(type.ui).text_color(bad ? tone(cx).bad : tone(cx).muted).child(text));
    const sources = this.sources();
    if (this.error) note(this.error, true);
    if (d) {
      const source = sources.find((s) => same(s, d));
      const values = () => ({ ...d, list: this.name.value() });
      const preview = source && this.preview?.revision === source.revision ? this.preview : null;
      const back = act("back-lists", "Cancel", (cx) => { this.draft = null; this.invalidate(cx); });
      if (!source) {
        note("Source unavailable. Reconnect before previewing.");
        return out.child(back);
      }
      group(null,
        row(source.label, source.key),
        row("Include", null, segmented("condition", conditions, d.when, (id, cx) => {
          if (!this.busy) { d.when = id; this.invalidate(cx); }
        }, cx)),
        row("Keep deadlines up to date", "A change updates the same item.", toggle("deadline", d.deadline, (on, cx) => {
          if (!this.busy) { d.deadline = on; this.invalidate(cx); }
        }, cx)),
        row("Private destination", null, null, addRow(this.name, cx, { glyph: "pencil", plain: true })),
      );
      note("Matching titles appear here. Items leave when they stop matching. If access ends, the last list stays. Nothing goes back to the team or to a model.");
      if (d.from) note("Saving replaces the old items and clears all checkmarks, even for matching IDs. The old source won’t receive anything.");
      if (preview) {
        const n = preview.items.length;
        group("Preview · " + this.name.value(), row(n ? n + (n === 1 ? " match" : " matches") : "No matches yet",
          n ? summary(d) : "The first matching record will appear automatically.",
          act("enable-rule", d.from ? "Replace and turn on" : d.id ? "Save and turn on" : "Turn on", (cx) =>
            this.send(cx, "enable", { ...values(), token: preview.token, authorize: true }), "main")),
          ...preview.items.map((x) => row(x.title, x.deadline)));
      }
      out.child(line(back, act("preview", this.busy ? "Checking…" : preview ? "Refresh preview" : "Preview",
        (cx) => this.send(cx, "preview", values()), preview ? "quiet" : "main")));
      return out;
    }
    for (const r of rules) {
      if (this.focus && this.focus !== r.id) continue;
      const s = sources.find((x) => same(x, r));
      const status = !r.enabled ? "Paused" : !s ? "Offline or access ended" :
        blocked.includes(r.id) || blocked.includes(r.anchor) ? "Could not update · retrying" :
        s.revision !== r.revision ? "Updating…" : "On";
      const fields = { id: r.id, version: r.version };
      const send = (action, label) => act(action + r.id, label, (cx) => this.send(cx, action, fields));
      const removing = this.removing === r.id;
      group(r.list, row((s?.label ?? r.key) + " · " + status, summary(r), line(
        s && act("edit" + r.id, r.enabled ? "Edit" : "Review", (cx) => this.edit(s, r, cx)),
        r.enabled && send("pause", "Pause"),
        !r.enabled && act("delete" + r.id, removing ? "Cancel" : "Remove", (cx) => {
          this.removing = removing ? null : r.id; cx.notify();
        }),
        removing && send("remove", "Delete private list"),
      )), ...(r.items.length ? r.items.map((x, i) => row(x.title, x.deadline && "Due " + x.deadline,
        check("done-" + r.id + i, x.done, (_, cx) => this.send(cx, "done", {
          ...fields, item: x.id, done: !x.done, revision: r.revision,
        }), cx))) : [row("No matching records")]));
    }
    if (this.focus) {
      const current = rules.find(r => r.id === this.focus);
      if (current) {
        const choices = sources.filter(s => s.anchor !== current.anchor && !rules.some(r => same(s,r)));
        if (choices.length) group("Redirect to another list", ...choices.map((s,i) =>
          row(s.label, s.key + " · " + s.anchor.slice(0,8), act("move-"+i, "Review…", cx => this.edit(s,current,cx)))));
        else note("No unused lists on another connection.");
      } else note("List unavailable.");
      return out.child(act("all-lists","All lists",cx => { this.focus = null; cx.notify(); }));
    }
    if (proposal) group("Proposed rule", row(proposal.list, summary(proposal),
      act("dismiss", "Dismiss", (cx) => this.send(cx, "dismiss", {}))));
    const available = sources.filter((s) => !rules.some((r) => same(s, r)));
    if (available.length) group("Choose a source for a new list", ...available.map((s, i) =>
      row(s.label, s.key, act("choose" + i, "Set up", (cx) => this.edit(s, null, cx)))));
    else if (!rules.length) note("Connect to a team space with a shared list of records. Each needs an ID and title. Assignments use your member ID.");
    else if (proposal) note("This source already has a list. Edit the existing rule or connect another source.");
    return out;
  }
}
