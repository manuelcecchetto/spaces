// The keys of a shared link, made from the secret after the # of its address, and the sealing of what goes through
// the relay. The same file runs in a visitor's browser and on the owner's Mac (Node's WebCrypto), so both seal alike.
//
// A secret is 32 random bytes as base64url. From it, HKDF-SHA-256 gives:
//   box   AES-256-GCM: every snapshot, picture, value, change, name and cursor is sealed with it (12-byte random iv)
//   names HMAC-SHA-256: a topic's id at the relay is its HMAC, so the relay cannot tell one key's name from another
// A sealed text is base64(iv ‖ ciphertext); sealed bytes are iv ‖ ciphertext.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const fromUrl = (text) => unb64(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));

/** A new secret for a link: 32 random bytes, base64url. */
export const newSecret = () => b64(globalThis.crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A room id: 18 random bytes, base64url (what the relay sees; it says nothing of the secret). */
export const newRoom = () => b64(globalThis.crypto.getRandomValues(new Uint8Array(18))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function keysOf(secret) {
  const raw = fromUrl(secret);
  if (raw.length < 16) throw new Error("The link's secret is too short.");
  const master = await subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  const derive = (info, algorithm, usages) => subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("spaces-share-v1"), info: enc.encode(info) }, master, algorithm, false, usages);
  return {
    box: await derive("box", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]),
    names: await derive("names", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]),
  };
}

export async function sealBytes(key, bytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  const out = new Uint8Array(12 + sealed.length);
  out.set(iv);
  out.set(sealed, 12);
  return out;
}

export async function decryptBytes(key, sealed) {
  const bytes = new Uint8Array(sealed);
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
}

/** A value sealed as text, for a socket message. */
export const encryptJson = async (key, value) => b64(await sealBytes(key, enc.encode(JSON.stringify(value))));

/** A sealed value back: from a socket message's text, or from the bytes of a sealed blob (the snapshot). */
export async function decryptJson(key, sealed) {
  const bytes = typeof sealed === "string" ? unb64(sealed) : new Uint8Array(sealed);
  return JSON.parse(dec.decode(await decryptBytes(key, bytes)));
}

/** A topic's id at the relay: its HMAC, so the relay cannot read which data key it is. */
export async function topicId(keys, topic) {
  const mac = new Uint8Array(await subtle.sign("HMAC", keys.names, enc.encode(topic)));
  return b64(mac.subarray(0, 18)).replace(/\+/g, "-").replace(/\//g, "_");
}
