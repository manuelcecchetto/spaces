# Conditional collection writes between Spaces homes

Run `node --test brain/test/outbox.test.ts` from the repository root (two temporary SQLite stores, in-process transport). With the routes registered, pass an authenticated member’s local `client`, `room` and `anchor` to this example. The source must already grant read and write on `notes`.

```js
async function example(client, room, anchor) {
  const send = (action, fields) => client.act({ op: 'outbox', room, anchor, action, ...fields });
  const collection = 'notes', key = 'note';
  const prepared = await send('prepare', { collection });
  if (prepared.status) return prepared; // pending or denied: no generation
  const { generation } = prepared;
  const { version } = await client.act({ op: 'collection', room, anchor, action: 'get', collection, key });
  const operation = crypto.randomUUID(); // keep this ID for retries
  // No connection needed here. Keep the link configured and unpaused.
  await send('queue', { operation, collection, generation, change: 'put', key, version, value: 'edited' });
  console.log(await send('list', {}));
  // When reachable again:
  return send('flush', { operation });
}
```

`prepare` authenticates a generation, not a reservation. `queue` requires that exact locally observed generation. Use `change:'remove'` without `value` to delete. Leased collections still require `token` and a live lease at commit. IDs use 1–80 letters, digits, `_` or `-`; never recycle them. Intent includes JSON field order. `list` pages 50 summaries ordered by ID (`after` exclusive); pass `operation` for one draft. `cancel` with `operation` discards the draft, even with a forgotten link’s original anchor. `cancelled` means unsent; `stopped` means retries stopped, not rollback.

`prepare` and `flush` may return `{status:'pending', ref, type, until}` or `{status:'denied'}` instead of a result. After out-of-band approval, repeat the same call, including after a requester restart. A reference is not approval. Denial ends the attempt; do not poll it. The requester stores a private random holder per exact command and phase before sending. It rotates on success, denial or after two minutes locally. Only the source interprets `until` on its clock. Its two-minute challenge and the requester’s two-minute proof start independently. Restarting the source listener loses pending references and requires fresh verification.

Only a confirmed pending `apply` resumes directly. While its local proof is live, the next explicit `flush` retransmits that exact command (including the value) to the same source. A source that no longer recognizes the challenge can require a new decision. This avoids starting another verification for an already consumed `check`. The requester consumes the resume marker before sending. Local expiry or a lost receipt forces a value-free `check` first, which may need independent approval. Because the transport cannot reliably distinguish revocation from an outage, any failed outbox send other than a challenge invalidates outstanding direct retries for that membership on this anchor, including across restart. Overlapping prepares for one collection or flushes for one ID are rejected.

Flush one ID at a time. First check membership, the original read/write epochs and any receipt without sending the value. On error inspect `list` and retry that ID, including after `unconfirmed`. Authority changes can prevent recovery. A newly prepared generation fences older drafts even during transport. An offline draft does not prove current access. A grant change unknown to the requester blocks commit at the source, not retransmission of an already disclosed value on explicit resume. `complete` and `conflict` return `resultVersion`; conflicts retain local intent. Read again and choose a new ID for a different edit. No automatic retries, merging or retargeting.

Route `outbox` only locally, before ordinary session dispatch. Route `mutation` only for authenticated members with the live verifier. The source commits write, credit and receipt together; no new credit is needed to recover an existing receipt. Receipts are scoped to room/member/operation, separate from model receipts. Assumes trusted local storage and one authoritative writer without database rollback. No expiry of local metadata or source receipts; at most 10,000 conflict receipts per grant generation. Expired attempt rows are replaced on reuse, not swept in the background. No thin-client queue.
