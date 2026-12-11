// What a `spaces://` link opened from outside does (a browser, Shortcuts, Raycast, a bookmarklet, another app). The
// kernel keeps a pairing link (`spaces://pair#…`) for itself and hands every other one to the window as `link` on the
// bus, `{ url, from }` (`src/links.rs`). Any web page can open such a link, so it is untrusted: what it says is never
// run, never written to the data, and never sent to the agent as an instruction here.
//
// By default one kind does something: `spaces://space/<id>` opens the space `<id>`, if there is one, as the sidebar
// does. Every other link is ignored. To make a link do more ("spaces://add?item=milk" adds to the shopping list), add
// a case to `route`; check what it carries before acting on it, and ask the person first for anything that writes.
//
// `spaces://share?u=<a shared link>` keeps that link in the Shared space and opens it there, drawn live in the
// window: it is what "Open in Spaces" on a link's page opens. It only names a page to read, never anything to do.
//
// `route` returns what the window does: `{ open: "<space id>" }`, `{ shared: "<link>" }`, or `null` for nothing.

/** A space's id, as its folder under spaces/ is named. */
const SPACE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * What a link does. `spaces` are the ids of the published spaces.
 * @param {string} url @param {readonly string[]} spaces @returns {{ open: string } | { shared: string } | null}
 */
export function route(url, spaces) {
  const share = /^spaces:\/\/share\/?\?u=([^&#]+)$/i.exec(String(url ?? ""));
  if (share !== null && spaces.includes("shared")) {
    let link = "";
    try {
      link = decodeURIComponent(share[1]);
    } catch {}
    return /^https:\/\/[a-z0-9.-]+(?::\d+)?\/s\/[A-Za-z0-9_-]{16,64}\/?#[A-Za-z0-9_-]{20,}$/.test(link) ? { shared: link } : null;
  }
  const match = /^spaces:\/\/space\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(String(url ?? ""));
  if (match === null) return null;
  const id = match[1].toLowerCase();
  return SPACE_ID.test(id) && spaces.includes(id) ? { open: id } : null;
}
