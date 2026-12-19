// The checker has no brain. Each window gets just the chosen draft's scripts, a private
// store and one pipe. A chat may drive its own checker, never a person's window.
import { spawn } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rmSync } from "node:fs";

async function folder(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error("Phone Preview won’t follow a linked folder.");
  return path;
}

async function snapshot(home, root, space, data) {
  if (typeof space !== "string" || !/^[a-z0-9-]+$/.test(space)) throw new Error("Choose a local space.");
  const app = await folder(join(home, "app"));
  await folder(join(app, "spaces"));
  let bytes = 0;
  async function scripts(dir, deep) {
    const source = await folder(join(app, dir));
    await mkdir(join(root, dir), { recursive: true });
    for (const item of await readdir(source, { withFileTypes: true })) {
      if (item.isDirectory() && deep && item.name !== "web") await scripts(join(dir, item.name), true);
      if (!item.name.endsWith(".js") || item.name === "update.js") continue;
      const path = join(source, item.name);
      const info = await lstat(path);
      if (!info.isFile() || (bytes += info.size) > 24 * 1024 * 1024) throw new Error("Expected regular scripts under 24 MB in all.");
      await copyFile(path, join(root, dir, item.name));
    }
  }
  for (const dir of ["", "lib", "settings", join("spaces", space)]) await scripts(dir, dir !== "");
  await lstat(join(root, "spaces", space, "main.js"));
  const topics = {
    spaces: [space], chats: [], questions: [], runs: [], "space-settings": [], providers: [],
    settings: { onboarded: true, model: null, models: [], thinkingLevel: "medium", thinkingLevels: [] },
  };
  if (data !== undefined) {
    if (!data || typeof data !== "object" || Array.isArray(data) || JSON.stringify(data).length > 512_000)
      throw new Error("Use a small object of invented data, keyed by owner/name.");
    for (const [key, value] of Object.entries(data)) topics["data/" + key] = value;
  }
  await writeFile(join(root, "topics.json"), JSON.stringify(topics));
  await writeFile(join(root, "gpui-shell.json"), JSON.stringify({
    id: "phone-preview", name: "Phone Preview", entry: "phone-entry.js", version: "1.0.0", capabilities: { storage: true },
  }));
  await writeFile(join(root, "phone-entry.js"), `import Window from "./main.js";
export default class Preview extends Window {
  init(props, cx) {
    window.sessionStorage.setItem("open", JSON.stringify({ space: ${JSON.stringify(space)} }));
    super.init(props, cx);
  }
}`);
}

async function start(home, space, data, visible, closed) {
  const root = await mkdtemp(join(home, "phone-"));
  let child;
  try {
    await snapshot(home, root, space, data);
    child = spawn(process.env.SPACES_HOST_EXE, ["check-views", root, visible ? "--phone-window" : "--phone-preview"],
      { cwd: root, windowsHide: true, env: { ...process.env, SPACES_HOME: root } });
  } catch (error) {
    await rm(root, { force: true, recursive: true });
    throw error;
  }
  let pending, idle, diagnostic = "", ended = false;
  // The host can quit with windows still open. No async hooks run after process.exit.
  const exit = () => {
    if (!ended && !child.killed) child.kill("SIGKILL");
    try { rmSync(root, { force: true, recursive: true }); } catch { /* the OS is shutting down */ }
  };
  process.once("exit", exit);
  function stop() {
    clearTimeout(idle);
    if (!ended && !child.killed) child.kill("SIGKILL");
    return done;
  }
  child.stderr.setEncoding("utf8").on("data", chunk => { diagnostic = (diagnostic + chunk).slice(-2000); });
  child.on("error", error => { diagnostic = error.message; });
  child.stdin.on("error", () => { void stop(); });
  const done = new Promise(resolve => child.once("close", async () => {
    ended = true;
    process.off("exit", exit);
    clearTimeout(idle);
    closed();
    pending?.reject(new Error(diagnostic.replaceAll(root, "preview").trim() || "Phone Preview closed."));
    await rm(root, { recursive: true, force: true, maxRetries: 2 }).catch(error => console.error(error));
    resolve();
  }));
  // Only LF delimits messages; record titles can contain a Unicode line separator.
  let buffer = "";
  child.stdout.on("error", () => { void stop(); });
  child.stdout.setEncoding("utf8").on("data", chunk => {
    buffer += chunk;
    if (buffer.length > 1024 * 1024) return void stop();
    for (let end; (end = buffer.indexOf("\n")) !== -1;) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!pending || !line.startsWith("phone-preview ")) continue;
      try {
        const result = JSON.parse(line.slice("phone-preview ".length));
        if (result.error) pending.reject(new Error(result.error));
        else pending.resolve(result);
      } catch (error) { pending.reject(error); }
    }
  });
  async function frame(steps = [], signal) {
    if (!Array.isArray(steps) || steps.length > 40) throw new Error("Send at most 40 steps.");
    // The phone handles a horizontal finger pan, not a desktop BackGesture.
    const input = JSON.stringify(steps.map(step => step?.type === "back"
      ? { type: "swipe", x: 2, y: 310, x2: 317, y2: 310, ms: 260 } : step)) + "\n";
    if (Buffer.byteLength(input) > 65536) throw new Error("Send a shorter list of steps.");
    if (pending || ended) throw new Error(ended ? "Reopen this preview." : "This preview is busy.");
    clearTimeout(idle);
    const timer = setTimeout(() => { pending?.reject(new Error("Phone Preview took too long.")); void stop(); }, 20_000);
    const abort = () => { void stop(); };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      signal?.throwIfAborted();
      const state = await new Promise((resolve, reject) => {
        pending = { resolve, reject };
        child.stdin.write(input);
      });
      const image = await readFile(join(root, "phone.png"), "base64");
      return { state, image };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      pending = undefined;
      if (!visible && !ended) idle = setTimeout(stop, 10 * 60_000).unref();
    }
  }
  return { frame, stop };
}

export default function phone(brain) {
  const sessions = new Map(), busy = new Set();
  let stopped = false, opening = 0;
  brain.onStop(() => {
    stopped = true;
    return Promise.all([...sessions.values()].map(session => session.stop()));
  });

  async function open(key, space, data, visible) {
    await sessions.get(key)?.stop();
    if (stopped || sessions.size + opening >= 8) throw new Error("Close another phone preview first.");
    opening++;
    try {
      const session = await start(brain.home, space, data, visible, () => sessions.delete(key));
      if (stopped) { await session.stop(); throw new Error("Phone Preview stopped."); }
      sessions.set(key, session);
      return session;
    } finally { opening--; }
  }
  brain.method("open", async ({ space }) => {
    const session = await open(Symbol(), space, undefined, true);
    try { await session.frame(); }
    catch (error) { await session.stop(); throw error; }
    return true;
  }, "Open a disconnected Phone Preview window on this computer.", { hostOnly: true });

  const { obj, str, opt, unknown, arr } = brain.schema;
  brain.tool({
    name: "test",
    description: "Test a local draft in a private phone window. op open takes space and optional data (invented owner/name values only). op step keeps state. Both take steps and return a screenshot, location and changed keys. op close discards it. Optional lane names a comparison in this chat. Steps: click x y, scroll x y dy, swipe x y x2 y2 ms, back, text text, key keystroke, wait ms. Points from top left, 402×874. No live data, iOS services, agents, updaters or web pages.",
    parameters: obj({ op: str(), space: opt(str()), lane: opt(str()), data: opt(unknown()), steps: opt(arr(unknown())) }),
    async execute({ op, space, lane = "", data, steps }, call) {
      const key = JSON.stringify([call.chat, lane]);
      if (busy.has(key)) throw new Error("Finish the previous phone input first.");
      busy.add(key);
      try {
        if (op === "close") {
          await sessions.get(key)?.stop();
          return "Preview closed.";
        }
        if (op !== "open" && op !== "step") throw new Error("Use open, step or close.");
        const session = op === "open" ? await open(key, space, data, false) : sessions.get(key);
        if (!session) throw new Error("Open a preview in this chat and lane first.");
        try {
          const { state, image } = await session.frame(steps, call.signal);
          return call.result({ text: JSON.stringify(state), images: [{ data: image, mimeType: "image/png" }] });
        } catch (error) {
          if (op === "open") await session.stop();
          throw error;
        }
      } finally { busy.delete(key); }
    },
  });
}
