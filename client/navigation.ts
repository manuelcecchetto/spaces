// Optional example. All preferences belong to this client. No authority calls for order or removal.
import type { Connection, Session } from "../brain/src/connections/session.ts";
type Pin = { space: string; name: string; order: number };
const local = (link: Connection) => link as Connection & { pins?: Pin[] };
export const decorate = (link: Connection) => ({ pins: local(link).pins ?? [] });
export async function navigate(reader: Session, c: Record<string, unknown>): Promise<unknown> {
  if (c.op === "place") {
    const { link, space, name } = await reader.place(c);
    const pins = (local(link).pins ??= []);
    const old = pins.find((p) => p.space === space);
    if (old) old.name = name;
    else pins.push({ space, name, order: Date.now() });
    reader.save();
    return space;
  }
  if (c.op === "up") {
    const pins = reader.state.links
      .flatMap((l) => (local(l).pins ?? []).map((p) => ({ p, l })))
      .sort((a, b) => a.p.order - b.p.order);
    const at = pins.findIndex(({ p, l }) => l.anchor === c.anchor && l.room === c.room && p.space === c.space);
    if (at > 0) {
      pins.splice(at - 1, 0, ...pins.splice(at, 1));
      pins.forEach(({ p }, i) => (p.order = i));
      reader.save();
    }
    return null;
  }
  if (c.op === "unplace") {
    const l = reader.state.links.find((x) => x.room === c.room && x.anchor === c.anchor);
    if (!l) throw Error("Unknown source");
    local(l).pins = local(l).pins?.filter((p) => p.space !== c.space);
    reader.save();
    return null;
  }
  return reader.act(c);
}
