// What the Shared space and lib/links.js both need: what a shared link looks like, and keeping one in shared/links.
// A link is https://<relay>/s/<room>#<key>; the room names it, so the same link kept twice is one row.

import { data } from "../../lib/brain.js";

/** A shared link's room, from its address. */
const ROOM = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/s\/([A-Za-z0-9_-]{16,64})\/?#([A-Za-z0-9_-]{20,})$/;

/** The link in some text (pasted, or carried by spaces://share?u=…), or null when there is none. @param {string} text */
export const linkOf = (text) => {
  const url = String(text ?? "").trim();
  return ROOM.test(url) ? url : null;
};

/** The id a link is kept under: its room. @param {string} url */
export const idOf = (url) => ROOM.exec(url)?.[1] ?? "";

/**
 * Keeps a link in shared/links, or marks one kept already as opened now. Gives its row.
 * @param {string} url @param {{ name?: string, space?: string, mode?: string }} [about]
 */
export async function keep(url, about = {}) {
  const id = idOf(url);
  const list = /** @type {any[]} */ ((await data.get("shared/links")) ?? []);
  const known = Array.isArray(list) ? list.find((one) => one?.id === id) : undefined;
  const now = Date.now();
  const told = Object.fromEntries(Object.entries(about).filter(([, value]) => typeof value === "string" && value !== "").map(([k, v]) => [k, v.slice(0, 120)]));
  if (known !== undefined) {
    await data.edit("shared/links", { id, set: { url, opened: now, ...told } });
    return { ...known, url, opened: now, ...told };
  }
  const link = { id, url, name: "Shared space", added: now, opened: now, ...told };
  if (!await data.insert("shared/links", link)) return keep(url, about);
  return link;
}

/** @param {string} url @param {string[]} spaces */
export async function destination(url, spaces) {
  const list = await data.get("shares/list");
  const canonical = (/** @type {string} */ value) => value.replace("/#", "#");
  const own = Array.isArray(list) && list.find((row) => typeof row?.url === "string" && canonical(row.url) === canonical(url) && spaces.includes(row.space));
  if (own) return own.page ? { space: own.space, page: own.page, id: own.pageId, title: own.title ?? own.name } : own.space;
  const link = await keep(url);
  return { space: "shared", page: "link", id: link.id, title: link.name };
}
