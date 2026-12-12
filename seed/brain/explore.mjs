// Explore: publish files, never a live link. No data keys: the publisher's private key stays in this home;
// each installed copy pins its origin in origin.json. See share/relay/README.md for the open protocol.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, posix } from "node:path";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { digest, moduleName, pageSize, readText, route, signingBytes, slug, sourceLimit, verifyCard, verifySource } from "./explore/wire.mjs";

const run = promisify(execFile);
const base64 = (bytes) => Buffer.from(bytes).toString("base64");
const host = { hostOnly: true };
const literalName = /^export const name\s*=\s*(["'])([^"'\\\r\n]+)\1;?\s*$/m;
const point = (card) => ({ author: card.author, space: card.space, version: card.version });
const matches = (a, b) => a.author === b.author && a.space === b.space && a.version === b.version;

// A source release is deliberately narrow. No web pages, assets, prompts, arbitrary JSON, uploads, credentials,
// commands or updaters. Strip whole paths (including spaces), not just the name of the user's home directory.
const paths = /(?:\bfile:\/\/|\b[A-Z]:[\\/]|\/(?:Users|home|root|Volumes|private|var|mnt|tmp)\/|~[\\/])[^'"`\r\n]*/gi;
const privateText = /[\u202a-\u202e\u2066-\u2069]|\\\/(?:Users|home|root|Volumes)\\\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:[spr]k-|gh[pousr]_|github_pat_|xox[abpr]-|Bearer\s+|AKIA)[\w.-]{12,}|-----BEGIN [\w ]*PRIVATE KEY|\b(?:token|secret|password|api[_-]?key)\s*[:=]\s*["'`][^"'`]+|uploads\/|data:[^,\s]+;base64,|\bspaces:\/\/|\/s\/[\w-]{16,}#/i;
const modules = new Set(["gpui-kit", "gpui-base", "gpui-component", "crypto"]);
const common = /^(ui|parts|theme|motion|lib\/(format|brain|bus))\.js$/;

// A portability check for ordinary spaces, NOT a sandbox. Review and trust are required before running any JS.
function imports(file, text, space) {
  text = text.replace(/\/\*\*[\s\S]*?\*\//g, ""); // JSDoc types often say import("gpui-kit").Context.
  const local = [];
  // Fail closed on ordinary cross-space data/local keys. Rewriting an app's shared keys would change its
  // meaning; leaving them untouched risks mixing two people's lists. Dynamic code still requires review.
  for (const [, owner] of text.matchAll(/["'`]([a-z0-9][a-z0-9-]*)\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*["'`]/gi)) {
    if (owner !== space) throw new Error(`${file} refers to another space’s data. Use only ${space}/… keys in this copy.`);
  }
  if (/\bimport\s*\(|\b(?:native|process|localStorage|sessionStorage|fetch|WebSocket)\b\s*[.(]|\bassets\//.test(text))
    throw new Error(`${file} needs features outside a standalone view. Ask for a portable copy first.`);
  for (const [, spec] of text.matchAll(/(?:\bfrom\s*|\bimport\s+)["']([^"'`]+)["']/g)) {
    if (modules.has(spec)) continue;
    const path = posix.join(posix.dirname(file), spec);
    if (spec.startsWith(".") && moduleName(path)) local.push(path);
    else if (!path.startsWith("../../") || !common.test(path.slice(6))) throw new Error(`${file} imports something outside this space. Ask to make it standalone.`);
  }
  return local;
}

async function folder(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error("Explore won’t follow a linked folder.");
  return path;
}
async function script(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > sourceLimit) throw new Error("Only small, regular script files can go to Explore.");
  return readFile(path, "utf8");
}

export async function collect(live, space) {
  if (!slug(space)) throw new Error("Choose a space with a short, plain folder name.");
  const root = await folder(join(await folder(join(live, "spaces")), space));
  const names = await readdir(root);
  const todo = new Set(["main.js"]);
  if (names.includes("settings.js")) todo.add("settings.js");
  if (names.includes("pages")) {
    const pages = await folder(join(root, "pages"));
    for (const name of await readdir(pages)) if (name.endsWith(".js")) todo.add(`pages/${name}`);
  }
  const files = [];
  let removed = 0;
  for (const name of todo) {
    if (!moduleName(name) || todo.size > 32) throw new Error("Choose a standalone space with at most 32 view scripts.");
    const raw = await script(join(root, name));
    const text = raw.replace(paths, () => { removed++; return "[local path]"; });
    if (privateText.test(text) || /\x00|\\(?:x2f|u002f)|%2f(?:users|home)%2f/i.test(text)) throw new Error(`${name} may contain personal details or a secret. Remove them before publishing.`);
    for (const dep of imports(name, text, space)) todo.add(dep);
    files.push([name, text]);
  }
  const name = literalName.exec(files[0][1])?.[2];
  if (!name || name.includes("[local path]")) throw new Error("Give this space a simple public name before publishing.");
  files.sort(([a], [b]) => a < b ? -1 : 1);
  const source = JSON.stringify(files);
  const version = await digest(source);
  await verifySource(version, source);
  return { space, name, files, source, version, removed };
}

// Do not use app.look: it sees the person's real data. Picture only the redacted scripts with a disposable
// manifest, disconnected brain and empty storage. The files we borrow from the app here never go to the relay.
async function picture(brain, bundle) {
  const root = await mkdtemp(join(brain.home, "empty-"));
  try {
    const space = `spaces/${bundle.space}`;
    await mkdir(join(root, space, "pages"), { recursive: true });
    await mkdir(join(root, "lib"));
    for (const dir of ["", "lib"]) {
      const from = await folder(join(brain.app, dir));
      for (const entry of await readdir(from, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".js")) await writeFile(join(root, dir, entry.name), await readFile(join(from, entry.name)));
      }
    }
    for (const [file, text] of bundle.files) await writeFile(join(root, space, file), text);
    await writeFile(join(root, "gpui-shell.json"), JSON.stringify({ id: "preview", name: "Preview", entry: "preview.js", version: "1.0.0", capabilities: { storage: true } }));
    await writeFile(join(root, "preview.js"), `import { View, div } from "gpui-kit";
import { hold } from "./motion.js";
import { wear, paper, tone } from "./theme.js";
import * as space from "./${space}/main.js";
export default class Preview extends View {
  init(_, cx) { hold(true); wear([space.theme], false); this.view = cx.new(space.default, {}); }
  render(cx) { return div().size_full().bg(paper(cx)).child(div().size_full().bg(tone(cx).pane).child(this.view)); }
}`);
    try {
      await run(process.env.SPACES_HOST_EXE, ["check-views", root, "--picture"], { timeout: 15_000, cwd: root });
    } catch (e) {
      throw new Error(`Couldn’t render the empty space. ${String(e.stderr || "Check that it works without data.").replaceAll(root, "preview").slice(0, 320)}`);
    }
    return base64(await readFile(join(root, ".check.png")));
  } finally { await rm(root, { recursive: true, force: true }); }
}

// Only the renderer's bounded, single-frame RGBA PNGs. Never pass a publisher's URL or asset path to a view.
async function cache(home, picture) {
  const bytes = Buffer.from(picture, "base64");
  let at = 8;
  const chunks = [];
  while (at + 12 <= bytes.length) {
    chunks.push(bytes.toString("latin1", at + 4, at + 8));
    at += 12 + bytes.readUInt32BE(at);
  }
  if (at !== bytes.length || !/^IHDR(?:IDAT)+IEND$/.test(chunks.join("")) || bytes.readUInt32BE(8) !== 13 || bytes.readUInt32BE(24) !== 0x08060000 || bytes[28] !== 0)
    throw new Error("Expected a single preview picture.");
  const dir = join(home, "uploads", ".tile");
  const file = `explore-${await digest(picture)}.png`;
  await mkdir(dir, { recursive: true });
  try { await writeFile(join(dir, file), bytes, { flag: "wx" }); } catch (e) { if (e.code !== "EEXIST") throw e; }
  return `uploads/tile/${file}`;
}

async function identity(home) {
  const path = join(home, "explore-key.pem");
  try { return createPrivateKey(await readFile(path)); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const { privateKey } = generateKeyPairSync("ed25519");
  await writeFile(path, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
  return privateKey;
}

export function copyFiles(card, files, id) {
  const result = {};
  const prefix = new RegExp(`(^|[^a-zA-Z0-9_./-])${card.space}/`, "g");
  const self = new RegExp(`(\\b(?:const\\s+SPACE\\s*=|space\\s*:)\\s*)(["'])${card.space}\\2`, "g");
  for (const [file, text] of files) {
    imports(file, text, card.space);
    if (privateText.test(text) || text.search(paths) !== -1) throw new Error(`This release contains private references in ${file}.`);
    if (file === "main.js" && literalName.exec(text)?.[2] !== card.name) throw new Error("This space’s name doesn’t match the listing.");
    result[file] = text.replace(prefix, `$1${id}/`).replace(self, `$1$2${id}$2`);
    if (file === "main.js") result[file] = result[file].replace(literalName, () => `export const name = ${JSON.stringify(card.name + " copy")};\n`);
  }
  result["origin.json"] = JSON.stringify(point(card), null, 2) + "\n";
  return result;
}

async function installed(live) {
  const result = [];
  const parent = join(live, "spaces");
  for (const one of await readdir(parent, { withFileTypes: true })) {
    if (!one.isDirectory()) continue;
    try {
      const pin = JSON.parse(await script(join(parent, one.name, "origin.json")));
      result.push({ ...point(pin), id: one.name });
    } catch { /* not a copy */ }
  }
  return result;
}

export default function explore(brain) {
  const relay = () => {
    const selected = brain.secret("explore_relay");
    if (!selected) throw new Error("Choose an Explore relay first. Add its address as explore_relay in Settings › Spaces › Keys.");
    const url = new URL(selected);
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("Choose a relay by its origin only, without credentials or a path.");
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))) throw new Error("Explore needs an HTTPS relay.");
    return url.origin;
  };
  async function request(origin, path, limit, body) {
    const token = body && brain.secret("explore_token");
    const response = await fetch(origin + route + path, { method: body ? "POST" : "GET", body, redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { ...(body && { "content-type": "application/json" }), ...(token && { authorization: `Bearer ${token}` }) } });
    if (!response.ok) throw new Error(`This relay couldn’t ${body ? "publish" : "open"} Explore (${response.status}). Check the relay in Settings › Spaces.`);
    return readText(response, limit);
  }
  // One short-lived review per action. Sending or installing consumes exactly those bytes; a changed relay
  // or a new review needs another confirmation. No background work, including when Spaces starts.
  let outgoing, incoming;
  const review = () => ({ ticket: randomUUID(), until: Date.now() + 15 * 60_000, origin: relay() });
  const requireReview = (draft, ticket, confirmed) => {
    if (confirmed !== true || !draft || draft.ticket !== ticket || draft.until < Date.now() || draft.origin !== relay()) throw new Error("Review this version again before continuing.");
  };
  brain.method("preview", async ({ space }) => {
    outgoing = null;
    const target = review();
    const bundle = await collect(brain.app, space);
    const key = await identity(brain.home);
    const author = Buffer.from(createPublicKey(key).export({ format: "jwk" }).x, "base64url").toString("base64");
    const card = { space, author, name: bundle.name, version: bundle.version, picture: await picture(brain, bundle) };
    card.signature = base64(sign(null, signingBytes(card), key));
    await verifyCard(card);
    const src = await cache(brain.home, card.picture);
    outgoing = { ...target, card, source: bundle.source };
    return { ...point(card), name: card.name, origin: outgoing.origin, ticket: outgoing.ticket, files: bundle.files, removed: bundle.removed, src };
  }, "Local review of a space’s public scripts and empty picture. No network: { space }.", host);

  brain.method("publish", async ({ ticket, confirmed }) => {
    requireReview(outgoing, ticket, confirmed);
    const { card, source, origin } = outgoing;
    outgoing = null;
    const receipt = JSON.parse(await request(origin, "", 512, JSON.stringify({ card, source })));
    if (receipt.version !== card.version) throw new Error("The relay did not confirm this version. Check Explore before retrying.");
    return point(card);
  }, "Publish the exact preview after confirmation: { ticket, confirmed }.", host);

  brain.method("list", async ({ before }) => {
    const origin = relay();
    const query = Number.isSafeInteger(before) && before > 0 ? `?before=${before}` : "";
    const response = JSON.parse(await request(origin, query, 2 * 1024 * 1024));
    if (!Array.isArray(response.cards) || response.cards.length > pageSize) throw new Error("This relay did not send an Explore page.");
    const pins = await installed(brain.app);
    const cards = [];
    for (const raw of response.cards) {
      try {
        const card = await verifyCard(raw);
        const src = await cache(brain.home, card.picture);
        cards.push({ ...card, src, copy: pins.find((pin) => matches(pin, card))?.id ?? null });
      } catch { /* a bad signature is not a space */ }
    }
    return { origin, cards, skipped: response.cards.length - cards.length, before: Number.isSafeInteger(response.before) ? response.before : null };
  }, "A page of signed public listings: { before? }. No downloaded code runs.", host);

  brain.method("inspect", async ({ listing, origin }) => {
    incoming = null;
    if (origin !== relay()) throw new Error("Reload Explore to see this relay’s spaces.");
    const target = review();
    const card = await verifyCard(listing);
    const source = await request(origin, `/${card.version}`, sourceLimit);
    const files = await verifySource(card.version, source);
    const id = `${card.space.slice(0, 40)}-${randomBytes(8).toString("hex")}`;
    const copy = copyFiles(card, files, id);
    incoming = { ...target, id, copy };
    return { ticket: incoming.ticket, files: Object.entries(copy), id };
  }, "Check the pinned bundle and prepare fresh files for review: { listing, origin }.", host);

  brain.method("install", async ({ ticket, trusted }) => {
    requireReview(incoming, ticket, trusted);
    const { id, copy } = incoming;
    incoming = null;
    return brain.call("space.install", { space: id, files: copy });
  }, "Install only after reviewing and trusting the code: { ticket, trusted }.", host);
}
