// The window: the chrome on the glass (a sidebar with the conversations and the spaces, and over an open space the
// notch, `notch.js`), and the sheet that shows the one that is open. Settings takes the same two places: while it is open the sidebar
// lists its sections, and the sheet shows the one chosen (`settings.js`).
//
// A space is a directory under `spaces/` whose `main.js` default-exports a View. It is loaded the first time it is
// opened and kept, so it holds its state while another view is shown.
//
// A space can go deeper: a link (`go` in `lib/bus.js`) opens one of its pages, `spaces/<id>/pages/<page>.js`, or
// another space. The window keeps the way the person came as a trail, with the way back above the page's title.

import { PathBuilder, View, div, image } from "gpui-kit";
import { platform } from "os";
import { h_flex, v_flex, Input, InputState, Popover } from "gpui-base";
import { Dissolve, Spinner } from "gpui-component";
import Chat from "./chat.js";
import { loadPele } from "./diagram.js";
import { loadMath } from "./math.js";
import Notch, { HANG, notchOpen } from "./notch.js";
import { RAIL, SIDE, SIDE_LEAST, SIDE_MOST, ZOOMS } from "./layout.js";
import { badgeOf, badgeSource, dropTo, notchPlace, ordered, rowActions } from "./lib/rows.js";
import Home from "./home.js";
import Question from "./question.js";
import { knowSpaces } from "./answer.js";
import Settings, { SECTIONS, sectionOf, spaceSection } from "./settings.js";
import { answered, app, chats, commands, data, follow, local, noting, updates, writtenHere } from "./lib/brain.js";
import { away, computers, emit, on } from "./lib/bus.js";
import { route } from "./lib/links.js";
import { ago, period, plural } from "./lib/format.js";
import { SHOWN, family, runCost, runLabel } from "./runs.js";
import { REFRESH_PULL, RefreshPull } from "./lib/pull-refresh.js";
import * as host from "host";
import { backdrop, phone, ready } from "host";
import { call } from "brain";
import { looks } from "./lib/page.js";
import { arrived, enter, hold, motion, moving, restage } from "./motion.js";
import { ringMark, ring } from "./ring.js";
import { depth, frame, installTheme, paper, radius, scrim, space, tone, type, wear } from "./theme.js";
import { MENU_BUTTON, Pan, afloat, ROW, sheetFoot, backLink, button, dialog, dialogActions, dialogButton, icon, iconButton, menu, freshness, menuItem, menuLabel, navLabel, navRow, pressed, rule, setFresh, setSheet, setWayBack, keys, shortcut, solid } from "./ui.js";

/** @typedef {import("gpui-kit").Context} Context */
/**
 * A space of the sidebar. `fill` is a space that is one screen, such as an editor with a page of its own (`lib/page.js`):
 * it is given the sheet's size instead of scrolling.
 * What its module says of its row (`lib/rows.js`): `order`, `badge` (followed into `shown`), `actions`, `notch`, `drops`.
 * @typedef {{ id: string, name: string, glyph: string, fill?: boolean, theme?: import("./theme.js").Look, View?: import("gpui-kit").ViewClass,
 *   order?: number, actions?: unknown, notch?: "none" | "top" | "top-left" | "top-right", drops?: boolean, shown?: unknown, badge?: { cancel(): void },
 *   view?: import("gpui-kit").Entity, failure?: string, failedAt?: number, waits?: Wait }} Space
 */
/**
 * A view whose first data is on its way: the sheet shows the ring until `done`. @typedef {{ id: string, done: boolean }} Wait
 */
/** A conversation of the list; `space` names the space it belongs to, if any. @typedef {{ id: number, title: string, updatedAt: number, busy: boolean, space?: string }} ChatRow */
/**
 * A place the sheet can show: a space, a page of one (`page`, and the `id` its View is given), or home.
 * @typedef {{ home?: boolean, space?: string, page?: string, id?: string | number, title?: string }} Place
 */
/**
 * One step of the trail. `own` says the view was made for the step, and goes with it; a space's own view stays.
 * @typedef {{ n: number, home?: boolean, space?: string, page?: string, id?: string, title: string,
 *   view?: import("gpui-kit").Entity, own?: boolean, fill?: boolean, failure?: string, failedAt?: number, waits?: Wait }} Step
 */

/**
 * The longest the sheet shows the ring for a space whose data has not answered, in milliseconds. After it the space
 * is drawn with what it has: its parts say themselves what is still loading (`parts.js`, a value of null).
 */
const WAIT = 6000;
/**
 * How long a space or page that could not be loaded shows the ring before it says so. A window of another computer
 * opens with the copy of the app it has and fetches the newer one behind it, while the list of spaces is already the
 * newer one: a space added since is not in the copy yet, and is once the copy arrives and the window loads it anew.
 * On its own computer the same holds for the moment a publish takes. Offering the agent a fix for that is wrong.
 */
const GRACE = { away: 15_000, published: 6000 };

/** Why a space or page could not be opened, as a sentence: without the "Error: " a thrown error is printed with. */
const fixable = (/** @type {string | undefined} */ failure) => {
  const text = (failure ?? "").replace(/^Error: /, "").trim();
  return text === "" || /[.!?]$/.test(text) ? text : `${text}.`;
};

/** The height of the row of the traffic lights, which the window is dragged by. */
const BAND = frame.band;
/** The sidebar's width with its labels as it comes, and the narrowest and widest its edge drags it to. */
// SIDE, SIDE_LEAST, SIDE_MOST and RAIL are in layout.js.
/** What follows a finger is drawn where the finger is, at once. */
const HELD = 0;
/** A phone's screen at least this wide shows the sidebar beside the sheet, not as a drawer (a foldable sideways). */
const DOCKED = 820;
/** A phone whose screen is squatter than this, long side over short, may turn sideways: a foldable's screens are about
 * 1.45, a phone's 2 and more. */
const SQUAT = 1.7;
/** How far in from the screen's left edge a pan that pulls the drawer out starts, in points. */
const EDGE = 28;
/**
 * Windows and Linux draw their own title bar above the window's content, with its buttons, so there are no traffic
 * lights to keep clear of and nothing to drag the window by in the content: a drag area there is a caption to the
 * system, which takes the clicks of what lies over it (`window_control_area`), the sidebar's button among them. Only a
 * Mac's window is drawn under a see-through title bar.
 */
const WINDOWS = platform() !== "macos";
/** Where the traffic lights end: the sidebar's button stands after them. */
const LIGHTS = WINDOWS ? 12 : 80;
/** The glass left around the sheet. */
const GUTTER = frame.gutter;
/** The digits of ⌘1 to ⌘9. */
const NTH = [1, 2, 3, 4, 5, 6, 7, 8, 9];
// The window's zooms are `ZOOMS` in layout.js, kept per window in `settings/zoom` (local, this window only), Settings › General.
/** How long the zoom level stays in sight after it changed, in milliseconds. */
const ZOOM_SHOWN = 1600;
/** How soon a second Esc must follow the first to stop the agent, in milliseconds. */
const TWICE = 900;
/** On a phone, the gap between the status bar and the top of the sheet. */
const TOP = 0;
/** The height kept free at the end of a space while a question is pinned over the sheet's bottom (`pinned`). */
const ROOM = 56;
/** A page's name is the name of its file under `pages/`. */
const PAGE = /^[a-z0-9][a-z0-9-]*$/;
/** How far a space in the sidebar stands in from the one it is within. */
const INDENT = 20;

/**
 * A solid colour `t` of the way from `b` to `a`, both `#rrggbb` or `#rrggbbaa` (the opacity is left out): a line
 * that stays the same where pieces of it meet. @param {string} a @param {string} b @param {number} t
 */
const blend = (a, b, t) => {
  const rgb = (/** @type {string} */ hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((value, at) => Math.round(value * t + y[at] * (1 - t)).toString(16).padStart(2, "0")).join("")}`;
};
/** The width of a space's menu, and how long "Hold to delete" is held before the space goes. */
const MENU = 216;
/** How long the pointer may rest on its way to a space's flyout before what is under it counts (`aim`). */
const AIM = 300;
const HOLD = 1000;
/** A space deleted falls apart (`Dissolve`): its rows and its page in pieces this size, in points. */
const DUST = { row: 3, page: 4 };
/** Names in a line: "Diet", "Diet and Habits", "Diet, Habits and Sleep". @param {string[]} list */
const names = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** An id as a page is given it. @param {unknown} id */
const key = (id) => (id === undefined || id === null || id === "" ? undefined : String(id));
/** Whether two places are the same one. @param {Place} a @param {Place} b */
const same = (a, b) =>
  Boolean(a.home) === Boolean(b.home) && a.space === b.space && (a.page ?? undefined) === (b.page ?? undefined) && key(a.id) === key(b.id);
/** What the trail calls a page that was given no title: its name, as words. @param {string} page */
const words = (page) => page.charAt(0).toUpperCase() + page.slice(1).replaceAll("-", " ");

/**
 * The icon a space's `icon` export names: a Lucide name as it is, or a drawing of its own, `./icon.svg` (with
 * `#original` to keep its colours) from the space's folder, as its path from the app's root, which is what `icon()`
 * in ui.js draws. @param {string} id @param {unknown} named
 */
const glyphOf = (id, named) => {
  if (typeof named !== "string" || named === "") return "layout-grid";
  if (!/\.svg(#original)?$/.test(named)) return named;
  return named.startsWith("./") ? `spaces/${id}/${named.slice(2)}` : named;
};

export default class Window extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    // A publish loads the app anew. What was open then is opened again, so a change the agent makes does not take
    // the person out of the conversation that asked for it.
    const open = JSON.parse(window.sessionStorage.getItem("open") ?? "{}");
    /** @type {ChatRow[]} */
    this.chats = [];
    /** @type {Space[]} */
    this.spaces = [];
    /** The conversation the sheet shows. With none, and no space, it shows home. @type {number | undefined} */
    this.chatId = typeof open.chat === "number" ? open.chat : undefined;
    /**
     * A new conversation of a space opened in full (the notch's open button): the sheet shows the conversation's
     * page, empty, and its first message makes it in that space. `newFor` is the space asked for, taken up by the
     * "select" sent with it. @type {string | undefined}
     */
    this.newIn = typeof open.newIn === "string" && this.chatId === undefined ? open.newIn : undefined;
    /** @type {string | undefined} */
    this.newFor = undefined;
    /**
     * The trail: what the sheet shows when it shows a space, and the way the person came to it. The first step is
     * where they started (a space picked in the sidebar, or home when one of its links brought them), each link
     * they followed added a step, and going back takes the last one off. Every step stays drawn, the ones under
     * the last out of sight, so going back finds a page as it was left and scrolled where it was. Empty, the
     * sheet shows the conversation or home.
     * @type {Step[]}
     */
    this.trail = [];
    /** Counts the steps made, so each has a name of its own. */
    this.steps = 0;
    /** How the last step was taken, and so how the page comes in: "push" from the right, "pop" from the left, "open" from below. */
    this.how = "open";
    /** Views of one screen that were taken off the trail or the list, drawn once more out of sight and then released. @type {import("gpui-kit").Entity[]} */
    this.leaving = [];
    /** The trail that was open before a publish loaded the app anew, opened again once the spaces are loaded. @type {Place[] | undefined} */
    this.saved = Array.isArray(open.trail) ? open.trail : typeof open.space === "string" ? [{ space: open.space }] : undefined;
    /** A place asked for before its space was loaded. @type {Place | undefined} */
    this.wanted = undefined;
    /** Where the person is, as last told to the brain. @type {string | undefined} */
    this.told = undefined;
    this.home = cx.new(Home);
    this.chat = cx.new(Chat, { chat: this.chatId });
    /** The section of Settings the sheet shows, while Settings is open. Leaving it shows the trail or the conversation again. @type {string | undefined} */
    this.section = typeof open.section === "string" ? open.section : undefined;
    this.setup = cx.new(Settings, { section: this.section });
    /** The spaces that add a section of their own to Settings. @type {string[]} */
    this.spaceSettings = [];
    /**
     * Where each space stands among the others, from its `SPACE.md`: the space it is within, if any.
     * @type {Record<string, { within: string | null, folder: string | null, description: string | null, model?: string | null }>}
     */
    this.placed = {};
    /** The accounts models can come from, for "Runs on" in a space's menu. @type {{ id: string, name: string }[]} */
    this.accounts = [];
    /** The spaces whose spaces within are folded away in the sidebar. The choice outlives the window. */
    this.folded = new Set(JSON.parse(window.localStorage.getItem("folded") ?? "[]"));
    /** Spaces whose place opens in the sidebar because the one they are within was just unfolded. @type {Set<string>} */
    this.opening = new Set();
    /**
     * The last publish, once the window runs it: what it changed and the conversation that made it. Their rows in
     * the sidebar ease into green for a moment. A publish loads the window anew, so this is told again after it.
     * @type {{ commit: string, at: number, spaces: string[], chat: number | null } | null}
     */
    this.published = null;
    // Pinned to the bottom of the sheet, over whatever it shows: a question the agent asks from anywhere.
    this.question = cx.new(Question, { skip: this.chatId });
    /** What the agent asked and waits on, in any conversation. @type {{ chat: number }[]} */
    this.asked = [];
    /** The conversations other work started (`runs.js`), listed under the one that started them. @type {import("./runs.js").Run[]} */
    this.runs = [];
    /** Whether the runs were told yet: until then a conversation that is not listed may still be one. */
    this.runsKnown = false;
    /** The groups of runs the person opened or folded away, by the row they stand under; others open while one works. @type {Map<string, boolean>} */
    this.runsOpen = new Map();
    // The way to the agent from a space, hanging from the top of the window over it (`notch.js`): the conversation
    // the space uses, or the conversation of the sidebar whose agent brought the person here.
    this.notch = cx.new(Notch, {});
    /** The conversation of the sidebar that came along to a space, by space. @type {Record<string, number>} */
    this.attached = {};
    /** Whether the notch over the open space is open, as it last said. */
    this.notchOpen = false;
    on(cx, "notch-shown", (open) => (this.notchOpen = open === true));
    /** The space the agent of a conversation out of sight is about to show, which this window lets go by. */
    this.elsewhere = undefined;
    /** The spaces agents showed while their conversation was out of sight, marked until opened. @type {Set<string>} */
    this.shownAway = new Set();
    try {
      const kept = JSON.parse(window.sessionStorage.getItem("shown-away") ?? "[]");
      if (Array.isArray(kept)) this.shownAway = new Set(kept);
    } catch {}
    /** The conversation each space uses, for the spaces that have one in use. @type {Record<string, number>} */
    this.assistants = {};
    /** How the updater of each space that has one is doing. @type {Record<string, import("./lib/brain.js").Updating>} */
    this.updates = {};
    /** The sidebar is narrowed to its icons. The choice outlives the window. */
    this.rail = window.localStorage.getItem("sidebar") === "rail";
    /** The sidebar's width with its labels, as the person dragged its edge. The choice outlives the window. */
    this.sideWidth = Math.max(SIDE_LEAST, Math.min(SIDE_MOST, Number(window.localStorage.getItem("sideWidth")) || SIDE));
    /** While the sidebar's edge is dragged: where the drag started and the width then. @type {{ x: number, width: number } | undefined} */
    this.sizing = undefined;
    /** On a phone, the drawer with the sidebar is open: what was in sight when it opened. @type {string | undefined} */
    this.drawer = undefined;
    /** On a phone, a finger moving the drawer: how much of it is out while the finger holds it. @type {number | undefined} */
    this.pull = undefined;
    this.across = new Pan("x");
    this.refreshPull = new RefreshPull();
    /** Counts what the sheet has shown: each is drawn on a stage of its own, which comes in. */
    this.stage = 0;
    /**
     * The app was just started, so the sidebar's rows come in one after the other. Loaded anew by a publish, they
     * are simply there: the person was looking at them a moment ago.
     */
    /**
     * The page drawn behind the sheet or the window (`backdrop` in a space's look): which one is wanted, as
     * `<space>/<file>`, whether behind the whole window, its address once the brain said it, the look it is told, as
     * JSON, and what was last handed to the host.
     * @type {{ want: string, window: boolean, url: string | undefined, look: string, told: string }}
     */
    this.under = { want: "", window: false, url: undefined, look: "", told: "" };
    this.launch = window.sessionStorage.getItem("launched") === null;
    window.sessionStorage.setItem("launched", "yes");
    // The look is the whole app's: a copy loaded anew puts it on once it knows where the person is (`dress`), so the
    // copy they see does not change look for the moment in between.
    if (this.launch) installTheme();
    // Loaded anew by a publish, this copy is drawn hidden behind the one the person sees until what was open is open
    // again, and then takes its place (`host.ready`). Until then what it draws is simply there, so it takes over
    // where they were instead of opening again.
    if (!this.launch) hold(true);
    /** What is still loading before this copy can be shown. */
    this.loading = new Set(["spaces", "chats"]);
    /** The conversations there were when the list was first read; one that comes later makes room for itself. @type {Set<number> | undefined} */
    this.first = undefined;
    /** Conversations that finished while another view was shown. @type {Set<number>} */
    this.unread = new Set();
    /** The conversation whose menu is open. @type {number | undefined} */
    this.menuFor = undefined;
    /** Whether the menu of the Spaces this window shows (`switcher`) is open. */
    this.sidesOpen = false;
    /** The space whose menu is open, from a right click on its row. @type {string | undefined} */
    this.spaceMenu = undefined;
    /** The press on "Hold to delete" under way: which space, and which press. @type {{ space: string, n: number } | undefined} */
    this.deleting = undefined;
    this.presses = 0;
    /**
     * A picture of the window taken as a press on "Hold to delete" starts: what the space's rows, and its page if it
     * is in sight, fall apart from when the press is held. @type {{ n: number, src?: string } | undefined}
     */
    this.picture = undefined;
    /**
     * Spaces falling apart as they are deleted: which, the one that was shown, whether the pieces are on their way,
     * whether the rows have closed up, and the page they left, as the picture shows it.
     * The page's background is kept as it was: a space with a look of its own takes it along.
     * @type {{ n: number, ids: string[], shown: string | undefined, going: boolean, closed: boolean, src?: string,
     *   page: { width: number } | false, pane: string } | undefined}
     */
    this.dissolving = undefined;
    /** The space menu shows the places its space can move to, instead of what it can do. */
    this.moving = false;
    /** The space menu shows the accounts its space can run on. */
    this.choosingModel = false;
    /**
     * The flyout of a space with spaces within it, while the sidebar is a rail: which space, the top of its row in the
     * window, the last place the pointer was on that row, and the flyout's box once it has been under the pointer.
     * @type {{ id: string, y: number, from?: import("gpui-kit").Point, box?: import("gpui-shell").ElementBounds } | undefined}
     */
    this.fly = undefined;
    /** What the pointer was over in this move, told by the rows and the flyout before the window hears of it (`aim`). @type {{ id: string, y: number } | undefined} */
    this.hit = undefined;
    this.inFly = false;
    /** Counts the moves, so a rest on the way to a flyout knows if the pointer moved again since. */
    this.aimed = 0;
    /** The field of the dialog that renames a conversation. */
    this.name = InputState.new({ placeholder: "Name" });
    /** What Enter in that field does, which is set each time the dialog opens. @type {() => void} */
    this.named = () => {};
    this.name.on("submit", () => this.named());
    /** Takes the keyboard when nothing else has it, so the shortcuts below always have somewhere to land. */
    this.focus = cx.focus_handle();
    // From the start: before anything had the keyboard, the menu bar's items of the app (New Chat, Settings…) were
    // greyed out, since macOS asks the window what is reachable from what has it, and nothing was. Only the copy the
    // app started with: a copy loaded anew by a publish is hidden, and would take the keyboard from the field the
    // person is typing in; it takes it once it is shown (`loaded`).
    if (phone() === null && this.launch) cx.timer.after(0, () => this.focus.focus());

    cx.bind_keys([
      { keystroke: "secondary-n", action: "new_chat" },
      { keystroke: "secondary-b", action: "toggle_sidebar" },
      { keystroke: "secondary-,", action: "open_settings" },
      { keystroke: "secondary-[", action: "go_back" },
      { keystroke: "secondary-p", action: "export_pdf" },
      { keystroke: "secondary-k", action: "ask" },
      { keystroke: "secondary-r", action: "update_space" },
      { keystroke: "secondary-=", action: "zoom_in" },
      { keystroke: "secondary-+", action: "zoom_in" },
      { keystroke: "secondary--", action: "zoom_out" },
      { keystroke: "secondary-0", action: "zoom_reset" },
      ...NTH.map((n) => ({ keystroke: `secondary-${n}`, action: `space_${n}` })),
    ]);

    follow(cx, "chats", (list, cx) => this.listed(list, cx));
    follow(cx, "questions", (list) => (this.asked = list ?? []));
    follow(cx, "runs", (list) => {
      this.runs = Array.isArray(list) ? list : [];
      this.runsKnown = true;
      this.gone();
      this.backing();
    });
    follow(cx, "assistants", (map) => ((this.assistants = map ?? {}), this.arrange()));
    follow(cx, "spaces", (ids, cx) => this.load(ids, cx));
    follow(cx, "space-settings", (ids) => (this.spaceSettings = ids ?? []));
    follow(cx, "space-hints", (map) => ((this.placed = map ?? {}), (this.spaces = this.inOrder(this.spaces)), this.dress()));
    follow(cx, "published", (value) => (this.published = value ?? null));
    /** The window's zoom (`settings/zoom`), and until when its level is in sight after it changed. */
    this.zoom = 1;
    this.zoomUntil = 0;
    this.zoomTaken = false;
    local.follow(cx, "settings/zoom", (value, cx) => this.zoomed(typeof value === "number" ? value : 1, cx));
    /**
     * The introduction (`onboarding.js`) while it is shown over the whole window: by itself in a home nobody has used
     * yet, and when asked for with `emit("onboarding")` (Settings › General, the Spaces menu). `emit("onboarding",
     * "close")` ends it. @type {import("gpui-kit").Entity | undefined}
     */
    this.intro = undefined;
    /** It was shown in this window already, so a late `settings` value does not bring it back. */
    this.introduced = false;
    /** It is asked for and not closed since: its script loads when it is first shown. */
    this.introducing = false;
    /**
     * Whether the brain has said if this is a first start. Until it has, and while the introduction's scenes load
     * (`introducing`), the window shows the app's ring instead of home: a new Mac saw home's "What should we build?"
     * for two or three seconds before the introduction took its place.
     */
    this.knowsStart = false;
    follow(cx, "settings", (value, cx) => {
      if (value !== null && value !== undefined) this.knowsStart = true;
      if (value?.onboarded === false && !this.introduced) this.introduce(cx);
      // Each provider whose models can be chosen, once.
      /** @type {Map<string, string>} */
      const seen = new Map();
      for (const model of value?.models ?? []) if (!seen.has(model.provider)) seen.set(model.provider, model.providerName ?? model.provider);
      this.accounts = [...seen].map(([id, name]) => ({ id, name }));
    });
    // A computer was paired or forgotten: the switcher's list is read again.
    on(cx, "computers", () => undefined);
    on(cx, "onboarding", (what, cx) => (what === "close" ? this.unintroduce(cx) : this.introduce(cx)));
    /** Why a new version of the app is waiting, while one is: Settings › General says so, and its rows carry a dot. @type {string | null} */
    this.behind = null;
    follow(cx, "app", (value) => (this.behind = value?.behind ?? null));
    // While a row is marked, the sidebar is drawn again as the mark comes and goes.
    cx.timer.every(250, (cx) => {
      const age = this.published === null ? Infinity : Date.now() - this.published.at;
      if (age < motion.mark.hold + motion.mark.out.duration + 500) cx.notify();
    });
    /** Runs work for the next turn of the window, with its own cx: `freshen` redraws the space in sight with it. */
    this.later = (/** @type {(cx: Context) => void} */ work) => cx.timer.after(0, work);
    updates.follow(cx, (bySpace) => ((this.updates = bySpace), this.noticed(), this.hand()));
    // A space lays itself out by the sheet's width (`sheetWidth` in ui.js), which changes with the window and the
    // sidebar; a view is not drawn again by itself, so the one in sight is asked to.
    follow(cx, "window", (_size, cx) => this.relayout(cx));
    // "Updated 5m ago" under a space's title ages while the window is open.
    cx.timer.every(30_000, (cx) => {
      const view = this.spaceId !== undefined ? this.top()?.view : undefined;
      if (view !== undefined && this.updates[this.spaceId ?? ""] !== undefined) cx.notify(view);
    });
    // Any view can ask for a conversation or a space to be shown, and so can the agent:
    // `emit("select", chatId)`, `emit("select", undefined)` for a new chat, `emit("open", "<space id>")`.
    on(cx, "chat-resolved", ({ before, chat }) => {
      // Resolve in place, never reopen a conversation the person has already left.
      if (this.chatId === before) this.chatId = chat;
      for (const space of Object.keys(this.attached)) if (this.attached[space] === before) this.attached[space] = chat;
      this.remember();
      this.arrange();
    });
    on(cx, "action-error", (error) => window.push_toast({ title: error.text }));
    on(cx, "select", (id, cx) => {
      const was = this.newIn;
      this.newIn = id === undefined ? this.newFor : undefined;
      this.newFor = undefined;
      if (this.trail.length > 0 || this.section !== undefined || this.chatId !== id || this.newIn !== was)
        this.turn(this.sheetChat(), cx);
      this.chatId = id;
      this.backing();
      // The keyboard goes to the field of what is now in sight; what had it may be gone (home's field, the notch).
      if (phone() === null) emit("type", id === undefined && this.newIn === undefined ? "home" : "chat");
      this.cut(0);
      this.section = undefined;
      this.unread.delete(id);
      // A conversation opened in full is no longer beside anything.
      this.attached = {};
      this.remember();
      this.arrange();
    });
    // A new conversation of a space, in full: `{ space, text }` from the notch's open button. The words written in
    // the notch go to the page's field.
    on(cx, "new-in", (message) => {
      if (typeof message?.space !== "string" || !this.spaces.some((entry) => entry.id === message.space)) return;
      this.newFor = message.space;
      emit("select", undefined);
      if (typeof message.text === "string" && message.text.trim() !== "") emit("draft", { place: "chat", text: message.text });
    });
    // The agent of a conversation shows a space: the conversation comes along, in the notch, so the person is not
    // taken away from it. It is sent before the "open" that shows the space. A conversation that moved to the space
    // it shows is that space's own, and needs no bringing along. `chat: null` sends one back.
    on(cx, "beside", (message, cx) => {
      // Only the brain sends one with a chat: the agent of that chat is about to show a space. The window follows
      // only a conversation the person is in (`follows`): with several agents at work, each showing its
      // space, the window would otherwise leave what the person reads every time. The "open" that follows is let
      // by, and the space's row is marked instead, when the conversation is this window's (`writtenHere`); a window
      // the person did not ask from (another Mac, a phone, someone's own work) shows nothing of it.
      const chat = this.chats.find((chat) => chat.id === message?.chat);
      const comes = () => {
        if (chat !== undefined && chat.space !== message.space) this.attached[message.space] = message.chat;
        else delete this.attached[message?.space];
      };
      if (typeof message?.chat === "number" && !this.follows(message.chat)) {
        this.elsewhere = { space: message.space, at: Date.now() };
        if (!writtenHere().has(message.chat) || this.spaceId === message.space) return void this.arrange();
        // The conversation waits in that space's notch for when the person goes there.
        comes();
        this.away(message.space, true);
        cx.notify();
        return;
      }
      this.elsewhere = undefined;
      comes();
      this.arrange();
    });
    // A space, or a page of one, as a trail of its own: `emit("open", "<space id>")` from the sidebar and home,
    // `{ space, page, id, title }` from the agent's `show`.
    on(cx, "open", (place, cx) => {
      // A new conversation of a space not sent is left with the space it was of.
      this.newIn = undefined;
      const away = this.elsewhere;
      this.elsewhere = undefined;
      const id = typeof place === "string" ? place : place?.space;
      if (away !== undefined && away.space === id && Date.now() - away.at < 3000) return;
      this.open(place, cx);
    });
    // A `spaces://` link opened from outside (`src/links.rs`), untrusted: `lib/links.js` decides what it does, by
    // default only `spaces://space/<id>` opening that space.
    on(cx, "link", (message) => {
      const routed = route(message?.url, this.spaces.map((entry) => entry.id));
      if (routed?.open !== undefined) emit("open", routed.open);
    });
    // A click on the agent's notification (`src/notify.rs`): its conversation, in its space's notch when it has one.
    on(cx, "visit", (message) => {
      const chat = this.chats.find((row) => row.id === message?.chat);
      if (chat !== undefined) this.visit(chat);
    });
    // A link, from what the sheet shows: one step deeper (`go` and `back` in `lib/bus.js`).
    on(cx, "go", (to, cx) => this.go(to, cx));
    on(cx, "back", (_value, cx) => this.back(cx));
    // Something that had the keyboard is gone (the notch closed): the window takes it, so its shortcuts still work.
    on(cx, "keys", () => this.focus.focus());
    // Settings, at a section when one is named: `emit("settings")`, `emit("settings", "model")`, or
    // `emit("settings", "space:<id>")` for the section a space adds.
    on(cx, "settings", (section, cx) => this.configure(section, cx));
    // Files dropped on the window go to whoever writes to the agent where the person is: the notch of the open
    // space, which opens with them, the conversation's prompt field, or home's.
    on(cx, "drop", (files) => {
      // While Settings is open a drop is the section's in sight (a photo for a profile), not something to send to the
      // agent: sections are kept once loaded, so a section never listens to "drop" itself, it would take every drop.
      // A space that says `export const drops = true` takes it itself (a chat's message), except while the notch is
      // open: then the person is writing to the agent, and the file is for it (`dropTo` in lib/rows.js).
      const sent = dropTo(this.dropWhere(), files);
      if (sent.to === "nowhere") return void emit("action-error", { text: this.section !== undefined ? "Settings does not take files. Drop them on home, a conversation or a space." : "This space does not take files. Drop them on home or a conversation." });
      emit("attach", sent);
    });
    // Keeping a dropped or pasted file takes a moment (a photo from a phone goes to the Mac first): the field it is
    // for shows a waiting tile for each until they arrive, so the paste is seen to have worked.
    on(cx, "drop-started", (coming) => {
      const { to } = dropTo(this.dropWhere(), []);
      emit("attaching", { to, id: coming?.id, count: coming?.count ?? 1 });
    });
    on(cx, "drop-ended", (ended) => emit("attaching", { id: ended?.id, count: 0 }));
    // The times in the sidebar age while the window is open.
    cx.timer.every(60_000, (cx) => cx.notify());
    // Once the window is drawn it takes the keyboard, so the shortcuts work before anything was pressed. A copy
    // loaded anew takes it when it is shown: hidden, it would take it from the field the person is typing in.
    if (this.launch) cx.timer.after(0, () => this.focus.focus());
  }

  /** Shows the introduction over the whole window. The look it wears is its own until it ends. @param {Context} cx */
  introduce(cx) {
    this.introduced = true;
    if (this.intro !== undefined || this.introducing) return;
    this.introducing = true;
    this.placeBackdrop(undefined);
    // Loaded when it is shown, which for most starts is never: it is the introduction's scenes and their artwork.
    cx.spawn(async (cx) => {
      const { default: Onboarding } = await import("./onboarding.js");
      // Closed again while it loaded.
      if (!this.introducing || this.intro !== undefined) return;
      this.intro = cx.new(Onboarding, {});
      cx.notify();
    });
  }

  /** Ends the introduction: the window wears where the person is again and shows home, the empty app. @param {Context} cx */
  unintroduce(cx) {
    this.introducing = false;
    if (this.intro === undefined) return;
    this.intro.release();
    this.intro = undefined;
    this.dress();
    emit("select", undefined);
    this.focus.focus();
    cx.notify();
  }

  /** Takes the new list of conversations, and notes the ones that finished out of sight. @param {ChatRow[]} list @param {Context} cx */
  listed(list, cx) {
    for (const chat of list) {
      const before = this.chats.find((known) => known.id === chat.id);
      // In sight as the sheet's conversation, or in the notch of the open space, which says when it is done.
      const shown = this.spaceId === undefined ? this.chatId === chat.id : this.along() === chat.id;
      if (before?.busy && !chat.busy && !shown) this.unread.add(chat.id);
    }
    this.chats = list;
    // A conversation brought along to a space that has since moved there is that space's own; one that was deleted
    // is no longer brought along anywhere, and the notch holds the space's own again.
    let unattached = false;
    for (const [space, id] of Object.entries(this.attached)) {
      const row = list.find((chat) => chat.id === id);
      if (row === undefined ? id >= 0 : row.space === space) ((unattached = true), delete this.attached[space]);
    }
    if (unattached) (this.hand(), this.remember());
    this.first ??= new Set(list.map((chat) => chat.id));
    this.loaded("chats", cx);
    // The conversation that was open is gone: home, when it is what the sheet shows. `chatId` still names it while a
    // space or Settings is in front, and the person stays there: it is only forgotten, so leaving Settings or the
    // trail does not go back to it.
    this.gone();
    this.backing();
  }

  /** Leaves a conversation that is no longer there: neither listed nor a run's. */
  gone() {
    const id = this.chatId;
    if (id === undefined || id < 0 || !this.runsKnown || this.loading.has("chats")) return;
    if (this.chats.some((chat) => chat.id === id) || this.runs.some((run) => run.chat === id)) return;
    if (this.trail.length === 0 && this.section === undefined) emit("select", undefined);
    else ((this.chatId = undefined), this.remember());
  }

  /** The run the conversation in full is, when other work started it. */
  run() {
    return this.runs.find((run) => run.chat === this.chatId);
  }

  /** Where Back goes, by name, for the phone's pill: the step before on the trail, or a conversation's space. */
  wayBackTitle() {
    if (this.trail.length > 1) return this.trail[this.trail.length - 2]?.title ?? null;
    if (this.trail.length === 0 && this.spaceId === undefined && this.section === undefined && (this.chatId !== undefined || this.newIn !== undefined)) return this.backName ?? null;
    return null;
  }

  /** Tells the conversation in full the name of its space, for its way back (`back`); none for one of no space. */
  backing() {
    const home = this.chatId === undefined ? this.newIn : this.chats.find((chat) => chat.id === this.chatId)?.space;
    // A run's way back is the conversation that started it.
    const run = this.run();
    const starter = run === undefined ? undefined : this.chats.find((chat) => chat.id === family([run], this.chats).under.keys().next().value);
    const name = starter?.title ?? (home === undefined ? undefined : this.spaces.find((entry) => entry.id === home)?.name);
    const space = this.chatId === undefined ? this.newIn : undefined;
    const said = JSON.stringify([name, space, run?.status, run?.usage?.cost]);
    if (said === this.backSaid) return;
    this.backSaid = said;
    this.backName = name;
    this.backSpace = space;
    this.chat.set_props({ back: name, space, run: run === undefined ? undefined : { label: runLabel(run), status: run.status, model: run.model, cost: runCost(run), error: run.error } });
  }

  /** What the sheet shows with no space and no Settings: the conversation, a new one of a space, or home. */
  sheetChat() {
    return this.chatId === undefined && this.newIn === undefined ? this.home : this.chat;
  }

  /**
   * The sheet is about to show something else, which comes in: see `restage` in `motion.js`. A view that was
   * shown before is not drawn again by itself, so it is asked to: drawn afresh, its parts come in again.
   * @param {import("gpui-kit").Entity | undefined} next The view about to be shown. @param {Context} cx
   */
  turn(next, cx) {
    this.refreshPull.reset();
    this.stage += 1;
    restage();
    // A step reached by a link draws the way back above its title (`page` in ui.js): the step before it.
    const top = this.top();
    const deep = next !== undefined && top?.view === next && this.trail.length > 1;
    setWayBack(deep ? this.trail[this.trail.length - 2].title : null);
    if (next !== undefined) cx.notify(next);
  }

  /**
   * Leaves the spaces `gone` says, with the steps deeper than them, for what was open before them or for home.
   * @param {(space: string) => boolean} gone @param {Context} cx
   */
  leaveSpaces(gone, cx) {
    const at = this.trail.findIndex((step) => step.space !== undefined && gone(step.space));
    if (at < 0) return;
    this.cut(at);
    if (this.trail.length === 1 && this.trail[0].home) this.cut(0);
    if (this.trail.length === 0) (this.turn(this.sheetChat(), cx), this.arrange());
    else ((this.how = "pop"), this.moved(cx));
  }

  /**
   * The spaces in the sidebar's order (and ⌘1–⌘9's): by the `order` of their SPACE.md, else of their module, lowest
   * first; the others after them, by id, as they always were. @param {Space[]} spaces
   */
  inOrder(spaces) {
    return ordered(spaces, (id) => this.placed[id]?.order ?? spaces.find((entry) => entry.id === id)?.order);
  }

  /**
   * Follows what a space's `badge` names (`lib/rows.js`): the value it gives is kept by space and drawn at the end of
   * its row. @param {string} id @param {unknown} badge @param {Context} cx @returns {{ badge?: { cancel(): void } }}
   */
  badgeFor(id, badge, cx) {
    const source = badgeSource(badge);
    if (source === undefined) return {};
    /** What each space's badge shows now, by space. @type {Record<string, unknown>} */
    this.badges ??= {};
    const badges = this.badges;
    return {
      badge: data.follow(cx, source.key, (value) => {
        try {
          badges[id] = source.value(value);
        } catch (error) {
          badges[id] = null;
          console.error(`the badge of ${id} failed: ${error?.message ?? error}`);
        }
      }),
    };
  }

  /**
   * A space's badge at the end of its row: a count in a pill, a state as a dot of that colour, or a few words.
   * @param {string} id @param {Context} cx
   */
  badge(id, cx) {
    const shown = badgeOf(this.badges?.[id]);
    if (shown === null) return null;
    const colors = tone(cx);
    if ("state" in shown) return div().size(8).rounded_full().bg(/** @type {any} */ (colors)[shown.state] ?? colors.accent);
    return div()
      .flex_none()
      .px(6)
      .h(16)
      .rounded_full()
      .bg(colors.wash)
      .text_size(type.small)
      .text_color(colors.muted)
      .flex()
      .items_center()
      .child("count" in shown ? shown.count : shown.text);
  }

  /** Brings the list of spaces in step with the published ones. @param {string[]} ids @param {Context} cx */
  async load(ids, cx) {
    const known = new Map(this.spaces.map((entry) => [entry.id, entry]));
    for (const entry of this.spaces) if (!ids.includes(entry.id)) (entry.badge?.cancel(), entry.view !== undefined && this.letGo(entry.view, entry.fill));
    const loaded = await Promise.all(
      ids.map(async (id) => {
        const existing = known.get(id);
        if (existing !== undefined) return existing;
        try {
          const module = await import(`./spaces/${id}/main.js`);
          return {
            id,
            name: typeof module.name === "string" ? module.name : id,
            glyph: glyphOf(id, module.icon),
            fill: module.fill === true,
            theme: module.theme !== null && typeof module.theme === "object" ? module.theme : undefined,
            View: module.default,
            ...(typeof module.order === "number" ? { order: module.order } : {}),
            actions: module.actions,
            notch: notchPlace(module.notch),
            drops: module.drops === true,
            ...this.badgeFor(id, module.badge, cx),
          };
        } catch (error) {
          return { id, name: id, glyph: "triangle-alert", failure: String(error), failedAt: Date.now() };
        }
      }),
    );
    this.spaces = this.inOrder(loaded);
    // Answers draw a link to a space with its icon and name (`answer.js`).
    knowSpaces(this.spaces.map((entry) => ({ id: entry.id, name: entry.name, glyph: entry.glyph })));
    // A space that was taken away takes the steps from it on with it.
    this.leaveSpaces((space) => !ids.includes(space), cx);
    if (this.saved !== undefined) {
      const saved = this.saved;
      this.saved = undefined;
      await this.restore(saved, cx);
    }
    if (this.wanted !== undefined) {
      const place = this.wanted;
      this.wanted = undefined;
      if (ids.includes(place.space ?? "")) await this.open(place, cx);
    }
    this.arrange();
    cx.notify();
    this.loaded("spaces", cx);
  }

  /**
   * One of what this copy waits for is in. With all of it, and a moment for the place that opened to read its data,
   * the copy says it is ready and is shown. While the person is typing it waits for them to pause, up to a few
   * seconds: the field they type in is replaced, and the keyboard does not follow into the new one.
   * @param {string} part @param {Context} cx
   */
  loaded(part, cx) {
    if (!this.loading.delete(part) || this.loading.size > 0) return;
    const since = Date.now();
    const show = (/** @type {Context} */ cx) => {
      const typed = Number(window.sessionStorage.getItem("typed") ?? 0);
      if (!this.launch && Date.now() - typed < 1200 && Date.now() - since < 6000) return void cx.timer.after(200, show);
      ready("window");
      // Diagrams and maths are laid out by large scripts that the start does not wait for (`diagram.js`, `math.js`):
      // they are loaded once the window is up, so an answer with a diagram or a formula finds them there.
      cx.timer.after(400, () => void loadPele());
      cx.timer.after(900, () => void loadMath());
      if (this.launch) return;
      this.focus.focus();
      // What comes after the copy is shown moves as usual.
      cx.timer.after(150, () => hold(false));
    };
    cx.timer.after(60, show);
  }

  /** The last step of the trail: what the sheet shows, when it shows a space or a page. */
  top() {
    return this.trail.length === 0 ? undefined : this.trail[this.trail.length - 1];
  }

  /** The space the sheet shows, if any: the space of the trail's last step, unless Settings is open. */
  get spaceId() {
    return this.section === undefined ? this.top()?.space : undefined;
  }

  /**
   * Shows a space, or a page of one, as a trail of its own: from the sidebar, from home, or by the agent's `show`.
   * A page comes after its space, so going back from it leads to the space. A step the trail already has is kept
   * as it is, scrolled where it was.
   * @param {string | Place | null} place @param {Context} cx
   */
  async open(place, cx) {
    const target = typeof place === "string" ? { space: place } : (place ?? {});
    if (typeof target.space !== "string") return;
    // Asked for before its space was loaded: `load` opens it once it is.
    if (!this.spaces.some((entry) => entry.id === target.space)) return void (this.wanted = target);
    const places = [{ space: target.space }, ...(typeof target.page === "string" ? [target] : [])];
    const before = this.top();
    const settings = this.section !== undefined;
    /** @type {Step[]} */
    const steps = [];
    for (const one of places) {
      const step = this.trail.find((step) => same(step, one)) ?? (await this.step(one, cx));
      if (step === undefined) return;
      steps.push(step);
    }
    const last = steps[steps.length - 1];
    // A step under the last one comes back; a new one comes in from below.
    this.how = this.trail.includes(last) ? "pop" : "open";
    this.cut(0, steps);
    this.trail = steps;
    this.section = undefined;
    this.moved(cx, last !== before || settings);
  }

  /**
   * Follows a link from what the sheet shows: one step deeper. A link to a place the trail already has goes back
   * to it instead. From home the trail starts at home; from a conversation or Settings, at the space.
   * @param {Place | null} to @param {Context} cx
   */
  async go(to, cx) {
    if (to === null || typeof to !== "object") return;
    const before = this.top();
    const space = typeof to.space === "string" ? to.space : before?.space;
    if (space === undefined) return;
    // A link to a space that is not there (a wrong id, or one deleted since) says so instead of doing nothing.
    if (!this.spaces.some((entry) => entry.id === space)) return void emit("action-error", { text: `There is no space "${space}" any more. It may have been renamed or deleted.` });
    const atHome = before === undefined && this.section === undefined && this.chatId === undefined;
    if ((before === undefined && !atHome) || this.section !== undefined) return this.open({ ...to, space }, cx);
    /** @type {Place} */
    const place = { space, page: typeof to.page === "string" ? to.page : undefined, id: key(to.id), title: to.title };
    const known = this.trail.findIndex((step) => same(step, place));
    if (known >= 0) return this.backTo(known, cx);
    const step = await this.step(place, cx);
    if (step === undefined) return;
    // The person went somewhere else meanwhile, or pressed the link twice: it is followed once, from where it was.
    if (this.top() !== before) return void (step.own && step.view?.release());
    if (this.trail.length === 0) this.trail.push(this.homeStep());
    this.trail.push(step);
    this.how = "push";
    this.moved(cx);
  }

  /**
   * Opens the `n`th space at the top of the sidebar (⌘1 to ⌘9), in the order the sidebar lists them.
   * @param {number} n
   */
  nth(n) {
    const ids = new Set(this.spaces.map((entry) => entry.id));
    const top = this.spaces.filter((entry) => {
      const within = this.placed[entry.id]?.within ?? null;
      return within === null || !ids.has(within);
    });
    const entry = top[n - 1];
    if (entry !== undefined) emit("open", entry.id);
  }

  /**
   * One step back along the trail. A conversation of a space, opened in full, goes back to its space, with the
   * conversation in the notch again. @param {Context} cx
   */
  back(cx) {
    // In Settings, Back leaves it, as the sidebar's Back row does.
    if (this.section !== undefined) return this.leave(cx);
    // From a run, back to the conversation that started it.
    const run = this.trail.length === 0 ? this.run() : undefined;
    const starter = run === undefined ? undefined : family([run], this.chats).under.keys().next().value;
    if (starter !== undefined) return void emit("select", starter);
    const chat = this.trail.length === 0 && this.section === undefined ? this.chats.find((entry) => entry.id === this.chatId) : undefined;
    if (chat?.space !== undefined && this.spaces.some((entry) => entry.id === chat.space)) {
      emit("beside", { space: chat.space, chat: null });
      chats.use(chat.space, chat.id);
      emit("open", chat.space);
      return;
    }
    // A new conversation of a space not sent yet: back to the space.
    if (this.trail.length === 0 && this.section === undefined && this.newIn !== undefined && this.spaces.some((entry) => entry.id === this.newIn)) return void emit("open", this.newIn);
    this.backTo(this.trail.length - 2, cx);
  }

  /** Goes back to a step of the trail, and takes the ones after it off. @param {number} index @param {Context} cx */
  backTo(index, cx) {
    if (this.section !== undefined || index < 0 || index >= this.trail.length - 1) return;
    this.cut(index + 1);
    // Back at home, the trail has done its work.
    if (this.trail.length === 1 && this.trail[0].home) {
      this.cut(0);
      this.turn(this.home, cx);
      this.remember();
      this.arrange();
      return void cx.notify();
    }
    this.how = "pop";
    this.moved(cx);
  }

  /** The first step of a trail started by a link of home. */
  homeStep() {
    return { n: ++this.steps, home: true, title: "Home" };
  }

  /**
   * Makes the step for a place: the space's own view, made the first time it is shown, or a new view of the page.
   * A page that cannot be loaded is still a step, which says why. @param {Place} place @param {Context} cx
   * @returns {Promise<Step | undefined>}
   */
  async step(place, cx) {
    if (place.home) return this.homeStep();
    const entry = this.spaces.find((entry) => entry.id === place.space);
    if (entry === undefined) return undefined;
    const n = ++this.steps;
    if (typeof place.page !== "string") {
      if (entry.view === undefined && entry.View !== undefined) {
        const noted = noting();
        entry.view = cx.new(entry.View);
        entry.waits = await this.awaiting(noted, cx);
      }
      return { n, space: entry.id, title: entry.name, view: entry.view, fill: entry.fill, waits: entry.waits, ...this.failed(entry.failure, entry.failedAt, cx) };
    }
    const page = place.page;
    const id = key(place.id);
    const title = typeof place.title === "string" && place.title.trim() !== "" ? place.title.trim() : words(page);
    const made = { n, space: entry.id, page, ...(id === undefined ? {} : { id }), title };
    if (!PAGE.test(page))
      return { ...made, failure: `"${page}" is not a page: a page is a file spaces/${entry.id}/pages/<name>.js, named in lowercase letters, digits and dashes.` };
    try {
      const module = await import(`./spaces/${entry.id}/pages/${page}.js`);
      const noted = noting();
      const view = cx.new(module.default, id === undefined ? {} : { id });
      return { ...made, view, own: true, fill: module.fill === true, waits: await this.awaiting(noted, cx) };
    } catch (error) {
      console.error(`spaces/${entry.id}/pages/${page}.js could not be opened: ${error}`);
      return { ...made, ...this.failed(String(error), Date.now(), cx) };
    }
  }

  /**
   * The wait for the data a new view follows (`noting` in lib/brain.js): over once every value has answered, which on
   * this computer is before the next frame and on a slow connection is not. Only the app's data is waited for: any
   * other topic may not exist yet, and would never answer. @param {() => string[]} noted What the view followed,
   * asked once its `init` has run. @param {Context} cx @returns {Promise<Wait>}
   */
  async awaiting(noted, cx) {
    await cx.sleep(0);
    const topics = noted();
    const keys = topics.filter((topic) => topic.startsWith("data/"));
    const wait = { id: `space-wait-${++this.steps}`, done: answered(keys) };
    if (wait.done) return wait;
    const since = Date.now();
    cx.spawn(async (cx) => {
      while (!answered(keys) && Date.now() - since < WAIT) await cx.sleep(16);
      // The view takes each value in its own turn, right after it answered.
      await cx.sleep(0);
      wait.done = true;
      ring(wait.id, cx, { shown: false });
      cx.notify();
    });
    return wait;
  }

  /**
   * Why a step has no view, and since when: the sheet shows the ring for a while before it says so (`GRACE`), and is
   * drawn again when that is over. @param {string | undefined} failure @param {number | undefined} since When it
   * failed. @param {Context} cx
   */
  failed(failure, since, cx) {
    if (failure === undefined) return {};
    const failedAt = since ?? Date.now();
    const left = failedAt + Math.max(GRACE.away, GRACE.published) + 50 - Date.now();
    if (left > 0)
      cx.spawn(async (cx) => {
        await cx.sleep(left);
        cx.notify();
      });
    return { failure, failedAt };
  }

  /** Whether a step that could not be loaded may still be on its way (`GRACE`). @param {Step} step */
  onItsWay(step) {
    if (step.failedAt === undefined) return false;
    const now = Date.now();
    if (away()) return now - step.failedAt < GRACE.away;
    return this.published !== null && now - this.published.at < GRACE.published && now - step.failedAt < GRACE.published;
  }

  /**
   * Opens again the trail that was open before the app was loaded anew, as far as its places still exist.
   * @param {Place[]} saved @param {Context} cx
   */
  async restore(saved, cx) {
    /** @type {Step[]} */
    const steps = [];
    for (const place of saved) {
      if (place === null || typeof place !== "object" || (place.home && steps.length > 0)) break;
      const step = await this.step(place, cx);
      // A page that is gone ends the trail where it was.
      if (step === undefined || (step.page !== undefined && step.view === undefined)) break;
      steps.push(step);
    }
    if (steps.length === 0 || (steps.length === 1 && steps[0].home)) return;
    this.cut(0, steps);
    this.trail = steps;
    this.how = "open";
    this.moved(cx);
  }

  /**
   * Takes the steps from `from` on off the trail. A view made for a step goes with it.
   * @param {number} from @param {Step[]} [keep] Steps that stay, in the trail that takes this one's place.
   */
  cut(from, keep = []) {
    for (const step of this.trail.splice(from)) if (step.own && !keep.includes(step) && step.view !== undefined) this.letGo(step.view, step.fill);
  }

  /**
   * Releases a view that is no longer needed. One of a space that is one screen may hold a web page (`lib/page.js`),
   * which is a native view over the window and goes away only once it is drawn out of sight: it is released after.
   * @param {import("gpui-kit").Entity} view @param {boolean} [fill]
   */
  letGo(view, fill) {
    if (fill) this.leaving.push(view);
    else view.release();
  }

  /**
   * The views of spaces that are one screen and are not on the sheet now, drawn where they take no room.
   *
   * Their web page (`lib/page.js`) is a native view laid over the window, which moves, and hides, only when it is
   * drawn: one that is simply no longer drawn stays where it was, over whatever the sheet shows next. Drawn at no
   * size it hides, and keeps what it holds (the photo open, what was undone) for when the space is shown again.
   * @param {Context} cx
   */
  parking(cx) {
    const drawn = new Set(this.section === undefined && this.trail.length > 0 ? this.trail.map((step) => step.view) : []);
    const views = new Set([
      ...this.spaces.filter((entry) => entry.fill).map((entry) => entry.view),
      ...this.trail.filter((step) => step.fill).map((step) => step.view),
      ...this.leaving,
    ]);
    const away = [...views].filter((view) => view !== undefined && !drawn.has(view));
    if (this.leaving.length > 0)
      cx.timer.after(250, () => {
        for (const view of this.leaving.splice(0)) view.release();
      });
    return div().absolute().top_0().left_0().w(0).h(0).overflow_hidden().children(away);
  }

  /**
   * The trail changed: its last step comes in, and the rest of the window follows. @param {Context} cx
   * @param {boolean} [turned] What the sheet shows changed, so it comes in. Not when only the steps before it did.
   */
  moved(cx, turned = true) {
    const top = this.top();
    if (turned) this.turn(top?.home ? this.home : top?.view, cx);
    // What had the keyboard (a conversation's field, a field of the step before) is no longer drawn: the window takes
    // it, so Esc and the shortcuts keep working without a click first.
    if (turned && phone() === null) this.focus.focus();
    this.noticed();
    this.arrange();
    this.remember();
    cx.notify();
  }

  /** Tells what stands over the sheet where the person is. Called whenever that changes, not while drawing. */
  arrange() {
    this.pin();
    this.hand();
    this.dress();
  }

  /**
   * The window wears the look of where the person is: the open space's own (`theme` in its `main.js`), over the
   * looks of the spaces it is within, over the app's. Home, conversations and Settings wear the app's.
   */
  dress() {
    // The introduction wears the looks of its scenes itself.
    if (this.intro !== undefined) return;
    /** @type {string[]} */
    const line = [];
    for (let at = this.spaceId; at !== undefined && at !== null && !line.includes(at); at = this.placed[at]?.within) line.unshift(at);
    const looked = line.map((id) => this.spaces.find((entry) => entry.id === id)?.theme);
    wear(looked);
    // The backdrop is the nearest one named, from the open space outwards; "none" is none.
    const page = (/** @type {unknown} */ given) =>
      typeof given === "string" ? given : given !== null && typeof given === "object" && "page" in given && typeof given.page === "string" ? given.page : undefined;
    const named = looked.findLastIndex((look) => page(look?.backdrop) !== undefined);
    const given = named < 0 ? undefined : looked[named]?.backdrop;
    const file = page(given) ?? "none";
    const whole = typeof given === "object" && given?.window === true;
    this.placeBackdrop(file === "none" ? undefined : { space: line[named], file, window: whole });
  }

  /**
   * Puts the page `target` names behind the window, or none. Its address carries what its folder holds as published,
   * so a publish that changed one of its files loads it anew and any other publish leaves it as it is.
   * @param {{ space: string, file: string, window: boolean } | undefined} target
   */
  placeBackdrop(target) {
    const want = target === undefined ? "" : `${target.space}/${target.file}`;
    const whole = target?.window === true;
    if (want === this.under.want && whole === this.under.window) return;
    if (whole !== this.under.window) ((this.under.window = whole), this.showBackdrop());
    if (want === this.under.want) return;
    this.under.want = want;
    if (target === undefined || !/^[a-z0-9][a-z0-9._-]*\.html?$/i.test(target.file)) {
      this.under.url = undefined;
      this.showBackdrop();
      return;
    }
    Promise.all([call("pages.root", {}), call("pages.stamp", { space: target.space })]).then(
      ([{ root }, { stamp }]) => {
        if (this.under.want !== want) return;
        this.under.url = stamp === "" ? undefined : `${root}/spaces/${target.space}/web/${target.file}?v=${stamp}`;
        this.showBackdrop();
      },
      (error) => console.log(`the backdrop of ${target.space} cannot be shown: ${String(error)}`),
    );
  }

  /**
   * Hands the backdrop to the host once its address and the look it is told are known, with where it lies: the
   * sheet, which moves as the sidebar narrows or widens, or the whole window. The same twice does nothing.
   */
  showBackdrop() {
    const { url, look } = this.under;
    if (look === "") return;
    const full = url === undefined ? "" : `${url}#theme=${encodeURIComponent(look)}`;
    // The host lays it in the Mac's own points, which are the window's times its zoom.
    const z = this.zoom;
    const area = this.under.window
      ? undefined
      : { left: (this.rail ? RAIL : this.sideWidth) * z, top: (this.rail ? BAND : GUTTER) * z, right: GUTTER * z, bottom: GUTTER * z, radius: radius.box * z };
    const told = `${full} ${JSON.stringify(area ?? null)}`;
    if (told === this.under.told) return;
    this.under.told = told;
    backdrop(url === undefined ? null : full, `window.spaces && window.spaces.retheme(${look})`, area);
  }

  /**
   * Whether the window goes to a space the agent of a conversation shows: only when the person is in that
   * conversation, open in full or in the notch while the notch is open. With the notch closed a person in a space
   * stays in it: they dropped something there and went on, it is routed to the space it belongs in
   * (`brain/moves.mjs`), and that space is marked in the sidebar. This is the rule to change for a window that should
   * follow more (every conversation written from here: `|| writtenHere().has(chat)`) or nothing at all.
   * @param {number} chat
   */
  follows(chat) {
    if (this.spaceId === undefined) return this.section === undefined && this.chatId === chat;
    return this.notchOpen && this.along() === chat;
  }

  /**
   * Notes, or forgets, a space an agent showed while its conversation was out of sight: its row is marked until the
   * person opens it. Kept in sessionStorage, since the publish that usually comes with a `show` loads the app anew.
   * @param {string} space @param {boolean} on
   */
  away(space, on) {
    if (this.shownAway.has(space) === on) return;
    if (on) this.shownAway.add(space);
    else this.shownAway.delete(space);
    window.sessionStorage.setItem("shown-away", JSON.stringify([...this.shownAway]));
  }

  /** The conversation the notch holds for the open space, if it has one yet. */
  along() {
    return this.spaceId === undefined ? undefined : (this.attached[this.spaceId] ?? this.assistants[this.spaceId]);
  }

  /**
   * Tells the pinned question where the person is. An open conversation, and the notch of an open space, show the
   * question of their own, so the pinned card leaves that one out; a question from elsewhere says where it comes from.
   */
  pin() {
    this.question.set_props({
      skip: this.section !== undefined ? undefined : this.spaceId === undefined ? this.chatId : this.along(),
      here: this.spaceId,
      names: Object.fromEntries(this.spaces.map((entry) => [entry.id, entry.name])),
    });
  }

  /**
   * The window takes the zoom kept in `settings/zoom` (the keys here, Settings › General). The level shows for a moment
   * when it changes, not when the window opens with it. A phone keeps its own size.
   * @param {number} value @param {Context} cx
   */
  zoomed(value, cx) {
    // A client of an older Spaces has no zoom: it keeps its own size.
    if (phone() !== null || typeof window.set_zoom !== "function") return;
    const zoom = Math.min(ZOOMS[ZOOMS.length - 1], Math.max(ZOOMS[0], value));
    const first = !this.zoomTaken;
    this.zoomTaken = true;
    if (zoom === this.zoom && !first) return;
    this.zoom = zoom;
    window.set_zoom(zoom);
    this.showBackdrop();
    if (first) return;
    this.zoomUntil = Date.now() + ZOOM_SHOWN;
    cx.notify();
    cx.timer.after(ZOOM_SHOWN + 20, (cx) => cx.notify());
  }

  /** ⌘=, ⌘− and ⌘0: the next zoom in or out, or none. @param {1 | -1 | 0} way @param {Context} cx */
  zoomBy(way, cx) {
    if (phone() !== null) return;
    const at = ZOOMS.reduce((best, one, n) => (Math.abs(one - this.zoom) < Math.abs(ZOOMS[best] - this.zoom) ? n : best), 0);
    const next = way === 0 ? 1 : ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, at + way))];
    // At the end the level shows again, which says it goes no further.
    if (next === this.zoom) {
      this.zoomUntil = Date.now() + ZOOM_SHOWN;
      cx.notify();
      cx.timer.after(ZOOM_SHOWN + 20, (cx) => cx.notify());
      return;
    }
    void local.set("settings/zoom", next);
  }

  /**
   * The zoom level, in the top right corner of the sheet for a moment after it changed, with a way back to 100%.
   * @param {Context} cx
   */
  zoomLevel(cx) {
    const colors = tone(cx);
    const shown = Date.now() < this.zoomUntil;
    return h_flex()
      .id("zoom-level")
      .absolute()
      .top((this.rail ? BAND : GUTTER) + space.md)
      .right(GUTTER + space.md)
      .opacity(shown ? 1 : 0)
      .transition("opacity", motion.fade)
      .when(!shown, (el) => el.invisible())
      .child(
        solid(h_flex())
          .items_center()
          .gap(space.sm)
          .h(32)
          .pl(space.md)
          .pr(space.xs)
          .rounded_full()
          .bg(colors.menu)
          .shadow(depth(cx).menu)
          .on_mouse_move((_event, cx) => {
            // Under the pointer it stays, so Reset can be reached.
            this.zoomUntil = Math.max(this.zoomUntil, Date.now() + 800);
            cx.timer.after(820, (cx) => cx.notify());
          })
          .child(div().min_w(40).text_size(type.ui).text_color(colors.fg).child(`${Math.round(this.zoom * 100)}%`))
          .child(
            div()
              .id("zoom-reset")
              .h(24)
              .px(space.sm)
              .flex()
              .items_center()
              .rounded_full()
              .text_size(type.small)
              .text_color(this.zoom === 1 ? colors.faint : colors.muted)
              .when(this.zoom !== 1, (el) => el.cursor_pointer().hover((style) => style.bg(colors.hover).text_color(colors.fg)).active(pressed))
              .on_click((_event, cx) => this.zoomBy(0, cx))
              .child("Reset"),
          ),
      );
  }

  /** The updater of the space in sight (⌘R, or pull down on a phone). */
  updateSpace() {
    const id = this.spaceId;
    if (id !== undefined && this.updates[id] !== undefined && !this.updates[id].running) updates.run(id);
  }

  /**
   * The inner listener follows a pull once it has reached the edge, before a reversal scrolls the page.
   * The outer one only gets the packets the scroller did not use.
   * @param {import("gpui-kit").ScrollWheelEvent} event @param {boolean} atEdge @param {Context} cx
   */
  pullUpdate(event, atEdge, cx) {
    const before = this.refreshPull.distance;
    const taking = this.refreshPull.step(event, atEdge);
    if (taking !== undefined) cx.stop_propagation();
    if (this.refreshPull.distance !== before) cx.notify();
    if (taking === "refresh") this.updateSpace();
  }

  /**
   * Where a drop would go (`dropTo` in lib/rows.js): only a space's own section of Settings can take files, and a
   * space with no notch takes them only when it says `drops`.
   */
  dropWhere() {
    const entry = this.spaces.find((one) => one.id === this.spaceId);
    return {
      section: this.section,
      taking: this.section?.startsWith("space:") === true,
      space: this.spaceId,
      drops: entry?.drops === true,
      notch: entry?.notch,
      notchOpen: notchOpen(),
      chat: this.chatId,
    };
  }

  /** Tells the notch which space is open, the conversation it holds, and how the space's updater is doing. */
  hand() {
    const id = this.spaceId;
    const entry = this.spaces.find((one) => one.id === id);
    this.notch.set_props({ space: id, name: entry?.name ?? id, chat: this.along() });
    // A conversation of a space picked in the sidebar opens its notch once the space is in sight: opened before, the
    // notch was closed again by the space it then got (`visit`).
    if (this.revealing !== undefined && id !== undefined && this.revealing.space === id && Date.now() - this.revealing.at < 5000) {
      this.revealing = undefined;
      emit("notch", "open");
    }
    this.freshen();
  }

  /**
   * Tells `page()` how fresh the space in sight is (ui.js draws it beside the title), and redraws that space when it
   * changed. Pages of a space say it too: they show the space's data.
   */
  freshen() {
    const id = this.spaceId;
    const state = id === undefined ? undefined : this.updates[id];
    if (state === undefined || state.running) this.refreshPull.reset();
    const value = id === undefined || state === undefined ? null : { space: id, state };
    const key = value === null ? "" : JSON.stringify(value);
    if (key === this.freshKey) return;
    this.freshKey = key;
    setFresh(value);
    const view = this.top()?.view;
    if (view !== undefined) this.later?.((cx) => cx.notify(view));
  }

  /** Whether a space has something the person has not seen: its updater changed its data, or an agent showed it out of sight. @param {string} id */
  news(id) {
    const state = this.updates[id];
    return this.shownAway.has(id) || (state !== undefined && (state.changedAt ?? 0) > (state.seenAt ?? 0));
  }

  /** What the open space's updater changed is in sight, so it is no longer marked in the sidebar. */
  noticed() {
    if (this.spaceId === undefined) return;
    this.away(this.spaceId, false);
    if (this.news(this.spaceId)) updates.seen(this.spaceId);
  }

  /**
   * Notes what the sheet shows, for the next time the app is loaded in this run, and tells the brain and the views
   * that follow it (`here`): work started from a space is told which of its pages the person is on.
   */
  remember() {
    const trail = this.trail.map(({ home, space, page, id, title }) => (home ? { home: true, title } : { space, page, id, title }));
    window.sessionStorage.setItem("open", JSON.stringify({ chat: this.chatId, section: this.section, trail, ...(this.newIn === undefined ? {} : { newIn: this.newIn }) }));
    // The conversation in sight, open in full or brought along to the space's notch: the agent does not notify about
    // what the person is looking at.
    const chat = this.section !== undefined ? null : this.trail.length === 0 ? (this.chatId ?? null) : (this.attached[this.spaceId ?? ""] ?? null);
    const here = JSON.stringify({ space: this.spaceId ?? null, chat, trail });
    if (here !== this.told) emit("here", JSON.parse((this.told = here)));
  }

  /**
   * Opens Settings, at a section: the one named, or the one shown last. What was open is remembered, and Back
   * returns to it. @param {string | undefined} section @param {Context} cx
   */
  configure(section, cx) {
    const next = sectionOf(section ?? this.lastSection ?? SECTIONS[0].id);
    if (this.section !== next) this.turn(this.setup, cx);
    this.section = this.lastSection = next;
    this.setup.set_props({ section: next });
    this.arrange();
    this.remember();
    cx.notify();
  }

  /** Leaves Settings for what was open before it: the trail, kept while Settings was open, or the conversation. @param {Context} cx */
  leave(cx) {
    if (this.trail.length > 0) {
      this.section = undefined;
      this.how = "open";
      return this.moved(cx);
    }
    const chat = this.chatId;
    emit("select", chat !== undefined && this.chats.some((row) => row.id === chat) ? chat : undefined);
  }

  /** The name of the section of Settings that is open. */
  sectionName() {
    const builtIn = SECTIONS.find((one) => one.id === this.section);
    if (builtIn !== undefined) return builtIn.name;
    const space = this.spaces.find((entry) => spaceSection(entry.id) === this.section);
    return space?.name ?? "Settings";
  }

  /**
   * Esc on a Mac. Over a space it closes the notch, grown or not. In a conversation the agent is working in, two
   * within `TWICE` stop it, as in a terminal agent: the first says so under the field (`esc-armed`), so one stray
   * press stops nothing. @param {boolean} inSpace @param {Context} cx
   */
  escape(inSpace, cx) {
    if (inSpace) {
      emit("notch", "close");
      // The field's own Escape has already let the keyboard go, so the notch cannot tell it had it: the window
      // takes it back here, or every shortcut would land on a field no longer drawn until a click.
      if (phone() === null) this.focus.focus();
      return;
    }
    if (this.section !== undefined || this.chatId === undefined) return;
    const chat = this.chatId;
    if (!this.chats.some((entry) => entry.id === chat && entry.busy)) return;
    const now = Date.now();
    if (this.escAt !== undefined && now - this.escAt < TWICE) {
      this.escAt = undefined;
      emit("esc-armed", false);
      chats.stop(chat);
      return;
    }
    this.escAt = now;
    emit("esc-armed", true);
    cx.timer.after(TWICE, () => {
      if (this.escAt !== now) return;
      this.escAt = undefined;
      emit("esc-armed", false);
    });
  }

  /** Narrows the sidebar to a rail of icons, or widens it again. @param {Context} cx */
  toggle(cx) {
    this.rail = !this.rail;
    this.fly = undefined;
    this.arrange();
    this.showBackdrop();
    window.localStorage.setItem("sidebar", this.rail ? "rail" : "full");
    cx.notify();
    this.relayout(cx);
  }

  /**
   * The sidebar's edge: the glass between it and the sheet, which drags it wider or narrower. Below the band at the
   * top, so the sidebar's button and the notch keep their place.
   */
  sideEdge() {
    return div()
      .id("side-edge")
      .absolute()
      .top(BAND)
      .bottom_0()
      .left(this.sideWidth - 4)
      .w(8)
      .cursor_col_resize()
      .on_mouse_down("left", (event, cx) => {
        this.sizing = { x: event.position.x, width: this.sideWidth };
        cx.stop_propagation();
        cx.notify();
      })
      // The root hears a release only over the window: let go outside it, the sidebar went on following the
      // pointer with no button held. Moved past a couple of points the press is a drag, whose end is told wherever
      // the button comes up.
      .draggable({ sideEdge: true }, (event, cx) => event.phase === "ended" && this.sized(cx));
  }

  /** How what moves with the sidebar's edge gets there: at once under the pointer, else gliding. */
  glide() {
    return this.sizing === undefined ? motion.glide : HELD;
  }

  /** The sidebar follows the pointer while its edge is dragged. @param {number} x @param {Context} cx */
  size(x, cx) {
    const from = this.sizing;
    if (from === undefined) return;
    const width = Math.round(Math.max(SIDE_LEAST, Math.min(SIDE_MOST, from.width + x - from.x)));
    if (width === this.sideWidth) return;
    this.sideWidth = width;
    this.showBackdrop();
    cx.notify();
    this.relayout(cx);
  }

  /** The drag of the sidebar's edge ended: its width is kept. @param {Context} cx */
  sized(cx) {
    if (this.sizing === undefined) return;
    this.sizing = undefined;
    window.localStorage.setItem("sideWidth", String(this.sideWidth));
    cx.notify();
  }

  /** Draws the view in sight again once this frame has set the sheet's new width (`setSheet`). @param {Context} cx */
  relayout(cx) {
    const view = this.top()?.view;
    if (view !== undefined) cx.timer.after(0, (cx) => cx.notify(view));
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    // The backdrop is told the look the window wears, again when it changes (light and dark).
    const seen = JSON.stringify(looks(cx));
    if (seen !== this.under.look) ((this.under.look = seen), this.showBackdrop());
    if (this.intro !== undefined) return div().size_full().child(this.intro);
    if (this.introducing || !this.knowsStart)
      return div()
        .size_full()
        .flex()
        .items_center()
        .justify_center()
        .bg(colors.window)
        .window_control_area("drag")
        .child(ring("start-wait", cx));
    const edges = phone();
    // What a space lays itself out in (`sheetWidth` in ui.js): the window less the sidebar or rail and the glass
    // around the sheet; on a phone, the width less its gutters. Set before the views below are drawn.
    const across = window.viewport_size().width;
    setSheet(edges !== null ? across - edges.left - edges.right - 2 * GUTTER - (this.docked() ? SIDE : 0) : across - (this.rail ? RAIL : this.sideWidth) - GUTTER);
    if (edges !== null) {
      // A phone that folds open may turn sideways, where its inner screen has the room for the sidebar beside the
      // sheet; an ordinary phone stays upright, since its sheet sideways is too low to use. It is told by its shape,
      // squat where a phone is tall: the screen's size cannot say, since iOS draws an upright-only app scaled down in
      // the middle of a screen held sideways and reports that box as the screen.
      const tall = window.viewport_size().height;
      const roomy = Math.max(across, tall) / Math.max(1, Math.min(across, tall)) < SQUAT;
      if (roomy !== this.roomy) {
        this.roomy = roomy;
        cx.timer.after(0, () => host.orientations(roomy ? ["portrait", "landscape"] : ["portrait"]));
      }
      return this.phone(edges, cx);
    }
    const current = this.spaces.find((entry) => entry.id === this.spaceId);
    // A conversation in sight shows the question of its own, in place of its prompt field; so does the notch.
    const mine = this.section !== undefined ? undefined : current === undefined ? this.chatId : this.along();
    const asking = this.asked.some((asked) => asked.chat !== mine);
    // A space and Settings keep room at their end only while a question is pinned over it.
    this.room = asking ? ROOM : 0;
    // A backdrop behind the sheet shows through it only if the window's tint leaves the sheet out.
    const hole = this.under.want !== "" && !this.under.window;
    return div()
      .size_full()
      .relative()
      .when(!hole, (el) => el.bg(colors.window))
      .when(hole, (el) => el.child(this.surround(colors.window)))
      .track_focus(this.focus)
      // Esc, wherever the keyboard is, once a field or a menu has had its turn at it (`escape`).
      .on_key_down((event, cx) => event.keystroke === "escape" && this.escape(current !== undefined, cx))
      .on_mouse_move((event, cx) => (this.sizing !== undefined ? this.size(event.position.x, cx) : this.aim(event.position, cx)))
      .on_mouse_up("left", (_event, cx) => this.sized(cx))
      .on_action("new_chat", () => emit("select", undefined))
      .on_action("toggle_sidebar", (_event, cx) => this.toggle(cx))
      .on_action("open_settings", () => emit("settings", undefined))
      .on_action("go_back", (_event, cx) => this.back(cx))
      .on_action("export_pdf", (_event, cx) => this.exportPdf(cx))
      // ⌘R: the open space's updater runs now.
      .on_action("update_space", () => this.updateSpace())
      // ⌘=, ⌘− and ⌘0 zoom the whole window, as a browser zooms a page.
      .on_action("zoom_in", (_event, cx) => this.zoomBy(1, cx))
      .on_action("zoom_out", (_event, cx) => this.zoomBy(-1, cx))
      .on_action("zoom_reset", (_event, cx) => this.zoomBy(0, cx))
      // ⌘K opens the notch of the open space with the keyboard in its field.
      // ⌘K puts the keyboard where the agent is asked: the notch over a space, else the field of the conversation or home.
      .on_action("ask", () => emit(current !== undefined ? "notch" : "type", current !== undefined ? "type" : this.chatId === undefined && this.newIn === undefined ? "home" : "chat"))
      // ⌘1 to ⌘9: the spaces at the top of the sidebar, in its order.
      .map((el) => NTH.reduce((el, n) => el.on_action(`space_${n}`, () => this.nth(n)), el))
      .child(
        h_flex()
          .size_full()
          .child(this.side(cx))
          .child(
            v_flex()
              .flex_1()
              .min_w_0()
              .h_full()
              .pr(GUTTER)
              .pb(GUTTER)
              // The glass over the sheet, which the window is dragged by. With the sidebar a rail, the window's
              // buttons have no room beside the lights in it, so this is as tall as their row and they stand here.
              .child(div().id("over-sheet").flex_none().w_full().h(this.rail ? BAND : GUTTER).transition("height", motion.glide).when(!WINDOWS, (el) => el.window_control_area("drag")))
              .child(
                // The sheet. Views draw on it and never paint a background of their own.
                div()
                  .flex_1()
                  .min_h_0()
                  .w_full()
                  .rounded(radius.box)
                  .bg(colors.pane)
                  .shadow(depth(cx).sheet)
                  .overflow_hidden()
                  .relative()
                  .child(
                    this.section === undefined && this.trail.length > 0
                      ? this.levels(cx)
                      : // What the sheet shows stands on a stage of its own, which comes in when it changes.
                        div()
                          .size_full()
                          .map(enter(`stage-${this.stage}`, cx, { order: 0, rise: 8 }))
                          .child(this.section !== undefined ? this.settingsPane() : this.sheetChat()),
                  )
                  .child(this.parking(cx))
                  .child(this.pinned(asking, cx))
                  .when(Boolean(this.dissolving?.page), (el) => el.child(this.dust(cx))),
              ),
          ),
      )
      .child(this.lead(cx))
      .when(!this.rail, (el) => el.child(this.sideEdge()))
      .child(this.zoomLevel(cx))
      .when(this.rail && this.fly !== undefined, (el) => el.child(this.flyout(cx)))
      // The picture a deleted space falls apart from, loaded while the press is held and kept while it falls.
      .when((this.picture?.src ?? this.dissolving?.src) !== undefined, (el) =>
        el.child(image(this.picture?.src ?? this.dissolving?.src ?? "").absolute().top_0().left_0().size(1).opacity(0.01)),
      )
      // The notch hangs from the top of the window, over the middle of the sheet, or where the space asks
      // (`export const notch` in its main.js: `false` for none, `{ place: "top-left" | "top-right" }`).
      .when(current !== undefined && current.notch !== "none", (el) =>
        el.child(
          h_flex()
            .absolute()
            .top_0()
            .left(this.rail ? RAIL : this.sideWidth)
            .transition("left", this.glide())
            .right(GUTTER)
            .when(current?.notch === "top-left", (el) => el.justify_start().pl(space.lg))
            .when(current?.notch === "top-right", (el) => el.justify_end().pr(space.lg))
            .when(current?.notch !== "top-left" && current?.notch !== "top-right", (el) => el.justify_center())
            .child(this.notch),
        ),
      );
  }

  /** On a phone wide enough for both (a foldable open and turned sideways), the sidebar stands beside the sheet. */
  docked() {
    return phone() !== null && window.viewport_size().width >= DOCKED;
  }

  /**
   * On a phone: the window as on the Mac, glass with the sheet on it, but the sheet takes the whole width and the
   * sidebar is a drawer, opened with the button at the top left and closed by choosing something in it or by a tap
   * beside it. A finger moves it too (`slide`): a pan to the right from the screen's left edge pulls it out, a pan to the left on it or
   * beside it pushes it back, and it follows the finger until it lets go. Everything stays clear of the status bar and the home bar (`edges`). The sheet ends a gutter from the
   * bottom of the screen with corners concentric with the screen's (its radius less the gutter), and what it shows
   * keeps clear of the home bar inside it; while the keyboard is up the sheet ends a gutter above it instead, so the
   * field being typed in and what is sent from it stay in sight. The notch of an open space rises from the bottom of
   * the sheet, where a thumb is, not from the camera's island (`notch.js`).
   * @param {{ top: number, bottom: number, left: number, right: number, cornerTop: number, cornerBottom: number }} edges @param {Context} cx
   */
  phone(edges, cx) {
    const colors = tone(cx);
    // The drawer is the full sidebar: a phone has the room for its labels, and no pointer to fly a rail out with.
    this.rail = false;
    // Wide enough (a foldable open and sideways), the sidebar is not a drawer: it stands beside the sheet as on a Mac.
    const docked = this.docked();
    // Choosing a space, a conversation or a section of Settings closes the drawer.
    const at = `${this.spaceId}|${this.chatId}|${this.section}`;
    if (this.drawer !== undefined && this.drawer !== at) this.drawer = undefined;
    const open = this.drawer !== undefined;
    const wide = SIDE + edges.left;
    // How much of the drawer is out, 0 to 1: where the finger holds it, or where it belongs.
    const out = docked ? 1 : this.pull === undefined ? (open ? 1 : 0) : Math.min(1, Math.max(0, this.pull / wide));
    // A space's web page stands over what the app draws on a phone: it steps aside while the drawer is out (`lib/page.js`).
    const over = out > 0 && !docked;
    if (over !== Boolean(this.drawerShown)) cx.timer.after(0, () => emit("drawer-shown", (this.drawerShown = over)));
    // Under a finger it is drawn where the finger is; let go, it glides from there to where it belongs.
    const follow = this.pull === undefined ? motion.glide : HELD;
    const slide = (/** @type {import("gpui-kit").ScrollWheelEvent} */ event, /** @type {Context} */ cx) => this.slide(event, wide, at, cx);
    const typing = edges.keyboard > 0;
    // The home bar, inside the bottom of the sheet; the keyboard covers it while it is up.
    const { home, round: bottom } = sheetFoot();
    const current = this.section === undefined ? this.spaces.find((entry) => entry.id === this.spaceId) : undefined;
    const mine = this.section !== undefined ? undefined : current === undefined ? this.chatId : this.along();
    const asking = this.asked.some((asked) => asked.chat !== mine);
    // A space's end scrolls clear of the notch, and of a question pinned over it.
    // The closed notch stands in the top right corner, so only a question pinned over the bottom needs room there.
    this.room = asking ? ROOM : 0;
    const sheet = div()
      .flex_1()
      .min_h_0()
      .w_full()
      .rounded_t(radius.box)
      .rounded_b(bottom)
      .pb(home)
      .bg(colors.pane)
      .shadow(depth(cx).sheet)
      .overflow_hidden()
      .relative()
      .child(
        this.section === undefined && this.trail.length > 0
          ? this.levels(cx)
          : div()
              .size_full()
              .map(enter(`stage-${this.stage}`, cx, { order: 0, rise: 8 }))
              .child(this.section !== undefined ? this.settingsPane() : this.sheetChat()),
      )
      .child(this.parking(cx))
      .child(this.pinned(asking, cx, home + (current !== undefined ? HANG : 0)))
      // Closed, the notch is a button in the bottom-right corner; open, it takes the sheet's width.
      // A space that asks for no notch (`export const notch = false`) has none; a phone keeps its corner whatever place it names.
      .when(current !== undefined && current.notch !== "none", (el) => el.child(v_flex().absolute().inset_0().justify_end().items_end().child(this.notch)));
    return div()
      .size_full()
      .relative()
      // No desktop is blurred behind a phone's window: the glass's tint is laid over the paper of the appearance.
      .bg(paper(cx))
      .track_focus(this.focus)
      .on_action("go_back", (_event, cx) => this.back(cx))
      // A pan to the right from the left edge, that nothing in the sheet took, pulls the drawer out.
      .on_scroll_wheel(slide)
      .child(
        v_flex()
          .absolute()
          .inset_0()
          .bg(colors.window)
          // The sheet starts just under the status bar: the menu button floats in its corner rather than taking a
          // band of the screen's height above it.
          // Sideways there is no status bar above it, so it keeps the gutter it has on its other sides.
          .pt(Math.max(edges.top, docked ? GUTTER : 0) + TOP)
          .pb(typing ? edges.keyboard + GUTTER : GUTTER)
          .pl(docked ? wide : edges.left + GUTTER)
          .pr(edges.right + GUTTER)
          .child(sheet),
      )
      // Glass over what scrolls under it; a page's title stands beside it (`MENU_BUTTON` in ui.js).
      .when(!docked, (el) => el.child(
        afloat(MENU_BUTTON.box, cx)
          .absolute()
          .top(edges.top + TOP + MENU_BUTTON.inset)
          .left(edges.left + GUTTER + MENU_BUTTON.inset)
          .child(
            iconButton("phone-menu", "menu", (_event, cx) => {
              this.refreshPull.reset();
              this.drawer = at;
              cx.notify();
            }, cx, { box: MENU_BUTTON.box, mark: MENU_BUTTON.mark })
              .rounded_full()
              .text_color(colors.fg)
              .bg(colors.raised),
          ),
      ))
      // The way back, as ChatGPT's switch: a glass pill in the middle of the top, level with the menu button.
      .when(this.wayBackTitle() !== null, (el) =>
        el.child(
          h_flex()
            .absolute()
            .top(edges.top + TOP + MENU_BUTTON.inset)
            .left(docked ? wide : 0)
            .right(0)
            .justify_center()
            .child(
              div()
                .flex_none()
                .h(MENU_BUTTON.box)
                .rounded_full()
                .bg(colors.pane)
                .child(
                  h_flex()
                    .id("phone-back")
                    .h_full()
                    .max_w(220)
                    .items_center()
                    .gap(4)
                    .pl(8)
                    .pr(14)
                    .rounded_full()
                    .bg(colors.raised)
                    .text_size(type.ui)
                    .font_medium()
                    .text_color(colors.fg)
                    .cursor_pointer()
                    .active(pressed)
                    .on_click(() => emit("back"))
                    .child(icon("arrow-left", 18))
                    .child(div().min_w_0().truncate().child(this.wayBackTitle() ?? "")),
                ),
            ),
        ),
      )
      // A tap beside the open drawer closes it, and nothing under it.
      .child(
        // Hidden, it is still laid out (so it fades in from where it was) and must take no pointer: what is solid
        // occludes everything behind it.
        (!docked && (out > 0 || open) ? solid(div(), slide) : div())
          .id("phone-scrim")
          .absolute()
          .inset_0()
          .bg(scrim)
          .opacity(docked ? 0 : out)
          .transition("opacity", follow)
          .when(docked || (out === 0 && !open), (el) => el.invisible())
          .on_click((_event, cx) => {
            this.drawer = undefined;
            cx.notify();
          }),
      )
      // What is pressed in the drawer is not pressed on the sheet under it too.
      .child(
        solid(div(), slide)
          .id("phone-drawer")
          .absolute()
          .top_0()
          .bottom_0()
          // Closed, it is clear of the screen with its shadow.
          .left(-(wide + 24) * (1 - out))
          .transition("left", follow)
          .w(wide)
          .bg(paper(cx))
          .when(!docked, (el) => el.shadow(depth(cx).sheet))
          .child(
            v_flex()
              .size_full()
              .bg(colors.window)
              // The sidebar's own top band stands where the button that opened it is.
              .pt(edges.top)
              .pl(edges.left)
              .pb(edges.bottom)
              .child(div().size_full().child(this.side(cx))),
          ),
      );
  }

  /**
   * A finger's pan across on a phone moves the drawer. Closed, a pan to the right from the left edge pulls it out; open, a pan to the left
   * pushes it in. Let go, it stays out when it was flicked out or is more than half out, and goes back otherwise.
   * @param {import("gpui-kit").ScrollWheelEvent} event @param {number} wide @param {string} at @param {Context} cx
   */
  slide(event, wide, at, cx) {
    // Beside the sheet it is not a drawer: nothing to pull.
    if (this.docked()) return;
    const open = this.drawer !== undefined;
    // Closed, only a pan from the screen's left edge pulls it out: one across the sheet is the space's.
    const pan = this.across.step(event, (toward, first) => (open ? toward === -1 : toward === 1 && first.position.x <= EDGE));
    if (pan === undefined) return;
    const from = open ? wide : 0;
    if (!("flung" in pan)) this.pull = from + pan.travel;
    else {
      const reached = Math.min(wide, Math.max(0, from + pan.travel));
      const out = pan.flung !== 0 ? pan.flung > 0 : reached > wide / 2;
      this.pull = undefined;
      this.drawer = out ? at : undefined;
    }
    cx.notify();
  }

  /**
   * The window's tint everywhere but the sheet, for a backdrop behind the sheet: four strips around it and a piece at
   * each corner, a square without the quarter circle of the sheet's corner. They move as the sheet does when the
   * sidebar narrows or widens.
   * @param {string} color
   */
  surround(color) {
    const left = this.rail ? RAIL : this.sideWidth;
    const top = this.rail ? BAND : GUTTER;
    const r = radius.box;
    /** A corner piece: the square's corner at (`x`, `y`) of 0 or `r`, the circle's centre opposite it. @param {0 | 1} right @param {0 | 1} bottom */
    const corner = (right, bottom) => {
      const x = (/** @type {number} */ at) => (right ? r - at : at);
      const y = (/** @type {number} */ at) => (bottom ? r - at : at);
      // Mirrored once (one of right, bottom), the arc turns the other way.
      const path = PathBuilder.fill().move_to(x(0), y(0)).line_to(x(r), y(0)).arc_to(r, r, 0, false, right !== bottom, x(0), y(r)).close().build();
      const piece = window.paint_path(path, color).absolute().size(r);
      const across = right ? piece.right(GUTTER) : piece.left(left).transition("left", this.glide());
      return bottom ? across.bottom(GUTTER) : across.top(top).transition("top", this.glide());
    };
    return div()
      .absolute()
      .inset_0()
      .child(div().absolute().top_0().bottom_0().left_0().w(left).transition("width", this.glide()).bg(color))
      .child(div().absolute().top_0().bottom_0().right_0().w(GUTTER).bg(color))
      .child(div().absolute().top_0().left(left).right(GUTTER).h(top).transition("left", this.glide()).transition("height", this.glide()).bg(color))
      .child(div().absolute().bottom_0().left(left).right(GUTTER).h(GUTTER).transition("left", this.glide()).bg(color))
      .child(corner(0, 0))
      .child(corner(1, 0))
      .child(corner(0, 1))
      .child(corner(1, 1));
  }

  /**
   * Exports a space as a PDF in Downloads, which opens: the one whose menu was used (`space`), or with ⌘P what the
   * sheet shows, the space or the page of it in sight. Drawn anew off screen, whole: what the space shows when it
   * opens, not where it was scrolled or a field being typed in. Its row spins until the PDF is there.
   * @param {Context} cx @param {string} [space]
   */
  exportPdf(cx, space) {
    const step = space === undefined ? this.top() : { space, page: undefined, id: undefined, title: undefined };
    if ((space === undefined && this.section !== undefined) || step?.space === undefined) return;
    if (this.exporting !== undefined) {
      const busy = this.spaces.find((entry) => entry.id === this.exporting)?.name ?? this.exporting;
      return void emit("action-error", { text: `${busy} is still being exported as a PDF. Try again once it is in Downloads.` });
    }
    const name = this.spaces.find((entry) => entry.id === step.space)?.name ?? step.space;
    const title = step.page === undefined ? name : `${name} – ${step.title}`;
    this.exporting = step.space;
    cx.notify();
    const look = { colors: tone(cx), shadows: depth(cx) };
    cx.spawn(async (cx) => {
      try {
        await app.exportPdf({ space: step.space, title, ...(step.page === undefined ? {} : { page: step.page }), ...(step.id === undefined ? {} : { id: step.id }) });
      } catch (error) {
        window.open_dialog(() =>
          dialog(look, `${title} was not exported`, String(error?.message ?? error)).child(
            dialogActions([dialogButton(look, { id: "export-ok", label: "OK", kind: "main", onClick: () => void window.close_dialog() })]),
          ),
        );
      }
      this.exporting = undefined;
      cx.notify();
    });
  }

  /**
   * The window's button beside the traffic lights, which narrows the sidebar. It stands over the sidebar's first
   * row, or over the sheet while the sidebar is a rail. The way back is on the page, above its title (`page`).
   * @param {Context} cx
   */
  lead(cx) {
    return h_flex()
      .absolute()
      .top_0()
      // The traffic lights do not zoom with the window: the button keeps clear of them at any zoom.
      .left(Math.max(LIGHTS, LIGHTS / this.zoom))
      .h(BAND)
      .items_center()
      .gap(2)
      .child(
        iconButton("toggle-sidebar", "panel-left", (_event, cx) => this.toggle(cx), cx).tooltip(
          this.rail ? `Show the sidebar  ${keys("⌘B")}` : `Hide the sidebar  ${keys("⌘B")}`,
        ),
      );
  }

  /**
   * What is pinned over the bottom of the sheet, not in what scrolls, so it is always in sight: a question the
   * agent asks from a conversation that is not in sight. What the agent does for a space is in its notch. On a phone
   * it stands `lift` higher, over the home bar and the notch.
   * @param {boolean} asking @param {Context} cx @param {number} [lift]
   */
  pinned(asking, cx, lift = 0) {
    // Gone, the card is forgotten, so the next question comes up as this one did.
    if (!asking) arrived("pinned-question", cx, { shown: false });
    return v_flex()
      .absolute()
      .left_0()
      .right_0()
      .bottom_0()
      .px(lift > 0 ? space.md : space.lg)
      .pb(space.md + lift)
      .child(
        v_flex()
          .w_full()
          .max_w(720)
          .mx_auto()
          .gap(space.sm)
          // It comes up from the edge.
          .when(asking, (el) => el.child(solid(div().w_full()).child(this.question).map(enter("pinned-question", cx, { keep: true, order: 0, rise: 16 })))),
      );
  }

  /**
   * Goes to the space a conversation of the list belongs to, with the conversation in its notch, open until the
   * pointer has been on it and left. One whose space is gone opens in full. @param {ChatRow} chat
   */
  visit(chat) {
    const id = chat.space ?? "";
    if (!this.spaces.some((entry) => entry.id === id)) return void emit("select", chat.id);
    chats.use(id, chat.id);
    // A conversation of the sidebar that came along to the space gives way.
    emit("beside", { space: id, chat: null });
    this.unread.delete(chat.id);
    if (this.spaceId === id) return void emit("notch", "open");
    this.revealing = { space: id, at: Date.now() };
    emit("open", id);
  }

  /** Settings on the sheet, scrolled like a space. */
  settingsPane() {
    return div()
      .id("settings-pane")
      .size_full()
      .overflow_y_scrollbar()
      .child(v_flex().w_full().min_h_full().pb(this.room ?? 0).child(this.setup));
  }

  /**
   * The trail's steps, one over the other. Only the last is in sight. The ones under it are still drawn, out of
   * sight and out of reach, so each keeps its place: going back shows a page scrolled where it was left. A step
   * taken comes in from the right, one gone back to from the left, where it waited.
   * @param {Context} cx
   */
  levels(cx) {
    const last = this.trail.length - 1;
    const how = this.how === "push" ? { rise: 0, slide: motion.slide } : this.how === "pop" ? { rise: 0, slide: -motion.slide } : { rise: 8 };
    return div()
      .size_full()
      .relative()
      .children(
        this.trail.map((step, index) => {
          const shown = div().size_full();
          return div()
            .absolute()
            .top_0()
            .left_0()
            .size_full()
            .when(index !== last, (el) => el.invisible())
            // An element that is not shown still lays its children out, and a web page laid out is a page drawn:
            // one of a space of one screen under the last step takes no room instead (`parking`).
            .when(index !== last && step.fill === true, (el) => el.w(0).h(0).overflow_hidden())
            .child(
              (index === last
                ? shown.map(enter(`level-${step.n}`, cx, { order: 0, ...how }))
                : shown.id(`level-${step.n}`).opacity(0).relative().left(-motion.slide)
              ).child(this.level(step, cx)),
            );
        }),
      );
  }

  /** What one step of the trail shows. @param {Step} step @param {Context} cx */
  level(step, cx) {
    const colors = tone(cx);
    if (step.home) return this.home;
    // Its data, or the file itself, is still on its way: the ring, which shows nothing for the first half second.
    if (step.view === undefined ? this.onItsWay(step) : step.waits?.done === false)
      return div().size_full().flex().items_center().justify_center().child(ring(step.waits?.id ?? `step-wait-${step.n}`, cx));
    if (step.view === undefined)
      return v_flex()
        .p(space.xl)
        .gap(space.sm)
        .child(div().text_size(type.body).text_color(colors.fg).child(`${step.title} could not be opened.`))
        .child(div().text_size(type.ui).text_color(colors.muted).child(fixable(step.failure)))
        // The way out is the agent, as for an addition that failed in Settings › Agent: it reads the error and fixes the file.
        .when(step.space !== undefined && step.failure !== undefined, (el) =>
          el.child(
            h_flex().pt(space.xs).child(
              button(
                {
                  id: `fix-level-${step.n}`,
                  label: "Ask to fix",
                  kind: "main",
                  onClick: () => {
                    const file = step.page === undefined ? `spaces/${step.space}/main.js` : `spaces/${step.space}/pages/${step.page}.js`;
                    chats.send(undefined, `${file} could not be opened: ${fixable(step.failure)} Fix it and publish.`).then((chat) => emit("select", chat), () => {});
                  },
                },
                cx,
              ),
            ),
          ),
        );
    // A space that is one screen is given the sheet's size, under the notch: its own height is then known, which a
    // page of its own (`lib/page.js`) and anything else that fills the space needs.
    // It has no title of its own to stand above, so the way back stands over its top left corner.
    const index = this.trail.indexOf(step);
    const before = index > 0 ? this.trail[index - 1] : undefined;
    const state = step.space !== undefined && this.section === undefined ? this.updates[step.space] : undefined;
    if (step.fill)
      return div()
        .size_full()
        .relative()
        .child(div().absolute().top(space.sm).left_0().right_0().bottom_0().child(step.view))
        // It has no title for how fresh it is to stand under: that stands over its top right corner, in one line.
        // On a phone that corner is Ask's: only an updater that fails says so, under it.
        .when(state !== undefined && (phone() === null || (typeof state.error === "string" && !state.running)), (el) =>
          el.child(
            div()
              .absolute()
              .top(phone() === null ? space.sm : MENU_BUTTON.inset * 2 + MENU_BUTTON.box)
              .right(space.md)
              .px(6)
              .py(2)
              .rounded(radius.control)
              .bg(colors.panel)
              .child(freshness(step.space ?? "", state, cx, { compact: true })),
          ),
        )
        .when(before !== undefined && phone() === null, (el) =>
          el.child(
            div()
              .absolute()
              // On a phone, beside the menu button and level with it (`MENU_BUTTON` in ui.js).
              .top(space.sm)
              .left(phone() === null ? space.md : MENU_BUTTON.inset + MENU_BUTTON.box + space.xs)
              .px(4)
              .rounded(radius.control)
              .bg(colors.panel)
              .child(backLink(before?.title ?? "", cx)),
          ),
        );
    const edges = phone();
    const canPull = edges !== null && edges.keyboard === 0 && step === this.top() && this.drawer === undefined &&
      state !== undefined && !state.running;
    const distance = canPull ? this.refreshPull.distance : 0;
    const ready = distance >= REFRESH_PULL;
    const lift = Math.min(54, distance * 0.65);
    const body = v_flex().w_full().min_h_full().pt(edges === null ? space.sm : 0).pb(this.room ?? 0);
    // Open just enough room for a cue under the finger; nothing is added to a page's resting height.
    if (edges !== null) body.child(
      h_flex().id("refresh-cue").w_full().flex_none().h(lift).overflow_hidden()
        .transition("height", distance > 0 ? HELD : motion.enter)
        .justify_center().items_center().gap(6)
        .opacity(Math.min(1, Math.max(0, (lift - 10) / 18)))
        .text_size(type.small).text_color(ready ? colors.fg : colors.muted)
        // The ring draws itself as far as the pull has come, and is whole when letting go updates.
        .when(distance > 0, (el) => el.child(ringMark(cx, { width: 22, share: distance / REFRESH_PULL, color: ready ? colors.fg : colors.muted })).child(ready ? "Release to update" : "Pull to update")),
    );
    const scroller = div()
      .id(`scroll-${step.n}`)
      .size_full()
      .overflow_y_scrollbar()
      .when(canPull, (el) => el.on_scroll_wheel((event, cx) => this.pullUpdate(event, false, cx)))
      // Keep the end clear of the notch and pinned question.
      .child(body.child(step.view));
    if (edges === null) return scroller;
    return div().id("refresh-edge").size_full()
      .when(canPull, (el) => el.on_scroll_wheel((event, cx) => this.pullUpdate(event, true, cx)))
      .child(scroller);
  }

  /** The sidebar, on the glass. While Settings is open it lists Settings' sections instead. @param {Context} cx */
  side(cx) {
    const rail = this.rail;
    const configuring = this.section !== undefined;
    const inChat = this.spaceId === undefined && !configuring;
    // Closed, Settings' rows are forgotten, so they come in again the next time it opens.
    if (!configuring) for (const key of this.navKeys ?? []) arrived(`settings-nav-${key}`, cx, { shown: false });
    // Conversations have no icon, so a rail has nothing to show of them. They stay until it has narrowed.
    const narrowing = moving("sidebar", rail, motion.glide.duration, cx);
    return v_flex()
      .id("sidebar")
      .w(rail ? RAIL : this.sideWidth)
      .transition("width", this.glide())
      .h_full()
      .flex_none()
      .overflow_hidden()
      // The row of the traffic lights, which the window is dragged by. The window's buttons stand over it (`lead`).
      // A phone has no traffic lights: the drawer's rows start under the status bar.
      .when(phone() === null, (el) => el.child(div().id("lights").flex_none().w_full().h(BAND).when(!WINDOWS, (el) => el.window_control_area("drag"))))
      .when(phone() !== null, (el) => el.child(div().flex_none().h(space.sm)))
      .child(
        v_flex()
          .flex_none()
          .px(GUTTER)
          .when(!configuring, (el) => el.child(this.switcher(rail, cx)))
          .child(
            configuring
              ? navRow({ id: "settings-back", glyph: "arrow-left", label: "Back", rail, onClick: (_event, cx) => this.leave(cx) }, cx)
              : navRow(
                  {
                    id: "new-chat",
                    glyph: "square-pen",
                    label: "New chat",
                    rail,
                    selected: inChat && this.chatId === undefined && this.newIn === undefined,
                    trailing: shortcut("⌘N", cx),
                    onClick: () => emit("select", undefined),
                  },
                  cx,
                ),
          ),
      )
      .child(
        v_flex()
          .id("sidebar-lists")
          .flex_1()
          .min_h_0()
          .overflow_y_scrollbar()
          .px(GUTTER)
          .pb(GUTTER)
          .gap(2)
          .when(configuring, (el) => el.children(this.sections(cx)))
          .when(!configuring && this.spaces.length > 0, (el) =>
            el.child(this.slot("label-spaces", navLabel("Spaces", cx, rail), cx)).children(this.spaceRows(narrowing, cx)),
          )
          .when(!configuring && (!rail || narrowing), (el) => el.children(this.conversations(inChat, cx))),
      )
      .when(!configuring, (el) =>
        el.child(
          v_flex()
            .flex_none()
            .px(GUTTER)
            .pb(GUTTER)
            .child(
              navRow(
                {
                  id: "open-settings",
                  glyph: "settings",
                  label: "Settings",
                  rail,
                  trailing:
                    this.behind === null
                      ? shortcut("⌘,", cx)
                      : h_flex().gap(space.sm).items_center().child(this.waiting(cx)).child(shortcut("⌘,", cx)),
                  onClick: () => emit("settings", this.behind === null ? undefined : "app"),
                },
                cx,
              ),
            ),
        ),
      );
  }

  /**
   * The spaces in the sidebar, each under the space it is within (`SPACE.md`), standing in a little further. A
   * space with spaces within it folds them away with the chevron its row brings out under the pointer, and shows
   * one while they are folded; the choice outlives the window. A rail shows only the spaces at the top, as icons; the
   * spaces within one fly out beside it under the pointer (`flyout`). Those stay in the column until it has narrowed.
   * @param {boolean} narrowing @param {Context} cx
   */
  spaceRows(narrowing, cx) {
    const rail = this.rail;
    const colors = tone(cx);
    const ids = new Set(this.spaces.map((entry) => entry.id));
    const parent = (/** @type {string} */ id) => {
      const within = this.placed[id]?.within ?? null;
      return within !== null && ids.has(within) ? within : null;
    };
    const under = (/** @type {string | null} */ id) => this.spaces.filter((entry) => parent(entry.id) === id);
    /**
     * `lines` says, for each level above the row's parent, whether that level's line goes on past the row; `last`,
     * whether the row is its parent's last (`guides`).
     * @type {{ entry: Space, depth: number, kids: number, folded: boolean, lines: boolean[], last: boolean }[]}
     */
    const rows = [];
    const walk = (/** @type {Space} */ entry, /** @type {number} */ depth, /** @type {boolean} */ hidden, /** @type {boolean[]} */ lines, /** @type {boolean} */ last) => {
      const kids = under(entry.id);
      const folded = this.folded.has(entry.id) && kids.length > 0;
      // Folded away, a row is forgotten, so its place opens again when it comes back.
      if (hidden || (rail && !narrowing && depth > 0)) arrived(`slot-space-${entry.id}`, cx, { shown: false });
      else rows.push({ entry, depth, kids: kids.length, folded, lines, last });
      const below = depth === 0 ? [] : [...lines, !last];
      if (depth < 8) kids.forEach((kid, at) => walk(kid, depth + 1, hidden || folded, below, at === kids.length - 1));
    };
    for (const entry of under(null)) walk(entry, 0, false, [], false);
    // A folded space stands for the one open within it.
    const holds = (/** @type {string} */ id) => {
      // At most a few steps up: a stale or circular `within` must never hold the sidebar in a loop.
      let steps = 0;
      for (let at = this.spaceId === undefined ? null : parent(this.spaceId); at !== null && steps < 16; at = parent(at), steps++) if (at === id) return true;
      return false;
    };
    return rows.map(({ entry, depth, kids, folded, lines, last }, index) => {
      if (this.dissolving?.ids.includes(entry.id)) return this.dissolvingRow(entry, depth, cx);
      // The menu opens above its row, except for the first rows: there it would rise over New chat and Search, and
      // past the window's top with the sidebar scrolled up.
      const menuDown = index < 4;
      /** @type {Space[]} */
      const inside = [];
      for (let at = under(entry.id); at.length > 0; at = at.flatMap((kid) => under(kid.id))) inside.push(...at);
      // In the rail a space's icon is marked for a change to the spaces in its flyout too.
      const mark = this.mark(`space-${entry.id}`, [entry, ...(rail ? inside : [])].some((one) => this.changed({ space: one.id })), cx);
      // A question waits here, or, folded away or in the flyout, in a space within it.
      const waiting = this.asks(entry.id) || ((folded || rail) && inside.some((kid) => this.asks(kid.id)));
      const flies = rail && depth === 0 && kids > 0;
      // The agent is working in a conversation of the space, or, folded away or in the flyout, of one within it.
      const working = new Set([entry.id, ...(folded || rail ? inside.map((kid) => kid.id) : [])]);
      const busy = this.chats.some((chat) => chat.busy && chat.space !== undefined && working.has(chat.space));
      if (!waiting) arrived(`waits-space-${entry.id}`, cx, { shown: false });
      const row = navRow(
        {
          id: `space-${entry.id}`,
          glyph: entry.glyph,
          label: entry.name,
          rail,
          // A flyout names its spaces itself.
          tip: !flies,
          busy,
          selected: this.spaceId === entry.id || ((folded || rail) && holds(entry.id)),
          trailing: waiting
            ? this.waits(`space-${entry.id}`, cx)
            : this.exporting === entry.id
              ? Spinner.new().size("xsmall").color(colors.muted)
              : mark.drawn
              ? this.done(`space-${entry.id}`, mark.on, cx)
              : (this.fresh(entry.id, cx) ?? this.badge(entry.id, cx) ?? (folded ? icon("chevron-right", 14).text_color(colors.faint) : null)),
          actions:
            kids === 0
              ? null
              : h_flex()
                  .id(`fold-${entry.id}`)
                  .size(22)
                  .items_center()
                  .justify_center()
                  .rounded(radius.small)
                  .text_color(colors.muted)
                  .cursor_pointer()
                  .hover((style) => style.bg(colors.raised).text_color(colors.fg))
                  .active(pressed)
                  .tooltip(folded ? `Show what's in ${entry.name}` : `Hide what's in ${entry.name}`)
                  .on_click((_event, cx) => {
                    // The row under it would open the space too.
                    cx.stop_propagation();
                    this.fold(entry.id, under(entry.id), cx);
                  })
                  .child(icon(folded ? "chevron-right" : "chevron-down", 15)),
          onClick: () => emit("open", entry.id),
        },
        cx,
      );
      // A right click on the row opens its menu: deleting the space, held to be sure.
      const within = inside.map((kid) => kid.name);
      const withMenu = Popover.new(`space-menu-${entry.id}`)
        .mouse_button("right")
        .anchor(menuDown ? "top_left" : "bottom_left")
        .open(this.spaceMenu === entry.id)
        .on_open_change((open, cx) => {
          this.spaceMenu = open ? entry.id : undefined;
          if (!open) ((this.deleting = undefined), (this.moving = false), (this.choosingModel = false));
          cx.notify();
        })
        .trigger(row)
        .content(
          menu(cx, { id: `space-${entry.id}`, open: this.spaceMenu === entry.id, above: !menuDown })
            .w(MENU)
            .when(!menuDown, (el) => el.mb(space.xs))
            .when(menuDown, (el) => el.mt(space.xs))
            .children(
              this.moving && this.spaceMenu === entry.id
                ? this.moveRows(entry, inside, parent(entry.id), cx)
                : this.choosingModel && this.spaceMenu === entry.id
                  ? this.modelRows(entry, cx)
                  : [
                    ...this.spaceActions(entry, cx),
                    this.deleteRow(entry, inside, cx),
                    ...(within.length > 0
                      ? [div().px(space.sm).pt(space.xs).pb(2).text_size(type.small).text_color(colors.faint).child(`With ${names(within)}`)]
                      : []),
                  ],
            ),
        );
      const placed = h_flex()
        .id(`placed-${entry.id}`)
        .w_full()
        .relative()
        .when(flies, (el) => el.on_mouse_move((event) => (this.hit = { id: entry.id, y: event.bounds.y })))
        .when(!rail, (el) => el.children(this.guides(depth, lines, last, kids > 0 && !folded, cx)))
        .child(div().id(`indent-${entry.id}`).flex_none().h(1).w(rail ? 0 : depth * INDENT).transition("width", motion.glide))
        .child(
          div()
            .flex_1()
            .min_w_0()
            .relative()
            .child(withMenu)
            .when(waiting, (el) => el.child(this.tint(`space-${entry.id}`, cx)))
            .when(mark.drawn, (el) => el.child(this.wash(`space-${entry.id}`, mark.on, cx)))
            // In the rail the row's end is hidden: the mark sits on the icon's corner, a question's over news, and
            // stands for the spaces in the flyout too.
            .when(rail && (waiting || [entry, ...inside].some((one) => this.news(one.id) && this.spaceId !== one.id)), (el) =>
              el.child(div().absolute().top(6).left(30).size(8).rounded_full().border(1.5).border_color(colors.panel).bg(waiting ? colors.warn : colors.accent)),
            ),
        );
      return this.slot(`space-${entry.id}`, placed, cx, this.opening.has(entry.id));
    });
  }

  /**
   * The pointer moved, somewhere in the window. While the sidebar is a rail, a space with spaces within it shows them
   * in a flyout beside its icon, and the flyout goes when the pointer goes elsewhere. On its way from the icon to the
   * flyout the pointer may cross other icons: while it stays in the triangle between where it left the icon and the
   * flyout's near edge, the flyout stays, and only a rest of `AIM` there lets what is under it count.
   * @param {import("gpui-kit").Point} at @param {Context} cx
   */
  aim(at, cx) {
    const hit = this.hit;
    const inFly = this.inFly;
    this.hit = undefined;
    this.inFly = false;
    const fly = this.fly;
    if (fly === undefined && hit === undefined) return;
    const tick = ++this.aimed;
    if (!this.rail) return this.flyTo(undefined, cx);
    if (inFly) return;
    if (fly !== undefined && hit?.id === fly.id) return void (fly.from = at);
    if (fly?.from !== undefined && fly.box !== undefined && toward(fly.from, at, fly.box))
      return void cx.timer.after(AIM, (cx) => this.aimed === tick && this.flyTo(hit, cx));
    this.flyTo(hit, cx);
  }

  /** Shows the flyout of a space, or none. @param {{ id: string, y: number } | undefined} hit @param {Context} cx */
  flyTo(hit, cx) {
    if (hit?.id === this.fly?.id) return;
    // Forgotten, the next flyout comes in again.
    if (this.fly !== undefined) arrived(`fly-${this.fly.id}`, cx, { shown: false });
    this.fly = hit === undefined ? undefined : { id: hit.id, y: hit.y };
    cx.notify();
  }

  /** What a row of a flyout ends with, as the wide sidebar's row: a question, an export, a publish, or news. @param {string} id @param {Context} cx */
  flyMark(id, cx) {
    if (this.asks(id)) return this.waits(`fly-${id}`, cx);
    if (this.exporting === id) return Spinner.new().size("xsmall").color(tone(cx).muted);
    const mark = this.mark(`fly-${id}`, this.changed({ space: id }), cx);
    if (mark.drawn) return this.done(`fly-${id}`, mark.on, cx);
    return this.fresh(id, cx) ?? div();
  }

  /**
   * The spaces within a space, beside its icon in the rail: the space itself first, which the rail shows no name of,
   * then the spaces within it, each under the one it is within.
   * @param {Context} cx
   */
  flyout(cx) {
    const fly = this.fly;
    const top = this.spaces.find((entry) => entry.id === fly?.id);
    if (fly === undefined || top === undefined) return div();
    /** @type {{ entry: Space, depth: number }[]} */
    const rows = [];
    const walk = (/** @type {string} */ id, /** @type {number} */ depth) => {
      if (depth > 8) return;
      for (const entry of this.spaces.filter((entry) => this.placed[entry.id]?.within === id)) {
        rows.push({ entry, depth });
        walk(entry.id, depth + 1);
      }
    };
    walk(top.id, 1);
    const item = (/** @type {Space} */ entry, /** @type {number} */ depth) =>
      div()
        .w_full()
        .pl(Math.max(0, depth - 1) * 14)
        .child(
          menuItem(
            {
              id: `fly-item-${entry.id}`,
              glyph: entry.glyph,
              label: entry.name,
              chosen: this.spaceId === entry.id,
              onClick: (_event, cx) => {
                emit("open", entry.id);
                this.flyTo(undefined, cx);
              },
            },
            cx,
          ).child(this.flyMark(entry.id, cx)),
        );
    // Its first row stands beside the icon, as far as the window has room under it.
    const height = 12 + 30 * (rows.length + 1) + 9;
    const y = Math.max(GUTTER, Math.min(fly.y - 6 + 1, window.viewport_size().height - GUTTER - height));
    // Until the pointer has been on it, the triangle aims at where it is drawn.
    fly.box ??= { x: RAIL, y, width: MENU, height };
    return div()
      .absolute()
      .top(y)
      .left(RAIL)
      .child(
        menu(cx)
          .map(enter(`fly-${top.id}`, cx, { rise: 0, slide: -6 }))
          .w(MENU)
          .on_mouse_move((event) => {
            this.inFly = true;
            fly.box = event.bounds;
          })
          .on_mouse_down_out((_event, cx) => this.flyTo(undefined, cx))
          .child(item(top, 1))
          .child(div().px(space.sm).py(4).child(rule(cx)))
          .children(rows.map(({ entry, depth }) => item(entry, depth))),
      );
  }

  /**
   * The lines that tie the spaces within a space to it, drawn on a row: one down from under each space's icon, past
   * the spaces within it, curving into each of them (as BoardUI's sidebar tree does). A row at `depth` gets the line
   * of each level above whose space has more within it below this row (`lines`), its parent's line curving in and
   * going on unless it is the last (`last`), and the start of its own line under its icon when spaces within it
   * show (`opens`). Rows stand `GAP` apart, which every piece reaches over upwards, so the lines are unbroken.
   * @param {number} depth @param {boolean[]} lines @param {boolean} last @param {boolean} opens @param {Context} cx
   */
  guides(depth, lines, last, opens, cx) {
    const colors = tone(cx);
    // Solid, as BoardUI's: where two pieces meet, a see-through colour would be drawn twice and show the seam. The
    // grey between the faint text and the window's own colour reads as quiet as the icons are loud.
    const line = blend(colors.faint, colors.window, 0.45);
    /**
     * As thick as the icons' strokes read. Every place below is on a whole pixel of a 2x display. A straight piece is
     * a filled bar: a left border on a square box is drawn a single pixel thin, whatever its width; only the curve,
     * which has a radius, is a border.
     */
    const STROKE = 1.5;
    const GAP = 2;
    const middle = ROW / 2;
    const RADIUS = 5;
    /** The left of the line under the icon of a row at `level`: its indent, the row's padding, half the icon. */
    const at = (/** @type {number} */ level) => level * INDENT + space.md + 8 - 0.5;
    const piece = (/** @type {number} */ x, /** @type {number} */ top, /** @type {number} */ height) =>
      div().absolute().left(x).top(top).h(height).border_color(line);
    /** @type {Element[]} */
    const pieces = [];
    lines.forEach((goes, level) => {
      if (goes) pieces.push(piece(at(level), -GAP, ROW + GAP).w(STROKE).bg(line));
    });
    if (depth > 0) {
      const x = at(depth - 1);
      const end = middle + 1;
      // Into the row: down, a curve, and across to just before its icon.
      pieces.push(piece(x, -GAP, end + GAP).w(INDENT - 10.5).border_l(STROKE).border_b(STROKE).rounded_bl(RADIUS));
      // On to the next row, from where the curve leaves the line.
      if (!last) pieces.push(piece(x, end - RADIUS, ROW - end + RADIUS).w(STROKE).bg(line));
    }
    if (opens) pieces.push(piece(at(depth), middle + 10, ROW - middle - 10).w(STROKE).bg(line));
    return pieces;
  }


  /**
   * Folds away the spaces within a space, or shows them again, opening their places.
   * @param {string} id @param {Space[]} kids @param {Context} cx
   */
  fold(id, kids, cx) {
    if (this.folded.has(id)) {
      this.folded.delete(id);
      for (const kid of kids) this.opening.add(kid.id);
    } else this.folded.add(id);
    window.localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  /**
   * Settings' sections, as the sidebar lists them while Settings is open: the app's, then those the spaces add.
   * They come in one after the other each time Settings opens. @param {Context} cx
   */
  sections(cx) {
    const rail = this.rail;
    const spaces = this.spaces.filter((entry) => this.spaceSettings.includes(entry.id));
    const rows = [
      { key: "label", row: navLabel("Settings", cx, rail) },
      ...SECTIONS.map((one) => ({ key: one.id, glyph: one.icon, label: one.name, section: one.id })),
      ...(spaces.length === 0 ? [] : [{ key: "label-spaces", row: navLabel("Your spaces", cx, rail) }]),
      ...spaces.map((entry) => ({ key: `space-${entry.id}`, glyph: entry.glyph, label: entry.name, section: spaceSection(entry.id) })),
    ];
    this.navKeys = rows.map((item) => item.key);
    return rows.map((item, index) =>
      div()
        .w_full()
        .flex_none()
        .map(enter(`settings-nav-${item.key}`, cx, { keep: true, order: index, rise: 6 }))
        .child(
          "row" in item
            ? item.row
            : navRow(
                {
                  id: `settings-${item.key}`,
                  glyph: item.glyph,
                  label: item.label,
                  rail,
                  selected: this.section === item.section,
                  trailing: item.section === "app" && this.behind !== null ? this.waiting(cx) : null,
                  onClick: () => emit("settings", item.section),
                },
                cx,
              ),
        ),
    );
  }

  /** The dot of a row that leads to a new version waiting to be taken in. @param {Context} cx */
  waiting(cx) {
    return div().flex_none().w(7).h(7).rounded_full().bg(tone(cx).accent);
  }

  /**
   * The place of a row or a label in the sidebar's lists. When the app starts they come in one after the other.
   * A conversation started later makes room for itself: its place opens, and it fades in.
   * @param {string} id @param {import("gpui-kit").Element} row @param {Context} cx @param {boolean} [late]
   */
  slot(id, row, cx, late = false) {
    const place = div().w_full().flex_none().child(row);
    if (late) {
      const here = arrived(`slot-${id}`, cx, { keep: true });
      const opening = moving(`slot-${id}`, here, motion.glide.duration, cx);
      // Open, it is a plain box again, so the shadow of a chosen row is not cut off.
      if (here && !opening) return place.id(`slot-${id}`);
      return place
        .id(`slot-${id}`)
        .overflow_hidden()
        .h(here ? ROW : 0)
        .opacity(here ? 1 : 0)
        .transition("height", motion.glide)
        .transition("opacity", motion.enter);
    }
    return this.launch ? place.map(enter(`slot-${id}`, cx, { keep: true, rise: 6 })) : place.id(`slot-${id}`);
  }

  /**
   * The conversations, newest first, under the part of the recent past each was last active in. Those of a space
   * carry its icon, and open beside it.
   */
  conversations(/** @type {boolean} */ inChat, /** @type {Context} */ cx) {
    const colors = tone(cx);
    const rows = [];
    let heading = "";
    // Once a conversation of a space is listed with its icon, the others keep an icon's room, so the names line up.
    const inset = this.chats.some((chat) => chat.space !== undefined);
    const started = family(this.runs, this.chats);
    for (const chat of this.chats) {
      const runs = started.under.get(chat.id) ?? [];
      const home = chat.space === undefined ? undefined : this.spaces.find((entry) => entry.id === chat.space);
      const when = period(chat.updatedAt);
      if (when !== heading) rows.push(this.slot(`label-${when}`, navLabel((heading = when), cx, this.rail), cx));
      const read = !this.unread.has(chat.id);
      const mark = this.mark(`chat-${chat.id}`, this.changed({ chat: chat.id }), cx);
      const waiting = this.asked.some((asked) => asked.chat === chat.id);
      if (!waiting) arrived(`waits-chat-${chat.id}`, cx, { shown: false });
      rows.push(
        this.slot(
          `chat-${chat.id}`,
          div().w_full().relative().child(navRow(
          {
            id: `chat-${chat.id}`,
            glyph: chat.space === undefined ? undefined : (home?.glyph ?? "layout-grid"),
            inset,
            label: chat.title,
            rail: this.rail,
            selected: chat.space === undefined ? inChat && this.chatId === chat.id : this.spaceId === chat.space && this.along() === chat.id,
            actions: this.more(chat, cx),
            engaged: this.menuFor === chat.id,
            // A question waiting comes first: the work is held up on the person.
            trailing: waiting
              ? this.waits(`chat-${chat.id}`, cx)
              : chat.busy
                ? Spinner.new().size("xsmall").color(colors.muted)
                : mark.drawn
                  ? this.done(`chat-${chat.id}`, mark.on, cx)
                  : read
                    ? div().text_size(type.small).text_color(colors.faint).child(ago(chat.updatedAt))
                    : this.dot(chat.id, cx),
            onClick: () => (chat.space === undefined ? emit("select", chat.id) : this.visit(chat)),
          },
          cx,
          )).when(waiting, (el) => el.child(this.tint(`chat-${chat.id}`, cx))).when(mark.drawn, (el) => el.child(this.wash(`chat-${chat.id}`, mark.on, cx)))
            .when(runs.length > 0 && !this.rail, (el) => el.children(this.guides(0, [], false, true, cx))),
          cx,
          this.first !== undefined && !this.first.has(chat.id),
        ),
      );
      if (read) arrived(`unread-${chat.id}`, cx, { shown: false });
      rows.push(...this.runRows(`chat-${chat.id}`, runs, 1, inChat, cx));
    }
    if (started.loose.length > 0) {
      rows.push(this.slot("label-background", navLabel("Background", cx, this.rail), cx));
      rows.push(...this.runRows("background", started.loose, 0, inChat, cx));
    }
    return rows;
  }

  /**
   * The conversations other work started, under the row they belong to (`key`): one row that counts them and folds
   * them away, then each run, tied to it with the lines the spaces within a space have (`guides`). They show while
   * one of them works, unless the person folded them, and stay folded once all ended, unless the person opened them.
   * @param {string} key @param {import("./runs.js").Run[]} list @param {number} depth @param {boolean} inChat @param {Context} cx
   */
  runRows(key, list, depth, inChat, cx) {
    if (list.length === 0 || this.rail) return [];
    const colors = tone(cx);
    const running = list.filter((run) => run.status === "running").length;
    const failed = list.filter((run) => run.status === "failed").length;
    const open = this.runsOpen.get(key) ?? (depth > 0 && running > 0);
    const place = (/** @type {string} */ id, /** @type {number} */ level, /** @type {boolean[]} */ lines, /** @type {boolean} */ last, /** @type {boolean} */ opens, /** @type {import("gpui-kit").Element} */ row) =>
      this.slot(
        id,
        h_flex()
          .w_full()
          .relative()
          .children(this.guides(level, lines, last, opens, cx))
          .child(div().flex_none().h(1).w(level * INDENT))
          .child(div().flex_1().min_w_0().child(row)),
        cx,
      );
    const head = navRow(
      {
        id: `runs-${key}`,
        glyph: depth === 0 ? "layers" : "bot",
        label: depth === 0 ? plural(list.length, "run", "runs") : plural(list.length, "agent", "agents"),
        trailing: h_flex()
          .gap(6)
          .items_center()
          .text_size(type.small)
          .when(running > 0, (el) => el.child(Spinner.new().size("xsmall").color(colors.muted)))
          .when(running === 0 && failed > 0, (el) => el.child(div().text_color(colors.warn).child(`${failed} failed`)))
          .child(icon(open ? "chevron-down" : "chevron-right", 14).text_color(colors.faint)),
        onClick: (_event, cx) => {
          this.runsOpen.set(key, !open);
          cx.notify();
        },
      },
      cx,
    );
    const rows = [place(`runs-${key}`, depth, [], true, open, head)];
    if (!open) return rows;
    const shown = list.slice(0, SHOWN);
    const lines = depth === 0 ? [] : [false];
    shown.forEach((run, at) => {
      const last = at === shown.length - 1 && list.length <= SHOWN;
      const home = run.space === null ? undefined : this.spaces.find((entry) => entry.id === run.space);
      rows.push(
        place(
          `run-${run.chat}`,
          depth + 1,
          lines,
          last,
          false,
          navRow(
            {
              id: `run-${run.chat}`,
              glyph: depth === 0 ? (home?.glyph ?? "bot") : undefined,
              label: runLabel(run),
              selected: inChat && this.chatId === run.chat,
              trailing:
                run.status === "running"
                  ? Spinner.new().size("xsmall").color(colors.muted)
                  : div()
                      .text_size(type.small)
                      .text_color(run.status === "failed" ? colors.warn : colors.faint)
                      .child(run.status === "failed" ? "failed" : run.status === "stopped" ? "stopped" : runCost(run) || ago(run.endedAt ?? run.startedAt)),
              onClick: () => emit("select", run.chat),
            },
            cx,
          ),
        ),
      );
    });
    if (list.length > SHOWN)
      rows.push(this.slot(`runs-${key}-more`, div().pl((depth + 1) * INDENT + space.md).py(6).text_size(type.small).text_color(colors.faint).child(`and ${list.length - SHOWN} earlier`), cx));
    return rows;
  }

  /**
   * What a space's row ends with, for a space that updates itself: that it is updating, or that its updater
   * changed something the person has not seen. @param {string} id @param {Context} cx
   */
  fresh(id, cx) {
    const state = this.updates[id];
    const news = this.news(id) && this.spaceId !== id;
    if (!news) arrived(`unread-space-${id}`, cx, { shown: false });
    if (state?.running) return Spinner.new().size("xsmall").color(tone(cx).muted);
    return news ? this.dot(`space-${id}`, cx) : null;
  }

  /** Whether a question waits for the person in the space `id`: from its conversation, or one shown beside it. @param {string} id */
  asks(id) {
    return this.asked.some((asked) => asked.space === id || this.attached[id] === asked.chat);
  }

  /**
   * The mark of a question waiting for the person, in the notch's colour for it, on the row of its conversation and
   * of its space. It lands when the question comes; a row without one forgets it (`arrived` with `shown: false`), so
   * the next lands again. @param {string} id @param {Context} cx
   */
  waits(id, cx) {
    const here = arrived(`waits-${id}`, cx, { keep: true });
    return h_flex()
      .id(`waits-${id}-mark`)
      .size(9)
      .items_center()
      .justify_center()
      .tooltip("Needs your answer")
      .child(
        div()
          .id(`waits-${id}`)
          .size(here ? 8 : 0)
          .rounded_full()
          .bg(tone(cx).warn)
          .spring("width", motion.land)
          .spring("height", motion.land),
      );
  }

  /** The mark of something that changed out of sight: a conversation that finished, a space that was updated. It lands. @param {number | string} id @param {Context} cx */
  dot(id, cx) {
    const here = arrived(`unread-${id}`, cx, { keep: true });
    return h_flex()
      .size(9)
      .items_center()
      .justify_center()
      .child(
        div()
          .id(`unread-${id}`)
          .size(here ? 7 : 0)
          .rounded_full()
          .bg(tone(cx).accent)
          .spring("width", motion.land)
          .spring("height", motion.land),
      );
  }

  /**
   * Whether the last publish changed what a row stands for: the spaces whose files it touched; for a change outside
   * every space, the space whose conversation made it, or else the conversation that made it.
   * @param {{ space?: string, chat?: number }} row
   */
  changed(row) {
    const done = this.published;
    if (done === null) return false;
    if (done.spaces.length > 0) return row.space !== undefined && done.spaces.includes(row.space);
    const mine = this.chats.find((chat) => chat.id === done.chat)?.space;
    if (mine !== undefined) return row.space === mine;
    return row.chat !== undefined && row.chat === done.chat;
  }

  /**
   * How a row marked by the last publish stands now: drawn while its mark comes and goes, and `on` while it is
   * green. It is first drawn off, so the green eases in when the window has just loaded the change.
   * @param {string} key @param {boolean} hit @param {Context} cx
   */
  mark(key, hit, cx) {
    const age = this.published === null ? Infinity : Date.now() - this.published.at;
    if (!hit || age >= motion.mark.hold + motion.mark.out.duration) return { drawn: false, on: false };
    const here = arrived(`mark-${key}-${this.published?.commit}`, cx);
    return { drawn: true, on: here && age < motion.mark.hold };
  }

  /**
   * The tint a row eases into while it is marked: the theme's `ok` colour laid over the row, so it shows whatever
   * the theme draws a chosen row with. It takes no pointer, so the row under it is still pressed and hovered.
   * @param {string} key @param {boolean} on @param {Context} cx
   */
  wash(key, on, cx) {
    return div()
      .id(`wash-${key}`)
      .absolute()
      .top_0()
      .bottom_0()
      .left_0()
      .right_0()
      .rounded(radius.control)
      .bg(tone(cx).ok)
      .opacity(on ? motion.mark.strength : 0)
      .transition("opacity", on ? motion.mark.in : motion.mark.out);
  }

  /** The amber that stays on a row while a question waits in it, under its dot (`waits`). @param {string} key @param {Context} cx */
  tint(key, cx) {
    return div().id(`tint-${key}`).absolute().top_0().bottom_0().left_0().right_0().rounded(radius.control).bg(tone(cx).warn).opacity(0.14);
  }

  /** The green dot that lands at the end of a marked row, and goes again. @param {string} key @param {boolean} on @param {Context} cx */
  done(key, on, cx) {
    return h_flex()
      .size(9)
      .items_center()
      .justify_center()
      .child(
        div()
          .id(`done-${key}`)
          .size(on ? 7 : 0)
          .rounded_full()
          .bg(tone(cx).ok)
          .spring("width", motion.land)
          .spring("height", motion.land),
      );
  }

  /**
   * "Hold to delete" in a space's menu: pressed, a wash fills it in a second, and the space goes when it is full.
   * Let go, or moved off it, and nothing happens. @param {Space} entry @param {Space[]} within @param {Context} cx
   */
  deleteRow(entry, within, cx) {
    const colors = tone(cx);
    const look = { colors, shadows: depth(cx) };
    const held = this.deleting?.space === entry.id;
    const release = (/** @type {Context} */ cx) => {
      if (this.deleting?.space !== entry.id) return;
      this.deleting = undefined;
      cx.notify();
    };
    return div()
      .id(`space-delete-${entry.id}`)
      .relative()
      .w_full()
      .h(30)
      .rounded(radius.control)
      .overflow_hidden()
      .cursor_pointer()
      .hover((style) => style.bg(colors.badSoft))
      .on_mouse_down("left", (_event, cx) => {
        cx.stop_propagation();
        const n = ++this.presses;
        const ids = [entry.id, ...within.map((kid) => kid.id)];
        this.deleting = { space: entry.id, n };
        // The window is pictured now, with the menu above the rows, so they can fall apart when the press is held.
        this.picture = { n };
        cx.spawn(async (cx) => {
          const taken = await app.snapshot().catch(() => undefined);
          if (this.picture?.n !== n || taken === undefined) return;
          this.picture.src = taken.src;
          cx.notify();
        });
        cx.notify();
        cx.timer.after(HOLD, (cx) => {
          if (this.deleting?.n !== n) return;
          this.deleting = undefined;
          this.spaceMenu = undefined;
          this.fallApart(entry, ids, n, look, cx);
        });
      })
      .on_mouse_up("left", (_event, cx) => release(cx))
      .on_hover((hovered, cx) => (hovered ? undefined : release(cx)))
      .child(
        div()
          .id(`space-delete-fill-${entry.id}`)
          .absolute()
          .top_0()
          .left_0()
          .h_full()
          .bg(colors.bad)
          .opacity(0.24)
          .w(held ? MENU - 12 : 0)
          .transition("width", held ? { duration: HOLD, easing: "linear" } : { duration: 160, easing: "ease-out" }),
      )
      .child(
        h_flex()
          .relative()
          .size_full()
          .px(space.sm)
          .gap(space.sm)
          .items_center()
          .text_size(type.ui)
          .text_color(colors.bad)
          .child(icon("trash", 15).text_color(colors.bad))
          .child(div().flex_1().min_w_0().truncate().child(held ? "Keep holding" : within.length > 0 ? "Hold to delete all" : "Hold to delete")),
      );
  }

  /**
   * Deletes spaces held to be deleted: their rows fall apart and close up, the page in sight of one of them falls
   * apart over what was open before it, and then they are deleted. If they cannot be, the rows come back and the
   * person is told why.
   * @param {Space} entry @param {string[]} ids @param {number} n
   * @param {{ colors: ReturnType<typeof tone>, shadows: ReturnType<typeof depth> }} look @param {Context} cx
   */
  fallApart(entry, ids, n, look, cx) {
    const src = this.picture?.n === n ? this.picture.src : undefined;
    this.picture = undefined;
    const shown = this.spaceId;
    const size = window.viewport_size();
    const page = shown !== undefined && ids.includes(shown) && { width: size.width - (this.rail ? RAIL : this.sideWidth) - GUTTER };
    this.dissolving = { n, ids, shown, going: false, closed: false, src, page, pane: tone(cx).pane };
    this.leaveSpaces((space) => ids.includes(space), cx);
    cx.notify();
    const mine = (/** @type {Context} */ cx, /** @type {() => void} */ then) => {
      if (this.dissolving?.n !== n) return;
      then();
      cx.notify();
    };
    // Drawn in place once, the pieces go from the next frame.
    cx.timer.after(24, (cx) => mine(cx, () => this.dissolving && (this.dissolving.going = true)));
    cx.timer.after(motion.dissolve.total - 300, (cx) => mine(cx, () => this.dissolving && (this.dissolving.closed = true)));
    cx.timer.after(motion.dissolve.total, (cx) =>
      mine(cx, () => {
        if (this.dissolving) this.dissolving.page = false;
        // The publish that deletes them loads the app anew, without their rows.
        app.deleteSpace(entry.id).catch((error) => {
          if (this.dissolving?.n === n) this.dissolving = undefined;
          cx.notify();
          window.open_dialog(() =>
            dialog(look, `${entry.name} was not deleted`, String(error?.message ?? error)).child(
              dialogActions([dialogButton(look, { id: "space-delete-ok", label: "OK", kind: "main", onClick: () => void window.close_dialog() })]),
            ),
          );
        });
      }),
    );
  }

  /**
   * The row of a space falling apart, then closing up: `Dissolve` paints it from the picture taken as the press began,
   * the highlight of a chosen row fading under it. Without a picture, it only closes up.
   * @param {Space} entry @param {number} depth @param {Context} cx
   */
  dissolvingRow(entry, depth, cx) {
    const colors = tone(cx);
    const going = this.dissolving;
    const rail = this.rail;
    return div()
      .id(`slot-space-${entry.id}`)
      .w_full()
      .flex_none()
      .relative()
      .h(going?.closed ? 0 : ROW)
      .transition("height", motion.glide)
      .when(going?.shown === entry.id, (el) =>
        el.child(
          div()
            .id(`dust-chosen-${going?.n}-${entry.id}`)
            .absolute()
            .top_0()
            .bottom_0()
            .right_0()
            .left(rail ? 0 : depth * INDENT)
            .rounded(radius.control)
            .bg(colors.glass)
            .opacity(going?.going ? 0 : 1)
            .transition("opacity", { duration: motion.dissolve.sweep, easing: "ease-out" }),
        ),
      )
      .when(going?.src !== undefined, (el) =>
        el.child(Dissolve.new(`dust-${going?.n}-${entry.id}`, going?.src ?? "").piece(DUST.row).absolute().top_0().left_0().w_full().h(ROW)),
      );
  }

  /**
   * What the page of a deleted space showed, falling apart over what took its place: `Dissolve` lets go of what
   * stands out on it, and its background is wiped away from the left just ahead of the pieces.
   * @param {Context} cx
   */
  dust(cx) {
    const going = this.dissolving;
    if (going?.src === undefined || !going.page) return div();
    return div()
      .absolute()
      .top_0()
      .left_0()
      .size_full()
      .child(
        // The page's background, held at the right edge and narrowing from the left, so what took its place shows
        // where the pieces have gone.
        div()
          .id(`dust-wipe-${going.n}`)
          .absolute()
          .top_0()
          .bottom_0()
          .right_0()
          .bg(going.pane)
          .w(going.going ? 0 : going.page.width)
          .transition("width", { duration: motion.dissolve.sweep, easing: "linear" }),
      )
      .child(Dissolve.new(`dust-page-${going.n}`, going.src).piece(DUST.page).absolute().top_0().left_0().size_full());
  }

  /**
   * Which Spaces the window shows, when this device knows more than one (Settings › Devices): this computer's own,
   * or any computer it is paired with, picked from a menu at the top of the sidebar. The window swaps in place: the
   * other Spaces loads behind this one and takes the window once it has drawn, where it was left (`host.show`). This
   * computer's own Spaces keeps running whatever the window shows. Nothing is drawn while there is only one.
   * @param {boolean} rail @param {Context} cx
   */
  switcher(rail, cx) {
    const all = computers();
    if (all === null || all.list.length < 2) return div();
    const colors = tone(cx);
    const shown = all.list.find((one) => one.id === all.showing);
    const glyph = (/** @type {{ kind: string }} */ one) => (one.kind === "here" ? "laptop" : "monitor-smartphone");
    return Popover.new("sides-menu")
      .open(this.sidesOpen)
      .on_open_change((open, cx) => {
        this.sidesOpen = open;
        cx.notify();
      })
      .anchor("top_left")
      .trigger(
        navRow(
          { id: "sides", glyph: glyph(shown ?? all.list[0]), label: shown?.name ?? "Spaces", rail, trailing: icon("chevrons-up-down", 14).text_color(colors.faint), onClick: () => undefined },
          cx,
        ),
      )
      .content(
        menu(cx, { id: "sides", open: this.sidesOpen })
          .w(240)
          .mt(space.xs)
          .child(menuLabel("Show the Spaces of", cx))
          .children(
            all.list.map((one, index) =>
              menuItem(
                {
                  id: `side-${index}`,
                  glyph: glyph(one),
                  // One that does not answer now says so: picking it shows what it needs.
                  label: one.connected || one.kind === "here" ? one.name : `${one.name} (not reachable)`,
                  chosen: one.id === all.showing,
                  onClick: (_event, cx) => {
                    this.sidesOpen = false;
                    if (one.id !== all.showing) all.show(one.id);
                    cx.notify();
                  },
                },
                cx,
              ),
            ),
          ),
      );
  }

  /** The button a conversation's row brings out, and its menu. @param {ChatRow} chat @param {Context} cx */
  more(chat, cx) {
    const colors = tone(cx);
    const close = (/** @type {Context} */ cx) => {
      this.menuFor = undefined;
      cx.notify();
    };
    return Popover.new(`chat-menu-${chat.id}`)
      .open(this.menuFor === chat.id)
      .on_open_change((open, cx) => {
        this.menuFor = open ? chat.id : undefined;
        cx.notify();
      })
      .anchor("top_left")
      .trigger(
        h_flex()
          .id(`chat-more-${chat.id}`)
          .size(22)
          .items_center()
          .justify_center()
          .rounded(radius.small)
          .text_color(colors.muted)
          .cursor_pointer()
          .hover((style) => style.bg(colors.raised).text_color(colors.fg))
          .child(icon("ellipsis", 15)),
      )
      .content(
        menu(cx, { id: `chat-${chat.id}`, open: this.menuFor === chat.id })
          .w(168)
          .mt(space.xs)
          .child(
            menuItem(
              { id: `chat-rename-${chat.id}`, glyph: "pencil", label: "Rename", onClick: (_event, cx) => (close(cx), this.rename(chat, cx)) },
              cx,
            ),
          )
          .child(
            menuItem(
              {
                id: `chat-delete-${chat.id}`,
                glyph: "trash",
                label: "Delete",
                danger: true,
                onClick: (_event, cx) => (close(cx), this.remove(chat, cx)),
              },
              cx,
            ),
          ),
      );
  }

  /**
   * What the menu of a space's row offers above deleting it: a new name, a new place, its settings and its folder
   * when it has them, and a PDF of it. @param {Space} entry @param {Context} cx
   */
  spaceActions(entry, cx) {
    /** Closes the menu, then acts. @param {(cx: Context) => void} act */
    const then = (act) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => {
      this.spaceMenu = undefined;
      cx.notify();
      act(cx);
    };
    // What the space adds itself (`actions` in its main.js, `lib/rows.js`), first.
    const own = rowActions(entry.actions).map((item, at) =>
      menuItem({ id: `space-own-${entry.id}-${at}`, glyph: item.glyph, label: item.label, onClick: then((cx) => this.rowAction(entry, item, cx)) }, cx),
    );
    return [
      ...own,
      ...(own.length > 0 ? [rule(cx)] : []),
      menuItem({ id: `space-rename-${entry.id}`, glyph: "pencil", label: "Rename…", onClick: then((cx) => this.renameSpace(entry, cx)) }, cx),
      menuItem(
        {
          id: `space-move-${entry.id}`,
          glyph: "folder-input",
          label: "Move into…",
          onClick: (_event, cx) => {
            this.moving = true;
            cx.notify();
          },
        },
        cx,
      ),
      // Only once there is more than one account to choose from.
      ...(this.accounts.length > 1
        ? [
            menuItem(
              {
                id: `space-runs-on-${entry.id}`,
                glyph: "sparkles",
                label: "Runs on…",
                onClick: (_event, cx) => {
                  this.choosingModel = true;
                  cx.notify();
                },
              },
              cx,
            ),
          ]
        : []),
      ...(this.spaceSettings.includes(entry.id)
        ? [menuItem({ id: `space-settings-${entry.id}`, glyph: "settings", label: "Settings", onClick: then(() => emit("settings", spaceSection(entry.id))) }, cx)]
        : []),
      // The folder is on the computer Spaces runs on, and so is its Finder: not offered from another device.
      ...(typeof this.placed[entry.id]?.folder === "string" && !away()
        ? [menuItem({ id: `space-folder-${entry.id}`, glyph: "folder-open", label: "Show folder", onClick: then((cx) => this.attempt(() => app.revealSpace(entry.id), "The folder was not shown", { colors: tone(cx), shadows: depth(cx) })) }, cx)]
        : []),
      // The PDF is kept and opened on the device the person is at; a phone has no Downloads to put it in.
      ...(phone() === null ? [menuItem({ id: `space-export-${entry.id}`, glyph: "file-down", label: "Export as PDF", onClick: then((cx) => this.exportPdf(cx, entry.id)) }, cx)] : []),
    ];
  }

  /**
   * Does what an item a space added to its row's menu says: a link, a message, or one of its commands, after asking
   * when the item has `confirm`. @param {Space} entry @param {ReturnType<typeof rowActions>[number]} item @param {Context} cx
   */
  rowAction(entry, item, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const act = () => {
      if (item.go !== undefined) return emit("go", { space: entry.id, ...item.go });
      if (item.emit !== undefined) return emit(item.emit.name, item.emit.value);
      if (item.command !== undefined) this.attempt(() => commands.run(entry.id, /** @type {string} */ (item.command), item.inputs), `${item.label} did not start`, look);
    };
    if (item.confirm === undefined) return act();
    window.open_dialog(() =>
      dialog(look, item.confirm ?? "", "").child(
        dialogActions([
          dialogButton(look, { id: "space-own-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
          dialogButton(look, { id: "space-own-go", label: item.label, kind: "main", onClick: () => (window.close_dialog(), act()) }),
        ]),
      ),
    );
  }

  /**
   * The menu turned into the accounts a space can run on: the person's own model, which a space within another takes
   * from it, or one account, whose model of the same name it then uses. @param {Space} entry @param {Context} cx
   */
  modelRows(entry, cx) {
    const own = this.placed[entry.id]?.model ?? null;
    const provider = own === null ? null : own.split("/")[0];
    const parentId = this.placed[entry.id]?.within ?? null;
    const parentName = parentId === null ? null : (this.spaces.find((one) => one.id === parentId)?.name ?? parentId);
    /** @param {string | null} model */
    const choose = (model) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => {
      this.spaceMenu = undefined;
      this.choosingModel = false;
      cx.notify();
      this.attempt(() => app.setSpaceModel(entry.id, model), `${entry.name} was not changed`, { colors: tone(cx), shadows: depth(cx) });
    };
    return [
      menuItem(
        {
          id: `space-model-back-${entry.id}`,
          glyph: "chevron-left",
          label: `${entry.name} runs on`,
          onClick: (_event, cx) => {
            this.choosingModel = false;
            cx.notify();
          },
        },
        cx,
      ),
      menuItem({ id: `space-model-own-${entry.id}`, label: parentName === null ? "Your model" : `As ${parentName}`, chosen: own === null, onClick: choose(null) }, cx),
      ...this.accounts.map((account) =>
        menuItem({ id: `space-model-${entry.id}-${account.id}`, label: account.name, chosen: provider === account.id, onClick: choose(account.id) }, cx),
      ),
    ];
  }

  /**
   * The menu turned into the places a space can move to: the top of the sidebar, and every space but itself, those
   * within it and the one it is in now. @param {Space} entry @param {Space[]} inside @param {string | null} now
   * @param {Context} cx
   */
  moveRows(entry, inside, now, cx) {
    const out = new Set([entry.id, ...inside.map((kid) => kid.id)]);
    /** @param {string | null} within */
    const go = (within) => (/** @type {unknown} */ _event, /** @type {Context} */ cx) => {
      this.spaceMenu = undefined;
      this.moving = false;
      cx.notify();
      this.attempt(() => app.moveSpace(entry.id, within), `${entry.name} was not moved`, { colors: tone(cx), shadows: depth(cx) });
    };
    return [
      menuItem(
        {
          id: `space-move-back-${entry.id}`,
          glyph: "chevron-left",
          label: `Move ${entry.name} into`,
          onClick: (_event, cx) => {
            this.moving = false;
            cx.notify();
          },
        },
        cx,
      ),
      div()
        .id(`space-move-list-${entry.id}`)
        .max_h(280)
        .overflow_y_scroll()
        .child(
          v_flex()
            .w_full()
            .when(now !== null, (el) => el.child(menuItem({ id: `space-move-top-${entry.id}`, glyph: "arrow-up-to-line", label: "The top of the sidebar", onClick: go(null) }, cx)))
            .children(
              this.spaces
                .filter((other) => !out.has(other.id) && other.id !== now && other.failure === undefined)
                .map((other) => menuItem({ id: `space-move-to-${entry.id}-${other.id}`, glyph: other.glyph, label: other.name, onClick: go(other.id) }, cx)),
            ),
        ),
    ];
  }

  /** Asks for a space's new name, which is published at once. @param {Space} entry @param {Context} cx */
  renameSpace(entry, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const name = this.name;
    name.set_value(entry.name);
    const save = (this.named = () => {
      window.close_dialog();
      const next = name.value().trim();
      if (next !== "" && next !== entry.name) this.attempt(() => app.renameSpace(entry.id, next), `${entry.name} was not renamed`, look);
    });
    window.open_dialog(() =>
      dialog(look, "Rename space", null)
        .child(
          Input.new(name)
            .w_full()
            .h(34)
            .px(10)
            .rounded(radius.control)
            .border(1)
            .border_color(look.colors.lineStrong)
            .bg(look.colors.sunken)
            .text_size(type.body)
            .text_color(look.colors.fg),
        )
        .child(
          dialogActions([
            dialogButton(look, { id: "rename-space-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
            dialogButton(look, { id: "rename-space-save", label: "Rename", kind: "main", onClick: save }),
          ]),
        ),
    );
    cx.timer.after(60, () => window.focus_next());
  }

  /**
   * Runs what the space menu asked for, and says in a dialog why it did not happen, if it did not.
   * @param {() => Promise<unknown>} work @param {string} failed The dialog's title
   * @param {{ colors: ReturnType<typeof tone>, shadows: ReturnType<typeof depth> }} look The colours, taken by the
   *   caller while its `cx` was valid: a dialog's button runs later, and a `cx` kept from when the dialog opened
   *   throws ("cx is no longer valid"), which stopped every rename.
   */
  attempt(work, failed, look) {
    work().catch((error) =>
      window.open_dialog(() =>
        dialog(look, failed, String(error?.message ?? error)).child(
          dialogActions([dialogButton(look, { id: "space-action-ok", label: "OK", kind: "main", onClick: () => void window.close_dialog() })]),
        ),
      ),
    );
  }

  /** Asks for a conversation's new name. @param {ChatRow} chat @param {Context} cx */
  rename(chat, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const name = this.name;
    name.set_value(chat.title);
    const save = (this.named = () => {
      window.close_dialog();
      const title = name.value();
      if (title.trim() !== "") this.attempt(() => chats.rename(chat.id, title), "The conversation was not renamed", look);
    });
    window.open_dialog(() =>
      dialog(look, "Rename conversation", null)
        .child(
          Input.new(name)
            .w_full()
            .h(34)
            .px(10)
            .rounded(radius.control)
            .border(1)
            .border_color(look.colors.lineStrong)
            .bg(look.colors.sunken)
            .text_size(type.body)
            .text_color(look.colors.fg),
        )
        .child(
          dialogActions([
            dialogButton(look, { id: "rename-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
            dialogButton(look, { id: "rename-save", label: "Rename", kind: "main", onClick: save }),
          ]),
        ),
    );
    // The field is the dialog's first stop, so this puts the keyboard in it once the dialog is drawn.
    cx.timer.after(60, () => window.focus_next());
  }

  /** Asks before a conversation is taken off the list. @param {ChatRow} chat @param {Context} cx */
  remove(chat, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, "Delete this conversation?", `"${chat.title}" will be taken off the list. This cannot be undone.`).child(
        dialogActions([
          dialogButton(look, { id: "delete-cancel", label: "Cancel", onClick: () => void window.close_dialog() }),
          dialogButton(look, {
            id: "delete-confirm",
            label: "Delete",
            kind: "danger",
            onClick: () => {
              window.close_dialog();
              // Once it is gone the list says so, and the window leaves it if it is what the sheet shows (`listed`).
              this.attempt(() => chats.remove(chat.id), "The conversation was not deleted", look);
            },
          }),
        ]),
      ),
    );
  }
}

/**
 * Whether the pointer, at `at`, is on its way from `from` to a box to the right: inside the triangle between `from`
 * and the box's near edge, a little taller than the box.
 * @param {import("gpui-kit").Point} from @param {import("gpui-kit").Point} at @param {import("gpui-shell").ElementBounds} box
 */
function toward(from, at, box) {
  const top = { x: box.x, y: box.y - 8 };
  const bottom = { x: box.x, y: box.y + box.height + 8 };
  const side = (/** @type {import("gpui-kit").Point} */ a, /** @type {import("gpui-kit").Point} */ b) =>
    (b.x - a.x) * (at.y - a.y) - (b.y - a.y) * (at.x - a.x);
  const one = side(from, top);
  const two = side(top, bottom);
  const three = side(bottom, from);
  return (one >= 0 && two >= 0 && three >= 0) || (one <= 0 && two <= 0 && three <= 0);
}
