# Spaces shared over the network: a plan

Status: part 1 is built (2026-11-22, see "As built" under it); parts 2 and 3 are a plan. It starts from what the
phone already does.

## What exists

The phone is already a Space window of a brain that runs on another computer:

- **Pairing.** It is paired once with a QR code: a device id, a 32-byte key and the host's addresses, its Tailscale
  address among them (`brain/src/remote.ts`).
- **Connection.** It connects over TCP, port 47823. Each direction derives its own key with HKDF from the device key
  and two fresh nonces. Every message is a ChaCha20-Poly1305 sealed frame (`src/remote.rs`). No server sits in
  between.
- **Copy of the app.** The phone runs the published app itself. It mirrors `live/` and `uploads/` (`src/mirror.rs`)
  and sends the same JSON requests the desktop window sends to its own brain.
- **One source of truth.** All state stays in the host's single brain: data, conversations, the agent, updaters
  and publishes. So nothing has to be merged and nothing can conflict.
- **No restriction.** A paired device may call any method, with the full power of the person who owns the host.

## Three things "shared" can mean

| | Who | Network | Work | Main risk |
| --- | --- | --- | --- | --- |
| 1. My spaces on my other computers | the same person | LAN or Tailscale | small | none new |
| 2. Spaces shared with other people | family, a team | LAN or Tailscale | large | access control |
| 3. Reachable from anywhere | either of the above | the internet | medium | running a service |

### 1. A desktop as a window of another desktop (do first)

The Windows PC, or a second Mac, becomes what the phone is: a window of the brain on the main Mac. Today the
kernel uses a pairing only when `!DESKTOP` (`src/brain.rs`). This step needs:

- **Client mode.** A desktop with a `pairing.json` in its home starts as a client and runs no brain of its own.
  With no pairing, it runs its own brain as it does today.
- **Pairing without a camera.** Settings › Phone gets "Copy pairing link". On the other computer, Spaces › Connect
  to another Spaces opens that link (`Pairing::from_link` already reads it). The setting would no longer be only
  about phones, so it might be renamed "Devices".
- **Local work stays on the host.** An agent's commands, a space's folder and a command button all run on the host,
  as they do for the phone. The window shows where it is connected, for example "on Anna's Mac".

This works over Tailscale as it is: the host already lists its Tailscale address.

**As built (2026-11-22).** Settings › Phone is Settings › Devices; "Copy link" gives the same `spaces://pair#…` link,
which now also names the computer (`&n=`, its ComputerName). Opening it on a desktop (a message, a note, a
browser's address bar) opens Spaces, which asks "Connect to Spaces on <name>?" before anything changes: a link can
come from anyone. On Connect the pairing goes into a home of its own (`Spaces Client`, beside the person's own) and
the app starts again there with no brain. The first screen of a new install has "I have Spaces on another computer",
a field for the link; Spaces › Connect to Another Computer… takes it from the clipboard; the Windows installer still
asks and also claims the scheme. A connected window says where in Settings › Devices, with Disconnect, which removes
the pairing and starts the app again on its own spaces, which were never touched. A Mac claims the scheme in its
`Info.plist`; Windows starts a second copy with the link, which hands it to the window already open (`opened.link`)
and ends. Not built: hiding self-update and the Dock badge on a client.

### 2. Sharing with other people

This needs the first real access control the brain has had. Every point below is an authorization rule, not a
nice-to-have:

- **Data limited by space.** A device gets a role (owner or guest) and a list of spaces. `rpc.ts` checks every
  method against a list of what a guest may call. A guest may read only `data.*` keys of its spaces, and only their
  `live/` files plus what those import (`lib/`, `ui.js`, `parts.js`, `theme.js`).
- **No publish, no shell.** A guest's agent would run on the host, with the host's model account and its shell in
  the host's folders. The default is no agent for guests. A later option is an agent with only the `data_*` tools,
  limited to the guest's spaces and charged to an account the owner picks.
- **Who did what.** Every write records which device made it, so a change can be traced to its device and undone.
- **Revoking access.** Forgetting a device closes its connections at once. This already works for phones.

Estimate: one to two weeks, plus a security review before anyone outside the household uses it.

### 3. Reachable from anywhere

- **Tailscale.** This already works for everyone on the tailnet, with nothing to build. Recommend it first.
- **Relay without Tailscale.** A small relay at usespaces.app forwards the sealed frames. It never holds the keys,
  so it sees only how much traffic passes and when. Both ends connect out to it, so no port has to be opened and NAT
  is not a problem. The pairing link gets a relay address next to the LAN ones, and the client tries the LAN first.
  This is the hosting side of Spaces Pro, which is still a hypothesis in the go-to-market plan.
- **A brain hosted in the cloud.** Possible later, but it changes who holds the person's data. Not part of this
  plan.

## Limits that hold for all three

- A window is only as fresh as its connection. Offline it shows its last copy of the app and cannot reach the data.
  Working offline would need data sync with merging, which is a different and much larger project.
- The host has to be awake. A Mac asleep in a bag serves nobody. For an always-on host, the Windows PC is a good
  fit.

## Suggested order

1. Desktop client mode over LAN and Tailscale (part 1).
2. Use it daily from the Windows PC against the main Mac.
3. Decide whether part 2 is for the household only or for teams. Teams also raise data protection and billing
   questions that belong to the Pro decision.
4. Build the relay only if Tailscale turns out to be a barrier for the people who want this.
