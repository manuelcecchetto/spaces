# Spaces: releasing exact text

Run `node --test brain/test/derivation.test.ts` from the repository root. The tests use temporary workspaces, synthetic collection rows and a controlled clock, without a listener or editor.

Invoke `derivation` locally on each brain through `Client.act`. For example, given two connected clients, their respective links `source` and `recipient` in the same room, and a private collection `amounts` with `batch` at version 1 containing `[22,33]`:

```js
const release = crypto.randomUUID(); // retain; disclose this ID, not the review
const target = ({room, anchor}) => ({op: 'derivation', room, anchor, release});
const review = await owner.act({...target(source), action: 'review', mode: 'declassify',
  sources: [{collection: 'amounts', key: 'batch', version: 1}], text: '55',
  readers: [recipient.id], until: Date.now() + 60000});
// Inspect review in full locally. Only if the exact disclosure is intended:
await owner.act({...target(source), action: 'approve', mode: 'declassify', digest: review.digest});
const command = {...target(recipient), action: 'read'};
const result = await reader.act(command); // {release, text: '55'} or pending
// If pending, resolve the challenge externally and repeat reader.act(command).
// To end access instead: await owner.act({...target(source), action: 'revoke'});
```

* `readers` mode requires each recipient's original live read permit on **every** source. Replacement invalidates that recipient even after regrant. `declassify` explicitly releases the exact text independently of source permissions. Both modes bind 1–8 extant record versions, 1–32 current non-owner members, exact printable text (up to 8,000 UTF-16 units), room, owner, unique release ID and deadline in source Unix milliseconds (within a year and all applicable grants). No collection access or onward grant follows. The authority trusts local administration, not proof of human presence. It neither computes nor validates totals, provenance completeness or absence of private material in free text.
* `restrict` with `readers` only removes recipients after approval. `revoke` also works before approval. No reuse, expansion or renewal. Private rows persist on the authority, outside common snapshots and recovery. Protect the database, backups and clock; rollback is not covered.
* Repeat the identical local command after `{status: 'pending', ref, type, until}`. Either leg can require verification. The requester saves only a private nonce and optional receipt per room, anchor, member and release, not text. Restarting it resumes the same leg. The verifier may issue a new challenge after expiry or listener restart. Pending never grants access.
* Upgrade both peers together. Authenticated `derived` → `read` with `delivery: 'confirm'` gets a repeatable opaque receipt only; the marker makes older authorities reject rather than spend. `confirm` rechecks the receipt, verification, live audience and source bindings, then spends once transactionally before returning text. Previously spent releases stay spent. A lost **final** reply or crash after commit needs a new release: at most one disclosure, not guaranteed receipt. Revocation cannot recall bytes already sent or prevent copying.
