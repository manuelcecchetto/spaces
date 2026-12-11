// The push gateway: wakes a phone with an Apple push when its Mac cannot reach it (the app closed, the phone away).
// ONE for everyone, run by Spaces, because only it may hold the iPhone app's APNs key; each person's share relay is
// their own (share/relay). It never sees a notification: the phone makes a key, gives it to its Mac over the paired
// link, and the Mac seals each notification with it. The gateway holds a handle → the phone's APNs token, and sends the
// sealed bytes on; the phone's notification extension opens them. Apple shows a plain "Spaces" line if it cannot.
//
//   POST   /v1/register  { token, sandbox? }        → { handle, send }    (from the phone, once and when its token changes)
//   POST   /v1/send      { handle, sealed, collapse? } Bearer <send>       (from the Mac)
//   DELETE /v1/register  { handle }                  Bearer <send>        (forgetting the phone)
//   GET    /health
//
// `send` is the handle's own sender key, kept only as its SHA-256: a handle alone sends nothing. A handle sends at
// most SEND_PER_HOUR pushes (the `Limit` object), and a token Apple says is gone is forgotten.
//
// Secrets: APNS_KEY (the .p8 file's text), APNS_KEY_ID, APNS_TEAM_ID. Vars: APNS_URL, APNS_SANDBOX_URL, APNS_TOPIC.

import { DurableObject } from "cloudflare:workers";

const SEND_PER_HOUR = 120;
const MOST_SEALED = 3000; // Apple takes 4 KB of payload; the rest is the plain fallback.

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/health") return json({ ok: true, apns: Boolean(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID) });
      if (url.pathname === "/v1/register" && request.method === "POST") return await register(request, env);
      if (url.pathname === "/v1/register" && request.method === "DELETE") return await forget(request, env);
      if (url.pathname === "/v1/send" && request.method === "POST") return await send(request, env);
      return json({ error: "not found" }, 404);
    } catch (error) {
      return json({ error: String(error?.message ?? error) }, error instanceof Refused ? error.status : 500);
    }
  },
};

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** A phone gives its APNs token; it gets a handle and the key that sends to it. */
async function register(request, env) {
  const body = await bodyOf(request);
  const token = String(body.token ?? "");
  if (!/^[0-9a-f]{64,200}$/i.test(token)) throw new Refused(400, "token is the APNs device token in hex");
  const handle = random(18);
  const sender = random(32);
  await env.HANDLES.put(`h:${handle}`, JSON.stringify({ token: token.toLowerCase(), sandbox: body.sandbox === true, send: await sha(sender), at: Date.now() }));
  return json({ handle, send: sender });
}

/** The phone is forgotten: its handle sends nothing any more. */
async function forget(request, env) {
  const body = await bodyOf(request);
  await owned(request, env, body.handle);
  await env.HANDLES.delete(`h:${body.handle}`);
  return json({ ok: true });
}

/** A Mac sends a sealed notification to a handle. */
async function send(request, env) {
  const body = await bodyOf(request);
  const entry = await owned(request, env, body.handle);
  const sealed = String(body.sealed ?? "");
  if (!/^[A-Za-z0-9_-]+$/.test(sealed) || sealed.length > MOST_SEALED) throw new Refused(400, `sealed is base64url, at most ${MOST_SEALED} characters`);
  const limit = env.LIMITS.get(env.LIMITS.idFromName(body.handle));
  if (!(await limit.take(SEND_PER_HOUR))) throw new Refused(429, `at most ${SEND_PER_HOUR} an hour`);
  const answer = await apns(env, entry, sealed, typeof body.collapse === "string" ? body.collapse.slice(0, 64) : undefined);
  if (answer.status === 410 || answer.reason === "BadDeviceToken" || answer.reason === "Unregistered") {
    await env.HANDLES.delete(`h:${body.handle}`);
    throw new Refused(410, "the phone is no longer there: register again");
  }
  if (answer.status !== 200) throw new Refused(502, `Apple answered ${answer.status} ${answer.reason ?? ""}`.trim());
  return json({ ok: true, id: answer.id });
}

/** The handle's entry, when the request carries its sender key. */
async function owned(request, env, handle) {
  if (typeof handle !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(handle)) throw new Refused(400, "handle");
  const raw = await env.HANDLES.get(`h:${handle}`);
  if (raw === null) throw new Refused(410, "no such handle: register again");
  const entry = JSON.parse(raw);
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!given || !same(await sha(given), entry.send)) throw new Refused(401, "not this handle's sender");
  return entry;
}

// ---- Apple

/** Sends one push. `mutable-content` wakes the phone's extension, which opens `s`; the alert is what shows if it cannot. */
async function apns(env, entry, sealed, collapse) {
  if (!env.APNS_KEY) throw new Refused(503, "this gateway has no APNs key");
  const base = entry.sandbox ? (env.APNS_SANDBOX_URL ?? "https://api.sandbox.push.apple.com") : (env.APNS_URL ?? "https://api.push.apple.com");
  const payload = { aps: { alert: { title: "Spaces", body: "Something new" }, sound: "default", "mutable-content": 1 }, s: sealed };
  const headers = {
    authorization: `bearer ${await jwt(env)}`,
    "apns-topic": env.APNS_TOPIC,
    "apns-push-type": "alert",
    "apns-priority": "10",
    "content-type": "application/json",
  };
  if (collapse) headers["apns-collapse-id"] = collapse;
  const answer = await fetch(`${base}/3/device/${entry.token}`, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await answer.text();
  let reason;
  try {
    reason = JSON.parse(text).reason;
  } catch {}
  return { status: answer.status, reason, id: answer.headers.get("apns-id") };
}

/** Apple's provider token: ES256 over the team and the time, good for an hour; made again after 50 minutes. */
let signed = { at: 0, token: "" };
async function jwt(env) {
  const now = Math.floor(Date.now() / 1000);
  if (signed.token && now - signed.at < 50 * 60) return signed.token;
  const key = await crypto.subtle.importKey("pkcs8", pem(env.APNS_KEY), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64(new TextEncoder().encode(JSON.stringify({ alg: "ES256", kid: env.APNS_KEY_ID })));
  const claims = b64(new TextEncoder().encode(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: now })));
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${claims}`));
  signed = { at: now, token: `${head}.${claims}.${b64(new Uint8Array(signature))}` };
  return signed.token;
}

const pem = (text) =>
  Uint8Array.from(atob(String(text).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0)).buffer;

// ---- How many a handle sent this hour

export class Limit extends DurableObject {
  async take(most) {
    const hour = Math.floor(Date.now() / 3_600_000);
    const now = (await this.ctx.storage.get("now")) ?? { hour, count: 0 };
    const count = now.hour === hour ? now.count : 0;
    if (count >= most) return false;
    await this.ctx.storage.put("now", { hour, count: count + 1 });
    return true;
  }
}

// ---- Small things

async function bodyOf(request) {
  const text = await request.text();
  if (text.length > 8192) throw new Refused(413, "too big");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new Refused(400, "not JSON");
  }
}
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (text) => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
const same = (a, b) => a.length === b.length && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
