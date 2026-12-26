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
import { h_flex, v_flex, InputState } from "gpui-base";
import Chat from "./chat.js";
import { loadPele } from "./diagram.js";
import { loadMath } from "./math.js";
import Notch, { notchOpen } from "./notch.js";
import { RAIL, SIDE, SIDE_LEAST, SIDE_MOST, ZOOMS } from "./layout.js";
import { badgeOf, badgeSource, dropTo, indexChats, notchPlace, ordered } from "./lib/rows.js";
import Home from "./home.js";
import { liveRows } from "./lib/live-rows.js";
import { sources as browseHome } from "./lib/brain.js";
import Sources from "./sources.js";
import SourceReader, { withSources } from "./source-reader.js";
import { PIN_KEY, pinsOf } from "./lib/source-pins.js";
import Question from "./question.js";
import { knowSpaces } from "./answer.js";
import Settings, { SECTIONS, inSettings, sectionOf, spaceSection } from "./settings.js";
import { SAME, agent, answered, app, chats, data, follow, kept, local, noting, settings, updates, writtenHere } from "./lib/brain.js";
import { away, emit, linked, on } from "./lib/bus.js";
import { startDrafts } from "./draft-field.js";
import { route } from "./lib/links.js";
import { ago } from "./lib/format.js";
import { family, runCost, runLabel } from "./runs.js";
import { REFRESH_PULL, RefreshPull } from "./lib/pull-refresh.js";
import * as host from "host";
import { backdrop, phone, ready } from "host";
import { call } from "brain";
import { looks } from "./lib/page.js";
import { arrived, enter, hold, instant, motion, moving, quick, restage } from "./motion.js";
import { ringMark, ring } from "./ring.js";
import { depth, frame, installTheme, radius, space, tone, type, wear } from "./theme.js";
import { MENU_BUTTON, Pan, backLink, button, dialog, dialogActions, dialogButton, icon, iconButton, menu, freshness, pressed, rule, setFresh, setSheet, setWayBack, keys, shortcut, solid } from "./ui.js";

import { HELD, ROOM, WINDOWS, names, key, same } from "./chrome.js";
import { Phone } from "./phone.js";
import { RowMenus } from "./row-menus.js";
import { Sidebar } from "./sidebar.js";
import { NAMES, PLACES, ShownSpace, bindShownPlaces, isShown, shownId, shownList, shownNames, shownPlacement } from "./shown.js";

/** @typedef {import("gpui-kit").Context} Context */
/**
 * A space of the sidebar. `fill` is a space that is one screen, such as an editor with a page of its own (`lib/page.js`):
 * it is given the sheet's size instead of scrolling.
 * What its module says of its row (`lib/rows.js`): `order`, `badge` (followed into `shown`), `actions`, `notch`, `drops`.
 * @typedef {{ id: string, name: string, glyph: string, fill?: boolean, theme?: import("./theme.js").Look, View?: import("gpui-kit").ViewClass,
 *   order?: number, actions?: unknown, notch?: "none" | "top" | "top-left" | "top-right", drops?: boolean, shown?: unknown, badge?: { cancel(): void },
 *   view?: import("gpui-kit").Entity, failure?: string, failedAt?: number, waits?: Wait, remote?: boolean, side?: string, sideName?: string, sharedParent?: string | null }} Space
 */
/**
 * A view whose first data is on its way: the sheet shows the ring until `done`. @typedef {{ id: string, done: boolean }} Wait
 */
/** A conversation of the list; `space` names the space it belongs to, if any. @typedef {{ id: number, title: string, updatedAt: number, busy: boolean, space?: string, parent?: number }} ChatRow */
/**
 * A place the sheet can show: a space, a page of one (`page`, and the `id` its View is given), or home.
 * @typedef {{ home?: boolean, space?: string, page?: string, id?: string | number, title?: string }} Place
 */
/**
 * One step of the trail. `own` says the view was made for the step, and goes with it; a space's own view stays.
 * @typedef {{ n: number, live?: string, home?: boolean, space?: string, page?: string, id?: string, title: string,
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

/** A phone whose screen is squatter than this, long side over short, may turn sideways: a foldable's screens are about
 * 1.45, a phone's 2 and more. */
const SQUAT = 1.7;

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

/** A page's name is the name of its file under `pages/`. */
const PAGE = /^[a-z0-9][a-z0-9-]*$/;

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

export default class Window extends RowMenus(Sidebar(Phone(View))) {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    // A publish loads the app anew. What was open then is opened again, so a change the agent makes does not take
    // the person out of the conversation that asked for it.
    const open = JSON.parse(window.sessionStorage.getItem("open") ?? "{}");
    /** @type {ChatRow[]} */
    this.chats = [];
    /** @type {ReturnType<typeof indexChats<ChatRow>>} */
    this.chatIndex = indexChats(this.chats, new Map(), undefined, new Set());
    /** Conversations shown, by tab (undefined for all chats). @type {Map<string | undefined, number>} */
    this.chatLimits = new Map();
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
    startDrafts(cx);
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
    /** Where this computer's SPACE.md puts its spaces (`space-hints`), before shown ones are added (`replace`). @type {Record<string, any>} */
    this.hints = {};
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
    this.runsOpen = new Map(kept("runs-open", []));
    // The way to the agent from a space, hanging from the top of the window over it (`notch.js`): the conversation
    // the space uses, or the conversation of the sidebar whose agent brought the person here.
    this.notch = cx.new(Notch, {});
    /** The conversation of the sidebar that came along to a space, by space. @type {Record<string, number>} */
    this.attached = {};
    /** Whether the notch over the open space is open, as it last said. */
    this.glassControls = false;
    if (phone() !== null) local.follow(cx, "settings/glass-controls", (value) => (this.glassControls = value === true));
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
    /** On a phone, the tab whose list is over the sheet (`listPage` in phone.js), kept through a publish, and what was in sight when it opened. */
    const listed = kept("phone-listing", {});
    /** @type {string | undefined} */
    this.listing = listed.tab ?? undefined;
    this.listingAt = listed.at;
    this.across = new Pan("x");
    /** On a phone, a finger pulling a space's conversation in full down by its top, back into the space's notch. */
    this.downward = new Pan("y");
    /** How far that finger has pulled it, while it holds. @type {number | undefined} */
    this.pulling = undefined;
    // A press on a tab of iOS's own bar (`nativeBar` in phone.js) shows that tab's list, as the drawn bar's does.
    on(cx, "tab-bar", (value, cx) => {
      const id = value?.id;
      if (typeof id !== "string") return;
      this.refreshPull.reset();
      if (id === "navigation:back") return void emit("back");
      if (id === "navigation:up") return void this.phoneUp(this.tabOf(), cx);
      if (id === "navigation:ask") return void emit("notch", "type");
      // The legacy tab and the separate action both start an unscoped chat.
      if (id === "new") return void ((this.barTold = undefined), (this.listing = undefined), emit("select", undefined), cx.notify());
      this.listing = this.listing === id ? undefined : id;
      cx.notify();
    });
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
    this.unread = new Set(kept("unread", []));
    /** The conversation whose menu is open. @type {number | undefined} */
    this.menuFor = undefined;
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

    // Null on a phone or computer these are not shared with.
    follow(cx, "chats", (list, cx) => this.listed(list ?? [], cx));
    follow(cx, "questions", (list) => (this.asked = list ?? []));
    follow(cx, "runs", (list) => {
      this.runs = Array.isArray(list) ? list : [];
      this.runsKnown = true;
      this.gone();
      this.backing();
    });
    follow(cx, "assistants", (map) => ((this.assistants = map ?? {}), this.arrange()));
    follow(cx, "spaces", (ids, cx) => this.load(ids ?? [], cx));
    // The devices paired with this computer, for a space's "Seen on…" (`row-menus.js`).
    /** @type {{ id: string, name: string }[]} */
    this.pairedDevices = [];
    if (!away()) follow(cx, "remote/devices", (list) => {
      // Told again every few seconds for when each was last seen, which the window does not draw.
      const paired = (Array.isArray(list) ? list : []).filter((one) => one.seen !== null).map(({ id, name }) => ({ id, name }));
      if (JSON.stringify(paired) === JSON.stringify(this.pairedDevices)) return SAME;
      this.pairedDevices = paired;
    });
    // Spaces other computers show here, listed with this computer's own (`shown.js`).
    on(cx, "shown", (_value, cx) => this.reshown(cx));
    local.follow(cx, NAMES, (_names, cx) => this.reshown(cx));
    local.follow(cx, PLACES, (_places, cx) => this.reshown(cx));
    /** @type {ReturnType<typeof pinsOf>} */
    this.sourcePins = [];
    /** @type {{ pin: any, view: import("gpui-kit").Entity } | undefined} */
    this.inset = undefined;
    this.catalogues = liveRows(cx, browseHome, linked, on);
    data.follow(cx, PIN_KEY, (value, cx) => {
      this.sourcePins = pinsOf(value);
      this.catalogues.reset(this.sourcePins, cx);
      this.checkInset();
    });
    on(cx, "source-place", (value, cx) => {
      if (!away() && typeof value?.anchor === "string" && typeof value.item === "string")
        this.openSources(cx, { within: this.spaceId, place: { kind: "brain", anchor: value.anchor, item: value.item, name: value.title } });
    });
    follow(cx, "space-settings", (ids) => (this.spaceSettings = ids ?? []));
    follow(cx, "space-hints", (map) => ((this.hints = map ?? {}), this.replace(), (this.spaces = this.inOrder(this.spaces)), this.dress()));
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
      // A paired device not given everything is answered null: nothing to introduce there, and nothing more to wait for.
      if ((value !== null && value !== undefined) || away()) this.knowsStart = true;
      if (value?.onboarded === false && !this.introduced) this.introduce(cx);
      // Each provider whose models can be chosen, once.
      /** @type {Map<string, string>} */
      const seen = new Map();
      for (const model of value?.models ?? []) if (!seen.has(model.provider)) seen.set(model.provider, model.providerName ?? model.provider);
      this.accounts = [...seen].map(([id, name]) => ({ id, name }));
    });
    // A crash report waits and the person was never asked whether reports may be sent: asked once, here.
    this.crashAsked = false;
    follow(cx, "crash-reports", (value) => {
      if (this.crashAsked || value?.consent !== null || !(value?.waiting > 0) || away()) return;
      this.crashAsked = true;
      this.askCrashReports(cx);
    });
    chats.followLink(cx);
    on(cx, "onboarding", (what, cx) => (what === "close" ? this.unintroduce(cx) : this.introduce(cx)));
    /** Why a new version of the app is waiting, while one is: Settings › General says so, and its rows carry a dot. @type {string | null} */
    this.behind = null;
    /** The new version of Spaces that is downloaded and waits for a restart. Another computer's is not this window's to say. @type {string | null} */
    this.updateReady = null;
    if (!away()) follow(cx, "update", (value) => (this.updateReady = value?.state === "ready" ? value.version ?? "" : null));
    this.watchApp(cx);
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
    if (!away()) on(cx, "web-reference", ({ chat, place }) => {
      if (typeof chat === "number") emit("select", chat);
      else if (place) emit("open", place);
    });
    on(cx, "select", (id, cx) => {
      const was = this.newIn;
      this.newIn = id === undefined ? this.newFor : undefined;
      this.newFor = undefined;
      this.listing = undefined;
      if (this.trail.length > 0 || this.section !== undefined || this.chatId !== id || this.newIn !== was)
        this.turn(this.sheetChat(), cx);
      this.chatId = id;
      this.backing();
      // The keyboard goes to the field of what is now in sight; what had it may be gone (home's field, the notch).
      if (phone() === null) emit("type", id === undefined && this.newIn === undefined ? "home" : "chat");
      this.cut(0);
      this.section = undefined;
      this.unread.delete(id);
      kept.save("unread", [...this.unread]);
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
      if (this.listing !== undefined) ((this.listing = undefined), cx.notify());
      const away = this.elsewhere;
      this.elsewhere = undefined;
      const id = typeof place === "string" ? place : place?.space;
      if (away !== undefined && away.space === id && Date.now() - away.at < 3000) return;
      this.open(place, cx);
    });
    // Another computer's agent showing one of its spaces in this window (`shown-open` from `src/kernel.rs`, sent only
    // to the window that wrote in that agent's conversation): opened as the shown space's own row, inside this
    // window, which never switches to that computer. A space that computer does not show here opens nothing.
    on(cx, "shown-open", (message, cx) => {
      if (typeof message?.side !== "string" || typeof message?.space !== "string") return;
      const id = shownId(message.side, message.space);
      if (this.spaces.some((entry) => entry.id === id)) this.open(id, cx);
    });
    // A `spaces://` link opened from outside (`src/links.rs`), untrusted: `lib/links.js` decides what it does, by
    // default only `spaces://space/<id>` opening that space.
    on(cx, "link", (message) => {
      // A link-state notice has no URL. on() still redraws the phone with the host's current state.
      if (typeof message?.url !== "string") return;
      const routed = route(message.url, this.spaces.map((entry) => entry.id));
      if (routed !== null && "open" in routed) emit("open", routed.open);
      // Resolve our own links before saving anything as a guest.
      if (routed !== null && "shared" in routed)
        void import("./spaces/shared/links.js")
          .then(({ destination }) => destination(routed.shared, this.spaces.map((entry) => entry.id)))
          .then((target) => emit("open", target))
          .catch((error) => console.error(`a shared link: ${error}`));
    });
    // A click on the agent's notification (`src/notify.rs`): its conversation, in its space's notch when it has one.
    on(cx, "visit", (message) => {
      const chat = this.chats.find((row) => row.id === message?.chat);
      if (chat !== undefined) this.visit(chat);
    });
    // A link, from what the sheet shows: one step deeper (`go` and `back` in `lib/bus.js`).
    on(cx, "source-impact", (anchor, cx) => this.openSources(cx, { impact: anchor }));
    on(cx, "go", (to, cx) => this.go(to, cx));
    on(cx, "back", (_value, cx) => this.back(cx));
    on(cx, "fix-view", (failed) => this.fixView(String(failed?.error ?? "")));
    // Something that had the keyboard is gone (the notch closed): the window takes it, so its shortcuts still work.
    on(cx, "keys", () => this.focus.focus());
    // Settings, at a section when one is named: `emit("settings")`, `emit("settings", "model")`, or
    // `emit("settings", "space:<id>")` for the section a space adds.
    on(cx, "settings", (section, cx) => {
      if (this.listing !== undefined) ((this.listing = undefined), cx.notify());
      this.configure(section, cx);
    });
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

  /** A space-only publish swaps just its views; a paired window must wait for that commit's files. @param {Context} cx */
  watchApp(cx) {
    const paired = away();
    /** @type {string | null | undefined} */
    let announced;
    /** @type {string | undefined} */
    let mirrored;
    // The opening snapshot is already mounted unless its own mirror finishes while we are watching.
    let openingSnapshot = false;
    /** Spaces changed while the local copy was catching up. @type {Set<string>} */
    const changed = new Set();
    const swapReady = (/** @type {Context} */ cx) => {
      if (!announced || (paired && mirrored !== announced) || changed.size === 0) return;
      const ids = [...changed];
      changed.clear();
      void this.swap(ids, announced, cx);
    };
    // The local mirror and the Mac's app topic arrive independently, in either order.
    if (paired) on(cx, "mirrored", (copy, cx) => {
      mirrored = copy?.commit;
      swapReady(cx);
      void this.recover(cx);
    });
    follow(cx, "app", (value, cx) => {
      this.behind = value?.behind ?? null;
      const commit = value?.commit ?? null;
      if (announced === commit) return;
      if (openingSnapshot) changed.clear();
      openingSnapshot = announced === undefined;
      announced = commit;
      if ((!openingSnapshot || paired) && Array.isArray(value?.swap)) for (const id of value.swap) changed.add(id);
      swapReady(cx);
    });
  }

  /**
   * A paired computer's files are here. A space just shared is in the list before them, so what failed for that is
   * tried again: its entry, and the step open on it, which keeps its place in the trail. @param {Context} cx
   */
  async recover(cx) {
    const own = this.spaces.filter((entry) => !isShown(entry.id));
    if (own.some((entry) => entry.failure !== undefined)) await this.load(own.map((entry) => entry.id), cx);
    for (const failed of this.trail.filter((step) => step.failure !== undefined && step.space !== undefined && !isShown(step.space))) {
      const made = await this.step(failed, cx);
      if (made === undefined || made.failure !== undefined) continue;
      // The person may have gone back meanwhile.
      if (!this.trail.includes(failed)) (made.own && made.view?.release());
      else this.trail = this.trail.map((step) => (step === failed ? { ...made, n: failed.n } : step));
      this.arrange();
      cx.notify();
    }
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
    this.focus.focus();
    cx.notify();
  }

  /** Takes the new list of conversations, and notes the ones that finished out of sight. @param {ChatRow[]} list @param {Context} cx */
  listed(list, cx) {
    const shown = this.spaceId === undefined ? this.chatId : this.along();
    const unread = this.unread.size;
    this.chatIndex = indexChats(list, this.chatIndex.byId, shown, this.unread);
    if (this.unread.size !== unread) kept.save("unread", [...this.unread]);
    this.chats = list;
    // A conversation brought along to a space that has since moved there is that space's own; one that was deleted
    // is no longer brought along anywhere, and the notch holds the space's own again.
    let unattached = false;
    for (const [space, id] of Object.entries(this.attached)) {
      const row = this.chatIndex.byId.get(id);
      if (row === undefined ? id >= 0 : row.space === space) ((unattached = true), delete this.attached[space]);
    }
    if (unattached) (this.hand(), this.remember());
    this.first ??= new Set(this.chatIndex.byId.keys());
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
    if (this.chatIndex.byId.has(id) || this.runs.some((run) => run.chat === id)) return;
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
    const home = this.chatId === undefined ? this.newIn : this.chatIndex.byId.get(this.chatId)?.space;
    // A run's way back is the conversation that started it.
    const run = this.run();
    const parent = run === undefined ? undefined : family([run], this.chatIndex.byId).under.keys().next().value;
    const starter = parent === undefined ? undefined : this.chatIndex.byId.get(parent);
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
    const ranks = new Map(spaces.map((entry) => [entry.id, entry.order]));
    return ordered(spaces, (id) => this.placed[id]?.order ?? ranks.get(id));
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

  /**
   * The sidebar's entry of each space: one already loaded as it is, a new one or one that failed imported (again).
   * @param {string[]} ids @param {Map<string, Space>} known @param {Context} cx @returns {Promise<Space[]>}
   */
  async entries(ids, known, cx) {
    return Promise.all(
      ids.map(async (id) => {
        const existing = known.get(id);
        // A space that failed is tried again: on a phone the list can name a new space before its files have come
        // over, and a failure kept here stayed until the app was started again.
        if (existing !== undefined && existing.failure === undefined) return existing;
        try {
          const module = await import(`./spaces/${id}/main.js${existing === undefined ? "" : `?retry=${Date.now()}`}`);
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
  }

  /**
   * The entries of the spaces other computers show here, each under its own name (or the one this window gave it)
   * and icon, marked `remote`; one already made is kept with its view. @returns {Space[]}
   */
  shownEntries() {
    const names = shownNames();
    const rows = shownList();
    const desktop = phone() === null;
    if (desktop) bindShownPlaces(rows);
    return rows.map((one) => {
      const sharedParent = desktop ? one.within ?? null : null;
      // Give a shared page the same sheet and off-screen parking as a local page.
      const fill = one.fill === true;
      const id = shownId(one.side, one.space);
      const name = names[id] ?? one.name;
      const glyph = glyphOf(one.space, one.icon);
      const existing = this.spaces.find((entry) => entry.id === id);
      if (existing !== undefined) {
        if (existing.fill !== fill)
          for (const step of this.trail) if (step.space === id && !step.own) step.fill = fill;
        return Object.assign(existing, { name, glyph, fill, sharedParent, sideName: one.sideName });
      }
      const props = { side: one.side, space: one.space, name: one.name };
      return { id, name, glyph, remote: true, fill, sharedParent, side: one.side, sideName: one.sideName, View: class extends ShownSpace { init(/** @type {any} */ _props, /** @type {Context} */ cx) { super.init(props, cx); } } };
    });
  }

  /** Where each space sits: as this computer's SPACE.md says, and a shown one where this window put it (`shown.js`). */
  replace() {
    this.placed = { ...(this.hints ?? {}), ...shownPlacement(this.navSpaces) };
  }

  /** Brings the shown spaces in step with what the other computers show now. @param {Context} cx */
  reshown(cx) {
    const shown = this.shownEntries();
    const ids = new Set(shown.map((entry) => entry.id));
    for (const entry of this.spaces) if (isShown(entry.id) && !ids.has(entry.id) && entry.view !== undefined) this.letGo(entry.view, entry.fill);
    this.spaces = this.inOrder([...this.spaces.filter((entry) => !isShown(entry.id)), ...shown]);
    this.replace();
    this.leaveSpaces((space) => isShown(space) && !ids.has(space), cx);
    this.arrange();
    cx.notify();
  }

  /** Brings the list of spaces in step with the published ones. @param {string[]} ids @param {Context} cx */
  async load(ids, cx) {
    const known = new Map(this.spaces.map((entry) => [entry.id, entry]));
    for (const entry of this.spaces) if (!isShown(entry.id) && !ids.includes(entry.id)) (entry.badge?.cancel(), entry.view !== undefined && this.letGo(entry.view, entry.fill));
    const loaded = await this.entries(ids, known, cx);
    const shown = this.shownEntries();
    this.spaces = this.inOrder([...loaded, ...shown]);
    this.replace();
    // Answers draw a link to a space with its icon and name (`answer.js`).
    knowSpaces(this.spaces.map((entry) => ({ id: entry.id, name: entry.name, glyph: entry.glyph })));
    // A space that was taken away takes the steps from it on with it.
    this.leaveSpaces((space) => !ids.includes(space) && !shown.some((entry) => entry.id === space), cx);
    if (this.saved !== undefined) {
      const saved = this.saved;
      this.saved = undefined;
      await this.restore(saved, cx);
    }
    // The spaces of one screen the copy before had made, out of sight too, are made again, so the web page each holds
    // is taken over as it was (an open photo, a call) instead of ending with the copy (`parking`, `lib/page.js`).
    if (!this.fillsMade) {
      this.fillsMade = true;
      for (const id of kept("fills", []))
        for (const entry of this.spaces)
          if (entry.id === id && entry.fill && entry.view === undefined && entry.View !== undefined) entry.view = cx.new(entry.View);
      this.keepFills();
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
      // The copy before kept running while this one loaded, and the person may have gone elsewhere in it meanwhile:
      // this copy goes there too before it takes over, instead of pulling them back to where the publish found them.
      if (!this.launch && this.moveOn(cx)) return void cx.timer.after(120, show);
      ready("window");
      this.shownYet = true;
      this.remember();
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

  /**
   * Whether the copy shown before this one is now somewhere else than this one: then this one follows it there
   * (the sheet's conversation, Settings' section, the trail) and says so, to wait a moment for it to open.
   * @param {Context} cx
   */
  moveOn(cx) {
    let there;
    try {
      there = JSON.parse(window.sessionStorage.getItem("open") ?? "{}");
    } catch {
      return false;
    }
    const mine = (this.trail ?? []).map(({ home, space, page, id, title }) => (home ? { home: true, title } : { space, page, id, title }));
    const here = JSON.stringify({ chat: this.chatId, section: this.section, trail: mine, ...(this.newIn === undefined ? {} : { newIn: this.newIn }) });
    if (JSON.stringify(there) === here || (this.movedOn ?? 0) >= 3) return false;
    this.movedOn = (this.movedOn ?? 0) + 1;
    this.chatId = typeof there.chat === "number" ? there.chat : undefined;
    this.section = typeof there.section === "string" ? there.section : undefined;
    if (Array.isArray(there.trail) && there.trail.length > 0) void this.restore(there.trail, cx);
    else if (this.trail.length > 0) (this.cut(0), (this.trail = []), this.moved(cx));
    cx.notify();
    return true;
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

  // Keep the full registry for links. Only the navigation tree omits the Settings views.
  get navSpaces() {
    return this.spaces.filter((entry) => !inSettings(entry.id));
  }

  /**
   * Opens the `n`th space at the top of the sidebar (⌘1 to ⌘9), in the order the sidebar lists them.
   * @param {number} n
   */
  nth(n) {
    const ids = new Set(this.navSpaces.map((entry) => entry.id));
    const top = this.navSpaces.filter((entry) => {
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
    if (this.top()?.live) return void emit("select", this.chatId);
    // In Settings, Back leaves it, as the sidebar's Back row does.
    if (this.section !== undefined) return this.leave(cx);
    // From a run, back to the conversation that started it.
    const run = this.trail.length === 0 ? this.run() : undefined;
    const starter = run === undefined ? undefined : family([run], this.chatIndex.byId).under.keys().next().value;
    if (starter !== undefined) return void emit("select", starter);
    const chat = this.trail.length === 0 && this.chatId !== undefined ? this.chatIndex.byId.get(this.chatId) : undefined;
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
    let entry = this.spaces.find((entry) => entry.id === place.space);
    if (entry === undefined) return undefined;
    // Opened again after it failed: its files may have arrived since (a phone's copy catching up).
    if (entry.failure !== undefined) {
      const [again] = await this.entries([entry.id], new Map([[entry.id, entry]]), cx);
      this.spaces = this.inOrder(this.spaces.map((one) => (one.id === again.id ? again : one)));
      entry = again;
    }
    const n = ++this.steps;
    if (typeof place.page !== "string") {
      if (entry.view === undefined && entry.View !== undefined) {
        const noted = noting();
        entry.view = cx.new(entry.View);
        entry.waits = await this.awaiting(noted, cx);
        this.keepFills();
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
   * Imports the spaces `ids` anew, as `commit` published them, and puts their new views where the old ones were: in
   * the sidebar, the trail and the pages open of them. Everything else (the conversation, the notch, the other spaces,
   * what is scrolled and typed) stays as it is (design-8, swap-9). Only a change the brain found to be one space's
   * own modules comes here (`swappable` in brain/src/app.ts); what fails is reported to the publish that made it.
   * @param {string[]} ids @param {string} commit @param {Context} cx
   */
  async swap(ids, commit, cx) {
    /** @type {string | undefined} */
    let error;
    for (const id of ids) {
      const entry = this.spaces.find((one) => one.id === id);
      if (entry === undefined) continue;
      try {
        const module = await import(`./spaces/${id}/main.js?fresh=${commit}`);
        entry.badge?.cancel();
        Object.assign(entry, {
          name: typeof module.name === "string" ? module.name : id,
          glyph: glyphOf(id, module.icon),
          fill: module.fill === true,
          theme: module.theme !== null && typeof module.theme === "object" ? module.theme : undefined,
          View: module.default,
          actions: module.actions,
          notch: notchPlace(module.notch),
          drops: module.drops === true,
          badge: undefined,
          ...this.badgeFor(id, module.badge, cx),
        });
        const old = entry.view;
        if (old !== undefined) entry.view = cx.new(entry.View);
        for (const step of this.trail) {
          if (step.space !== id) continue;
          if (step.page === undefined) {
            step.view = entry.view;
            step.fill = entry.fill;
            continue;
          }
          const page = await import(`./spaces/${id}/pages/${step.page}.js?fresh=${commit}`);
          const before = step.view;
          step.view = cx.new(page.default, step.id === undefined ? {} : { id: step.id });
          step.fill = page.fill === true;
          // Not drawn any more, so a web page it held is the new view's alone; released once that took it.
          if (before !== undefined) cx.timer.after(1000, () => before.release());
        }
        if (old !== undefined) cx.timer.after(1000, () => old.release());
      } catch (failure) {
        error = `spaces/${id} could not be swapped in: ${failure?.message ?? failure}`;
        console.error(error);
      }
    }
    knowSpaces(this.spaces.map((entry) => ({ id: entry.id, name: entry.name, glyph: entry.glyph })));
    this.dress();
    this.arrange();
    const top = this.top();
    if (top !== undefined && ids.includes(top.space ?? "")) setWayBack(this.trail.length > 1 ? this.trail[this.trail.length - 2].title : null);
    cx.notify();
    call("host.loaded", { commit, error: error ?? null }).catch(() => undefined);
  }

  /** Notes which spaces of one screen have their view made, for the next copy of the app (`load`). */
  keepFills() {
    // Not before this copy read what the copy before made, which it would overwrite.
    if (!this.fillsMade) return;
    kept.save("fills", this.spaces.filter((entry) => entry.fill && entry.view !== undefined).map((entry) => entry.id));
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

  // A transient sheet, never a space ID: nothing from the reader becomes a module path, agent context,
  // PDF, navigation link or saved trail. Leaving releases its reads and any pending invitation.
  /** @param {Context} cx @param {{pin?: any, place?: any, within?: string, impact?: string}} options */
  openSources(cx, options = {}) {
    const destinations = this.spaces.map(({ id, name }) => ({ id, name }));
    this.listing = this.section = this.newIn = undefined;
    this.cut(0);
    this.trail.push({ n: ++this.steps, live: options.pin?.rowKey ?? options.pin?.id ?? "index", own: true, title: "Connections",
      view: cx.new(Sources, { ...options, destinations }) });
    this.how = "open";
    this.moved(cx);
  }

  checkInset() {
    if (!this.inset) return;
    if (this.spaceId === this.inset.pin.within && !this.top()?.page && this.sourcePins.some(p => JSON.stringify(p) === JSON.stringify(this.inset.pin))) return;
    this.inset.view.release();
    this.inset = undefined;
  }

  toggleInset(pin, cx) {
    const close = this.inset?.pin.id === pin.id;
    this.inset?.view.release();
    this.inset = close ? undefined : { pin, view: cx.new(SourceReader, { ref: pin }) };
    cx.notify();
  }

  /** Tells what stands over the sheet where the person is. Called whenever that changes, not while drawing. */
  arrange() {
    this.checkInset();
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
    if (this.spaceId === undefined) return !this.top()?.live && this.section === undefined && this.chatId === chat;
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
        // A `solid` box keeps the presses under it even out of sight: only while it shows.
        (shown ? solid(h_flex()) : h_flex())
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
      section: this.top()?.live ? "connections" : this.section,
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
    const trail = this.trail.filter(step => !step.live).map(({ home, space, page, id, title }) => (home ? { home: true, title } : { space, page, id, title }));
    // A copy loading behind the one shown leaves the note to it: the person may still move there (`moveOn`).
    if (this.shownYet || this.launch) window.sessionStorage.setItem("open", JSON.stringify({ chat: this.chatId, section: this.section, trail, ...(this.newIn === undefined ? {} : { newIn: this.newIn }) }));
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
    if (this.top()?.live) this.cut(0);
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
    if (this.top()?.live || this.section !== undefined || this.chatId === undefined) return;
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
    return this.sizing === undefined && !quick() ? motion.glide : HELD;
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
        .child(phone() !== null && !linked()
          ? div().text_size(type.small).text_color(colors.muted).child("Reconnecting…")
          : ring("start-wait", cx));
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
      .on_action("new_chat", () => (instant(), emit("select", undefined)))
      .on_action("toggle_sidebar", (_event, cx) => (instant(), this.toggle(cx)))
      .on_action("open_settings", () => emit("settings", undefined))
      .on_action("go_back", (_event, cx) => (instant(), this.back(cx)))
      .on_action("export_pdf", (_event, cx) => this.exportPdf(cx))
      // ⌘R: the open space's updater runs now.
      .on_action("update_space", () => this.updateSpace())
      // ⌘=, ⌘− and ⌘0 zoom the whole window, as a browser zooms a page.
      .on_action("zoom_in", (_event, cx) => this.zoomBy(1, cx))
      .on_action("zoom_out", (_event, cx) => this.zoomBy(-1, cx))
      .on_action("zoom_reset", (_event, cx) => this.zoomBy(0, cx))
      // ⌘K opens the notch of the open space with the keyboard in its field.
      // ⌘K puts the keyboard where the agent is asked: the notch over a space, else the field of the conversation or home.
      .on_action("ask", () => this.top()?.live ? emit("select", undefined) : emit(current !== undefined ? "notch" : "type", current !== undefined ? "type" : this.chatId === undefined && this.newIn === undefined ? "home" : "chat"))
      // ⌘1 to ⌘9: the spaces at the top of the sidebar, in its order.
      .map((el) => NTH.reduce((el, n) => el.on_action(`space_${n}`, () => (instant(), this.nth(n))), el))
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
              .child(div().id("over-sheet").flex_none().w_full().h(this.rail ? BAND : GUTTER).transition("height", this.glide()).when(!WINDOWS, (el) => el.window_control_area("drag")))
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
   * Asks once whether crash reports may be exported locally: what they hold, and that the answer can be changed in Settings ›
   * General. Either answer is kept in config.json (`crashReports`), so this is never asked again. @param {Context} cx
   */
  askCrashReports(cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const answer = (yes) => {
      void settings.set({ crashReports: yes });
      window.close_dialog();
    };
    window.open_dialog(() =>
      dialog(
        look,
        "Spaces stopped unexpectedly",
        "Save crash reports on this computer? Spaces exports a summary of where it failed to a local file. Nothing is sent. You can change this in Settings › General.",
      ).child(
        dialogActions([
          dialogButton(look, { id: "crash-reports-no", label: "Don't save", onClick: () => answer(false) }),
          dialogButton(look, { id: "crash-reports-yes", label: "Save locally", kind: "main", onClick: () => answer(true) }),
        ]),
      ),
    );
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
    // The global card would cover the side field. Leave questions pending in
    // their own chats (still marked in the sidebar and phone tabs).
    if (asking && this.section === undefined && this.spaceId === undefined &&
        this.chatIndex.byId.get(this.chatId)?.parent !== undefined) asking = false;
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
    kept.save("unread", [...this.unread]);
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
          // A passed page can also mount after the cover notice (its mirror was still arriving).
          const covered = (this.listing !== undefined || this.notchOpen) && phone() !== null && isShown(step.space);
          return div()
            .absolute()
            .top_0()
            .left_0()
            .size_full()
            .when(index !== last, (el) => el.invisible())
            // An element that is not shown still lays its children out, and a web page laid out is a page drawn:
            // one of a space of one screen under the last step takes no room instead (`parking`).
            .when(step.fill === true && (index !== last || covered), (el) => el.w(0).h(0).overflow_hidden())
            .child(
              (index === last
                ? shown.map(enter(`level-${step.n}`, cx, { order: 0, ...how }))
                : shown.id(`level-${step.n}`).opacity(0).relative().left(-motion.slide)
              ).child(index === last && step.space && !step.page && this.sourcePins.length
                ? withSources(this, step.space, this.level(step, cx), cx)
                : this.level(step, cx)),
            );
        }),
      );
  }

  /**
   * "Fix this" on a view that threw while drawn: the agent of its space gets the error and what was open, since the
   * same view may draw well for another record. @param {string} error
   */
  fixView(error) {
    const step = this.trail.at(-1);
    // The space in sight, whose agent knows the record, even when the code that threw is another space's or the app's.
    const id = step?.space ?? /\bspaces\/([a-z0-9-]+)\//.exec(error)?.[1];
    const open =
      step?.space === undefined
        ? ""
        : ` The space "${step.space}" was open${step.page === undefined ? "" : `, on its page "${step.page}"${step.id === undefined ? "" : ` for the record ${JSON.stringify(step.id)}`}`}.`;
    const prompt = `Something could not be drawn.${open} Find the cause, fix it, publish, and look at the same view again with the same record. The error:\n\n${error}`;
    if (id === undefined) chats.send(undefined, prompt).then((chat) => emit("select", chat), () => {});
    else agent.here(id, prompt, { shown: "Fix this" }).then(() => (step?.space === id ? emit("notch", "open") : emit("open", id)), () => {});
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
    const canPull = edges !== null && edges.keyboard === 0 && step === this.top() && this.listing === undefined &&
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

}

