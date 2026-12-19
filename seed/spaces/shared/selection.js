// Documents have no section IDs. Pair only unique matches, never array positions.
// Keep ambiguous replacements and order-dependent insertions intact.
export function selection(page, draft, skipped) {
  const before = page.document, after = draft.document;
  const changes = [];
  function take(label, detail) {
    const keep = !skipped.includes(changes.length);
    changes.push({ label, detail, keep });
    return keep;
  }
  const doc = { ...before };
  for (const key of ["title", "layout"])
    if (before[key] !== after[key] && take(key === "title" ? "Space name" : "Shared layout", before[key] + " → " + after[key]))
      doc[key] = after[key];

  const a = before.sections, b = after.sections;
  const key = s => JSON.stringify([s.kind, s.title, s.text]);
  if (a.map(key).join() !== b.map(key).join()) {
    const pairs = new Map(), used = new Set();
    for (const by of [key, s => JSON.stringify([s.kind, s.title]), s => JSON.stringify([s.kind, s.text])]) {
      const left = a.filter(s => !pairs.has(s)), right = b.filter(s => !used.has(s));
      for (const old of left) {
        const matches = s => by(s) === by(old);
        const found = right.filter(matches);
        if (found.length === 1 && left.filter(matches).length === 1) {
          pairs.set(old, found[0]);
          used.add(found[0]);
        }
      }
    }
    const removed = a.filter(s => !pairs.has(s)), added = b.filter(s => !used.has(s));
    const moved = a.filter(s => pairs.has(s)).some((s, i) => pairs.get(s) !== b.filter(x => used.has(x))[i]);
    // Do not let a subset accidentally reuse a heading from another section.
    const ambiguous = [a, b].some(list => new Set(list.map(s => s.title)).size !== list.length)
      || a.some(old => b.some(next => next.title === old.title && next !== pairs.get(old)));
    if (ambiguous || (added.length && removed.length)) {
      if (take("Replace sections together", "No unique match for every edit. Keep the sections and their order together."))
        doc.sections = b;
    } else {
      const chosen = new Map();
      for (const [old, next] of pairs) {
        const rename = old.title !== next.title;
        const use = key(old) !== key(next) && take(rename ? "Rename heading" : "Edit " + old.title,
          rename ? old.title + " → " + next.title : "Replace the section text");
        chosen.set(next, use ? next : old);
      }
      const deleted = removed.filter(s => take("Remove " + s.title));
      const order = moved && take(added.length ? "Reorder and insert sections" : "Reorder sections",
        added.length ? "New positions depend on the new order." : b.map(s => s.title).join(" → "));
      const inserted = moved ? (order ? added : []) : added.filter(s => take("Add " + s.title));
      // Retained deletions stay in their old slots while surviving sections permute.
      const sorted = b.filter(s => used.has(s)).map(s => chosen.get(s));
      doc.sections = added.length && (!moved || order)
        ? b.filter(s => used.has(s) || inserted.includes(s)).map(s => chosen.get(s) ?? s)
        : a.filter(s => !deleted.includes(s)).map(s => pairs.has(s) ? (order ? sorted.shift() : chosen.get(pairs.get(s))) : s);
    }
  }
  let takeProgram = false;
  if (page.program && draft.program) {
    const left = page.program.files, right = draft.program.files;
    const files = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(k => left[k] !== right[k]);
    if (files.length) takeProgram = take("Portable view", files.join(", ") + " · Keep all dependent modules together.");
  }
  return { changes, document: doc, takeProgram };
}
