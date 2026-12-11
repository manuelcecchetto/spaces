// Serves the exported shares as a static host would: node serve.mjs [dir=out] [port=8477]
// A file with a `.br` beside it (share.py writes them) is sent brotli-compressed to a browser that takes it, as
// Cloudflare Pages or any CDN does; everything else as it is. Local only (127.0.0.1).
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const root = process.argv[2] ?? "out";
const port = Number(process.argv[3] ?? 8477);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ttf": "font/ttf" };
createServer((req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(root, path);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return res.writeHead(404).end();
  const headers = { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" };
  if (/\bbr\b/.test(req.headers["accept-encoding"] ?? "") && existsSync(`${file}.br`)) {
    headers["content-encoding"] = "br";
    file = `${file}.br`;
  }
  res.writeHead(200, headers).end(readFileSync(file));
}).listen(port, "127.0.0.1", () => console.log(`serving ${root} on http://127.0.0.1:${port}/`));
