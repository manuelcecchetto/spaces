// window.ui/source-pins: [{id, name, within?, anchor, kind: "space" | "brain" | "shared", item?, room?, space?}].
// within is absent for a root pin, a space ID for an inset, or @ID for a sidebar child.
// Owned by this home's window, never by a space. No invitation, content or permission belongs here.
export const PIN_KEY = "window.ui/source-pins";
export const validName = (/** @type {unknown} */ name) => typeof name === "string" && !!name.trim() && name.trim().length <= 60 && !/[\r\n]/.test(name);

// Only the explicit source coordinates travel to a placement. In particular a list entry's model flag
// must not survive as cached authority. Item IDs are opaque, not paths or local navigation destinations.
export function pinRecord(id, ref, name, within) {
  const { kind, anchor } = ref;
  if (!anchor || !validName(name)) throw Error("Missing connection or name");
  const pin = { id, kind, anchor, name: name.trim(), ...(within ? { within } : {}) };
  if (kind === "shared" && ref.room && ref.space) return { ...pin, room: ref.room, space: ref.space };
  if (kind === "brain") return ref.item ? { ...pin, item: ref.item } : pin;
  if (kind === "space") return pin;
  throw Error("Unknown connection");
}

export function pinsOf(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(p => {
    if (!p || typeof p.id !== "string" || !p.id || typeof p.anchor !== "string" ||
        [p.item, p.room, p.space, p.within].some(v => v != null && typeof v !== "string")) return [];
    try { return [pinRecord(p.id, p, p.name, p.within)]; } catch { return []; }
  });
}

// Shared documents already arrive through the home’s validated connections topic. Require the exact
// lineage, never an old snapshot, another connection with the same name or an installed executable view.
export function sharedPage(links, ref) {
  const link = links?.find(l => l.anchor === ref.anchor && l.id === ref.room);
  if (!link || link.error || link.paused) return null;
  const page = link.room?.spaces?.find(s => s.id === ref.space);
  return page ? { page, room: link.room, layout: link.layouts?.[page.id] ?? "shared" } : null;
}

/** @param {(command: any) => Promise<any>} sources @param {any} ref @param {string | null} [item] */
export async function humanRead(sources, ref, item = null) {
  const { anchor } = ref;
  if (ref.kind !== "brain" && ref.kind !== "space") throw Error("Not a live source");
  let id = item ?? ref.item;
  if (id == null) {
    const catalogue = await sources({ op: "browse", anchor });
    if (ref.kind === "brain") return catalogue;
    // The transport, not the UI, names the sole item in a single-original grant.
    if (catalogue.items.length !== 1 || catalogue.items[0].kind !== "space") throw Error("Original unavailable");
    id = catalogue.items[0].id;
  }
  const result = await sources({ op: "read", anchor, id });
  if (result.item.id !== id) throw Error("Item changed");
  return result;
}
