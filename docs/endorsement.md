# Endorse one external action

Run `node --test brain/test/endorsement.test.ts` from the repository root for isolated examples. No provider, network or persistent signing key required.

Set `signer` on local `capability.issue` to a trusted Ed25519 public key (32 raw bytes, canonical unpadded base64url, the public JWK `x`). The root fixes it for every descendant. Omit it for ordinary grants. Withdraw and issue a new grant to rotate. Never send a private key to Spaces.

On the issuing host, after inspecting a pending action, use the following with `call(command)` bound to the local `connections` method. `externalSign` is an independent signer returning 64 signature bytes. It must check the expected issuer, key, full route, exact input and audience hashes, deadlines and any required source against trusted evidence **before** signing. Do not blindly sign a host-supplied digest.

```js
async function endorse(call, externalSign, {room, anchor, member, operation, digest}, until, guard = {}) {
  const target = {room, anchor, member, operation, digest};
  const ref = {...target, op: 'endorsement'};
  const {id, message} = await call({...ref, action: 'challenge', until, ...guard});
  const bytes = await externalSign(Buffer.from(message, 'utf8'));
  await call({...ref, action: 'submit', id, signature: Buffer.from(bytes).toString('base64url')});
  return {
    approve: () => call({...target, op: 'capability', action: 'approve'}),
    withdraw: () => call({...ref, action: 'withdraw', id})
  };
}
// With a required source: await endorse(call, externalSign, target, until, {space, version: 8})
```

Sign the exact UTF-8 `message` (plain Ed25519); `id` is its lowercase SHA-256 hex. The versioned JSON binds the issuer, signer, route including immutable leaf-to-root grant IDs, action digest and host Unix millisecond timestamps. `until` is at most five minutes from challenge creation and never beyond the grant. Optional `space` and `version` bind the same room's published source and SHA-256 of `JSON.stringify([document, program, data])`, not drafts. This detects drift, not whether the input correctly represents the source.

One immutable challenge per operation. Retry identical parameters while pending. Withdrawal is permanent; it blocks subsequent authorization and delivery but cannot undo dispatch. Host approval remains separate. Trust the host clock, storage, local administration and adapter. A signature proves neither human presence nor independent custody. Do not run older authorities that ignore signer constraints against this storage.
