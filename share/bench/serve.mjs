// The share relay run locally for the benchmark (wrangler's dev engine, as the relay's tests run it), with one room
// made and filled by its owner: the open-source Groceries example (examples/groceries) with invented items, sealed
// as Spaces seals a share. Nothing deployed is touched.
//   node serve.mjs [port]   prints { base, link } and keeps serving until killed
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, normalize } from "node:path";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { gzipSync } from "node:zlib";
import { unstable_startWorker } from "../relay/node_modules/wrangler/wrangler-dist/cli.js";
import { keysOf, newRoom, newSecret, sealBytes } from "../relay/web/crypto.js";

const here = dirname(new URL(import.meta.url).pathname);
const relay = join(here, "..", "relay");
const repo = join(here, "..", "..");
const port = Number(process.argv[2] ?? 8790);

const dir = mkdtempSync(join(process.env.STATE_DIR ?? tmpdir(), "share-bench-"));
const config = join(dir, "wrangler.json");
const wrangler = JSON.parse(readFileSync(join(relay, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
writeFileSync(config, JSON.stringify({
  name: "spaces-share-bench",
  main: join(relay, "src/index.js"),
  compatibility_date: wrangler.compatibility_date,
  assets: { ...wrangler.assets, directory: join(relay, "public") },
  durable_objects: wrangler.durable_objects,
  migrations: wrangler.migrations,
  vars: { OPEN: "1" },
}));
const worker = await unstable_startWorker({ config, dev: { server: { port }, inspector: false, persist: join(dir, "state"), logLevel: "none" } });
const base = String(await worker.url).replace(/\/$/, "");

// The share, made as seed/brain/shares.mjs makes one: the entry's imports, the space, what they import.
const seed = join(repo, "seed");
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"'`]+)["']/g;
const files = {};
const todo = [];
const want = (rel, root = seed) => {
  rel = normalize(rel);
  if (rel in files || rel.startsWith("..")) return;
  const path = rel.startsWith("spaces/groceries/") ? join(repo, "examples", rel.slice("spaces/".length)) : join(root, rel);
  if (!existsSync(path)) return;
  files[rel] = readFileSync(path, "utf8");
  if (rel.endsWith(".js")) todo.push(rel);
};
for (const one of ["gpui-shell.json", "theme.js", "ui.js", "lib/bus.js", "spaces/groceries/main.js"]) want(one);
while (todo.length) {
  const rel = todo.pop();
  for (const [, spec] of files[rel].matchAll(IMPORT)) if (spec.startsWith(".")) want(join(dirname(rel), spec.split("?")[0]));
}
const at = Date.parse("2026-12-01T09:00:00Z");
const items = ["Oat milk", "Sourdough bread", "Eggs", "Tomatoes", "Basil", "Parmesan", "Lemons", "Coffee beans"].map((name, i) => ({ id: `item${i}`, name, done: i >= 6, at: at + i * 60_000 }));
const topics = {
  "data/groceries/items": items,
  settings: { appearance: null, model: null, models: [] },
  window: null,
  "space-hints": { groceries: { description: "Groceries: what to buy, ticked off in the shop" } },
};
const WORD = /["'`]([a-z][a-z0-9-]*)["'`]/g;
const words = new Set([...(Object.values(files).join("\n") + JSON.stringify(topics)).matchAll(WORD)].map((m) => m[1]));
const snapshot = { space: "groceries", within: [], name: "Groceries", page: null, id: null, title: null, files, topics, binary: {}, icons: [...words].filter((w) => w.length > 1 && w.length < 40), rules: { mode: "watch", keys: { "groceries/items": "read" } }, web: null };

const room = newRoom();
const secret = newSecret();
const key = randomBytes(32).toString("base64url");
const owner = (path, init) => fetch(`${base}/r/${room}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, ...(init.headers ?? {}) } });
const made = await owner("", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "watch" }) });
if (made.status !== 200) throw new Error(`room: ${made.status} ${await made.text()}`);
const keys = await keysOf(secret);
// Packed as the Mac packs it (seed/brain/shares.mjs): gzipped before sealing when the relay's page unpacks it.
const plain = new TextEncoder().encode(JSON.stringify(snapshot));
const packed = (await (await fetch(`${base}/health`)).json()).packed === true;
const body = await sealBytes(keys.box, packed ? gzipSync(plain, { level: 9 }) : plain);
const put = await owner("", { method: "PUT", body });
if (put.status !== 200) throw new Error(`snapshot: ${put.status}`);
mkdirSync(dir, { recursive: true });
// share.usespaces.app speaks HTTP/2 over TLS; wrangler's dev server speaks HTTP/1.1, where Chrome opens six
// connections and queues the rest, which a phone on the real relay does not. So the link the benchmark opens is an
// HTTP/2 proxy in front of it, on port+100, with a certificate made for this run (Chrome is told to trust its key).
const tls = join(dir, "tls");
mkdirSync(tls);
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", join(tls, "key.pem"), "-out", join(tls, "cert.pem")], { stdio: "ignore" });
const spki = execFileSync("sh", ["-c", `openssl x509 -in "${join(tls, "cert.pem")}" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64`]).toString().trim();
const target = new URL(base);
const server = http2.createSecureServer({ key: readFileSync(join(tls, "key.pem")), cert: readFileSync(join(tls, "cert.pem")), allowHTTP1: true }, (req, res) => {
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(":") && name !== "connection" && name !== "upgrade"));
  // Wrangler's dev engine re-encodes a response to the first coding the browser lists (Chrome: gzip), where
  // Cloudflare's edge sends brotli to a browser that takes it: so brotli is asked for first, as the edge would.
  if (/\bbr\b/.test(headers["accept-encoding"] ?? "")) headers["accept-encoding"] = "br, gzip";
  const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...headers, host: target.host } }, (answer) => {
    const out = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !["connection", "keep-alive", "transfer-encoding"].includes(name)));
    res.writeHead(answer.statusCode, out);
    answer.pipe(res);
  });
  up.on("error", () => res.writeHead(502).end());
  req.pipe(up);
});
// The room's socket is an HTTP/1.1 upgrade: passed through as bytes.
server.on("upgrade", (req, socket, head) => {
  const up = net.connect(Number(target.port), target.hostname, () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${k === "host" ? target.host : v}`).join("\r\n") + "\r\n\r\n");
    up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});
await new Promise((resolve) => server.listen(port + 100, "127.0.0.1", resolve));
const h2 = `https://localhost:${port + 100}`;
console.log(JSON.stringify({ base, h2, spki, link: `${h2}/s/${room}#${secret}`, http1: `${base}/s/${room}#${secret}`, snapshot: body.byteLength, packed, scripts: Object.keys(files).length }));
process.on("SIGTERM", async () => (await worker.dispose(), process.exit(0)));
process.on("SIGINT", async () => (await worker.dispose(), process.exit(0)));
