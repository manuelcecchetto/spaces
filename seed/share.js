// Share…: a space as a link anyone can open, from its row's menu (`row-menus.js`). The dialog says what the link
// will carry before it exists (`shares.preview`: the data, what visitors may do with it, what looks private), lets the
// person pick how people use it, makes it (`shares.create`), and copies it. The links of this space are listed under
// it, each with who came, and can be paused or taken back. Links go through share.usespaces.app unless Settings names another relay.
//
// A dialog is a function over the state it closes over (a view made for it is released before it draws), so this is
// `openShare(...)` with a plain state object; each answer redraws it with `window.refresh()`, rare enough to be cheap.
// It reads `shares/list` once per change it makes (seed/brain/shares.mjs owns it). How a link behaves for visitors is
// the relay's page (share/relay/web in the repository).

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { call } from "brain";
import { data } from "./lib/brain.js";
import { ago } from "./lib/format.js";
import { segmented } from "./parts.js";
import { mono, radius, space, tone, type } from "./theme.js";
import { dialogActions, dialogButton, icon } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */

export const MODES = [
  { id: "watch", label: "Watch", glyph: "eye", words: "People see it live as it changes. What they tap stays with them." },
  { id: "collect", label: "Collect", glyph: "inbox", words: "A form: each person's answers land in this space. Nobody sees anyone else's." },
  { id: "review", label: "Review", glyph: "message-square", words: "People pin comments on it and vote for or against it. The space itself stays as it is." },
  { id: "coedit", label: "Co-edit", glyph: "users", words: "Everyone with the link changes it together, live, with names and cursors." },
];

/**
 * Opens Share… for a space. `look` is `{ colors, shadows }` of the window that asks.
 * @param {{ space: string, name: string }} entry @param {{ colors: any, shadows: any }} look
 */
export function openShare(entry, look) {
  look = { ...look, dark: look.colors === tone({ theme: () => ({ is_dark: true }) }) };
  const state = {
    // Until the first preview answers: then the mode the space's share.json starts its links on (a game: Co-edit).
    mode: "watch",
    /** @type {any} */ preview: null,
    loading: true,
    making: false,
    /** @type {string | null} */ error: null,
    /** @type {any[]} */ shares: [],
    /** @type {string | null} */ copied: null,
    /** @type {Record<string, string>} */ live: {},
  };
  const redraw = () => window.refresh();
  const fail = (/** @type {any} */ error) => ((state.error = String(error?.message ?? error)), redraw());
  const links = async () => {
    const all = await data.get("shares/list");
    state.shares = Array.isArray(all) ? all : [];
    state.live = (await call("watch", { topic: "shares/state", rev: 0 }).catch(() => null))?.value?.live ?? {};
    redraw();
  };
  let first = true;
  const load = () => {
    state.loading = true;
    state.error = null;
    call("shares.preview", first ? { space: entry.space } : { space: entry.space, mode: state.mode })
      .then((preview) => ((state.preview = preview), first && preview?.mode && (state.mode = preview.mode), (first = false)))
      .catch(fail)
      .finally(() => ((state.loading = false), redraw()));
  };
  const make = () => {
    state.making = true;
    state.error = null;
    redraw();
    call("shares.create", { space: entry.space, mode: state.mode })
      .then((made) => {
        state.copied = made.id;
        return links();
      })
      .catch(fail)
      .finally(() => ((state.making = false), redraw()));
  };
  const act = (/** @type {string} */ method, /** @type {any} */ params) => void call(method, params).then(links).catch(fail);
  load();
  void links();
  window.open_dialog(() => shareDialog(entry, look, state, { load, make, act, redraw }));
}

/** @param {{ space: string, name: string }} entry @param {{ colors: any, shadows: any }} look @param {any} state @param {any} on */
function shareDialog(entry, look, state, on) {
  const colors = look.colors;
  const chosen = MODES.find((one) => one.id === state.mode) ?? MODES[0];
  const mine = state.shares.filter((/** @type {any} */ one) => one.space === entry.space && !one.revoked).reverse();
  const relay = state.preview?.relay;
  const line = (/** @type {string} */ glyph, /** @type {string} */ words, /** @type {string} */ ink = colors.muted) =>
    h_flex()
      .gap(space.sm)
      .items_start()
      .child(div().pt(2).text_color(ink).child(icon(glyph, 14)))
      .child(div().flex_1().min_w_0().whitespace_normal().text_size(type.small).line_height(1.4).text_color(ink).child(words));
  const rules = /** @type {Record<string, string>} */ ({ read: "seen", edit: "changed by anyone", collect: "answers added, never shown" });
  return v_flex()
    .w(440)
    .gap(space.md)
    .child(div().text_size(15).font_semibold().text_color(colors.fg).child(`Share ${entry.name}`))
    .child(
      segmented(
        "share-mode",
        MODES.map((one) => ({ id: one.id, label: one.label })),
        state.mode,
        (/** @type {string} */ id) => {
          state.mode = id;
          on.load();
          on.redraw();
        },
        // `segmented` reads only the theme from a cx: the dark or light of the window that opened the dialog.
        /** @type {any} */ ({ theme: () => ({ is_dark: look.dark }) }),
      ),
    )
    .child(line(chosen.glyph, chosen.words, colors.fg))
    .child(
      v_flex()
        .gap(6)
        .p(space.md)
        .rounded(radius.control)
        .bg(colors.wash)
        .child(div().text_size(type.small).font_medium().text_color(colors.muted).child("The link will carry"))
        .when(state.loading, (el) => el.child(div().text_size(type.small).text_color(colors.faint).child("Looking…")))
        .when(!state.loading && state.preview !== null, (el) =>
          el
            .child(line("database", state.preview.keys.length === 0 ? "No data: only how the space looks." : state.preview.keys.map((/** @type {any} */ one) => `${one.key} (${rules[one.rule] ?? one.rule})`).join(", ")))
            .when(Boolean(state.preview.pick?.name), (el) => el.child(line("file", `Only “${state.preview.pick?.name}”: the other ones stay here.`)))
            .when(state.preview.pictures > 0, (el) => el.child(line("image", `${state.preview.pictures} ${state.preview.pictures === 1 ? "picture" : "pictures"}`)))
            .children(state.preview.flagged.map((/** @type {any} */ one) => line("triangle-alert", `${one.key} holds ${one.count === 1 ? one.what : `${one.count}× ${one.what}`} (${one.sample}).`, colors.warn)))
            .child(line("lock", `Sealed with a key that is only in the link: ${String(state.preview.relay ?? "the relay").replace(/^https?:\/\//, "")} keeps what it cannot read.`)),
        ),
    )
    .when(state.error !== null, (el) => el.child(line("circle-alert", state.error ?? "", colors.bad)))
    .when(mine.length > 0, (el) =>
      el.child(
        v_flex()
          .gap(space.xs)
          .child(div().text_size(type.small).font_medium().text_color(colors.muted).child("Links of this space"))
          .children(mine.map((/** @type {any} */ one) => linkRow(one, look, state, on))),
      ),
    )
    .child(
      dialogActions([
        dialogButton(look, { id: "share-close", label: "Done", onClick: () => void window.close_dialog() }),
        dialogButton(look, {
          id: "share-make",
          label: state.making ? "Making…" : `Make a ${chosen.label} link`,
          glyph: "link",
          kind: "main",
          disabled: state.making || state.loading || state.preview === null,
          onClick: () => on.make(),
        }),
      ]),
    );
}

/** One link: its mode, whether it is live, who came, and copy, pause and take back. */
function linkRow(/** @type {any} */ one, /** @type {any} */ look, /** @type {any} */ state, /** @type {any} */ on) {
  const colors = look.colors;
  const live = state.live[one.id];
  const mode = MODES.find((m) => m.id === one.mode) ?? MODES[0];
  const said = [
    mode.label,
    one.paused ? "paused" : live === "on" ? "live" : "connecting",
    one.visitors ? `${one.visitors} here now` : null,
    one.writes ? `${one.writes} ${one.writes === 1 ? "change" : "changes"} from people` : null,
    `made ${ago(one.created)} ago`,
  ]
    .filter(Boolean)
    .join(" · ");
  return h_flex()
    .w_full()
    .gap(space.sm)
    .items_center()
    .py(4)
    .child(div().size(8).flex_none().rounded_full().bg(one.paused ? colors.faint : live === "on" ? colors.ok : colors.warn))
    .child(
      v_flex()
        .flex_1()
        .min_w_0()
        .child(div().truncate().text_size(type.small).font_family(mono).text_color(colors.fg).child(String(one.url ?? "").replace(/#.*/, "#…")))
        .child(div().truncate().text_size(type.small).text_color(colors.muted).child(said)),
    )
    .child(
      dialogButton(look, {
        id: `share-copy-${one.id}`,
        label: state.copied === one.id ? "Copied" : "Copy",
        holds: ["Copied"],
        onClick: (/** @type {any} */ _event, /** @type {Context} */ cx) => {
          cx.write_to_clipboard(one.url);
          state.copied = one.id;
          on.redraw();
        },
      }),
    )
    .child(dialogButton(look, { id: `share-pause-${one.id}`, label: one.paused ? "Resume" : "Pause", onClick: () => on.act("shares.update", { id: one.id, paused: !one.paused }) }))
    .child(dialogButton(look, { id: `share-revoke-${one.id}`, label: "Take back", onClick: () => on.act("shares.revoke", { id: one.id }) }));
}
