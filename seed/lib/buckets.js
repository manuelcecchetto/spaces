// Civil days, not local instants. Never turn a blank cell into zero.
const DAY = 86400000;
export function day(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return null;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && iso(time) === value ? time : null;
}
const iso = time => new Date(time).toISOString().slice(0, 10);

// A finite window ends on the newest dated row, including a row without a measurement.
// Keep original objects through filtering and grouping: the editor needs their true IDs.
export function buckets(records, { measure, group, date, days }) {
  const daily = date && group === date;
  const dated = daily || days > 0;
  let end = null;
  if (dated) for (const record of records) {
    const t = day(record[date]);
    if (t !== null && (end === null || t > end)) end = t;
  }
  const start = end !== null && days ? end - (days - 1) * DAY : null;
  const groups = new Map();
  function bucket(key) {
    if (!groups.has(key)) groups.set(key, { key, rows: [], value: null });
    return groups.get(key);
  }
  if (daily && start !== null) {
    for (let t = end; t >= start; t -= DAY) bucket(iso(t));
  }
  let missing = 0;
  for (const record of records) {
    if (dated) {
      const t = day(record[date]);
      if (t === null) { missing++; continue; }
      if (start !== null && t < start) continue;
    }
    const key = group ? record[group] ?? null : null;
    const bin = bucket(key);
    const value = measure ? record[measure] : 1;
    if (!Number.isFinite(value)) { missing++; continue; }
    bin.rows.push(record);
    bin.value = (bin.value ?? 0) + Math.round(value * 100);
  }
  const bins = [...groups.values()];
  for (const bin of bins) if (bin.value !== null) bin.value /= 100;
  if (daily) bins.sort((a,b) => day(b.key) - day(a.key));
  else bins.sort((a,b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return { bins, missing, start: start === null ? null : iso(start), end: end === null ? null : iso(end) };
}
