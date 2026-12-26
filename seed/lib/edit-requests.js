// Local controls, outside the author's tree. A receipt is history, not permission.
import { InputState, h_flex } from "gpui-base";
import { connections } from "./brain.js";
import { away } from "./bus.js";
import { button, setting, settingsGroup } from "../ui.js";
import { addRow, segmented } from "../parts.js";
import { space } from "../theme.js";

const label = right => right === "write" ? "Change records" : "Propose drafts";
const line = (...items) => h_flex().flex_wrap().gap(space.sm).items_center().children(items.filter(Boolean));

export class EditRequests {
  constructor() {
    this.reason = InputState.new({ placeholder: "Why do you need to edit? (240 characters)" });
    this.minutes = "60";
  }
  bind(link, page) {
    const key = page && JSON.stringify([link.anchor, link.me, page.id, page.version]);
    if (key !== this.key) {
      this.key = key;
      this.rows = this.error = this.busy = null;
      this.reason.set_value("");
    }
  }
  send(cx, route, command) {
    if (this.busy) return;
    if (command?.action === "ask" && (!command.reason.trim() || command.reason.length > 240)) {
      this.error = "Give the owner a reason in 1–240 characters.";
      cx.notify();
      return;
    }
    const token = this.busy = {};
    this.error = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        if (command) await connections({ ...route, ...command });
        if (token !== this.busy) return;
        const rows = await connections({ ...route, action: "list" });
        if (token !== this.busy) return;
        if (!Array.isArray(rows)) throw Error();
        this.rows = rows;
        if (command?.action === "ask" || rows.some(a => a.status === "pending" && !a.stale)) this.reason.set_value("");
      } catch {
        if (token === this.busy) {
          this.rows = null;
          this.error = "Couldn’t confirm the request. Refresh before trying again.";
        }
      } finally {
        if (token === this.busy) this.busy = null;
        cx.notify();
      }
    });
  }
  append(out, link, page, cx) {
    if (away() || !this.key) return;
    const route = { op: "editRequest", room: link.id, anchor: link.anchor, space: page.id };
    const grants = id => page.grants.filter(g => g.member === id && g.remaining);
    const right = page.program ? "write" : "propose";
    const allowed = grants(link.me).find(g => g.right === right);
    const pending = link.pendingEdits?.[page.id];
    const act = (id, label, command) => button({ id: "access-" + id, label, disabled: !!this.busy,
      onClick: (_, cx) => this.send(cx, route, command) }, cx);
    const row = (title, words, control, below) => setting({ title, words, control, below }, cx);
    const entries = this.rows ?? [];
    const keys = page.program && Object.keys(page.data.values);
    const scope = keys ? "All shared records: " + (keys.join(", ") || "none") : "Drafts only, no publishing";
    const title = link.host ? (pending ? "Edit requests · " + pending : "Edit requests")
      : allowed ? label(right) + " · " + allowed.remaining + " uses left" : label(right);
    const rows = [row(title, this.error || (this.busy ? "Checking…" : null),
      act("load", this.rows || this.error ? "Refresh" : link.host ? "Review" : allowed ? "Details" : "Request access"))];
    if (this.rows) {
      if (link.host && !entries.length) rows.push(row("No requests yet"));
      for (const a of entries) {
        const member = link.room.members.find(m => m.id === a.member);
        const waiting = a.status === "pending";
        const status = waiting ? a.stale ? "No longer current" : "Awaiting review" :
          a.status === "approved" ? "Approved for " + a.allowed + " min · " +
            (grants(a.member).some(g => g.right === a.right && g.until === a.until)
              ? "until " + new Date(a.until).toISOString().slice(11,16) + " UTC" : "access ended") : "Declined";
        const who = link.host ? (member?.name ?? "Former member") + " · " + a.member
          : waiting && allowed ? "Access changed · refresh for the decision" : status;
        rows.push(row(who, label(a.right) + " · " + a.minutes + " min requested · “" + a.reason + "”"));
        if (!link.host) continue;
        if (!waiting) {
          rows.push(row(status));
          continue;
        }
        const current = ["Read", ...grants(a.member).map(g => g.right + " × " + g.remaining +
          " until " + new Date(g.until).toISOString().slice(0,16).replace("T", " ") + " UTC"),
          ...(page.approvals ?? []).filter(g => g.member === a.member).map(g => "publish draft " + g.draft)];
        const decide = minutes => act(a.id + "-" + minutes, minutes ? "Allow " + minutes + " min" : "Decline",
          { action: minutes ? "approve" : "decline", minutes, id: a.id, revision: a.revision });
        const stale = a.stale || a.revision !== link.room.revision;
        const shorter = a.minutes > 10 ? 10 : 1;
        rows.push(row(stale ? "Request changed or ended" : "Current access: " + current.join(", "),
          stale ? "Refresh to check access." : page.document.title + " · " + page.id + " · v" + a.base + " · Up to 10 uses. " +
            (a.right === "propose" && page.program ? "Drafts can include behavior changes. No publishing." : scope),
          null, line(!stale && decide(a.minutes), !stale && a.minutes > 1 && decide(shorter), decide(0))));
      }
      if (!link.host && !allowed && !entries.some(a => a.status === "pending" && !a.stale)) {
        rows.push(row(page.document.title + " · up to 10 uses", scope + " · Your reason goes only to the owner.", null,
          addRow(this.reason, cx, { glyph: "pencil", plain: true })));
        rows.push(row("Duration", null, null, line(
          segmented("edit-duration", ["10","30","60"].map(id => ({ id, label: id + " min" })), this.minutes,
            (id, cx) => { this.minutes = id; cx.notify(); }, cx),
          button({ id: "ask-edit", label: "Send request", disabled: !!this.busy, onClick: (_, cx) =>
            this.send(cx, route, { action: "ask", base: page.version, right, minutes: Number(this.minutes), reason: this.reason.value() }) }, cx))));
      }
    }
    out.child(settingsGroup(null, rows, cx));
  }
}
