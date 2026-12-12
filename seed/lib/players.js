// Players of a game that is played on this Mac, on paired devices and by anyone with a Co-edit link (Yahtzee,
// Minigolf). Whoever opens the game is someone: `remote.me` answers "host" on this Mac, a device's id on a paired
// device, and `visitor-<id>` in a link's browser (the same on every visit, with the visitor's name and animal).
//
// A game keeps who sits in two objects keyed by id, never an array, so two people joining at once both land (a
// visitor's change reaches the Mac as a merge of the fields it changed):
//   seats:  { [id]: <ms when they sat down> }        who plays next game, in that order
//   people: { [id]: { name, animal?, colour? } }    how to draw them for everyone, links included
// When a game starts, `players` (an array, the turn order) is made from the seats by the one who pressed Start.

import { div, image } from "gpui-kit";
import { call } from "brain";
import { Button, h_flex, v_flex } from "gpui-base";
import { radius, space, tone, type } from "../theme.js";
import { icon, pressed } from "../ui.js";
import { action } from "../parts.js";

/** @typedef {{ id: string, name: string, animal?: string, colour?: string, photo?: string }} Player */

const ANIMALS = new Set(["otter", "fox", "panda", "frog", "owl", "axolotl", "red-panda", "capybara", "penguin", "hedgehog", "koala", "sloth", "octopus", "raccoon", "tiger", "narwhal"]);

/**
 * Everyone this Mac can seat, by device id: itself ("host") and each paired device, from the `remote/host` and
 * `remote/devices` topics. (Kept here, not borrowed from Slack, so a game's link carries none of Slack's data.)
 * @param {any} host @param {any} devices @returns {Map<string, { id: string, name: string, connected: boolean, profile: any }>}
 */
export const devicesOf = (host, devices) => {
  const all = new Map();
  all.set("host", { id: "host", name: host?.name ?? "This Mac", connected: true, profile: host?.profile ?? {} });
  for (const one of Array.isArray(devices) ? devices : []) all.set(one.id, { id: one.id, name: one.name ?? "A device", connected: Boolean(one.connected), profile: one.profile ?? {} });
  return all;
};

/** Who is playing in this window. @returns {Promise<Player>} */
export async function whoAmI() {
  try {
    const me = await call("remote.me");
    if (typeof me?.id !== "string") return { id: "host", name: "This Mac" };
    const profile = me.profile ?? {};
    return {
      id: me.id,
      name: typeof me.name === "string" && me.name ? me.name : me.id === "host" ? "This Mac" : "A player",
      ...(ANIMALS.has(profile.animal) ? { animal: profile.animal } : {}),
      ...(typeof profile.colour === "string" ? { colour: profile.colour } : {}),
      ...(typeof (profile.tile ?? profile.photo) === "string" && !String(profile.tile ?? profile.photo).startsWith("/") ? { photo: profile.tile ?? profile.photo } : {}),
    };
  } catch {
    return { id: "host", name: "This Mac" };
  }
}

/** The seated ids, in the order they sat down. @param {any} seats @returns {string[]} */
export const seated = (seats) =>
  Object.entries(seats && typeof seats === "object" ? seats : {})
    .filter(([, at]) => typeof at === "number")
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id);

/** The game with `me` sat down (and drawn as they are now). @template T @param {T & { seats?: any, people?: any }} game @param {Player} me @returns {T} */
export const sitDown = (game, me) => ({
  ...game,
  seats: { ...(game.seats ?? {}), [me.id]: game.seats?.[me.id] ?? Date.now() },
  people: { ...(game.people ?? {}), [me.id]: { name: me.name, ...(me.animal ? { animal: me.animal } : {}), ...(me.colour ? { colour: me.colour } : {}) } },
});

/** The game with `id` stood up. @template T @param {T & { seats?: any }} game @param {string} id @returns {T} */
export const standUp = (game, id) => {
  const seats = { ...(game.seats ?? {}) };
  delete seats[id];
  return { ...game, seats };
};

/**
 * Someone as the game draws them: what they told the game when they sat down, else what this window knows of the
 * device (`devices`: the Slack `people` map), else a stand-in.
 * @param {string} id @param {any} people @param {Map<string, any>} [devices] @returns {Player}
 */
export const person = (id, people, devices) => {
  const told = people?.[id];
  const device = devices?.get(id);
  const photo = device?.profile?.tile ?? device?.profile?.photo;
  return {
    id,
    name: told?.name ?? device?.name ?? (id.startsWith("visitor-") ? "A visitor" : "A player"),
    ...(told?.animal ? { animal: told.animal } : {}),
    ...(told?.colour ? { colour: told.colour } : {}),
    ...(typeof photo === "string" ? { photo } : {}),
  };
};

/** A colour of the theme's series for someone, steady across windows. @param {Player} who @param {string[]} series */
export const colourOf = (who, series) => {
  let hash = 0;
  for (const char of who.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return series[hash % series.length];
};

/** Up to two letters. @param {string} name */
const initials = (name) => {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
};

/**
 * A face: their photo on this Mac, their animal in a link (the set every copy has in `assets/people`), else their
 * initials on their colour. @param {Player} who @param {number} size @param {any} colors
 */
export const face = (who, size, colors) => {
  const animal = who.animal && ANIMALS.has(who.animal) ? who.animal : null;
  if (who.photo) return image(who.photo).flex_none().size(size).rounded(radius.control);
  if (animal) return div().flex_none().size(size).rounded(radius.control).bg(colors.wash).overflow_hidden().child(image(`assets/people/${animal}.png`).size(size));
  return div()
    .flex_none()
    .size(size)
    .flex()
    .items_center()
    .justify_center()
    .rounded(radius.control)
    .bg(colourOf(who, colors.series))
    .text_color(colors.onAccent)
    .text_size(Math.max(type.small - 2, Math.round(size * 0.4)))
    .font_semibold()
    .child(initials(who.name));
};

/**
 * Who plays, as a card and a Start button: whoever is seated, then you (press to join), then, on this Mac, the paired
 * devices it can seat. Only you stand yourself up, except on this Mac, which can stand anyone up.
 * @param {{ game: { seats: any, people: any }, me: string | null, self: Player | null, all: Map<string, any>, max: number,
 *   noun: string, glyph: string, onToggle: (id: string, cx: any) => void, onStart: (ids: string[], cx: any) => void }} spec
 * @param {any} cx
 */
export function lobby({ game, me, self, all, max, noun, glyph: mark, onToggle, onStart }, cx) {
  const colors = tone(cx);
  const seats = seated(game.seats);
  const host = me === "host";
  const devices = host ? [...all.keys()].filter((id) => id !== "host" && !seats.includes(id)) : [];
  const ids = [...seats, ...(me !== null && !seats.includes(me) ? [me] : []), ...devices];
  const full = seats.length >= max;
  const rows = ids.map((id, at) => {
    const seat = seats.indexOf(id);
    const mine = id === me;
    const who = mine && self ? self : person(id, game.people, all);
    const can = mine || host;
    const device = all.get(id);
    const under = mine ? (id.startsWith("visitor-") ? "You, from a link" : "You, on this device") : id.startsWith("visitor-") ? "From a link" : device ? (device.connected ? "Online" : "Offline") : "Playing";
    const end =
      seat >= 0
        ? h_flex().flex_none().items_center().gap(6).text_size(type.ui).text_color(colors.accent).child(icon("check", 14)).child(`Player ${seat + 1}`)
        : mine
          ? div().flex_none().px(10).h(26).flex().items_center().rounded(radius.control).bg(full ? colors.wash : colors.accent).text_size(type.ui).font_medium().text_color(full ? colors.muted : colors.onAccent).child(full ? "Full" : "Join")
          : div().flex_none().text_size(type.ui).text_color(colors.faint).child("Not playing");
    return (can ? Button.new(`player-${id}`).cursor_pointer().hover((style) => style.bg(colors.hover)).active(pressed).on_click((_event, cx) => onToggle(id, cx)) : h_flex().id(`player-${id}`))
      .flex()
      .justify_start()
      .items_center()
      .gap(12)
      .w_full()
      .h(52)
      .px(12)
      .when(at > 0, (el) => el.border_t(1).border_dashed().border_color(colors.line))
      .child(face(who, 30, colors))
      .child(
        v_flex()
          .flex_1()
          .min_w_0()
          .items_start()
          .child(div().truncate().text_size(type.body).text_color(colors.fg).child(who.name))
          .child(div().text_size(type.small).text_color(colors.muted).child(under)),
      )
      .child(end);
  });
  const count = seats.length;
  const meSeated = me !== null && seats.includes(me);
  return v_flex()
    .w_full()
    .gap(space.lg)
    .child(
      v_flex()
        .gap(4)
        .child(div().text_size(type.title).font_semibold().text_color(colors.fg).child("Who plays?"))
        .child(div().text_size(type.ui).text_color(colors.muted).child(`Each device, and everyone with a link, is a ${noun}: up to ${max}.`)),
    )
    .child(v_flex().w_full().rounded(radius.box).border(1).border_color(colors.edge).bg(colors.panel).overflow_hidden().children(rows))
    .child(
      h_flex().child(
        meSeated || host
          ? action({ id: "start", label: count === 0 ? "Start game" : count === 1 ? "Start a solo game" : `Start with ${count} players`, glyph: mark, kind: "ink", disabled: count === 0, onClick: (_event, cx) => onStart(seats, cx) }, cx)
          : div().text_size(type.ui).text_color(colors.muted).child("Join to play, or watch."),
      ),
    );
}
