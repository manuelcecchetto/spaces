// Explore v1, shared by a relay and the app. No Node imports: the same checks run in a Worker and on this Mac.
// A version is the address of the source, not a mutable name assigned by a server. See share/relay/README.md.
export const route = "/explore/v1";
export const pageSize = 12;
export const sourceLimit = 256 * 1024;
export const packetLimit = 512 * 1024;
const utf8 = new TextEncoder();
const fits = (s, n) => typeof s === "string" && s.length <= n && utf8.encode(s).length <= n;
export const slug = (s) => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(s);
export const digest = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
export const signingBytes = ({ author, space, name, version, picture }) => utf8.encode(JSON.stringify([route, author, space, name, version, picture]));
export const versionId = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
export const moduleName = (s) => typeof s === "string" && /^(?:pages\/)?[a-z0-9][a-z0-9-]{0,62}\.js$/.test(s) && s !== "update.js";
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// A server can drop or reorder results, never change the picture, title or source under a key.
export async function verifyCard(card) {
  const { author, space, name, version, picture, signature } = card;
  if (!slug(space) || !versionId(version) || !fits(name, 100) || !name.trim() || /[\p{Cc}\p{Cf}]/u.test(name) ||
      !fits(picture, 128 * 1024) || !/^iVBORw0KGgoAAAANSUhEUgAAAjAAAAEY[A-Za-z0-9+/]+=*$/.test(picture) ||
      !fits(author, 44) || !fits(signature, 88)) throw new Error("This Explore listing is incomplete.");
  const raw = bytes(author);
  if (raw.length !== 32 || btoa(atob(author)) !== author) throw new Error("Unknown signing key.");
  const key = await crypto.subtle.importKey("raw", raw, "Ed25519", false, ["verify"]);
  if (!await crypto.subtle.verify("Ed25519", key, bytes(signature), signingBytes(card))) throw new Error("The signature does not match this listing.");
  return { author, space, name, version, picture, signature };
}

export async function verifySource(version, source) {
  if (!fits(source, sourceLimit) || await digest(source) !== version) throw new Error("The files don’t match the version you picked.");
  const files = JSON.parse(source);
  if (!Array.isArray(files) || !files.length || files.length > 32 || !files.some((f) => f[0] === "main.js")) throw new Error("Expected main.js and at most 31 other scripts.");
  for (const [i, pair] of files.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2 || !moduleName(pair[0]) || (i && pair[0] <= files[i - 1][0]) || typeof pair[1] !== "string")
      throw new Error("Only sorted, distinct view scripts can be copied.");
  }
  if (JSON.stringify(files) !== source) throw new Error("Non-canonical source bundle.");
  return files;
}

/** Bound the stream even if a compressed or chunked response has no usable content-length. */
export async function readText(message, limit) {
  if (!message.body || Number(message.headers.get("content-length")) > limit) throw new Error("Missing or oversized response.");
  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    limit -= value.byteLength;
    if (limit < 0) {
      await reader.cancel();
      throw new Error("Explore response too large.");
    }
    out += decoder.decode(value, { stream: true });
  }
}
