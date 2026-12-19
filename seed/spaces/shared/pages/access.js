// Access stays in the brain. The watched revision contains no records or client keys.
import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { externalAccess, follow } from "../../../lib/brain.js";
import { button, muted, page, setting, settingsGroup, text } from "../../../ui.js";
import { space } from "../../../theme.js";

export default class Access extends View {
  init(_, cx) {
    this.state = null;
    this.error = "";
    this.busy = false;
    this.version = 0;
    this.choice = null;
    follow(cx, "agent-access", (_, cx) => this.refresh(cx));
  }

  refresh(cx) {
    const version = ++this.version;
    cx.spawn(async cx => {
      try {
        const state = await externalAccess({ op: "inspect" });
        if (version === this.version) this.state = state;
      } catch {
        this.error = "Open Agent access on the computer running this brain.";
      }
      cx.notify();
    });
  }

  submit(command, cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        await externalAccess(command);
        this.choice = null;
      } catch {
        this.error = "Could not confirm the change. Check the latest decision below.";
      }
      this.busy = false;
      this.refresh(cx);
      cx.notify();
    });
  }

  render(cx) {
    const out = page("Agent access", "Local MCP clients can read selected values or suggest new records. Each addition needs your approval.", cx);
    if (this.error) out.child(text(this.error, cx));
    if (!this.state) return this.error ? out : out.child(muted("Checking access…", cx));
    const { clients, grants, requests, lists } = this.state;
    const action = (id, label, fn, kind = "quiet", disabled = false) =>
      button({ id, label, kind, disabled: this.busy || disabled, onClick: (_, cx) => { fn(cx); cx.notify(); } }, cx);
    const pair = (...buttons) => h_flex().flex_wrap().gap(space.sm).children(buttons);
    const name = c => c.label + " · " + c.id.slice(0, 8);
    const pending = requests.filter(r => r.status === "pending");
    if (pending.length) out.child(settingsGroup("Proposed records", pending.map(r => setting({
      title: r.text ?? r.title, words: name(clients.find(c => c.id === r.client)) + " → " + (r.list ?? "Unavailable"),
      below: pair(
        action("accept-" + r.id, "Approve once", cx => this.submit({ op: "approve", id: r.id }, cx), "main", !lists.some(s => s.list === r.list)),
        action("decline-" + r.id, "Decline", cx => this.submit({ op: "decline", id: r.id, client: r.client }, cx)),
      ),
    }, cx)), cx));

    if (!clients.length) return out.child(muted("No registered clients. Register one with the Spaces MCP launcher first.", cx));
    for (const c of clients) {
      const owned = grants.filter(g => g.client === c.id);
      const rows = [setting({
        title: name(c), words: c.revoked ? "Revoked" : owned.length ? "Access by list" : "No access",
        control: c.revoked ? undefined : action("revoke-" + c.id, "Revoke", cx => this.submit({ op: "revoke", client: c.id }, cx), "danger"),
      }, cx)];
      if (!c.revoked) {
        for (const g of owned) {
          const selected = lists.find(s => s.list === g.list)?.records.filter(r => g.records.includes(r.ref)) ?? [];
          const scope = [g.propose ? "Suggest records" : "", g.records.length ? "Read values: " + (selected.map(r => r.text).join(" · ") || "none still match") : ""];
          rows.push(setting({ title: g.list ?? "Inactive legacy grant", words: scope.filter(Boolean).join("  /  ") }, cx));
        }
        if (!lists.length) rows.push(muted("No eligible lists. Declare a text field in a local space’s external.json.", cx));
        for (const s of lists.filter(s => !owned.some(g => g.list === s.list))) {
          const id = c.id + "-" + s.list;
          const pick = this.choice;
          if (pick?.id !== id) {
            rows.push(setting({ title: s.list, control: action(id, "Choose access", () => {
              this.choice = { id, records: [], propose: false };
            }) }, cx));
            continue;
          }
          rows.push(setting({ title: s.list, words: "Only selected values are shared. Changed or new values stay private." }, cx));
          s.records.forEach((r, i) => {
            const on = pick.records.includes(r.ref);
            rows.push(setting({ title: r.text ?? r.title, control: action(id + "-" + i, on ? "Selected" : "Select", () => {
              pick.records = on ? pick.records.filter(ref => ref !== r.ref) : [...pick.records, r.ref];
            }, on ? "main" : "quiet", !on && pick.records.length >= 100) }, cx));
          });
          rows.push(setting({ title: "Suggest records", control: action("suggest", pick.propose ? "Allowed" : "Off", () => {
            pick.propose = !pick.propose;
          }, pick.propose ? "main" : "quiet") }, cx));
          rows.push(pair(action("grant", "Grant access", cx => this.submit({
            op: "grant", client: c.id, list: s.list, records: pick.records, propose: pick.propose,
          }, cx), "main", !pick.records.length && !pick.propose), action("cancel", "Cancel", () => { this.choice = null; })));
        }
      }
      out.child(settingsGroup(null, rows, cx));
    }
    const decided = requests.filter(r => r.status !== "pending").reverse().slice(0, 10);
    if (decided.length) out.child(settingsGroup("Recent decisions", decided.map(r => setting({
      title: r.text ?? r.title, words: [r.status === "approved" ? "Approved" : "Declined", r.list, name(clients.find(c => c.id === r.client))].join(" · "),
    }, cx)), cx));
    return out;
  }
}
