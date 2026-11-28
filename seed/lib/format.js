// How the app writes times.

/** How long ago, in the fewest characters: "now", "9m", "2h", "3d". @param {number} at Milliseconds since the epoch. */
export function ago(at) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (60 * 24))}d`;
}

/**
 * Which part of the recent past a time is in, for grouping a list by it: "Today", "Yesterday", "This week" or
 * "Earlier". @param {number} at Milliseconds since the epoch.
 */
export function period(at) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight.getTime() - at) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  return "Earlier";
}

/** A length of time: "12s", "1m 05s". @param {number} ms */
export function span(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** The time of day: "14:05". @param {number} at Milliseconds since the epoch. */
export function clock(at) {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** A day as the data keeps it: "2026-11-14", in local time. @param {Date} [date] Today when left out. */
export function day(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The day `days` after a day (before it, when negative). @param {string} iso @param {number} days */
export function shiftDay(iso, days) {
  const [year, month, date] = iso.split("-").map(Number);
  return day(new Date(year, month - 1, date + days));
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A day as a person says it: "Today", "Tomorrow", "Yesterday", or "Sat 14 Nov". @param {string} iso */
export function dayName(iso) {
  const today = day();
  if (iso === today) return "Today";
  if (iso === shiftDay(today, 1)) return "Tomorrow";
  if (iso === shiftDay(today, -1)) return "Yesterday";
  const [year, month, date] = iso.split("-").map(Number);
  const words = `${DAYS[new Date(year, month - 1, date).getDay()]} ${date} ${MONTHS[month - 1]}`;
  return year === new Date().getFullYear() ? words : `${words} ${year}`;
}

/**
 * A number as a person reads it: "1,240", "78.4". The runtime has no locale data, so `toLocaleString` does not
 * group digits; use this. @param {number} value @param {number} [decimals] Digits after the point (0).
 */
export function number(value, decimals = 0) {
  const [whole, part] = Math.abs(value).toFixed(decimals).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${value < 0 ? "−" : ""}${grouped}${part === undefined ? "" : `.${part}`}`;
}

/**
 * A count with its noun, agreeing: plural(1, "run") is "1 run", plural(3, "run") "3 runs", plural(2, "entry", "entries")
 * "2 entries". Digits grouped as `number` does. @param {number} n @param {string} one @param {string} [many] The plural
 * when it is not `one` with an "s".
 */
export function plural(n, one, many) {
  return `${number(n)} ${n === 1 ? one : (many ?? `${one}s`)}`;
}
