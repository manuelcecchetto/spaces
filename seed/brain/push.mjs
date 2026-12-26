// push: a notification for a paired phone still reaches it when the phone cannot be reached directly (the app closed,
// the phone on another network). It goes through the Spaces push gateway (push/ in the Spaces repository: one for
// everyone, because only it may hold the iPhone app's Apple key), sealed with a key only that phone has, so the
// gateway carries bytes it cannot read. While the phone is connected, the notification goes the usual way
// (`notifications/all`, shown by the phone's own app) and nothing is sent here.
//
// A phone that wants pushes calls `push.register { token, sandbox?, key }` over its paired link at each start: `token`
// its APNs device token (hex), `key` a 32-byte AES-GCM key (base64url) it made and keeps for its notification
// extension. This Mac registers the token at the gateway (again only when it changed) and keeps the handle and sender
// key it gets. `{ handle, send, key }` (a phone that registered itself) is taken too. `push.forget {}` stops it. Settings › Spaces › Keys `push_gateway` points at
// another gateway; without it, the Spaces one.
//
// Keys (owner: push):
//   push/phones: [{ id: <device id>, handle, send, key, token?, sandbox?, at, sent?, failed?, error? }]   phones that
//   take pushes
// Change what goes as a push here (`wanted`): now every notification aimed at a phone that is not connected.

const GATEWAY = "https://push.usespaces.app";
const KEY = "push/phones";

/** Whether a notification is for this phone: aimed at it, or at every window and not except it. */
export function aimedAt(item, device) {
  if (item.device === device) return true;
  return item.device === "all" && !(item.except ?? []).includes(device);
}

/**
 * Whether what a notification says may leave for this phone, by what is shared with it (`spaces.sharing`): one aimed at
 * every window only when its space is shared, and with only some spaces shared, never one of no space.
 */
export function shared(item, rule) {
  if (!rule) return false;
  if (item.device !== "all") return true;
  if (rule.only) return Boolean(item.space) && rule.only.includes(item.space);
  return !(rule.hidden ?? []).includes(item.space);
}

/** The words a push carries, sealed: what the phone's extension shows, and where a press goes. */
export function wanted(item, device) {
  return {
    device,
    title: String(item.title ?? "Spaces").slice(0, 80),
    subtitle: String(item.subtitle ?? "").slice(0, 120),
    body: String(item.body ?? "").slice(0, 400),
    ...(item.space ? { space: item.space } : {}),
    ...(typeof item.chat === "number" ? { chat: item.chat } : {}),
    ...(item.thread ? { thread: String(item.thread) } : {}),
  };
}

/** AES-GCM with the phone's key: a 12-byte nonce, then the sealed bytes, as base64url. */
export async function seal(keyText, value) {
  const raw = Buffer.from(keyText, "base64url");
  if (raw.length !== 32) throw new Error("a phone's key is 32 bytes");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value))));
  return Buffer.concat([iv, sealed]).toString("base64url");
}

export default function (brain) {
  const gateway = () => (brain.secret("push_gateway") ?? GATEWAY).replace(/\/+$/, "");
  const phones = async () => {
    const list = await brain.call("data.get", { key: KEY });
    return Array.isArray(list) ? list : [];
  };

  brain.method(
    "register",
    async (params) => {
      // A phone registers itself; this Mac may register one by id (Settings, tests).
      const id = brain.device() ?? (typeof params.device === "string" ? params.device : null);
      if (!id) throw new Error("push.register is for a paired phone");
      if (typeof params.key !== "string" || Buffer.from(params.key, "base64url").length !== 32) throw new Error("key is 32 bytes, base64url");
      const old = (await phones()).find((one) => one.id === id);
      const had = Boolean(old);
      let record;
      if (typeof params.token === "string") {
        if (!/^[0-9a-f]{64,200}$/i.test(params.token)) throw new Error("token is the APNs device token in hex");
        const sandbox = params.sandbox === true;
        if (old && old.token === params.token.toLowerCase() && old.sandbox === sandbox && old.handle && old.send) {
          if (old.key === params.key) return { ok: true, handle: old.handle };
          record = { ...old, key: params.key, at: Date.now() };
        } else {
          const answer = await fetch(`${gateway()}/v1/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: params.token, sandbox }) });
          const said = await answer.json().catch(() => ({}));
          if (!answer.ok || !said.handle || !said.send) throw new Error(said.error ?? `the push gateway answered ${answer.status}`);
          record = { id, handle: said.handle, send: said.send, key: params.key, token: params.token.toLowerCase(), sandbox, at: Date.now() };
        }
      } else {
        for (const name of ["handle", "send"]) if (typeof params[name] !== "string" || params[name] === "") throw new Error(`${name} is missing`);
        record = { id, handle: params.handle, send: params.send, key: params.key, at: Date.now() };
      }
      if (had) await brain.call("data.edit", { key: KEY, edits: [{ id, set: { ...record, error: null, failed: null } }] });
      else await brain.call("data.add", { key: KEY, records: [record] });
      return { ok: true, handle: record.handle };
    },
    "A paired phone takes notifications through the push gateway while it is not connected: { token, sandbox?, key } (its APNs token and its own sealing key), or { handle, send, key }.",
  );

  brain.method(
    "forget",
    async (params) => {
      const id = brain.device() ?? (typeof params.device === "string" ? params.device : null);
      const one = (await phones()).find((phone) => phone.id === id);
      if (!one) return { ok: true };
      await brain.call("data.edit", { key: KEY, edits: [{ id, remove: true }] });
      await fetch(`${gateway()}/v1/register`, { method: "DELETE", headers: { authorization: `Bearer ${one.send}`, "content-type": "application/json" }, body: JSON.stringify({ handle: one.handle }) }).catch(() => undefined);
      return { ok: true };
    },
    "A phone takes no more pushes: {} from the phone, or { device } from this Mac.",
  );

  // Which phones are connected now, and the newest notification already looked at (none are sent from before the start).
  let connected = new Set();
  let seen = Infinity;
  brain.follow("remote/devices", (devices) => {
    connected = new Set((Array.isArray(devices) ? devices : []).filter((one) => one?.connected).map((one) => one.id));
  });
  brain.follow("notifications/all", (value) => {
    const items = Array.isArray(value?.items) ? value.items : [];
    const newest = items.reduce((most, item) => Math.max(most, Number(item.n) || 0), 0);
    if (seen === Infinity) return void (seen = newest);
    const fresh = items.filter((item) => Number(item.n) > seen);
    seen = Math.max(seen, newest);
    if (fresh.length > 0) void send(fresh);
  });

  async function send(items) {
    const rules = new Map((await brain.call("spaces.sharing", {})).map((one) => [one.device, one]));
    for (const phone of await phones()) {
      if (connected.has(phone.id)) continue;
      for (const item of items.filter((one) => aimedAt(one, phone.id) && shared(one, rules.get(phone.id)))) {
        try {
          const answer = await fetch(`${gateway()}/v1/send`, {
            method: "POST",
            headers: { authorization: `Bearer ${phone.send}`, "content-type": "application/json" },
            body: JSON.stringify({ handle: phone.handle, sealed: await seal(phone.key, wanted(item, phone.id)), ...(item.tag ? { collapse: String(item.tag) } : {}) }),
          });
          const said = await answer.json().catch(() => ({}));
          if (answer.status === 410) {
            // The phone left Apple (the app deleted) or the gateway forgot it: it registers again when it comes back.
            // Only the registration that was refused: it may have come back with a new one while this was sent.
            if ((await phones()).find((one) => one.id === phone.id)?.handle === phone.handle) await brain.call("data.edit", { key: KEY, edits: [{ id: phone.id, remove: true }] });
            break;
          }
          if (!answer.ok) throw new Error(said.error ?? `the gateway answered ${answer.status}`);
          await brain.call("data.edit", { key: KEY, edits: [{ id: phone.id, set: { sent: Date.now(), error: null } }] });
        } catch (error) {
          await brain.call("data.edit", { key: KEY, edits: [{ id: phone.id, set: { failed: Date.now(), error: String(error?.message ?? error).slice(0, 200) } }] }).catch(() => undefined);
        }
      }
    }
  }
}
