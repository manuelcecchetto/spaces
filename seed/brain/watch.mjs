// watch: what the Spaces app on Apple Watch (a companion of the iPhone app, `watch/` in the repository) reads and does.
// The watch reaches it only through the iPhone (`src/watch.rs`), which passes on every `watch.*` method and data.add.
//
//   call("watch.spaces")              [{ id, name, kind, ... }]   every space with a watch.json (what v1 watches read)
//   call("watch.home")                { at, spaces: [Space] }      every space, as the watch lists and opens them
//   call("watch.plan", { space })     Plan                         a "sets" space's splits, at the last weights
//   call("watch.glance", { space })   Glance | null                one space's glance, fresh
//   call("watch.ask", { space, text, chat?, fresh? }) { chat }     a message to the space's conversation (Talk)
//   call("watch.chats", { space })    [{ id, title, ago }]         its recent conversations; watch.stop { chat } stops one
//   call("watch.reply", { space })    Reply                        how the space's conversation stands now
//   call("watch.load", { space })     { <name>: value }            the data a space made of screens loads (its `load`)
//
// Space:  { id, name, within: id | null, order, symbol: "<SF Symbol>", tint: "#rrggbb", about, run?: <watch.json>,
//           glance: Glance | null (a task space's is left out: ask watch.glance), task: boolean, busy: boolean }
// Glance: { title?, figures?: [{ label, value, unit?, tone? }], ring?: { label, value: 0…1, text },
//           bars?: { label, values: [n], marks?: [s] }, list?: [{ title, detail?, tone? }], note?, at }
//           tone is "ok" | "warn" | "bad" | "accent". The watch draws a glance with its own defaults: the first figure
//           large in the tint, the ring beside it, then the bars, the list and the note.
// Reply:  { chat, busy, asked?: text, answer?: text, doing?: text, error?, at }
//
// A glance is the space's own `<space>/glance` key when it has one (an agent or an updater writes it), else what this
// file works out for the spaces it knows (GLANCES), else null: the watch then shows the space's line and Ask.
// The complication on the watch face shows the first figure of a space's glance. The shape of watch.json is in
// prompts/app.md, "A space on the Apple Watch".
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The spaces of `app` with a watch.json, each with its declaration; one that is not JSON is left out. */
export function watchSpaces(app) {
  const dir = join(app, "spaces");
  if (!existsSync(dir)) return [];
  const found = [];
  for (const id of readdirSync(dir).sort()) {
    const file = join(dir, id, "watch.json");
    if (!existsSync(file)) continue;
    try {
      found.push({ id, ...JSON.parse(readFileSync(file, "utf8")) });
    } catch (error) {
      console.error(`spaces/${id}/watch.json is not valid JSON and is left off the watch: ${String(error)}`);
    }
  }
  return found;
}

// Lucide's names (a space's `icon`) as SF Symbols, which the watch draws. A name not here takes its first word's, else a
// square. A space whose icon is its own SVG takes BY_ID's, else a square.
const SYMBOLS = {
  "app-window": "macwindow", apple: "fork.knife", archive: "archivebox", "book-open": "book", brain: "brain",
  "cake-slice": "birthday.cake", calendar: "calendar", "chart-column-stacked": "chart.bar.fill", "chart-line": "chart.xyaxis.line",
  "chef-hat": "frying.pan", circle: "circle.circle", "circle-dollar-sign": "dollarsign.circle", cpu: "cpu", "credit-card": "creditcard",
  dices: "dice", dumbbell: "dumbbell", "file-text": "doc.text", "file-up": "doc.badge.arrow.up", "file-x": "doc.badge.ellipsis",
  flame: "flame", "folder-lock": "lock.doc", footprints: "figure.run", "gamepad-2": "gamecontroller", gauge: "gauge.medium",
  gift: "gift", "git-pull-request": "arrow.triangle.pull", globe: "globe", hash: "number", heart: "heart.fill", image: "photo",
  "layout-panel-top": "rectangle.split.1x2", "layout-template": "rectangle.3.group", lightbulb: "lightbulb", "list-checks": "checklist",
  loader: "circle.dotted", mail: "envelope", "mail-plus": "envelope.badge", map: "map", megaphone: "megaphone",
  "message-square": "message", "messages-square": "bubble.left.and.bubble.right", moon: "moon", network: "point.3.connected.trianglepath.dotted",
  "octagon-x": "xmark.octagon", palette: "paintpalette", "pen-line": "pencil.line", "pen-tool": "pencil.tip", pizza: "takeoutbag.and.cup.and.straw",
  presentation: "rectangle.on.rectangle", radar: "dot.radiowaves.left.and.right", "refresh-cw": "arrow.clockwise", rocket: "paperplane",
  scale: "scalemass", "scroll-text": "scroll", search: "magnifyingglass", server: "server.rack", "server-crash": "exclamationmark.icloud",
  "share-2": "square.and.arrow.up", shield: "shield", "shield-check": "checkmark.shield", smartphone: "iphone", sparkles: "sparkles",
  "text-cursor-input": "character.cursor.ibeam", ticket: "ticket", type: "textformat", "user-search": "person.crop.circle.badge.questionmark",
  users: "person.2", "users-round": "person.3", watch: "applewatch", wrench: "wrench.adjustable", "shopping-cart": "cart",
};

// Spaces whose icon has no SF Symbol (their own SVG, or none): what the watch draws for them.
const BY_ID = {};

// Accents by the name a space's theme takes them from (`theme = APPS.<name>`), for an app that keeps such a list; a
// space's own accent in its theme wins, else the space it is within's, else the app's blue.
const BLUE = "#4b82f7";
const ORANGE = "#ff7a1a";
const APPS = {};

/** What a space's main.js says of itself: its name, icon and accent, read from the text (a view is not loaded here). */
function describe(app, id) {
  let text = "";
  try { text = readFileSync(join(app, "spaces", id, "main.js"), "utf8"); } catch {}
  const quoted = (name) => new RegExp(`export const ${name}\\s*=\\s*["'\`]([^"'\`]+)["'\`]`).exec(text)?.[1] ?? null;
  const icon = quoted("icon");
  const symbol = BY_ID[id] ?? (icon && !icon.startsWith(".") ? SYMBOLS[icon] ?? SYMBOLS[icon.split("-")[0]] : null) ?? "square.grid.2x2";
  const app_ = /export const theme\s*=\s*APPS\.(\w+)/.exec(text)?.[1];
  const own = /export const theme\s*=\s*{[\s\S]{0,200}?dark:\s*{[^}]*accent:\s*"(#[0-9a-fA-F]{6})/.exec(text)?.[1];
  const orange = /boardLook\("orange"\)|ORANGE/.test(text);
  return { name: quoted("name") ?? id, symbol, tint: (app_ && APPS[app_]) || own || (orange ? ORANGE : null) };
}

// ---- Glances worked out from a space's own data, for the spaces that have no `<space>/glance` of their own.

const pad = (n) => String(n).padStart(2, "0");
const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const today = () => isoDay(new Date());
const daysBack = (n) => Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (n - 1 - i)); return isoDay(d); });
const DAY_MARKS = ["S", "M", "T", "W", "T", "F", "S"];
const markOf = (iso) => DAY_MARKS[new Date(`${iso}T12:00`).getDay()];
const hm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const clock = (seconds) => {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
};
const ago = (ms) => {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)} min ago`;
  if (minutes < 60 * 36) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
};

// A space this file knows how to sum up: `id: async (get) => Glance | null`, reading its data with `get(key)`. Add one
// when the person asks for a space on the watch: what they come back to the space for, in a figure or two.
const GLANCES = {};

/** A task space's glance from its `<id>/task`: where it stands, its steps as a ring, the step under way. */
function taskGlance(task) {
  if (!task || typeof task !== "object" || !Array.isArray(task.steps)) return null;
  const done = task.steps.filter((s) => s.done).length;
  const total = task.steps.length || 1;
  const words = { working: "Working", waiting: "Needs you", done: "Done", failed: "Failed", dropped: "Dropped" };
  const tones = { working: "accent", waiting: "warn", done: "ok", failed: "bad" };
  return {
    figures: [{ label: "Steps", value: `${done}/${task.steps.length}`, unit: words[task.status] ?? task.status ?? "", tone: tones[task.status] }],
    ring: { label: words[task.status] ?? "Steps", value: done / total, text: `${done}/${task.steps.length}` },
    list: task.steps.map((s) => ({ title: plain(s.title, 60), tone: s.done ? "ok" : undefined })).slice(0, 8),
    note: plain(task.status === "waiting" ? task.needs ?? task.now : task.status === "done" ? task.result ?? task.now : task.now, 160),
  };
}

/** Text without markdown's marks, cut to what a watch reads. */
const plain = (text, most = 1200) => {
  const out = String(text ?? "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return out.length > most ? `${out.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : out;
};

export default function (brain) {
  const get = (key) => brain.call("data.get", { key });
  const topic = async (name) => (await brain.call("watch", { topic: name, rev: 0 })).value;

  // `tasks: false` leaves a task space's glance out (watch.home: the whole list must fit one watch message, about
  // 64 KB); the watch asks for it with watch.glance when the space is opened.
  const glance = async (id, { tasks = true } = {}) => {
    try {
      const own = await get(`${id}/glance`);
      if (own && typeof own === "object") return { ...own, at: own.at ?? Date.now() };
      const worked = GLANCES[id] ? await GLANCES[id](get) : tasks ? taskGlance(await get(`${id}/task`)) : null;
      return worked ? { ...worked, at: Date.now() } : null;
    } catch (error) {
      console.error(`watch: the glance of ${id} failed: ${String(error)}`);
      return null;
    }
  };

  /** The space's conversation now: the one it uses, else its newest. */
  const chatOf = async (space) => {
    const assistants = (await topic("assistants")) ?? {};
    if (typeof assistants[space] === "number") return assistants[space];
    const chats = ((await topic("chats")) ?? []).filter((c) => c.space === space).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    return chats[0]?.id ?? null;
  };

  brain.method("spaces", () => watchSpaces(brain.app), "The watch spaces: each published space with a watch.json, as { id, ...its declaration }, for the Apple Watch app.");

  brain.method("home", async () => {
    const ids = (await topic("spaces")) ?? [];
    const hints = (await topic("space-hints")) ?? {};
    const chats = (await topic("chats")) ?? [];
    const busy = new Set(chats.filter((c) => c.busy && c.space).map((c) => c.space));
    const runs = new Map(watchSpaces(brain.app).map((one) => [one.id, one]));
    const described = ids.map((id) => ({ id, ...describe(brain.app, id) }));
    const byId = new Map(described.map((one) => [one.id, one]));
    const rootOf = (id, steps = 0) => { const up = hints[id]?.within; return up && byId.has(up) && steps < 8 ? rootOf(up, steps + 1) : id; };
    const tintOf = (one) => one.tint ?? runs.get(one.id)?.tint ?? (byId.get(rootOf(one.id))?.tint) ?? (rootOf(one.id) === "life" ? ORANGE : BLUE);
    const spaces = await Promise.all(described.map(async (one) => {
      const { name: _n, symbol: _s, tint: _t, ...run } = runs.get(one.id) ?? {};
      return {
        id: one.id,
        name: one.name,
        within: hints[one.id]?.within && byId.has(hints[one.id].within) ? hints[one.id].within : null,
        order: hints[one.id]?.order ?? null,
        symbol: runs.get(one.id)?.symbol ?? one.symbol,
        tint: tintOf(one),
        about: plain((hints[one.id]?.description ?? "").replace(/^[^:]{1,40}:\s*/, "").replace(/^./, (c) => c.toUpperCase()), 110),
        ...(runs.has(one.id) ? { run: { id: one.id, name: one.name, ...run, tint: tintOf(one), symbol: runs.get(one.id)?.symbol } } : {}),
        glance: await glance(one.id, { tasks: false }),
        task: Boolean(!GLANCES[one.id] && (await get(`${one.id}/task`))?.steps),
        busy: busy.has(one.id),
      };
    }));
    return { at: Date.now(), spaces };
  }, "Every space for the Apple Watch: { at, spaces: [{ id, name, within, order, symbol, tint, about, run?, glance, busy }] }.");

  // A "sets" space (strength training): its plan as the watch runs it, with what was lifted last for each exercise, so
  // the watch starts each set at the last weight and reps. Worked out here so the watch gets a few KB, not the history.
  brain.method("plan", async ({ space }) => {
    const id = String(space ?? "");
    const decl = watchSpaces(brain.app).find((one) => one.id === id && one.kind === "sets");
    if (!decl) throw new Error(`${id} has no sets on the watch.`);
    const plan = (await get(decl.plan ?? `${id}/plan`)) ?? [];
    const sessions = decl.sessions ? (await get(decl.sessions)) ?? [] : [];
    const lifts = decl.lifts ? (await get(decl.lifts)) ?? [] : [];
    const sets = (await get(decl.save ?? `${id}/sets`)) ?? [];
    // The last time each exercise was done: its heaviest set that day, from the sets the watch logged and the lifts
    // written by hand on the Mac, whichever is newer.
    const last = new Map();
    for (const one of [...lifts, ...sets.map((s) => ({ ...s, date: s.date ?? isoDay(new Date(s.at)) }))]) {
      if (!one?.exercise || !(Number(one.kg) >= 0)) continue;
      const before = last.get(one.exercise);
      if (!before || one.date > before.date || (one.date === before.date && Number(one.kg) > before.kg)) {
        last.set(one.exercise, { kg: Number(one.kg), reps: Number(one.reps) || 0, date: one.date });
      }
    }
    const lastDone = (split) => sessions.filter((s) => s.split === split).map((s) => s.date).sort().at(-1) ?? null;
    const splits = (Array.isArray(plan) ? plan : []).map((split) => ({
      id: split.id,
      name: split.name,
      minutes: split.minutes ?? null,
      lastDone: lastDone(split.id),
      exercises: (split.exercises ?? []).map((e) => ({
        id: e.id,
        name: e.name,
        sets: Number(e.sets) || 3,
        reps: Number(e.reps) || last.get(e.id)?.reps || Number(decl.reps) || 10,
        rest: Number(e.rest) || Number(decl.rest) || 90,
        kg: last.get(e.id)?.kg ?? (Number(e.kg) >= 0 && e.kg !== null && e.kg !== undefined ? Number(e.kg) : 20),
        step: Number(e.step) || Number(decl.step) || 2.5,
        ...(last.get(e.id) ? { last: last.get(e.id) } : {}),
      })),
    }));
    // The split done longest ago (or never) is the one due.
    const due = [...splits].sort((a, b) => (a.lastDone ?? "") < (b.lastDone ?? "") ? -1 : 1)[0]?.id ?? null;
    return { splits, due, today: today() };
  }, "A sets space's plan for the watch: { space } gives { splits: [{ id, name, minutes, lastDone, exercises: [{ id, name, sets, reps, rest, kg, step, last? }] }], due, today }.");

  // A space made of screens reads data of the Mac into its state with `load` in its watch.json:
  // { "<name>": "<key>" } the whole value, or { "<name>": { "key": "<key>", "last": 50 } } the last 50 records of a list
  // (`days: 14` only those of the last 14 days, by `date` or `at`). Cut to fit what a watch takes in one message.
  brain.method("load", async ({ space }) => {
    const id = String(space ?? "");
    const decl = watchSpaces(brain.app).find((one) => one.id === id);
    if (!decl) throw new Error(`${id} has nothing on the watch.`);
    const out = {};
    for (const [name, spec] of Object.entries(decl.load ?? {})) {
      const one = typeof spec === "string" ? { key: spec } : spec ?? {};
      if (typeof one.key !== "string") continue;
      let value = await get(one.key);
      if (Array.isArray(value)) {
        if (Number(one.days) > 0) {
          const from = daysBack(Number(one.days))[0];
          value = value.filter((r) => (r?.date ?? (r?.at ? isoDay(new Date(r.at)) : "")) >= from);
        }
        if (Number(one.last) > 0) value = value.slice(-Number(one.last));
        // A watch has no use for a route or a picture: long lists inside records are left out.
        value = value.map((r) => (r && typeof r === "object" ? Object.fromEntries(Object.entries(r).filter(([, v]) => !(Array.isArray(v) && v.length > 40))) : r));
      }
      out[name] = value ?? null;
    }
    let text = JSON.stringify(out);
    // WatchConnectivity takes about 64 KB: the longest lists give way from their oldest end.
    while (text.length > 56_000) {
      const longest = Object.entries(out).filter(([, v]) => Array.isArray(v) && v.length > 1).sort((a, b) => b[1].length - a[1].length)[0];
      if (!longest) break;
      out[longest[0]] = longest[1].slice(Math.ceil(longest[1].length / 4));
      text = JSON.stringify(out);
    }
    return out;
  }, "What a watch space made of screens loads from the Mac: { space } gives { <name>: value } for each entry of its watch.json's load.");

  brain.method("glance", ({ space }) => glance(String(space ?? "")), "One space's glance for the watch, fresh: { space } gives { figures, ring, bars, list, note, at } or null.");

  // Talk: a message to a space's conversation (the one it uses), to one picked from its recents (`chat`), or to a new
  // one (`fresh`); with no space, a conversation of its own. Framed so the answer fits a watch and reads aloud.
  brain.method("ask", async ({ space, text, chat, fresh }) => {
    const words = String(text ?? "").trim();
    if (!words) throw new Error("Say something to send.");
    const id = String(space ?? "");
    const frame = "The answer is read on a watch and spoken aloud: two or three short sentences, no tables, no code, no links, no lists.";
    const framed = id ? `[Sent from the Apple Watch, in the space "${id}". ${frame}]\n\n${words}` : `[Sent from the Apple Watch. ${frame}]\n\n${words}`;
    if (fresh && id) await brain.call("chat.use", { space: id, chat: null });
    const target = typeof chat === "number" ? { chat } : id ? { space: id } : {};
    const sent = await brain.call("chat.send", { text: framed, ...target, shown: words, whenBusy: "followUp" });
    return { chat: sent };
  }, "Sends what the person said on the watch: { space?, text, chat?, fresh? } gives { chat }. chat goes on with that conversation, fresh starts a new one of the space.");

  // A space's recent conversations, for Talk's Recents (with no space, those in no space).
  brain.method("chats", async ({ space }) => {
    const id = String(space ?? "");
    const all = ((await topic("chats")) ?? []).filter((c) => (id ? c.space === id : !c.space)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const ago = (at) => { const m = Math.round((Date.now() - (at ?? 0)) / 60000); return m < 1 ? "now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
    return all.slice(0, 8).map((c) => ({ id: c.id, title: plain(c.title ?? "Chat", 60), ago: ago(c.updatedAt) }));
  }, "A space's recent conversations for the watch: { space } gives [{ id, title, ago }].");

  brain.method("stop", async ({ chat }) => {
    if (typeof chat !== "number") throw new Error("Which conversation?");
    await brain.call("chat.stop", { chat });
    return null;
  }, "Stops a conversation's work from the watch: { chat }.");

  brain.method("reply", async ({ space, chat }) => {
    const id = typeof chat === "number" ? chat : space ? await chatOf(String(space)) : null;
    if (id === null) return { chat: null, busy: false, at: Date.now() };
    const view = await brain.call("chat.watch", { chat: id, rev: 0 });
    const turns = view?.turns ?? [];
    const last = turns[turns.length - 1]?.head;
    const steps = turns[turns.length - 1]?.steps ?? [];
    const running = [...steps].reverse().map((s) => (Array.isArray(s) ? s[1] : s)).find((s) => s?.status === "running");
    const busy = Boolean(view?.fields?.busy) || Boolean(last?.live);
    return {
      chat: id,
      busy,
      ...(last?.text ? { asked: plain(last.shown ?? last.text, 300) } : {}),
      ...(last?.answer?.text ? { answer: plain(last.answer.text) } : {}),
      ...(busy && running ? { doing: plain(running.target ?? running.name ?? "", 80) } : {}),
      ...(last?.error ? { error: plain(last.error, 300) } : {}),
      at: Date.now(),
    };
  }, "How a space's conversation stands, for the watch: { space } or { chat } gives { chat, busy, asked, answer, doing, error, at }.");
}
