import { EditRequests } from "./edit-requests.js";
// The same content-only view in any local shell. A missing source never falls back to another space or to admin UI.
import { View } from "gpui-kit";
import { follow, connectionView } from "./brain.js";
import { linked } from "./bus.js";
import { page, setting } from "../ui.js";
import { renderPage, publishedView } from "./shared-document.js";

export class ConnectedSpace extends View {
  init(props, cx) {
    this.access = new EditRequests();
    this.source = props ?? {};
    this.pending = true;
    follow(cx, "connections", (links, cx) => {
      this.pending = false;
      const { anchor, space } = this.source;
      const link = (this.link = anchor && links?.find(l => l.anchor === anchor));
      const shared = (this.shared = link?.room?.spaces?.find(s => s.id === space));
      this.access.bind(link, shared);
      if (!shared?.program) {
        this.draw = this.still = this.stamp = this.error = null;
        return;
      }
      const args = { room: link.id, anchor, space, base: shared.version, revision: shared.data.revision, dark: cx.theme().is_dark };
      const grant = shared.grants.find(g => g.member === link.me && g.right === "write");
      const member = link.room.members.find(m => m.id === link.me);
      const scope = JSON.stringify([link.id, anchor, space, args.base, args.dark, link.me, member?.generation,
        member?.role, member?.until, member?.revoked, member?.limited, grant?.id, grant?.until]);
      const key = JSON.stringify([scope, args.revision, grant?.remaining]);
      if (this.stamp?.key === key) return;
      // Only a newer data revision under the same live grant can keep the previous picture.
      const keep = this.stamp?.scope === scope && args.revision > this.stamp.args.revision &&
        member && !member.revoked && !member.limited && grant?.id && !link.paused && !link.error && linked();
      this.open(cx, { key, scope, args }, keep);
    });
  }
  open(cx, stamp, keep = false) {
    // Never pair an old tree’s actions with the new stamp. Paint it without handlers until the new draw arrives.
    this.still = keep ? this.draw ?? this.still : null;
    this.stamp = stamp;
    this.draw = this.error = null;
    cx.spawn(async cx => {
      try {
        const draw = await connectionView(stamp.args);
        if (this.stamp === stamp) this.draw = draw;
      } catch {
        if (this.stamp === stamp) this.error = "This view could not be opened.";
      }
      if (this.stamp === stamp) this.still = null;
      cx.notify();
    });
  }
  press(cx, stamp, action, ids) {
    if (!linked() || this.busy || stamp !== this.stamp || !this.draw?.writable || this.error) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await connectionView({ ...stamp.args, action, ...(ids ? { ids } : {}) });
      } catch {
        if (this.stamp === stamp) this.error = "Change not confirmed. Refresh before trying again.";
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }
  render(cx) {
    const { link, shared, stamp, draw } = this;
    const out = page(this.source.name ?? "Space", link?.name, cx);
    if (!shared)
      return out.child(setting({ title: this.pending ? "Connecting…" : link?.paused ? "Disconnected" : "Source unavailable" }, cx));
    const layout = link.layouts?.[shared.id] ?? "shared";
    if (!shared.program || shared.document.sections.length) out.child(renderPage(shared.document, link.room, layout, cx));
    if (shared.program) {
      const enabled = draw?.writable && !this.busy && !this.error && linked();
      if (draw) out.child(publishedView(draw, link, layout, enabled ? (cx, n, ids) => this.press(cx, stamp, n, ids) : null, cx));
      else if (this.still && linked()) return out.child(publishedView(this.still, link, layout, null, cx));
      if (this.error)
        out.child(setting({ title: this.error, words: "Tap to refresh" }, cx).id("refresh-connected").cursor_pointer()
          .on_click((_, cx) => this.open(cx, { ...stamp })));
      else if (!draw || !linked() || !draw.writable)
        out.child(setting({ title: !linked() ? "Offline · showing the last view" : draw ? "Read only" : "Opening…" }, cx));
    }
    if (linked() && (!shared.program || (draw && !this.error))) this.access.append(out, link, shared, cx);
    return out;
  }
}
