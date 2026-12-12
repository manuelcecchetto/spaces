// How long a share link takes to show its space on a phone: headless Chrome, a phone's viewport (390×844, ×1 by default, touch,
// an iPhone's user agent) and DevTools' "Fast 4G" (9 Mbit/s × 0.9 down, 1.5 × 0.9 up, 165 ms per request), from
// navigation (the tap) to the space's first full frame (`spacesTimes.drawn`, marked by the renderer).
//   node bench.mjs <link> [runs=5] [out.json]
// Each run is a fresh profile (a first visit: nothing cached) followed by a second visit in the same profile (the
// browser's cache as it is after the first). Prints each run and the medians; bytes are what crossed the network.
// CPU=<n> also slows the CPU n times (a phone is slower than this Mac). Port 9490 (9333 and 9477 belong to others).
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";

const [link, runsText = "5", out] = process.argv.slice(2);
const runs = Number(runsText);
const port = Number(process.env.PORT ?? 9490);
const here = dirname(new URL(import.meta.url).pathname);
const profiles = join(here, "profiles");
mkdirSync(profiles, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAST_4G = { offline: false, latency: 165, downloadThroughput: (9e6 / 8) * 0.9, uploadThroughput: (1.5e6 / 8) * 0.9 };
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

async function visit(profile, label) {
  const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--user-data-dir=${profile}`, "--no-first-run", "--disable-background-networking", "--disable-component-update", "--enable-unsafe-webgpu", "--window-size=390,844", ...(process.env.SPKI ? [`--ignore-certificate-errors-spki-list=${process.env.SPKI}`] : []), `--remote-debugging-port=${port}`, "about:blank"], { stdio: "ignore" });
  const deadline = setTimeout(() => (console.log("timed out"), chrome.kill("SIGKILL"), process.exit(2)), 60_000);
  try {
    let target;
    for (let i = 0; i < 80 && !target; i++) {
      await sleep(250);
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
    }
    if (!target || chrome.exitCode !== null) throw new Error("Chrome failed to start");
    // Never drive another test's (or a person's) browser if the debugging port was busy.
    const listener = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }).trim();
    if (listener !== String(chrome.pid) || !execFileSync("ps", ["-o", "command=", "-p", listener], { encoding: "utf8" }).includes(`--user-data-dir=${profile}`)) throw new Error("Not the Chrome we started");
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const waiting = new Map();
    const requests = new Map();
    const logs = [];
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id) return waiting.get(d.id)?.(d.result ?? d.error);
      if (d.method === "Network.requestWillBeSent") requests.set(d.params.requestId, { url: d.params.request.url, start: d.params.timestamp });
      if (d.method === "Network.responseReceived") Object.assign(requests.get(d.params.requestId) ?? {}, { status: d.params.response.status, cached: d.params.response.fromDiskCache || d.params.response.fromMemoryCache || d.params.response.fromServiceWorker });
      if (d.method === "Network.loadingFinished") Object.assign(requests.get(d.params.requestId) ?? {}, { bytes: d.params.encodedDataLength, end: d.params.timestamp });
      if (d.method === "Network.webSocketFrameReceived") (requests.get("ws") ?? requests.set("ws", { url: "socket", bytes: 0 }).get("ws")).bytes += d.params.response.payloadData.length;
      if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300));
      if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") logs.push(d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
    };
    const send = (method, params = {}) => new Promise((r) => (waiting.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
    const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Network.enable");
    await send("Network.emulateNetworkConditions", FAST_4G);
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: Number(process.env.DSF ?? 1), mobile: true });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await send("Emulation.setUserAgentOverride", { userAgent: UA });
    if (process.env.CPU) await send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.CPU) });
    const browser = (await send("Browser.getVersion")).product;
    await send("Page.navigate", { url: link });
    let times = {};
    let preview;
    for (let i = 0; i < 400 && times.drawn === undefined; i++) {
      await sleep(100);
      times = (await evaluate("JSON.stringify(window.spacesTimes ?? {})").then(JSON.parse).catch(() => ({}))) ?? {};
      if (times.preview !== undefined && !preview && times.drawn === undefined) {
        // Count actual space content, not a title, an empty container or a loading animation.
        preview = await evaluate(`(() => {
          const el = document.getElementById("preview");
          if (!el || !el.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;
          const text = el.innerText;
          return ["To buy", "Oat milk", "Parmesan", "In the basket", "Coffee beans"].every(s => text.includes(s));
        })()`);
        if (process.env.SHOT) {
          const shot = await send("Page.captureScreenshot", { format: "png" });
          writeFileSync(`${process.env.SHOT}-${label}-preview.png`, Buffer.from(shot.data, "base64"));
        }
      }
    }
    // Let what follows the first frame (the socket's welcome, late files) arrive, so the bytes are the whole visit.
    await sleep(1500);
    if (process.env.SHOT) {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${process.env.SHOT}-${label}.png`, Buffer.from(shot.data, "base64"));
    }
    const list = [...requests.values()].filter((r) => !r.url.startsWith("data:"));
    const bytes = list.reduce((n, r) => n + (r.bytes ?? 0), 0);
    const top = list.filter((r) => r.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 4).map((r) => `${r.url.replace(/^https?:\/\/[^/]+/, "").replace(/\/[sr]\/[^/]+/, "/<room>").replace(/#.*/, "")} ${Math.round(r.bytes / 1024)}KB`);
    // WATERFALL=1: each request's start and end, ms after the first one (the page), and whether it came from cache.
    // The socket's payload counts towards total bytes, but it has no HTTP request timestamp.
    const http = list.filter((r) => Number.isFinite(r.start));
    const t0 = Math.min(...http.map((r) => r.start));
    const waterfall = http.map((r) => `${Math.round((r.start - t0) * 1000)}-${r.end ? Math.round((r.end - t0) * 1000) : "?"} ${r.status ?? ""}${r.cached ? " cache" : ""} ${Math.round((r.bytes ?? 0) / 1024)}KB ${r.url.replace(/^https?:\/\/[^/]+/, "").replace(/\/[sr]\/[^/]+/, "/<room>").replace(/#.*/, "")}`);
    if (process.env.WATERFALL) console.log(label + "\n  " + waterfall.join("\n  "));
    const visible = preview ? times.preview : times.drawn;
    const viewport = await evaluate("[innerWidth, innerHeight, devicePixelRatio]");
    if (times.drawn === undefined || logs.length || (times.preview && times.preview < times.drawn - 150 && !preview) || await evaluate('!!document.getElementById("preview")')) throw new Error(JSON.stringify({ label, times, preview, logs }));
    ws.close();
    return { browser, viewport, visible, drawn: times.drawn ?? null, times, requests: list.length, fromCache: list.filter((r) => r.cached).length, bytes, top, logs: logs.slice(0, 5) };
  } finally {
    clearTimeout(deadline);
    chrome.kill();
    await sleep(500);
  }
}

const median = (xs) => { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] + (s.length % 2 ? 0 : (s[s.length / 2] - s[Math.floor((s.length - 1) / 2)]) / 2) : null; };
const summary = (rows) => Object.fromEntries(["visible", "drawn"].map(key => {
  const values = rows.map(r => r[key]);
  return [key, { median: median(values), worst: Math.max(...values) }];
}));
const result = { link: link.replace(/\/s\/.*/, "/s/<room>#<secret>"), network: "Fast 4G", cpu: Number(process.env.CPU ?? 1), first: [], again: [] };
for (let i = 0; i < runs; i++) {
  const profile = mkdtempSync(join(profiles, "p-"));
  const first = await visit(profile, `first${i}`);
  const again = await visit(profile, `again${i}`);
  rmSync(profile, { recursive: true, force: true });
  result.first.push(first);
  result.again.push(again);
  console.log(JSON.stringify({ run: i + 1, first: { drawn: first.drawn, times: first.times, kb: Math.round(first.bytes / 1024), requests: first.requests, logs: first.logs }, again: { drawn: again.drawn, times: again.times, kb: Math.round(again.bytes / 1024), requests: again.requests, cached: again.fromCache, logs: again.logs } }));
}
result.median = {
  firstVisitMs: median(result.first.map((r) => r.drawn)),
  firstVisitKB: Math.round(median(result.first.map((r) => r.bytes)) / 1024),
  repeatVisitMs: median(result.again.map((r) => r.drawn)),
  repeatVisitKB: Math.round(median(result.again.map((r) => r.bytes)) / 1024),
};
result.biggest = { first: result.first[0].top, again: result.again[0].top };
result.ms = { first: summary(result.first), again: summary(result.again) };
console.log(JSON.stringify({ ms: result.ms, median: result.median, biggest: result.biggest }));
if (out) writeFileSync(out, JSON.stringify(result, null, 2));
process.exit(0);
