// A shared space whose screen is a web page of its own (spaces/<id>/web/, such as Design): the link carries that
// page's files sealed like pictures, and this shows it in a frame over the renderer.
//
// The frame is sandboxed (scripts only, its own opaque origin), so it cannot read the link's key, this page's storage
// or the relay's room. Its files are served to it as blob: URLs made here from the opened bytes. Its own `spaces.js`
// (the app's bridge, which talks to the Mac's page server) is replaced by `bridge()` below: every call is a message
// to this page, which answers from the share's data, applies changes the way the space's views do (`change`), and
// tells the frame of every new value. What a page could do on the Mac but not here (pick or save files, ask the agent)
// says so.

/** The bridge a framed page gets as `window.spaces`, written as source: it runs inside the frame. */
function bridge(space, theme) {
  return `(() => {
  let n = 0; const waiting = new Map(); const follows = new Map(); const themeHandlers = [];
  const seen = new Map();
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = ++n;
    waiting.set(id, { resolve, reject });
    parent.postMessage({ spacesFrame: "call", id, method, params, seen: Object.fromEntries(seen) }, "*");
  });
  addEventListener("message", (event) => {
    const m = event.data; if (!m || event.source !== parent) return;
    if (m.n !== undefined) seen.set(m.key, m.n);
    if (m.spacesFrame === "answer") { const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.value); }
    if (m.spacesFrame === "value") for (const [id, one] of follows) if (one.key === m.key) one.onValue(m.value);
  });
  const kebab = (name) => name.replace(/[A-Z]/g, (l) => "-" + l.toLowerCase());
  const apply = (t) => { const s = document.documentElement.style; s.setProperty("--page", t.page);
    for (const [k, v] of Object.entries(t.colors || {})) s.setProperty("--" + kebab(k), v);
    (t.series || []).forEach((v, i) => s.setProperty("--series-" + i, v));
    s.setProperty("--font", t.font); s.setProperty("--mono", t.mono);
    for (const [k, v] of Object.entries(t.radius || {})) s.setProperty("--radius-" + kebab(k), v + "px");
    s.colorScheme = t.dark ? "dark" : "light"; spaces.theme = t; };
  let f = 0;
  const no = (what) => () => Promise.reject(new Error(what + " is not available in a shared link."));
  const spaces = {
    space: ${JSON.stringify(space)}, theme: null, shared: true,
    data: {
      get: (key) => ask("data.get", { key }),
      set: (key, value) => ask("data.set", { key, value: value === undefined ? null : value }),
      add: (key, ...records) => ask("data.add", { key, records }),
      edit: (key, edits) => ask("data.edit", { key, edits }),
      insert: (key, record) => ask("data.insert", { key, record }),
      commit: (request) => ask("data.commit", { ...request, expect: JSON.parse(JSON.stringify(request.expect ?? [], (_, v) => v === undefined ? null : v)) }),
      about: () => Promise.resolve(null),
      follow: (key, onValue) => {
        const id = ++f;
        follows.set(id, { key, onValue });
        ask("data.follow", { key }).then((v) => follows.has(id) && onValue(v));
        return () => {
          follows.delete(id);
          if (![...follows.values()].some(one => one.key === key)) ask("data.unfollow", { key });
        };
      },
    },
    changes: () => () => {},
    me: () => ask("remote.me", {}),
    agent: { here: no("Asking the agent") },
    files: { pick: no("Picking a file"), save: no("Saving a file"), keep: no("Keeping a file"), reveal: () => Promise.resolve(), url: (src) => src },
    onTheme: (h) => themeHandlers.push(h),
    retheme: (t) => { apply(t); for (const h of themeHandlers) h(t); },
  };
  addEventListener("pointermove", (e) => parent.postMessage({ spacesFrame: "pointer", x: e.clientX, y: e.clientY }, "*"), { capture: true, passive: true });
  apply(${JSON.stringify(theme)});
  window.spaces = spaces; window.pigna = spaces;
})();`;
}

/** The look a framed page is given (CSS variables), the app's dark or light, as `lib/page.js` gives it on the Mac. */
function look(dark) {
  const colors = dark
    ? { pane: "#1b1b1e", panel: "#232326", raised: "#ffffff14", hover: "#ffffff0d", wash: "#ffffff0f", sunken: "#00000038", menu: "#29292d", line: "#ffffff12", lineStrong: "#ffffff21", fg: "#ededf0", muted: "#a3a3ad", faint: "#6f6f7a", accent: "#5b8def", accentSoft: "#5b8def33", onAccent: "#ffffff", ok: "#5fd38d", okSoft: "#5fd38d1f", bad: "#ff6b6b" }
    : { pane: "#ffffff", panel: "#ffffff", raised: "#0000000d", hover: "#0000000a", wash: "#0000000a", sunken: "#00000008", menu: "#ffffff", line: "#00000012", lineStrong: "#0000001f", fg: "#1c1c1f", muted: "#62626a", faint: "#8e8e97", accent: "#2f6fe4", accentSoft: "#2f6fe42b", onAccent: "#ffffff", ok: "#1f9d55", okSoft: "#1f9d5517", bad: "#d93b3b" };
  return { dark, page: colors.pane, colors, series: dark ? ["#5b8def", "#74dcae", "#9d7bf5", "#f2c46d", "#e57bb8", "#56c9d6"] : ["#2f6fe4", "#1f9d55", "#d9822b", "#8f55d9", "#d9487a", "#1f9aa8"], font: '"Inter", -apple-system, system-ui, sans-serif', mono: "ui-monospace, Menlo, monospace", radius: { small: 6, control: 8, box: 12, card: 16, field: 20, bubble: 20 } };
}

const TYPES = { js: "text/javascript", css: "text/css", html: "text/html", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", json: "application/json", wasm: "application/wasm" };
const typeOf = (rel) => TYPES[rel.split(".").pop().toLowerCase()] ?? "application/octet-stream";

/**
 * Shows the page in a frame. `files`: { rel → bytes } of spaces/<id>/web/; `host`: { call(method, params, seen) → value, get(key) → { n, value },
 * follow(key, onValue) } from client.js. Gives the frame element.
 *
 * Everything goes into one document (`srcdoc`): an opaque frame may load nothing of this page's origin, blob: URLs
 * included. Scripts and styles are written in, fonts and pictures they name become data: URLs, and a script that was
 * `defer` runs at the end of the body, in order, as it would have.
 */
export function showPage(space, files, host) {
  const dec = new TextDecoder();
  const b64 = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };
  const dataUrl = (rel) => (rel in files ? `data:${typeOf(rel)};base64,${b64(files[rel])}` : null);
  const resolve = (from, path) => new URL(path, `https://x/${from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : ""}`).pathname.slice(1);
  /** A style sheet with what it names (fonts, pictures) written in. */
  const css = (rel) =>
    dec.decode(files[rel]).replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (all, _q, path) => {
      if (/^(data|blob|https?):/.test(path)) return all;
      const inside = dataUrl(resolve(rel, path));
      return inside ? `url("${inside}")` : all;
    });
  const safe = (text) => text.replace(/<\/(script|style)/gi, "<\\/$1");
  const deferred = [];
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  let index = dec.decode(files["index.html"])
    .replace(/<script\s+src=["']spaces\.js["']\s*><\/script>/, () => `<script>${safe(bridge(space, look(dark)))}</script>`)
    .replace(/<link\s+rel=["']stylesheet["']\s+href=["']([^"']+)["']\s*\/?>/g, (all, path) => (path in files ? `<style>${safe(css(path))}</style>` : all))
    .replace(/<script\s+src=["']([^"']+)["']\s*(defer)?\s*><\/script>/g, (all, path, defer) => {
      if (!(path in files)) return all;
      const tag = `<script>${safe(dec.decode(files[path]))}</script>`;
      if (defer) return (deferred.push(tag), "");
      return tag;
    })
    .replace(/(src=["'])([^"':]+)(["'])/g, (all, lead, path, end) => (dataUrl(path) ? lead + dataUrl(path) + end : all));
  index = /<\/body>/i.test(index) ? index.replace(/<\/body>/i, () => `${deferred.join("")}</body>`) : index + deferred.join("");
  const frame = document.createElement("iframe");
  frame.id = "page";
  frame.setAttribute("sandbox", "allow-scripts allow-modals allow-downloads");
  frame.srcdoc = index;
  document.body.append(frame);
  document.body.classList.add("framed");

  addEventListener("message", async (event) => {
    const m = event.data;
    if (event.source !== frame.contentWindow || !m || m.spacesFrame !== "call") return;
    let value = null;
    let error = null;
    try {
      const key = typeof m.params?.key === "string" ? m.params.key : null;
      if (key && (m.method === "data.get" || m.method === "data.follow")) {
        if (m.method === "data.follow") host.follow(key, item => frame.contentWindow?.postMessage({ spacesFrame: "value", key, ...item }, "*"));
        return frame.contentWindow?.postMessage({ spacesFrame: "answer", id: m.id, key, ...host.get(key) }, "*");
      }
      if (m.method === "data.unfollow") host.follow(key, null);
      else value = await host.call(m.method, m.params ?? {}, m.seen);
    } catch (cause) {
      error = String(cause?.message ?? cause);
    }
    frame.contentWindow?.postMessage({ spacesFrame: "answer", id: m.id, value: value ?? null, error }, "*");
  });
  return frame;
}
