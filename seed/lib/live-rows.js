// Only root catalogue pins opt in. Entries are transient human navigation, never saved pins or local IDs.
export function liveRows(cx, browse, linked, on) {
  let groups = new Map();
  function refresh(cx) {
    if (!linked()) return;
    for (const [anchor, group] of groups) {
      if (group.busy) continue;
      group.busy = true;
      cx.spawn(async cx => {
        let spaces = [];
        try {
          const result = await browse({ op: "browse", anchor });
          spaces = result.items.filter(i => i.kind === "space").map(i => ({
            kind: "brain", anchor, item: i.id, name: i.title, rowKey: JSON.stringify([anchor, i.id]),
          }));
          group.partial = result.more;
          group.failed = false;
        } catch { group.failed = true; }
        group.busy = false;
        if (groups.get(anchor) !== group) return;
        group.items = linked() ? spaces : [];
        cx.notify();
      });
    }
  }
  function reset(pins, cx) {
    groups = new Map();
    for (const pin of pins) {
      if (!pin.within && pin.kind === "brain" && !pin.item && !groups.has(pin.anchor))
        groups.set(pin.anchor, { id: pin.id, items: [] });
    }
    refresh(cx);
  }
  on(cx, "link", (event, cx) => {
    if (event?.up === false) {
      for (const [key, group] of groups) groups.set(key, { id: group.id, items: [], failed: true });
      cx.notify();
    } else if (event?.up) refresh(cx);
  });
  cx.timer.every(30000, refresh);
  return { reset, rows(pins) {
    return pins.filter(p => !p.within).flatMap(pin => {
      const group = groups.get(pin.anchor);
      if (!group || group.id !== pin.id) return [pin];
      const suffix = group.failed ? " · Unavailable" : group.partial ? " · Partial" : "";
      return [{ ...pin, label: pin.name + suffix }, ...group.items];
    });
  } };
}
