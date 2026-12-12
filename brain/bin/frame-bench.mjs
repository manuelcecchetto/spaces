// node brain/bin/frame-bench.mjs [--pilot] [--seed-only] after cargo build and npm --prefix brain ci.
// A real local brain and GPUI window, in a NEW disposable home. No credentials, models or published changes.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createRegistry, Harness, defineDoc, AssistantEntry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";

const root = resolve(import.meta.dirname, "../..");
const bin = join(root, "target/debug/spaces");
// Only compare seed changes with a common binary and brain. Overlay the old seed as the scratch
// home's own revision, so the real startup path never changes either checkout or git branch.
const ref = process.argv.find(arg => arg.startsWith("--seed="))?.slice(7);
if (ref) assert(/^[a-f0-9]{7,40}$/.test(ref), "pass a commit hash");
const profile = process.argv.includes("--profile");
const pilot = process.argv.includes("--pilot");
const checkSidebar = process.argv.includes("--check-sidebar");
const seedOnly = process.argv.includes("--seed-only");
const counts = pilot ? { chats: 32, spaces: 4, turns: 8, records: 80 } : { chats: 5000, spaces: 200, turns: 320, records: 8000 };
const home = mkdtempSync(join(root, "target/f-"));
console.log(home);
const file = (name) => join(home, name);
assert(Buffer.byteLength(file("brain.sock")) < 104, "shorten the checkout path for the Unix socket");
const text = (name) => existsSync(file(name)) ? readFileSync(file(name), "utf8") : "";
const save = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Benchmark", "-c", "user.email=agent@spaces.local", ...args], { cwd, encoding: "utf8" }).trim();
const source = { head: git(root, "rev-parse", "HEAD"), status: git(root, "status", "--short"), node: process.version };
const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, PI_CODING_AGENT_DIR: file("pi"), SPACES_HOME: home,
  SPACES_BRAIN_DIR: join(root, "brain"), SPACES_NODE: process.execPath, SPACES_DEV_INPUT: "1", SPACES_DEV_MODEL: "1", SPACES_REMOTE_PORT: "0",
  SPACES_START_LOG: file("start.log"), SPACES_FRAME_LOG: file("frames.csv"), SPACES_TELEMETRY_DIR: file("logs") };
for (const key of Object.keys(process.env)) if (/^(SPACES_|PI_)/.test(key)) delete process.env[key];
Object.assign(process.env, env);
const { setData } = await import("../src/data.ts");
const { line, readLines } = await import("../src/rpc.ts");
const idOf = (n) => `collection-${String(n).padStart(3, "0")}`;
const hash = createHash("sha256");
const include = (x) => (hash.update(JSON.stringify(x)), x);
const topics = ["Train times", "Garden notes", "Reading list", "Weekly totals", "Trail conditions", "Packing list"];
const label = (n) => `${topics[n % topics.length]} ${n + 1}`;
const start = Date.UTC(2026, 11, 10, 12);

async function fixtures() {
  mkdirSync(file("pi"));
  save("config.json", { onboarded: true, model: "spaces-dev/synthetic", crashReports: false });
  const app = file("app");
  cpSync(join(root, "seed"), app, { recursive: true });
  git(app, "init", "-q");
  git(app, "add", "-A");
  git(app, "commit", "-qm", "Original");
  if (ref) {
    const archive = file("seed.tar");
    git(root, "archive", "--format=tar", "-o", archive, `${ref}:seed`);
    execFileSync("tar", ["-xf", archive, "-C", app]);
    git(app, "add", "-A");
  }
  const db = await Harness.open(await openNodeSqliteStorage(file("brain.sqlite")), {
    registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined,
  }, context);
  const index = defineDoc({ kind: "app.chats", version: 1, scope: "session", initial: () => ({ chats: [] }) });
  const chats = [];
  try {
    // Count bundled spaces (including Explore) toward the same total on each build.
    const generated = counts.spaces - readdirSync(join(app, "spaces")).filter(id => existsSync(join(app, "spaces", id, "main.js"))).length;
    assert(generated >= 2, "the fixture needs two data spaces");
    for (let n = 1; n <= generated; n++) {
      const path = file(`app/spaces/${idOf(n)}`);
      mkdirSync(path);
      writeFileSync(join(path, "main.js"), include(`import { View, div } from "gpui-kit";
import { data } from "../../lib/brain.js";
import { page } from "../../ui.js";
export const name = "Collection ${n}";
export const icon = "book";
export default class Collection extends View {
  init(_, cx) {
    this.list = [];
    data.follow(cx, "${idOf(n)}/records", (v) => this.list = v ?? []);
  }
  render(cx) {
    return page(name, this.list.length + " records", cx)
      .children(this.list.slice(0, 12).map(row => div().child(row.title)));
  }
}
`));
      if (n <= 2) await setData(db, `${idOf(n)}/records`, include(Array.from({ length: counts.records }, (_, i) => ({ id: String(i), title: label(i + 10 * n), read: i % 4 === 1 }))), context);
    }
    // Optional diagnostic repeat: time only whole methods, not each row, and never mix with scored runs.
    if (profile) writeFileSync(join(app, "main.js"), `
for (const name of ["render", "spaceRows", "conversations", "listed", "inOrder"]) {
  const run = Window.prototype[name];
  Window.prototype[name] = function(...args) {
    const at = Date.now();
    try { return run.apply(this, args); }
    finally { console.log("bench", name, this.spaces.length, this.chats.length, Date.now() - at); }
  };
}
`, { flag: "a" });
    git(app, "add", "spaces", "main.js");
    git(app, "commit", "-qm", "Collections");
    await db.commit(async (tx) => {
      for (let i = 0; i < counts.chats; i++) {
        const { id } = await tx.createConversation({ ownership: { kind: "ownerless" } });
        const updatedAt = start - i * 1200000;
        const turns = i < 2 ? counts.turns : 1;
        const createdAt = updatedAt - 60000 * turns;
        chats.push(include({ id, title: label(i), updatedAt, createdAt, ...(i % 3 === 0 || i < 2 ? {} : { space: idOf(1 + i % generated) }) }));
        for (let j = 0; j < turns; j++) {
          const timestamp = createdAt + j * 60000;
          const prompt = `Review ${label(i)}, part ${j + 1}.`;
          await tx.appendEntry(id, include({ kind: "app.said", data: { text: prompt, ref: `turn-${j}` }, model: [{ role: "user", content: prompt, timestamp }] }));
          const answer = `**Part ${j + 1}** — ${label(i)}\n\n` + "Check the dates, then confirm the next stop. ".repeat(1 + (j * 13 + i) % (i < 2 ? 31 : 4));
          await tx.appendEntry(id, include({ kind: AssistantEntry.kind, model: [fauxAssistantMessage(answer, { timestamp: timestamp + 3500 })] }));
        }
      }
      (await tx.doc(index)).chats = chats;
    }, context);
  } finally { await db.close(context); }
  return chats;
}

const chats = await fixtures();
const manifest = { ...source, seed: ref ?? source.head, profile, checkSidebar, counts, sha256: hash.digest("hex"), load: loadavg(),
  decision: "all sampled GPUI window draws below 16000 us; no render/task failures; no blank or missed interactions",
  steps: ["launch", "idle", "scroll to Chats and down 24 wheel steps", "open two long transcripts", "switch between two data spaces four times", "rename one chat"] };
save("manifest.json", manifest);
console.log(manifest);
if (seedOnly) process.exit(0);

function call(method, params = {}) {
  return new Promise((ok, fail) => {
    const socket = connect(file("brain.sock"));
    socket.on("error", fail);
    socket.setTimeout(15000, () => socket.destroy(new Error(`timeout: ${method}`)));
    socket.write(line({ id: 1, method, params }));
    readLines(socket, (data) => {
      socket.destroy();
      const msg = JSON.parse(data);
      if (msg.error) fail(new Error(msg.error)); else ok(msg.result);
    });
  });
}
const topic = async (topic) => (await call("watch", { topic, rev: 0 })).value;
const phases = [];
const begin = (name) => {
  phases.push({ name, at: Date.now() });
  save("phases.json", phases);
};
const picture = async (name) => {
  begin("capture");
  const result = await call("app.look");
  writeFileSync(file(`${name}.jpg`), Buffer.from(result.jpeg.split(",").at(-1), "base64"));
};
const move = async (key, value) => {
  await call("ui.emit", { name: key === "space" ? "open" : "select", value });
  await pause(900);
  assert.equal((await topic("here"))[key], value, `window did not open ${key} ${value}`);
};
const errors = () => text("run.log").split("\n").filter(s => /render failed|host task limit|uncaught|panicked at|ERROR gpui_shell|item renderer.*failed/i.test(s));
const us = (ms) => ms * 1000;
function report() {
  const frames = text("frames.csv").trim().split("\n").filter(Boolean).map(row => {
    const fields = row.split(",");
    assert(fields.length === 8 && fields.every((s, i) => i === 1 ? s !== "" : /^\d+$/.test(s)), "invalid frame log");
    const [t, window, elapsed, nodes, build, prepaint, paint, views] = fields;
    return { t: Number(t), window, elapsed: +elapsed, nodes: +nodes, build: +build, prepaint: +prepaint, paint: +paint, views: +views };
  });
  assert(frames.every(row => Number.isSafeInteger(row.t) && Number.isSafeInteger(row.nodes) && Number.isSafeInteger(row.views)), "invalid frame log");
  const summary = [];
  for (const [i, phase] of phases.entries()) {
    // A slow frame can finish after a capture was requested. Charge the phase that started the work.
    const rows = frames.filter(f => f.t - f.elapsed >= us(phase.at) && f.t - f.elapsed < us(phases[i + 1]?.at ?? Infinity)).sort((a,b) => a.elapsed - b.elapsed);
    if (phase.name === "capture") continue;
    const worst = rows.at(-1);
    const first = rows.reduce((a, r) => Math.min(r.t, a), Infinity);
    summary.push({ phase: phase.name, n: rows.length, firstMs: rows.length ? Math.round(first / 1000 - phase.at) : null, over: rows.filter(f => f.elapsed >= 16000).length,
      median: rows[Math.floor(rows.length/2)]?.elapsed, max: worst?.elapsed, peakNodes: rows.length ? Math.max(...rows.map(f => f.nodes)) : null,
      build: worst?.build, prepaint: worst?.prepaint, paint: worst?.paint });
  }
  console.table(summary);
  save("result.json", { phases, summary, errors: errors().length, windows: [...new Set(frames.map(f => f.window))] });
  return summary;
}

begin("launch");
assert(existsSync(bin), "cargo build first");
const out = openSync(file("run.log"), "w");
const child = spawn(bin, [], { cwd: root, env, stdio: ["ignore", out, out] });
const exit = new Promise((ok, fail) => child.once("exit", ok).once("error", fail));
const stop = () => child.kill("SIGTERM");
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  for (let i = 0; !existsSync(file("brain.sock")) && i < 600 && child.exitCode === null; i++) await pause(100);
  assert(existsSync(file("brain.sock")), "no scratch socket after 60s or window exited; see run.log");
  assert.equal((await topic("chats")).length, counts.chats);
  assert.equal((await topic("spaces")).length, counts.spaces);
  for (const script of ["sidebar.js", "main.js", "motion.js", "row-menus.js", "phone.js", "lib/rows.js", "runs.js"]) {
    assert.equal(text(`live/${script}`), text(`app/${script}`));
    if (!profile || script !== "main.js") assert.equal(text(`live/${script}`).trim(), ref ? git(root, "show", `${ref}:seed/${script}`) : readFileSync(join(root, "seed", script), "utf8").trim());
  }
  await pause(3400);
  await picture("home");
  const size = await topic("window");
  save("manifest.json", { ...manifest, size });
  assert(!errors().length, errors()[0]);
  begin("idle");
  await pause(1500);
  begin("scroll");
  const scroll = (dy) => call("dev.input", { type: "scroll", x: 122, y: 430, dy });
  await scroll(34 * counts.spaces + 16);
  await pause(400);
  for (let i = 0; i < 24; i++) { await scroll(32); await pause(35); }
  await pause(500);
  await picture("chats");
  for (const [i, chat] of chats.slice(0, 2).entries()) {
    begin(`chat${i}`);
    await move("chat", chat.id);
    await picture(`chat${i}`);
    assert.equal((await topic(`chat/${chat.id}`)).turns.length, counts.turns);
  }
  for (let i = 0; i < 4; i++) {
    const id = idOf(1 + i % 2);
    begin(`space${i}`);
    await move("space", id);
    await picture(`space${i}`);
    assert.equal((await call("data.get", { key: `${id}/records` })).length, counts.records);
  }
  begin("rename");
  await call("chat.rename", { chat: chats[0].id, title: "Tomorrow's timetable" });
  await pause(1800);
  await picture("rename");
  assert.equal((await topic("chats")).find(chat => chat.id === chats[0].id)?.title, "Tomorrow's timetable");
  if (checkSidebar && !pilot) {
    // Outside the timed phases. The thumbnail can be resized; send window points, not JPEG pixels.
    // The last row is above the 32pt Settings row and two 8pt gutters. Hover before opening the menu.
    assert(size?.height >= 540 && size.width >= 900, "use a full desktop window");
    const click = (x, y) => call("dev.input", { type: "click", x, y });
    await scroll(50000);
    await pause(500);
    await picture("older");
    await click(120, size.height - 64);
    await pause(500);
    await picture("page");
    await scroll(600);
    await pause(500);
    await picture("older-chats");
    await call("dev.input", { type: "move", x: 233, y: size.height - 426 });
    await pause(300);
    await click(233, size.height - 426);
    await pause(500);
    await picture("menu");
    assert.equal((await topic("here")).space, idOf(2), "clicked a conversation instead of Show older or its menu");
  }
  assert(!errors().length, errors()[0]);
} finally {
  stop();
  const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
  await exit;
  clearTimeout(timeout);
  const rows = report();
  if (rows.some(row => row.phase !== "idle" && row.n === 0)) {
    console.error("missing draw samples; check build and occlusion");
    process.exitCode = 2;
  }
  else if (rows.some(row => row.over)) process.exitCode = 1;
}
