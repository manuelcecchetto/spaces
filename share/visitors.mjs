// Several visitors on one link at once, each a headless Chrome of its own (its own profile, so its own name and
// avatar), driven by a script of steps. It proves a share works between people, not only that it draws:
//   node visitors.mjs <steps.json> <out-dir>
// steps.json: { url, width?, height?, visitors: ["a", "b"], steps: [{ who, do: "wait" | "click" | "move" | "drag" (x2, y2, n?) | "type" |
//   "key" | "shot" | "eval", x?, y?, text?, key?, ms?, name?, js? }] }
// Prints, for each visitor, the page's times, its console errors, and what each "eval" step answered.
// Ports 9480+ (9333 and 9477 belong to other work: never drive those).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [stepsFile, outDir] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(stepsFile, "utf8"));
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const w = plan.width ?? 1000;
const h = plan.height ?? 760;
const deadline = setTimeout(() => (console.log("timed out"), process.exit(2)), plan.deadline ?? 180_000);
const browsers = [];
const overrides = new Map(); // socket → what answers its paused requests (OVERRIDE)

async function open(name, port) {
  const profile = mkdtempSync(join(process.env.PROFILE_DIR ?? tmpdir(), "share-visitor-"));
  const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--enable-unsafe-webgpu", "--force-device-scale-factor=1", `--window-size=${w},${h}`, `--remote-debugging-port=${port}`, "about:blank"], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(250);
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    } catch {}
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) waiting.get(d.id)?.(d.result ?? d.error);
    else if (d.method === "Runtime.consoleAPICalled" && (d.params.type === "error" || d.params.type === "warning")) logs.push(d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
    else if (d.method === "Fetch.requestPaused") void overrides.get(ws)?.(d.params);
    else if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300));
  };
  const send = (method, params = {}) => new Promise((r) => (waiting.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
  await send("Runtime.enable");
  await send("Page.enable");
  if (process.env.SCHEME) await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: process.env.SCHEME }] });
  // Each visitor its own made-up self, so the pictures say who is who.
  if (plan.me?.[name]) await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("spaces-share-me", ${JSON.stringify(JSON.stringify(plan.me[name]))})` });
  // OVERRIDE=<dir>: the page's own files (client.js, index.html…) from that folder instead of the relay's, to try a
  // change of the page on a live room before it is deployed.
  if (process.env.OVERRIDE) {
    await send("Fetch.enable", { patterns: [{ urlPattern: "*share.usespaces.app/*.js*" }, { urlPattern: "*share.usespaces.app/s/*" }] });
    overrides.set(ws, async (params) => {
      const path = new URL(params.request.url).pathname;
      const file = path.startsWith("/s/") ? "index.html" : path.split("/").pop(); // /v/<version>/client.js too
      try {
        const body = Buffer.from(readFileSync(join(process.env.OVERRIDE, file))).toString("base64");
        const type = file.endsWith(".html") ? "text/html" : "text/javascript";
        await send("Fetch.fulfillRequest", { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: type }], body });
      } catch {
        await send("Fetch.continueRequest", { requestId: params.requestId });
      }
    });
  }
  await send("Page.navigate", { url: plan.url });
  let times = {};
  for (let i = 0; i < 240 && times.drawn === undefined; i++) {
    await sleep(250);
    times = (await evaluate("JSON.stringify(window.spacesTimes ?? {})").then(JSON.parse).catch(() => ({}))) ?? {};
  }
  const b = { name, chrome, profile, send, evaluate, logs, times, answers: [] };
  browsers.push(b);
  return b;
}

const mouse = async (b, type, x, y) => b.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
try {
  const byName = {};
  let port = 9480;
  for (const name of plan.visitors) byName[name] = await open(name, port++);
  await sleep(2500);
  for (const step of plan.steps) {
    const b = byName[step.who];
    if (step.do === "wait") await sleep(step.ms ?? 1000);
    else if (step.do === "move") await mouse(b, "mouseMoved", step.x, step.y);
    else if (step.do === "drag") {
      // From (x, y) to (x2, y2) with the button held, in steps, as a hand draws.
      const n = step.n ?? 12;
      await mouse(b, "mouseMoved", step.x, step.y);
      await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x: step.x, y: step.y, button: "left", buttons: 1, clickCount: 1 });
      for (let i = 1; i <= n; i++) {
        const x = step.x + ((step.x2 - step.x) * i) / n, y = step.y + ((step.y2 - step.y) * i) / n;
        await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
        await sleep(16);
      }
      await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: step.x2, y: step.y2, button: "left", buttons: 0, clickCount: 1 });
    }
    else if (step.do === "scroll") {
      // A wheel turned in steps, as a trackpad does: one big jump is taken as one notch by some views.
      for (let i = 0; i < 10; i++) await b.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: step.x, y: step.y, deltaX: 0, deltaY: (step.dy ?? 400) / 10 }), await sleep(40);
      await sleep(step.ms ?? 500);
    }
    else if (step.do === "click") {
      await mouse(b, "mouseMoved", step.x, step.y);
      await mouse(b, "mousePressed", step.x, step.y);
      await mouse(b, "mouseReleased", step.x, step.y);
      await sleep(step.ms ?? 400);
    } else if (step.do === "type") {
      await b.send("Input.insertText", { text: step.text });
      await sleep(step.ms ?? 300);
    } else if (step.do === "key") {
      await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: step.key, code: step.code ?? step.key, windowsVirtualKeyCode: step.vk ?? 13, text: step.key === "Enter" ? "\r" : undefined });
      await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: step.key, code: step.code ?? step.key, windowsVirtualKeyCode: step.vk ?? 13 });
      await sleep(step.ms ?? 400);
    } else if (step.do === "shot") {
      const shot = await b.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(outDir, `${step.name}.png`), Buffer.from(shot.data, "base64"));
    } else if (step.do === "eval") b.answers.push({ name: step.name, value: await b.evaluate(step.js).catch((e) => `threw: ${e}`) });
  }
  console.log(JSON.stringify(browsers.map((b) => ({ who: b.name, times: b.times, answers: b.answers, logs: b.logs.filter((l) => !/SystemUIFont|GPU stall|powerPreference/.test(l)).slice(0, 12) })), null, 1));
} finally {
  clearTimeout(deadline);
  for (const b of browsers) b.chrome.kill();
  await sleep(400);
  for (const b of browsers) rmSync(b.profile, { recursive: true, force: true });
  process.exit(0);
}
