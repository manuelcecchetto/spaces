# Composing access across homes

A person can read a studio’s design, borrow a cooperative’s model and ask a printer for a quote. Those are three separate connections. None implies permission to show the design to either of the other two. Start with one personal home. Add an invitation for each relationship and select a particular local connection for each operation. Names, including identical names, do not route work.

This is a **source contract**, not an installation guide. Use matching brains. The examples below use `connections` on the named trusted local host, not commands from a model or a shared view. An authority, its clock, its storage and the software administering it are trusted. Its members need not be trusted. No policy depends on a visible editor or on installing the example workspace.

## A membership with no common record

The ordinary reader invitation grants the common record. If the person only needs one capability, the issuer can instead use:

```js
const invite = await connections({op:'invite', room, access:'scoped', until});
```

Omit `role`. The one-use invitation expires within ten minutes. Membership lasts `days` after redemption (1–365, default 30), shortened by the optional absolute issuer deadline `until` in milliseconds. Use the existing private join procedure. The limited member receives a generic connection name, its own identity, expiry and call allowance, not the room title, other members, shared notes, work, spaces, activity, model or revision. The issuer and common readers can see that a membership exists. This is not anonymity. Grant the individual record, collection, model, method or tool separately. Removing the member stops future access, not reading information already delivered.

## One authority depending on another

The upstream issuer chooses a `subject` whose membership must remain valid, and the `holder` allowed to check that fact. They are member IDs on that issuer; they need not be the same person. Only a yes or no is needed. The downstream tool authority joins the upstream issuer independently as the holder.

```js
// Upstream home. Optionally add grant: a specific non-dependent tool grant of subject.
const {condition} = await connections({op:'condition', action:'issue', room, anchor,
  holder, subject, until});
// Downstream home. Its own saved reference to the upstream issuer, never a remote-supplied address.
const requires = {room: upstreamRoom, anchor: upstreamAnchor, condition};
const root = await connections({...toolTerms, op:'capability', action:'issue',
  room: downstreamRoom, anchor: downstreamAnchor, member, requires});
```

Use the [tool terms](connections.md#delegation-and-approval) exactly as for an independent grant. Descendants inherit the dependency. The upstream issuer can `inspect` or `withdraw` its `condition`. Losing a required membership, exhausting or withdrawing the named grant, or an unreachable issuer prevents a fresh check. A condition cannot recursively depend on another condition. A live answer is required at the provider inquiry, execution reservation and delivery. A local approval by itself cannot spend a credit. The provider may already have acted if access ends during execution.

There is no atomic commit across homes. A fresh nonce binds each check; the holder subtracts the full round trip from the reported lifetime and accepts a response for at most seven seconds. No cached offline authorization. A revocation after a remote decision may race a handoff. No design can retract plaintext or an effect already handed off.

## A separate release for a particular destination

To let the designer send a quantity, authorize the **holder to read that exact text**, and identify its intended destination. This is not a blind relay. A recipient who knows the quantity can copy it. Use a distinct release for a model turn and a tool proposal.

```js
// actor is the holder's member ID at the destination, not at the source.
const target = {kind:'proposal', room:printerRoom, actor, grant, operation, verb, revision};
// For a single text turn instead: {kind:'model', room, actor, grant, operation, model}.
const {condition} = await connections({op:'condition', action:'issue', room, anchor,
  holder, subject, until, target, text:'500 copies, A4', discloseToHolder:true});
// On the holder's home, with its own local anchors for both ends:
const transfer = {op:'forward', room, anchor:sourceAnchor, condition,
  destination:printerAnchor, target};
const receipt = await connections({...transfer, action:'send'});
const status = await connections({...transfer, action:'status'});
```

The holder checks the destination, fetches the selected text and pins the operation. Model forwarding offers no local tools; it checks spend and refreshes the release before transmission. A proposal has no additional readers and returns only `operation,digest`. It still requires independent approval and execution. This helper composes two existing permissions; it does not detect where arbitrary text came from or forbid manual disclosure. Do not retry a failed send: check `status` against the original tuple, even if the source is gone. It checks the destination receipt, not the source, and does not redeliver the answer. A missing or mismatched binding proves nothing. An exact matching receipt proves the destination operation, not which network attempt reached it.

## Other independent decisions

| Decision | Contract | What the host does not decide |
|---|---|---|
| How much can this borrower spend? | [Fixed issuer prices, shared holds and periods](meter.md) | Vendor invoice, currency conversion or subscription billing |
| Which question and local action can a borrowed turn use? | [Personal chat and separate evidence release](borrow-chat.md) | An ambient conversation, screen or default account |
| Can another key approve this revision? | [Independent signature](endorsement.md) | Identity ceremony or physical presence of a person |
| Can two actors duplicate an uncertain effect? | [Reserved resource and confirmation probe](reconcile.md) | Cross-authority deduplication; the provider must enforce its own business key across issuers |
| Can this offline change still commit? | [Versioned outbox](outbox.md) | How to merge two purchases |
| Who can receive the computed total? | [Reviewed text and exact source revisions](derivation.md) | Whether the computation is correct or discloses too much |
| Can this method run here? | [Review, activate, replace or roll back](adoption.md) | Native extensions or an imported account |
| Which occurrences should run? | [Persistent local schedules and event IDs](trigger.md) | Business calendar, substitute manager or notification channel |
| Which home can write the ledger? | [Planned handoff](succession.md) | Election procedure, quorum failover or recovery from a maliciously restored backup |

## Reproduction

Run `node scripts/connections-acceptance.mjs --relationships`. Six disposable brains communicate over authenticated loopback with the shared example and editable brain additions removed. A separate synthetic counter stands in for an external service. Two independent issuers can provide the same synthetic model. No account, phone, real purchase or production bill is involved. The numbers printed by the script name **acceptance cases**, not extra primitives:

| Cases | What to check |
|---|---|
| 01, 05, 15 | One partner corrects the itinerary. A summary made from the other home’s sections changes from ten to noon without the private note or a layout change. Also: identical names, wrong destination refused, destination receipt retained after forgetting the work source; club still usable. |
| 02, 03 | No common history for a model borrower or temporary reader; fixed fee against a 30-day ceiling and early revocation. No real-time wait for renewal or vendor invoice. Also run `--borrow` for personal chat and `--borrow-mac` only on an authorized Mac with the disposable target. |
| 04, 06 | Offline intent survives process restart and conflicts with a newer value. The bookkeeper reconciles payments. Narrowing the approved audience excludes that member; only the remaining reader sees the computed total, not the rows. A separate pull notice carries no amounts. Check its reader list, including after requester restart, and both common snapshots. See also `outbox.test.ts` and `derivation.test.ts` for delayed decisions. |
| 07, 08, 11 | A different signing key is refused. A changed clause invalidates a signature, a fresh signed action succeeds, withdrawal during a provider inquiry blocks the next execution. After withdrawal a new turn fails without debiting either issuer, despite an available second route. Selecting that other grant explicitly works. |
| 09, 10 | Run a method before it is shared, then inspect, activate, schedule and roll it back with no model. A reviewed update requests history, which the caller declines. A mismatch on revision independently blocks the approved lookup. After rollback, the caller selects only a style preference from a local lookup. A selected reader sees one report despite a repeated acknowledgement. An unrelated ordinary member sees neither the report nor its output. Check `--hosted` separately for use without adoption, `--setup` for the optional reporting example, and `adoption.test.ts` and `trigger.test.ts` for rollback, saturation and missed events. |
| 12, 14 | A successor uses selected evidence. A stale completion and a cancelled assignment after executor restart fail. Restart simulates unavailability; it is not phone or sleep/wake testing. |
| 13, 16 | After lost confirmation a second actor with a valid current provider revision cannot reserve the same resource in the same authority. The probe verifies the first reference. After ledger retirement only the successor can write. See `succession.test.ts` for lost delivery. |

The text `style` in case 09 has no special meaning to Spaces. A local recipe checks the reviewed revision, chooses a fixed lookup on its own home, and passes one field to another run pinned to that activation. The guest cannot set RPC names or arguments. This is not a permission for the guest to invoke tools. Similarly, case 06 chooses an independent generic notification after narrowing the release; it is not an atomic subscription to future audience changes. Do not copy sensitive text into a separate notification or assume it can be recalled.

For broader evidence and remaining gaps see [architecture status](architecture-status.md). Examples describe an authority boundary. They are not finished travel, payroll, booking or on-call applications.
