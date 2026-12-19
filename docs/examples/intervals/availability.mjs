// Scheduling policy lives here. Times on the connection are instants; preferred
// hours and date-only calendar rows are wall times on this computer.
const minute = 60000;
const pad = n => String(n).padStart(2, "0");
function local(day, time) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  const [y,m,d] = day.split("-").map(Number), [h,i] = time.split(":").map(Number);
  const a = new Date(y,m-1,d,h,i);
  // A skipped or repeated wall time needs an explicit offset.
  const matches = t => t.getFullYear() === y && t.getMonth() === m-1 && t.getDate() === d &&
    t.getHours() === h && t.getMinutes() === i;
  const shift = new Date(+a+86400000).getTimezoneOffset() - a.getTimezoneOffset();
  return matches(a) && !(shift && matches(new Date(+a+shift*minute))) ? +a : NaN;
}
export function event(row) {
  const instant = v => typeof v === "number" && Number.isSafeInteger(v) && v >= 1e12 ? v :
    typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) :
    local(row?.date, v);
  const a = instant(row?.start), b = instant(row?.end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) throw Error("Check the dates in your busy sources.");
  return [a,b];
}
export function free({date,from,to,buffer}, rows, now = Date.now()) {
  const a = local(date,pad(from)+":00"), b = local(date,pad(to)+":00");
  if (!(a < b)) throw Error("Choose valid start and end hours.");
  let cursor = Math.max(a, (Math.floor(now/minute)+1)*minute);
  const out = [];
  for (const [start,end] of rows.map(event).sort((x,y) => x[0]-y[0])) {
    const until = Math.min(b, (Math.floor(start/minute)-buffer)*minute);
    if (cursor < until) out.push([cursor,until]);
    cursor = Math.max(cursor,(Math.ceil(end/minute)+buffer)*minute);
  }
  if (cursor < b) out.push([cursor,b]);
  return out;
}
export const contains = (windows,[a,b]) => windows.some(([x,y]) => x <= a && b <= y);
export const interval = (start,minutes) => [start,start+minutes*minute];
export function choices({windows:[mine,theirs],minutes}, now = Date.now()) {
  const out = [];
  if (minutes) for (const [a,b] of mine) for (const [x,y] of theirs) {
    for (let t = Math.max(a,x); t+minutes*minute <= Math.min(b,y); t += 15*minute)
      if (t > now) out.push(t);
  }
  return out;
}
export function stamp(t) {
  const d = new Date(t), offset = -d.getTimezoneOffset();
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"  "+pad(d.getHours())+":"+pad(d.getMinutes())+
    " UTC"+(offset < 0 ? "−" : "+")+pad(Math.floor(Math.abs(offset)/60))+":"+pad(Math.abs(offset)%60);
}
export function label([a,b]) {
  const x = stamp(a), y = stamp(b);
  if (x.slice(18) !== y.slice(18)) return x+" – "+y;
  return x.slice(0,17)+" – "+(x.slice(0,10) === y.slice(0,10) ? y.slice(12) : y);
}
