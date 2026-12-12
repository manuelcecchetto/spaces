# Checking a missing confirmation

Run `node --test brain/test/reconcile.test.ts` from a short checkout path (Unix socket limit: 100 bytes). The synthetic provider commits an increment and drops the reply. The test reopens both stores and checks that verification changes the original receipt without another increment.

**Local host only.** The `reconcile` command requires an exact local anchor. It is not available on the wire. With an existing approved, debited operation, the owner can use the inspected digest and the requester can read status separately:

```js
const { room, anchor } = owner.state.links.find(l => l.anchor === selectedAnchor);
const { id: member, anchor: remote } = requester.state.links.find(l => l.room === room);
const operation = "first";
const { digest } = await owner.act({ op: "capability", action: "inspect", room, anchor, member, operation });
await owner.act({ op: "reconcile", room, anchor, member, operation, digest });
await requester.act({ op: "receipt", room, anchor: remote, operation });
```

**Provider opt-in.** Set `verify: true` in the [private adapter configuration](connections.md#provider-contract-unix-trial) only for a trusted provider implementing this extension. On fresh PSK TLS, send one JSON line `{version:1,phase:"verify",digest,nonce}` (random UUID). Independently authorize verification using the authenticated host and the exact durable route indexed by digest. Never execute, retry or return output. For a confirmed effect only, echo `{version:1,status:"verified",digest,nonce}`; otherwise close. A denial, timeout or malformed response leaves `unconfirmed`. The host rechecks the owner, membership, unexpired grant chain, cancellation and adapter before sending and at commit. Lost authority rejects the check. Local administration is trusted, not proof of human presence or a new requester session. No automatic checks or recovery after expiry.

**Optional cross-operation guard.** The host reserves the resource in the same transaction as the spend. Enable `effectNamespace` (1–80 ASCII letters, digits, `_`, `-`) on a dedicated adapter. Its granted `resource` must be the canonical downstream ID, independent of requester and operation. Every verb consumes that ID permanently in this database and namespace, even on uncertainty. Namespace changes require fresh grants. No historical backfill, alias detection or cross-host exclusion: keep the namespace stable and enforce uniqueness at the provider too. Leave unset for reusable resources.
