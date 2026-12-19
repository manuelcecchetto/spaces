// Project only a fresh authorized response. Keep the source item (including its
// revision) attached, never use a display label or an array position to edit.
export const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const scalar = v => ["string", "number", "boolean"].includes(typeof v);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function project(items, prefs = {}) {
  const fields = new Set(), values = new Set(), groups = new Map();
  let total = 0, checked = 0;
  for (const item of items) {
    const v = item.value;
    if (v === undefined) continue;
    total++;
    const obj = isRecord(v);
    const pairs = obj ? Object.entries(v).filter(([, value]) => scalar(value)) : [];
    for (const [k] of pairs) if (k) fields.add(k);
    const done = obj && v.done === true;
    if (done) checked++;
    if (prefs.match) {
      const match = pairs.find(([k]) => k === prefs.match);
      const encoded = match && JSON.stringify(match[1]);
      if (encoded) values.add(encoded);
      if (prefs.equals && prefs.equals !== encoded) continue;
    }
    if ((prefs.filter === "open" && done) || (prefs.filter === "done" && !done)) continue;
    const label = obj ? [prefs.label, "title", "name", "label"].filter(Boolean)
      .map(k => Object.hasOwn(v, k) && scalar(v[k]) ? String(v[k]) : "").find(Boolean) || item.key
      : String(scalar(v) ? v : item.key);
    const group = pairs.find(([key]) => key === prefs.group)?.[1];
    const name = group === undefined ? "" : String(group);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ item, label, done, canCheck: obj && (v.done === undefined || typeof v.done === "boolean") });
  }
  const rank = new Map((prefs.order ?? []).map((name, i) => [name, i]));
  const names = [...groups.keys()].sort((a,b) =>
    (rank.get(a) ?? rank.size) - (rank.get(b) ?? rank.size) || compare(a.toLowerCase(), b.toLowerCase()));
  if (prefs.sort) for (const rows of groups.values()) {
    rows.sort((a,b) => (prefs.sort === "desc" ? -1 : 1) * compare(a.label.toLowerCase(), b.label.toLowerCase()));
  }
  return { values: [...values].sort(), fields: [...fields].sort(), total, checked, sections: names.map(name => ({ name, rows: groups.get(name) })) };
}

export function tick(row) {
  if (!row.canCheck) throw Error("Not a checklist record");
  const { key, version, value } = row.item;
  return { key, version, value: { ...value, done: !row.done } };
}
