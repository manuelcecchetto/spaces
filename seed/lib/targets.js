// Only a relative builder site can leave the window. Never a stack, label, input,
// screenshot, sibling key, or the local signatures used to detect replacements.
export function sites(stack) {
  const result = [];
  for (const line of stack.replaceAll("\\", "/").split("\n")) {
    const match = /\/(?:live|app|seed)\/([\w./-]+\.js)(?:\?[^)]*?)?:(\d+)(?::(\d+))?\)?$/.exec(line);
    if (!match || match[1].includes("..")) continue;
    const site = match[1] + ":" + match[2] + (match[3] ? ":" + match[3] : "");
    if (!result.includes(site)) result.push(site);
  }
  return result.slice(0, 5);
}

export function tree(rows) {
  const visible = [], counts = new Map();
  for (const row of rows) {
    row.up = rows[row.parent];
    row.sites = sites(row.origin);
    row.hidden = row.up?.hidden || row.key === "target-shield";
    if (row.hidden) continue;
    row.anchor = row.key || row.up?.anchor;
    row.path = JSON.stringify([row.kind, row.sites]);
    row.n = (counts.get(row.path) ?? 0) + 1;
    counts.set(row.path, row.n);
    row.children = [];
    row.up?.children.push(row);
    if (row.w > 0 && row.h > 0 && row.kind !== "Scrollbar" && row.sites.length) visible.push(row);
  }
  // An ordinal alone is unsafe: if the first row disappears, the second
  // becomes the first. Compare the selected subtree and unkeyed repetitions.
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.hidden) continue;
    row.signature = [row.key, row.fingerprint, row.children.map(child => child.signature)];
    row.count = counts.get(row.path);
  }
  return visible;
}

export const hit = (nodes, { x, y }) => nodes.slice().reverse().find(row =>
  row.x <= x && x < row.x + row.w && row.y <= y && y < row.y + row.h);

export function resolve(nodes, row) {
  if (!row) return undefined;
  const candidate = nodes.find(r => r.path === row.path && r.n === row.n);
  return candidate && identity(candidate) === identity(row) ? candidate : undefined;
}

export function identity(row) {
  let group = row;
  while (!group.key && group.up?.count > 1) group = group.up;
  return JSON.stringify([row.path, row.anchor, row.n, row.count, group.signature]);
}

export function describe(row) {
  const key = /^[\w:.-]{1,100}$/.test(row.anchor ?? "") ? row.anchor : undefined;
  return { kind: row.kind, sites: row.sites, key, instance: row.n, total: row.count };
}
