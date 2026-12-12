// What a space says about its own row in the sidebar, read from its `main.js` by the window (`load` in main.js). Every
// export is optional, and a space that exports none of them has the row it always had.
//
//   export const order = 1;                                   // where it stands among the spaces beside it (and ⌘1–⌘9)
//   export const badge = "inbox/unread";                      // the value of a data key: a count, or a state
//   export const badge = { key: "ci/run", value: (run) => (run?.failed ? "bad" : null) };   // worked out from it
//   export const actions = [                                  // first in its row's menu (a right click)
//     { label: "New entry", icon: "plus", go: { space: "journal", page: "entry", title: "New entry" } },
//     { label: "Run tests", icon: "flask-conical", command: "test" },        // a command of its commands.json
//     { label: "Ask for a summary", icon: "sparkles", emit: { name: "notch", value: "open" } },
//   ];                                                        // or a function giving such a list when the menu opens
//   export const notch = false;                               // no notch over it; or { place: "top-left" | "top" | "top-right" }
//   export const drops = true;                                // takes what is dropped on the window itself (`attach`)
//
// `order` can be said in its SPACE.md as well (`order: 1`), which wins. These are plain functions, so the brain's tests
// run them (brain/test/rows.test.ts).

/** The states a badge can be, drawn as a dot of the theme's colour of that name. */
export const STATES = ["ok", "warn", "bad", "accent"];

/**
 * The spaces in sidebar order: those with an `order` first, lowest first, then the others as they came (by id). The
 * list is not changed. @template {{ id: string }} T @param {T[]} spaces @param {(id: string) => number | null | undefined} orderOf
 * @returns {T[]}
 */
export function ordered(spaces, orderOf) {
  const rank = (/** @type {T} */ entry) => {
    const value = orderOf(entry.id);
    return typeof value === "number" && Number.isFinite(value) ? value : Infinity;
  };
  return spaces
    .map((entry, at) => ({ entry, at, rank: rank(entry) }))
    .sort((a, b) => (a.rank === b.rank ? a.at - b.at : a.rank < b.rank ? -1 : 1))
    .map((one) => one.entry);
}

/**
 * What a module's `badge` follows: `{ key, value }` with `value` a function of the key's value, or undefined.
 * @param {unknown} badge @returns {{ key: string, value: (value: any) => unknown } | undefined}
 */
export function badgeSource(badge) {
  if (typeof badge === "string" && badge.includes("/")) return { key: badge, value: (value) => value };
  if (badge !== null && typeof badge === "object" && typeof (/** @type {any} */ (badge).key) === "string") {
    const value = /** @type {any} */ (badge).value;
    return { key: /** @type {any} */ (badge).key, value: typeof value === "function" ? value : (one) => one };
  }
  return undefined;
}

/**
 * What a badge draws, from what its source gave: a count (a whole number above 0, "99+" past 99), a state (a dot), a
 * few words (cut to 12 characters), or nothing (0, null, false, an empty word, anything else).
 * @param {unknown} shown @returns {{ count: string } | { state: string } | { text: string } | null}
 */
export function badgeOf(shown) {
  if (typeof shown === "number") return Number.isFinite(shown) && shown >= 1 ? { count: shown > 99 ? "99+" : String(Math.floor(shown)) } : null;
  if (typeof shown !== "string" || shown.trim() === "") return null;
  if (STATES.includes(shown)) return { state: shown };
  const text = shown.trim();
  return { text: text.length > 12 ? `${text.slice(0, 11)}…` : text };
}

/**
 * A module's `actions` as menu items, each with what it does: `go` (a link, as `go` in bus.js), `emit` (a bus message
 * `{ name, value }`), or `command` (the name of a command of the space's commands.json, with `inputs`). An item with
 * no label or nothing to do is left out, and so is the whole list when it is not one.
 * @param {unknown} actions
 * @returns {{ label: string, glyph: string, go?: object, emit?: { name: string, value?: unknown }, command?: string, inputs?: Record<string, unknown>, confirm?: string }[]}
 */
export function rowActions(actions) {
  let list = actions;
  if (typeof list === "function") {
    try {
      list = list();
    } catch (error) {
      console.error(`a space's actions failed: ${/** @type {any} */ (error)?.message ?? error}`);
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (item === null || typeof item !== "object" || typeof item.label !== "string" || item.label === "") return [];
    const glyph = typeof item.icon === "string" ? item.icon : "circle-dot";
    const confirm = typeof item.confirm === "string" ? { confirm: item.confirm } : {};
    if (item.go !== null && typeof item.go === "object") return [{ label: item.label, glyph, go: item.go, ...confirm }];
    if (item.emit !== null && typeof item.emit === "object" && typeof item.emit.name === "string") return [{ label: item.label, glyph, emit: item.emit, ...confirm }];
    if (typeof item.command === "string") {
      const inputs = item.inputs !== null && typeof item.inputs === "object" ? item.inputs : {};
      return [{ label: item.label, glyph, command: item.command, inputs, ...confirm }];
    }
    return [];
  });
}

/**
 * Where the notch stands over the space, from its module's `notch`: "none" for `false`, else "top" (the middle, as it
 * comes), "top-left" or "top-right". @param {unknown} notch @returns {"none" | "top" | "top-left" | "top-right"}
 */
export function notchPlace(notch) {
  if (notch === false) return "none";
  const place = notch !== null && typeof notch === "object" ? /** @type {any} */ (notch).place : undefined;
  return place === "top-left" || place === "top-right" ? place : "top";
}

/**
 * Where files dropped or pasted on the window go, as the `attach` message main.js sends: the section of Settings in
 * sight; a space that says `drops` while its notch is closed; else the notch over the open space, the conversation's
 * field, or home's. "nowhere" when nothing there takes them (a space with no notch that does not say `drops`, or a
 * section of the app's own, `taking: false`), which main.js says instead of dropping them without a word.
 * @param {{ section?: string, taking?: boolean, space?: string, drops?: boolean, notch?: string, notchOpen?: boolean, chat?: number }} where
 * @param {unknown[]} files
 */
export function dropTo(where, files) {
  if (where.section !== undefined) return where.taking === false ? { to: "nowhere", files } : { to: "settings", section: where.section, files };
  if (where.space !== undefined && where.drops === true && where.notchOpen !== true) return { to: "space", space: where.space, files };
  if (where.space !== undefined && where.notch === "none") return { to: "nowhere", files };
  return { to: where.space !== undefined ? "notch" : where.chat === undefined ? "home" : "chat", files };
}

/**
 * One pass per revision, not one search through the old list per chat and another per sidebar row.
 * Only a conversation that finished out of sight gets a new unread mark.
 * @template {{ id: number, space?: string, busy: boolean }} T
 * @param {T[]} list @param {Map<number, T>} before @param {number | undefined} shown @param {Set<number>} unread
 */
export function indexChats(list, before, shown, unread) {
  /** @type {Map<number, T>} */
  const byId = new Map();
  /** @type {Set<string>} */
  const busySpaces = new Set();
  let icons = false;
  for (const chat of list) {
    byId.set(chat.id, chat);
    if (chat.space !== undefined) {
      icons = true;
      if (chat.busy) busySpaces.add(chat.space);
    }
    if (before.get(chat.id)?.busy && !chat.busy && shown !== chat.id) unread.add(chat.id);
  }
  return { byId, busySpaces, icons };
}

const CHAT_BATCH = 100;

/**
 * Filter first: the hundred newest conversations of this tab, not just its share of the global hundred.
 * One extra match tells us to offer Show older. Resolve a space's ancestry only once per list.
 * @template {{ space?: string }} T
 * @param {T[]} chats @param {number | undefined} limit @param {string | undefined} root @param {(id: string) => string} topOf
 * @returns {{ rows: T[], next?: number }}
 */
export function chatPage(chats, limit = CHAT_BATCH, root, topOf) {
  const rows = [];
  const matches = new Map();
  for (const chat of chats) {
    if (root !== undefined) {
      if (chat.space === undefined) continue;
      if (!matches.has(chat.space)) matches.set(chat.space, topOf(chat.space) === root);
      if (!matches.get(chat.space)) continue;
    }
    if (rows.length === limit) return { rows, next: limit + CHAT_BATCH };
    rows.push(chat);
  }
  return { rows };
}
