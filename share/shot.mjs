// Pictures a share in a headless Chrome of its own and says how long it took to draw:
//   node shot.mjs <url> <out.png> <width> <height> [scale] [x,y ...]   (clicks in page points, after it is drawn)
// Prints { times, wasm, logs }: `times` are spacesTimes (ms from the page's start: renderer, share, files, drawn).
// A real-time Chrome with a profile of its own on port 9477 (9333 is another QA Chrome: never drive that one).
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, out, w, h, scale = "1", ...clicks] = process.argv.slice(2);
const port = 9477;
const profile = mkdtempSync(join(process.env.PROFILE_DIR ?? tmpdir(), "share-chrome-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--enable-unsafe-webgpu", `--force-device-scale-factor=${scale}`, `--window-size=${w},${h}`, `--remote-debugging-port=${port}`, "--disable-cache", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = setTimeout(() => { console.log("timed out"); chrome.kill(); process.exit(2); }, 90_000);
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) { await sleep(250); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {} }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const waiting = new Map(); const logs = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) waiting.get(d.id)?.(d.result ?? d.error); else if (d.method === "Runtime.consoleAPICalled" && d.params.type !== "info" && d.params.type !== "debug") logs.push(d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 400)); else if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + d.params.exceptionDetails.exception?.description?.slice(0, 400)); };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
  await send("Runtime.enable"); await send("Page.enable"); await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
  // SCHEME=light|dark draws it as a browser in that appearance would.
  if (process.env.SCHEME) await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: process.env.SCHEME }] });
  // THROTTLE=<Mbit/s> sends it over a link that fast, with 40 ms of latency, as a visitor's would be.
  if (process.env.THROTTLE) await send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: (Number(process.env.THROTTLE) * 1e6) / 8, uploadThroughput: 1e6 });
  await send("Page.navigate", { url });
  let times = {};
  for (let i = 0; i < 240 && times.drawn === undefined; i++) { await sleep(250); times = (await evaluate("JSON.stringify(window.spacesTimes ?? {})").then(JSON.parse).catch(() => ({}))) ?? {}; }
  // Pictures that arrived after the first frame (crests, cut-outs) are decoded on the next ones.
  await sleep(2500);
  for (const c of clicks) {
    const [x, y] = c.split(",").map(Number);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    await sleep(2000);
  }
  // Out of the way, so no hover is pictured.
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Number(w) - 2, y: Number(h) - 2 });
  await sleep(600);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(out, Buffer.from(shot.data, "base64"));
  const wasm = await evaluate("JSON.stringify(performance.getEntriesByType('resource').map(r=>[r.name.split('/').pop(), Math.round(r.duration), r.encodedBodySize]).filter(r=>!r[0].match(/^[0-9]+\\./)))");
  console.log(JSON.stringify({ times, resources: JSON.parse(wasm ?? "[]"), logs: logs.filter((l) => !/SystemUIFont/.test(l)).slice(0, 20) }));
} finally { clearTimeout(deadline); chrome.kill(); await sleep(300); rmSync(profile, { recursive: true, force: true }); process.exit(0); }
