// Local host only. Keep the report out of the trail, watched topics and model input.
import { h_flex } from "gpui-base";
import { connections, dependencies, sources } from "./lib/brain.js";
import { go } from "./lib/bus.js";
import { space } from "./theme.js";
import { muted, page, setting, settingsGroup } from "./ui.js";

export function review(view, anchor, cx, change) {
  view.show("impact", cx);
  view.targetAnchor = anchor;
  view.report = view.swap = null;
  view.busy = true;
  cx.spawn(async cx => {
    try {
      if (change) await dependencies({ anchor, ...change });
      view.report = await dependencies({ op: "review", anchor });
      view.incoming = await sources({ op: "list" });
      if (change?.op === "layout") view.notice = "Layout moved. No shared document changed.";
      if (change?.op === "redirect") view.notice = "Pin redirected. Its name and position are unchanged.";
    } catch {
      view.notice = "Could not confirm the current state. Refresh before trying again.";
    }
    view.busy = false;
    cx.notify();
  });
}

function choices(view, pin, cx) {
  const swap = view.swap = { pin, targets: [] };
  if (pin.kind === "shared") {
    for (const link of view.links) {
      if (link.paused || link.error || !link.room || link.anchor === pin.anchor) continue;
      for (const s of link.room.spaces ?? []) {
        if (pin.layout && link.layouts?.[s.id]) continue;
        swap.targets.push({
          name: link.name, detail: s.document.title + " · " + s.id.slice(0,8), target: link.anchor, room: link.id, space: s.id,
        });
      }
    }
  } else {
    for (const link of view.incoming ?? []) {
      if (link.kind !== pin.kind || link.anchor === pin.anchor) continue;
      swap.targets.push({ name: link.name, detail: link.space ?? "Whole brain", target: link.anchor, browse: !!pin.item });
    }
  }
  cx.notify();
}

export function impact(view, act, back, cx) {
  const r = view.report, anchor = view.targetAnchor;
  const refresh = act("refresh-impact", "Refresh", cx => review(view, anchor, cx));
  const out = page(r?.name ?? "Dependencies", r ? "Dependencies · " + anchor.slice(0,8) : null, cx, { actions: [back] });
  if (view.busy) return out.child(muted("Checking…", cx));
  if (view.notice) out.child(muted(view.notice, cx));
  if (!r) return out.child(refresh);
  const line = (...children) => h_flex().flex_wrap().gap(space.sm).children(children.filter(Boolean));
  const row = (title, words, control) => setting({ title, words, control }, cx);
  const group = (title, rows) => { if (rows.length) out.child(settingsGroup(title, rows, cx)); };
  const swap = view.swap;
  if (swap) {
    const { pin, targets, chosen } = swap;
    const cancel = act("cancel-swap", "Cancel", cx => { view.swap = null; cx.notify(); });
    if (chosen) {
      group("Redirect " + pin.name + "?", [row(chosen.name, chosen.detail + " · " + chosen.target.slice(0,8))]);
      out.child(muted(pin.layout ? "Move only your layout preference. The original will use its shared layout." : "Only this pin changes. It will use the new source’s existing permissions. No records or permissions move.", cx));
      return out.child(line(cancel, act("redirect", pin.layout ? "Move layout" : "Redirect pin", cx => review(view, anchor, cx, {
        op: pin.layout ? "layout" : "redirect", layout: pin.layout, id: pin.id, kind: pin.kind, previousItem:pin.item, previousSpace:pin.space, target: chosen.target, room: chosen.room, space: chosen.space, item: chosen.item,
      }), "main")));
    }
    group("Choose a new source for " + pin.name, targets.map((t,i) => row(t.name, t.detail + " · " + t.target.slice(0,8),
      act("choose-"+i, t.browse ? "Browse" : "Choose", cx => {
        if (!t.browse) { swap.chosen = t; cx.notify(); return; }
        view.busy = true;
        cx.spawn(async cx => {
          try {
            const result = await sources({op:"browse",anchor:t.target});
            swap.targets = result.items.filter(item => item.kind === ({"s:":"space","c:":"chat","a:":"agent"})[pin.item.slice(0,2)])
              .map(item => ({ name:t.name, detail:item.title + " · " + item.id, target:t.target, item:item.id }));
            view.notice = result.more ? "Only the first part of the catalogue is available." : null;
          } catch { view.notice = "Source unavailable. Your pin hasn’t changed."; }
          view.busy = false;
          cx.notify();
        });
      }))));
    if (!targets.length) out.child(muted("No other matching source available. Your pin stays where it is.", cx));
    return out.child(cancel);
  }
  const live = r.status === "connected", disconnected = !live && r.status !== "host";
  const n = r.rows.length;
  const count = n + (n === 1 ? " dependency" : " dependencies");
  const chat = disconnected ? "New Chat can’t read from here." : !r.chat ? "No current access through New Chat." :
    "New Chat will lose access through this connection, including unpinned material.";
  group(null, [row((live ? "If you disconnect" : disconnected ? "Disconnected" : "Hosted here") + " · " + count,
    chat + " Other connections and past messages won’t change.", refresh)]);
  const shared = view.destinations.some(d => d.id === "shared");
  const link = view.links.find(l => l.anchor === anchor);
  const rows = r.rows.map(({kind, id, name, pin},i) => {
    const list = kind === "rule" || kind === "paused";
    const place = pin?.within && view.destinations.find(d => d.id === pin.within.replace(/^@/,""))?.name;
    const where = pin?.within ? (pin.within.startsWith("@") ? "Under " : "In ") + (place ?? pin.within) : "Sidebar";
    const label = kind === "layout" ? link?.room?.spaces?.find(s => s.id === id)?.document.title ?? "Saved layout · " + id.slice(0,8) : name;
    const words = {
      pin: where + " · " + (disconnected ? "Unavailable" : "Pin stays but won’t load"),
      placement: "Linked space · Stays in place without live content",
      layout: name + " · Layout needs the original connection",
      rule: "Private list · Updates stop. Last items and checks stay.",
      paused: "Private list · Already paused. Last items stay.",
      workflow: "Local checks and labels stop here.",
      copy: "The last recovery copy stays without updates.",
      jobs: "New jobs stop. Work already sent may finish.",
    }[kind];
    const open = act("open-dep-"+i, "Open", cx => {
      if (pin) view.open(pin,cx);
      else if (kind === "placement") go({space:id});
      else go({space:"shared",page:list?"lists":"workspace",id:list?id:kind==="layout"?r.room+"/"+id:r.room+"/access",title:list?"Private list":"Connection"});
    });
    return row(label, words, line((pin || kind === "placement" || shared) && open,
      (pin || (kind === "layout" && ["compact","reading","grouped"].includes(name))) &&
        act("swap-"+i, "Redirect…", cx => choices(view,pin ?? {kind:"shared",id,anchor,name:label,layout:name},cx))));
  });
  group("On this computer", rows);
  if (!n) out.child(muted("No saved pins, placements, layouts or rules found.", cx));
  if (live) {
    out.child(muted(r.room ? "Disconnect keeps these references. Reconnect to resume updates." :
      "Disconnect removes this connection. You’ll need a new invitation. Pins stay unavailable until redirected.",cx));
    out.child(act("disconnect", "Disconnect…", cx => {
      view.confirm({ op:"disconnect", anchor, version:r.version }, "Disconnect " + r.name + "?",
        count + " will remain here. Nothing will switch sources automatically. " +
        (r.room ? "You can reconnect later." : "You’ll need another invitation to reconnect."), "Disconnect", cx);
    }));
  } else if (r.status === "disconnected") {
    out.child(act("reconnect", "Reconnect", cx => {
      view.busy = true;
      cx.spawn(async cx => {
        try { await connections({op:"resume",room:r.room,anchor}); review(view,anchor,cx); }
        catch { view.busy = false; view.notice = "Couldn’t reconnect. Refresh to check the source."; cx.notify(); }
      });
    }));
  }
  return out;
}
