// The bridge between a space's web page and the app. It runs in the page, not in the window: a page includes it
// first in its <head> with `<script src="spaces.js"></script>`, and the brain serves this file there
// (`brain/src/pages.ts`). The page's errors (thrown, unhandled, `console.error`) go where the agent reads the
// views' errors, `app_errors`. Everything else is on `window.spaces`:
//
//   spaces.space                         the id of the space the page belongs to
//   spaces.data.get(key)                 the app's data, the same values the views and the agent read and write
//   spaces.data.set(key, value)
//   spaces.data.add(key, ...records)
//   spaces.data.edit(key, edits)         changes records of a list by id, in one commit: [{ id, set?, remove? }]
//   spaces.data.follow(key, onValue)     onValue(value) now and after every change, whoever made it; returns a stop
//   spaces.data.about(key)               who changed it last and when: { by, at } or null; `by` is "host", a device's
//                                       id or the brain's own work ("agent:<chat>", "update:<space>")
//   spaces.changes(onValue)              every change of the data as it happens: onValue({ n, recent: [{ n, key, by,
//                                       at }] }) with the newest few; returns a stop
//   spaces.me()                          the device the page is shown on: { id, name, profile }, id "host" for this Mac
//   spaces.agent.here(prompt, { shown, files, fresh })  work in the space's conversation, as a view's agent.here: the
//                                       agent is told the words are the page's; `files` are uploads (or their `src`);
//                                       resolves with the conversation's id
//   spaces.files.keep(name, data)        keeps a Blob, ArrayBuffer or string the page made (a recording, a picture) as an
//                                       upload, at most 100 MB: { name, src, url, path, image, size }, which data and
//                                       agent.here can carry
//   spaces.files.pick({ multiple })      the system's dialog: [{ name, url, src, path, from, image, size }], where
//                                       `url` loads it in the page and `from` is the person's own file
//   spaces.files.url(src)                the address of an upload kept in the data as its `src`
//   spaces.files.save(path, data)        writes a Blob, ArrayBuffer or string: a bare name goes to Downloads, a path
//                                       only beside a file the person picked or dropped; an existing file is kept (the
//                                       new one is "name 2.jpg"), unless { replace: true } on the very file picked;
//                                       resolves with the path
//   spaces.files.reveal(path)            shows in Finder a file the page saved or was handed
//   spaces.theme                         the app's look: { dark, page, colors, series, font, mono, radius }
//   spaces.onTheme(handler)              handler(theme) when it changes, after the CSS variables changed
//
// The app's look is also on the page as CSS variables, set on <html> before the page draws: --page (the sheet's
// colour, for the background), --fg, --muted, --faint, --accent, --line, --panel, --raised, --hover and the
// others of `theme.js`, --series-0 to --series-5, --font, --mono, and --radius-<name> in px.

(() => {
  const script = /** @type {HTMLScriptElement} */ (document.currentScript);
  const base = new URL(script.src);
  // A page of another computer is loaded from a scheme of the app's own (`src/pages_proxy.rs`), whose origin a URL
  // does not say: the root is cut from the address as it is written.
  const root = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/[^/?#]+/i.exec(script.src)?.[0] ?? `${base.origin}/${base.pathname.split("/")[1]}`;
  const space = /\/spaces\/([^/]+)\/web\//.exec(location.pathname)?.[1] ?? "";

  // A missing receipt is not a refusal. Never resend a mutation: its caller checks the saved data (for an append,
  // the stable record ids), or the destination file, before deciding whether another save is needed.
  async function request(path, options, saving = false) {
    let answer, response;
    try {
      response = await fetch(`${root}/${path}`, options);
      answer = await response.json();
      if (response.status === 502 || response.status === 504 || (response.ok && !("result" in answer)))
        throw new Error(answer?.error ?? "No reply from the Mac");
    } catch (cause) {
      if (!saving) throw cause;
      const error = new Error("Save not confirmed. Check what was saved before trying again.", { cause });
      error.name = "SaveOutcomeUnknown";
      throw error;
    }
    if (!response.ok) throw new Error(answer.error);
    return answer.result;
  }

  function call(method, params, saving = false) {
    return request(`call/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params ?? {}),
    }, saving);
  }

  async function add(key, ...records) {
    try {
      return await call("data.add", { key, records: records.map((record) => record ?? null) }, true);
    } catch (error) {
      if (error.name === "SaveOutcomeUnknown" && records.length && records.every(record => typeof record?.id === "string" && record.id)) {
        // A read can confirm presence, not *which* append committed or the length it returned. Do not invent a receipt.
        const list = await call("data.get", { key }).catch(() => null);
        if (Array.isArray(list)) {
          const ids = new Set(list.map(record => record?.id));
          const present = records.filter(record => ids.has(record.id)).length;
          if (present) error.message = `Save not confirmed. ${present} of ${records.length} requested records already present. Do not add them again.`;
        }
      }
      throw error;
    }
  }

  // JSON leaves out a field that is undefined, and with it what was expected of it: that it is not set.
  const expected = (request) => ({ ...request, expect: JSON.parse(JSON.stringify(request.expect ?? [], (_, value) => (value === undefined ? null : value))) });

  const url = (src) => `${root}/${src}`;
  const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const handlers = [];

  function apply(theme) {
    const style = document.documentElement.style;
    style.setProperty("--page", theme.page);
    for (const [name, value] of Object.entries(theme.colors ?? {})) style.setProperty(`--${kebab(name)}`, value);
    (theme.series ?? []).forEach((value, index) => style.setProperty(`--series-${index}`, value));
    style.setProperty("--font", theme.font);
    style.setProperty("--mono", theme.mono);
    for (const [name, value] of Object.entries(theme.radius ?? {})) style.setProperty(`--radius-${kebab(name)}`, `${value}px`);
    style.colorScheme = theme.dark ? "dark" : "light";
    spaces.theme = theme;
  }

  // Follows go over one WebSocket (`follows` in the brain's pages.ts): WebKit opens at most six connections to the
  // page server for all pages together, and a follow by plain requests holds one until the value changes, so a few
  // follows left no page room to load its files. Where no socket opens (a window of another computer, whose proxy
  // passes plain requests only), one bounded request carries the whole set of follows.
  const follows = new Map();
  let socket = null;
  // Nor over a scheme of the app's own, which is no place a socket opens to.
  let sockets = typeof WebSocket === "function" && /^https?:/.test(root);
  let next = 1;
  function connect() {
    if (socket !== null || !sockets) return;
    let opened = false;
    const ws = new WebSocket(`${root.replace(/^http/, "ws")}/follow`);
    socket = ws;
    ws.onopen = () => {
      opened = true;
      for (const [id, one] of follows) ws.send(JSON.stringify({ id, topic: one.topic, rev: one.rev }));
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      const one = follows.get(message.id);
      if (one === undefined || message.error !== undefined) return;
      one.rev = message.rev;
      one.onValue(message.value);
    };
    ws.onclose = () => {
      socket = null;
      if (!opened) {
        // No socket here: the proxy carries plain requests.
        sockets = false;
        pollChanged();
        return;
      }
      if (follows.size > 0) setTimeout(connect, 1000);
    };
  }

  let polling = false;
  let held;
  function pollChanged() {
    held?.abort(); // Include new subscriptions immediately, and stop waiting when none remain.
    if (polling) return;
    polling = true;
    queueMicrotask(async () => {
      try {
        while (follows.size) {
          const batch = [...follows].map(([id, { topic, rev }]) => ({ id, topic, rev }));
          const controller = new AbortController();
          held = controller;
          try {
            const results = await request("follow", { method: "POST", body: JSON.stringify(batch), signal: controller.signal });
            for (const { id, rev, value, error } of results) {
              const one = follows.get(id);
              if (!one) continue;
              if (error !== undefined) { follows.delete(id); report(error); continue; }
              one.rev = rev;
              try { one.onValue(value); } catch (error) { report(error); }
            }
          } catch {
            if (!controller.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1000));
          } finally {
            held = undefined;
          }
        }
      } finally {
        polling = false;
      }
    });
  }

  function watch(topic, onValue) {
    const id = next++;
    follows.set(id, { topic, rev: 0, onValue });
    if (!sockets) pollChanged();
    else if (socket === null) connect();
    else if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id, topic, rev: 0 }));
    return () => {
      if (!follows.delete(id)) return;
      if (!sockets) pollChanged();
      else if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id, stop: true }));
    };
  }

  // A scheme of the app's own is handed a Blob's request with no body at all (WebKit, seen 2026-12-05: a kept file
  // arrived as 0 bytes), so there the bytes are sent as they are.
  const plain = /^https?:/.test(root);
  async function post(path, body, saving = false) {
    if (!plain && body instanceof Blob) body = await body.arrayBuffer();
    return request(path, { method: "POST", body }, saving);
  }

  const spaces = {
    space,
    theme: null,
    data: {
      get: (key) => call("data.get", { key }),
      set: (key, value) => call("data.set", { key, value: value ?? null }, true),
      add,
      edit: (key, edits) => call("data.edit", { key, edits }, true),
      insert: (key, record) => call("data.insert", { key, record }, true),
      commit: (request) => call("data.commit", expected(request), true),
      about: (key) => call("data.about", { key }),
      follow: (key, onValue) => watch(`data/${key}`, onValue),
    },
    changes: (onValue) => watch("changes", onValue),
    me: () => call("remote.me", {}),
    agent: {
      here: (prompt, options) =>
        post(
          "here",
          JSON.stringify({
            space,
            prompt,
            ...(options?.shown ? { shown: options.shown } : {}),
            ...(options?.fresh ? { fresh: true } : {}),
            files: (options?.files ?? []).map((file) => (typeof file === "string" ? file : file.src)),
          }),
        ),
    },
    files: {
      pick: async (options) => (await call("files.pick", options ?? {})).map((file) => ({ ...file, url: url(file.src) })),
      url,
      async save(path, data, options) {
        const body = data instanceof Blob ? data : new Blob([data]);
        const query = new URLSearchParams({ path, ...(options?.replace ? { replace: "1" } : {}) });
        return post(`save?${query}`, body, true);
      },
      async keep(name, data) {
        const kept = await post(`keep?${new URLSearchParams({ name })}`, data instanceof Blob ? data : new Blob([data]), true);
        return { ...kept, url: url(kept.src) };
      },
      async reveal(path) {
        await fetch(`${root}/reveal?${new URLSearchParams({ path })}`, { method: "POST" });
      },
    },
    onTheme(handler) {
      handlers.push(handler);
    },
    /** The view's, when the app's look changed. */
    retheme(theme) {
      apply(theme);
      for (const handler of handlers) handler(theme);
    },
  };

  // What goes wrong in the page is told to the app, a few lines at a time.
  let pending = [];
  function report(line) {
    pending.push(String(line));
    if (pending.length > 1) return;
    setTimeout(() => {
      const lines = pending.splice(0);
      fetch(`${root}/log`, { method: "POST", body: JSON.stringify({ space, lines }) }).catch(() => undefined);
    }, 200);
  }
  addEventListener("error", (event) => {
    const where = event.filename ? ` (${event.filename.split("/").pop()}:${event.lineno})` : "";
    report(`${event.message}${where}`);
  });
  addEventListener("unhandledrejection", (event) => report(`unhandled: ${event.reason?.stack ?? event.reason}`));
  const error = console.error.bind(console);
  console.error = (...parts) => {
    report(parts.map((part) => (part instanceof Error ? (part.stack ?? part.message) : typeof part === "string" ? part : JSON.stringify(part))).join(" "));
    error(...parts);
  };

  const told = /(?:^#|&)theme=([^&]*)/.exec(location.hash)?.[1];
  if (told !== undefined) {
    try {
      apply(JSON.parse(decodeURIComponent(told)));
    } catch {
      // A page opened without the view's look keeps the browser's.
    }
  }
  window.spaces = spaces;
  // Pages written while the app was called pigna-spaces call it by that name.
  window.pigna = spaces;
})();
