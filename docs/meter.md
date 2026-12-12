# Spaces · Borrowed turn ceilings

Run `node --test brain/test/meter.test.ts` from the repository root. The tests use a temporary source store, an injected clock and fake adapters. For an existing source with model access and member credits, use its local `connections` command with the owner’s `room` and `anchor`:

```js
const local = {room, anchor};
const until = Date.now() + 7 * 86400000;
const terms = await connections({...local, op:'meter', action:'create', model,
  tariff:'fixed-v1', unit:'points', perTurn:3, ceiling:10, periodMs:86400000, until});
const issue = member => connections({...local, op:'borrow', action:'allow', member,
  model, until, meter:terms.id});
const first = await issue(memberA), second = await issue(memberB);
const inspect = action => connections({...local, op:'meter', action, meter:terms.id});
const history = await inspect('inspect');
// Stop both grants; prior periods remain inspectable.
await inspect('withdraw');
```

`first.meter` and `second.meter` pin the same terms. Keep the meter ID for inspection. Each requester uses the [ordinary borrow route](connections.md#borrowing-a-model-for-a-personal-agent) with its own grant ID. No price travels in a turn. A new price requires a new meter and new grants. Withdraw individual grants before replacing them. Omitting `meter` at issuance keeps the ordinary credit-only behavior.

The ceiling applies to **held + spent per period**, shared only by attached grants in this room. Amounts are positive safe integers in one issuer-defined unit; no token estimate, exchange rate or vendor invoice is implied. Periods start at source creation time, indexed from zero in `history.periods`, with no carryover. At most 366 periods over 30 days; the last ends at exclusive `until`. A turn must authorize within its admission period. A later result settles the original period.

## Before sending input

At the wire boundary, `{op:'borrow', action:'check', grant, model, spend:true}` checks current credits and, if metered, available capacity both before and after verification. Require the matching response binding before sending plaintext. Omit `spend` for delivery checks: a last paid turn can still return. This is a snapshot, **not a reservation**. Another turn can win during transit; the source checks again at admission and dispatch. No preflight grants disclosure rights.

## Uncertain dispatch

The source trusts local administration, clock, store and adapter. The adapter must await authorization and make at most one inference. For metered requests, `pending` blocks replay before authorization. Failure there becomes `cancelled`; a hard stop can leave `pending`, without a debit. The first authorization atomically debits one credit, records the full tariff against the operation and holds that amount. A verified result moves held to spent. Failure or restart after authorization leaves an `unconfirmed` receipt and a durable hold. Credit-only failures retain their existing `unconfirmed` receipt. Never retry under a fresh ID.

```js
const page = await inspect('holds'); // up to 50, ordered by member then operation
for (const {member, operation, grant, period, terms} of page.holds)
  console.log(member, operation, grant, period, terms.tariff, terms.perTurn, terms.unit);
// Call only for a specific hold the issuer decides to account as spent.
const charge = ({member, operation}) => connections({...local, op:'meter', action:'charge',
  meter:terms.id, member, operation});
```

For the next page add `after:{member,operation}` from the last row to `holds`. Pages reflect live state. The local owner can close a hold after expiry, revocation or meter withdrawal. Charging moves the original price to spent **without restoring capacity or credits**, confirming provider execution, or releasing a result. A verified late reply still needs current authority and cannot charge twice. No refund operation exists. Older aggregate-only holds lack attribution and remain locked; never infer an operation from an amount. Other inference paths and independent meters are outside this ceiling.
