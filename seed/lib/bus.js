// Messages between views of the app. Any view sends one with `emit(name, value)`; a view that listens with
// `on(cx, name, handler)` handles it with its own `cx` and re-renders itself, whichever view sent it.
//
// They stay in this copy of the app (the `bus` host module, `src/bus.rs`): a press on a phone shows the space on
// that phone, at once, and not on the Mac. The agent showing the person what it made, and files dropped on the Mac's
// window, come from the brain and reach every copy. A view that waited on a promise another view resolves would wake
// up inside that view's turn, where `cx` speaks for the sender: `after` resolves in each view's own turn.
//
// Every message the window's own files send or handle, with its value. A space may send any of them, and listen to
// any of them; the ones marked (brain) also come from the brain to every window of it.
//
//   open        "<space id>", or { space, page?, id?, title? } (brain: the agent's show)   a space as a new trail (main.js)
//   go          { space?, page?, id?, title?, file?, line? }                              a link, one step deeper (main.js)
//   back        null                                                                      one step back, as ⌘[ (main.js)
//   select      <chat id>, or undefined for a new chat                                    a conversation in full (main.js, chat.js)
//   source-place { anchor, item, title }                                                  review a local pin for an item (main.js)
//   settings    undefined, "<section>" ("app", "model", "agent", "spaces", "phone", "data"), "space:<id>"   Settings (main.js)
//   onboarding  "open" | "close"                                                          the introduction (main.js)
//   here        { space, page, id, chat, … } (main.js sends it; the brain keeps it)       where the person is
//   beside      { space, chat: <id> | null } (brain, before its open)                     the conversation that comes along to a space
//   visit       { chat } (a notification's click)                                         a conversation, in its space's notch if it has one
//   notch       "open" | "close" | "type" | { text }                                      open the notch over the open space, close it,
//                                                                                         open it with the keyboard in its field, or with
//                                                                                         words put in that field (notch.js)
//   notch-shown true | false (notch.js sends it)                                          whether the notch over the space is open
//   type        "home" | "chat"                                                           the keyboard to that prompt field (composer.js)
//   draft       { place: "home" | "chat", text }                                          words put in that prompt field, not sent (composer.js)
//   new-in      { space, text } (notch.js)                                                a new conversation of a space in full (main.js)
//   keys        null                                                                      the keyboard back to the window, for its shortcuts
//   drop        [Upload] (brain: files dropped or pasted on the window)                   main.js routes them on as attach
//   drop-started { id, count }, drop-ended { id } (the host)                              files are being kept; main.js sends attaching
//   attaching   { to, id, count }, then { id, count: 0 }                                  that field shows `count` waiting tiles until then
//   attach      { to: "notch" | "home" | "chat", files: [Upload] }                        files for that prompt field (notch.js, composer.js)
//               { to: "space", space, files }                                             for a space that says `export const drops = true`
//               { to: "settings", section, files }                                        for the section of Settings in sight
//   unsent      { chat, text, files, place? } (lib/brain.js)                              a steer stopped before it was read, back to its field
//   chat-resolved { before: <local id>, chat: <id> } (lib/brain.js)                       a new conversation got its real id
//   chat-actions null (lib/brain.js)                                                      a send, stop or answer changed what views show
//   answer-confirmed { chat, question } (lib/brain.js)                                    an answer reached the brain
//   home-model id | null (composer.js)                                                 the model picked for the next new chat on home
//   action-error { text } (lib/brain.js)                                                  a send, stop or answer failed: main.js shows it
//   esc-armed   true | false (main.js)                                                    one Esc more stops the agent (chat.js says so)
//   tray-type   null (tray.js)                                                            the menu bar's panel opened: keyboard to its field
//   local:<key> <value> (lib/brain.js `local.set`)                                        a window's own value changed
//   link        { url, from } (src/links.rs)                                              a spaces:// link opened from outside, untrusted;
//                                                                                         main.js routes it with lib/links.js
//   link        { up: boolean } (the host)                                                the paired link changed; not a URL
//   mirrored    { commit } (the host)                                                     a quiet publish finished copying to this side
//   menu        { id } (src/native.rs)                                                    an item added with native.menus/dockMenu `message`
//   fix-view    { error } (src/kernel.rs)                                                 "Fix this" on a view that threw while drawn (main.js)
//   hotkey      { id } (src/native.rs)                                                    a shortcut of native.hotkeys, from any app
//   tray-menu   { id } (src/tray.rs)                                                      an item of native.trayMenu chosen
//   notification { space, chat, action, reply?, tag? } (src/notify.rs)                    a notification's button or reply
//   computers   null (src/kernel.rs)                                                      the Spaces this window can show changed (`computers()`)
//
// So a space can open its notch with the keyboard in it (`emit("notch", "type")`), hand the person's files to the
// agent there (`emit("attach", { to: "notch", files })`), or take a dropped file itself (`drops` and `attach`).

import { call } from "brain";
import { after, post } from "bus";
// As a whole: a window of an older Spaces (a phone or a PC not yet updated runs this same file) lacks the newer names.
import * as host from "host";

/**
 * Whether this window is a Spaces of its own served by another computer's brain: a phone, or a desktop connected to
 * one. The rule of the whole app: the brain holds the state, and the window the person presses in does the act. So
 * here a file opens on this device (`openFile`), a download lands in this device's Downloads, the file dialog is this
 * device's (`files.pick`), and what only makes sense on the brain's computer (its Finder, its settings file, its
 * macOS permissions) is not offered: `.when(!away(), …)`. The brain refuses a device that asks it to act on its own
 * computer, so nothing pressed here ever pops up there.
 */
export const away = () => (typeof host.away === "function" ? host.away() : host.phone() !== null || (host.connection?.() ?? null) !== null);

/** Whether the shown side can reach its brain. Older hosts have no link-state signal. */
export const linked = () => (typeof host.linked === "function" ? host.linked() : true);

/**
 * Device pairings, not shared-space membership. `show(id)` selects a host on a client-only window;
 * it cannot replace a personal home on current kernels. `showing` names the active side. `null` when
 * there is nothing to choose. A Spaces from before several pairings knows two sides only (`host.sides`), and is asked
 * that way.
 * @returns {{ showing: string, list: { id: string, name: string, kind: "here" | "there", connected: boolean, paired: boolean }[], show: (id: string) => void, forget: (id: string) => void } | null}
 */
export function computers() {
  if (typeof host.spaces === "function") {
    const { showing, list } = host.spaces();
    return { showing, list, show: (id) => host.show(id), forget: (id) => host.forget(id) };
  }
  const sides = typeof host.sides === "function" ? host.sides() : null;
  if (sides === null || sides.there === null) return null;
  return {
    showing: sides.showing,
    list: [
      { id: "here", name: "This computer", kind: "here", connected: true, paired: true },
      { id: "there", name: sides.there, kind: "there", connected: true, paired: true },
    ],
    show: (id) => host.switchTo(id === "here" ? "here" : "there"),
    forget: () => host.disconnect(),
  };
}

/** This window’s last place, captured before a chat press even if the brain cannot be reached. */
export let windowHere;

/** @param {string} name @param {any} [value] */
export function emit(name, value) {
  if (name === "here") windowHere = value;
  post(name, value ?? null);
  // Where the person is: the brain keeps it, so work started from a space knows the page.
  if (name === "here") call("ui.emit", { name, value: value ?? null });
}

/**
 * Follows a link: to a page of the space the person is on, to another space, or to a page of another space. The
 * window shows it as a step deeper, which the person goes back from with the button beside the sidebar's, or with
 * ⌘[. A page is the file `spaces/<space>/pages/<page>.js`, and its View is given `{ id }`.
 *
 *   go({ page: "day", id: day.id, title: "Day 2" })        // a page of this space
 *   go({ space: "calendar" })                              // another space
 *   go({ space: "calendar", page: "day", id: "2026-11-14", title: "Saturday" })
 *
 * `title` is what the way back calls it; without one, a page is called by its file's name and a space by
 * its own. @param {{ space?: string, page?: string, id?: string | number, title?: string }} to
 */
export const go = (to) => emit("go", to);

/**
 * Opens a file of the computer Spaces runs on in the app for it (a PDF in Preview, a document in Word), on the device
 * the person is at: there itself, or on a window of another device (`away`) a copy fetched and opened on that device.
 * Something that would run (an app, a script) is only shown in its folder. Rejects with a sentence when it cannot.
 * @param {string} path Full, from `~/`, or a kept upload's `src` (`uploads/…`). @returns {Promise<void>}
 */
export async function openHere(path) {
  if (!away()) return void (await call("files.open", { path }));
  // A phone shows the copy in QuickLook (`host.open`); one from before it could do nothing with it.
  if (host.phone() !== null && typeof host.share !== "function") throw new Error("Update Spaces on this iPhone to open files here.");
  if (typeof host.save !== "function") throw new Error("Update Spaces on this device to open files here.");
  const file = await call("files.read", { path });
  host.open(await host.save(file.name, file.data, "opened"));
}

/**
 * Offers a file of the computer Spaces runs on to the other apps of the phone the person is at (AirDrop, Mail, Save to
 * Files): the system's share sheet, with a copy fetched onto the phone. Resolves with `{ done, activity }`. Rejects on
 * a desktop, which has no share sheet a script opens. `host.share` takes words and addresses too.
 * @param {string} path Full, from `~/`, or a kept upload's `src`. @param {{ text?: string, url?: string }} [more]
 * @returns {Promise<{ done: boolean, activity: string | null }>}
 */
export async function shareHere(path, more = {}) {
  if (typeof host.share !== "function" || host.phone() === null) throw new Error("Sharing is for a phone.");
  const file = await call("files.read", { path });
  return host.share({ files: [await host.save(file.name, file.data, "opened")], ...more });
}

/** An error's sentence for the person, without the name of the call it came through ("`brain.call`: "). @param {any} error */
export const saying = (error) => String(error?.message ?? error).replace(/^`[^`]+`:\s*/, "");

/** `openHere` for a press: what goes wrong is said to the person (`action-error`). @param {string} path */
export const openFile = (path) =>
  void openHere(path).catch((error) => emit("action-error", { text: `Could not open ${path.split("/").pop() || path}: ${saying(error)}` }));

/**
 * A link's address as a file, when it is one: `/full/path`, `~/path` or `file://…`, with a line as `:12`, `:12:4`
 * or `#L12`. @param {string} url @returns {{ path: string, line?: number } | undefined}
 */
export function fileOf(url) {
  let text = url.trim().replace(/^<|>$/g, "");
  if (text.startsWith("file://")) text = text.slice("file://".length);
  if (!text.startsWith("/") && !text.startsWith("~/") && text !== "~") return undefined;
  let line;
  const hash = /#L(\d+)(?:-L?\d+)?$/.exec(text);
  if (hash !== null) ((line = Number(hash[1])), (text = text.slice(0, hash.index)));
  const colon = /:(\d+)(?::\d+)?$/.exec(text);
  if (line === undefined && colon !== null) ((line = Number(colon[1])), (text = text.slice(0, colon.index)));
  try {
    text = decodeURIComponent(text);
  } catch {
    // A path with a lone "%" is a path.
  }
  return { path: text, ...(line !== undefined ? { line } : {}) };
}

/**
 * What a link in markdown (the agent's answers) does when pressed. `space:<id>` opens that space as a step deeper,
 * `space:<id>/<page>/<record id>` a page of it (through `go`, so from a space it is a step deeper); a file (`/path`,
 * `~/path`, `file://`) opens in its app on the device the person is at (`openFile`); a web address goes
 * to the browser, as the text view would have sent it. `TextView.markdown(...).on_link_click(followLink)`.
 * @param {string} url @param {import("gpui-kit").Context} cx
 */
export function followLink(url, cx) {
  const file = fileOf(url);
  if (file !== undefined) return openFile(file.path);
  const match = /^spaces?:(?:\/\/)?([a-z0-9-]+)(?:\/([a-z0-9-]+)(?:\/(.+?))?)?\/?$/.exec(url.trim());
  if (match !== null) {
    const [, space, page, id] = match;
    return go({ space, page, id: id === undefined ? undefined : decodeURIComponent(id) });
  }
  if (/^https?:\/\//.test(url)) cx.open_url(url);
}

/** One step back along the trail, as the back button at the top does. */
export const back = () => emit("back");

/**
 * What each view listens to. One loop serves all the names a view asked for with the same `cx`: a loop for each held
 * two of the 1,024 tasks the runtime allows the whole window, some fifty names for the window alone and more for every
 * open chat, until nothing could start and views stopped drawing (2026-12-21).
 * @type {WeakMap<import("gpui-kit").Context, Set<{ name: string, handler: (value: any, cx: import("gpui-kit").Context) => void }>>}
 */
const listeners = new WeakMap();

/**
 * Handles every message of a name for as long as the view lives, then re-renders it. Call it from `init`.
 * @param {import("gpui-kit").Context} cx @param {string} name
 * @param {(value: any, cx: import("gpui-kit").Context) => void} handler
 */
export function on(cx, name, handler) {
  const mine = { name, handler };
  // Stops listening: nothing more reaches `handler`. The loop ends once nothing is listened to; cancelling its task
  // would not end it, for an `after` already waiting still answers.
  const cancel = () => void heard.delete(mine);
  let heard = listeners.get(cx);
  if (heard !== undefined && heard.size > 0) {
    heard.add(mine);
    return { cancel };
  }
  heard = new Set([mine]);
  listeners.set(cx, heard);
  const all = heard;
  cx.spawn(async (cx) => {
    /** The number of the last message handled. What was sent before the view existed is not for it. */
    let seen = (await after(-1)).n;
    while (all.size > 0) {
      const { n, recent } = await after(seen);
      let draw = false;
      for (const message of recent) {
        if (message.n <= seen) continue;
        for (const one of [...all]) {
          if (one.name !== message.name || !all.has(one)) continue;
          draw = true;
          // One handler that throws must not leave the view deaf to everything else.
          try {
            one.handler(message.value ?? undefined, cx);
          } catch (error) {
            console.error(`error handling "${message.name}": ${error?.stack ? `${error}\n${error.stack}` : error}`);
          }
        }
      }
      seen = n;
      // Only for a message of its own: the window listens to some fifty names, and drew itself again for every other.
      if (draw) cx.notify();
    }
  });
  return { cancel };
}
