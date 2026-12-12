# Spaces: planned succession

Run `node --test brain/test/succession.test.ts` from the repository root. This uses two disposable SQLite stores and substitutes the authenticated transport, not the transaction or restart paths.

Use the local `connections` method on each home. Set `ROOM` to the common room ID, `SOURCE` and `TARGET` to their distinct local anchors, `MEMBER` to the target membership ID, and `REV` to the reviewed revision. Set `PAGE` to a public space ID and `UNTIL` to the nomination deadline. `until` is source Unix milliseconds, no later than membership expiry.

```sh
# Source
node brain/bin/call.ts connections "{\"op\":\"succession\",\"action\":\"nominate\",\"room\":\"$ROOM\",\"anchor\":\"$SOURCE\",\"member\":\"$MEMBER\",\"revision\":$REV,\"until\":$UNTIL,\"spaces\":[\"$PAGE\"]}"
# Target: review offer and set DIGEST from the reply
node brain/bin/call.ts connections "{\"op\":\"succession\",\"action\":\"inspect\",\"room\":\"$ROOM\",\"anchor\":\"$TARGET\"}"
# Irreversible: accept that exact offer
node brain/bin/call.ts connections "{\"op\":\"succession\",\"action\":\"accept\",\"room\":\"$ROOM\",\"anchor\":\"$TARGET\",\"digest\":\"$DIGEST\"}"
```

Only an active, non-limited member can succeed the local owner. `spaces`, `notes` and `tasks` are optional lists of up to 32 unique public space IDs, zero-based note indexes and completed task IDs respectively. Omit all three to transfer only continuity (room ID, revision, names and transfer metadata). A selected space carries its published document, version and, if portable, module text and all shared manifest values at their independent data revision. Both ends validate these as data without evaluating a view. Review the content and source before accepting; normal portable rendering is separate. Maximum projected offer: 1,780,000 UTF-8 bytes.

No drafts, history, grants, publication policy, private records, jobs, credentials, personal link settings or invitations transfer. Before acceptance the source can replace the nomination or use `action:"withdraw",digest`. A common revision change invalidates it. The source checks eligibility and expiry in the retirement transaction. The target persists its own random acceptance proof before sending. Retirement is irreversible; the target atomically installs a fresh local owner and anchor at revision + 1. Invite members again as needed.

After interruption check for the new local authority. Otherwise read `ROOM` and `TARGET` from the saved connection and request redelivery. No caller-held digest or proof is needed:

```sh
node brain/bin/call.ts connections "{\"op\":\"succession\",\"action\":\"resume\",\"room\":\"$ROOM\",\"anchor\":\"$TARGET\"}"
```

`resume` only retrieves an already committed delivery, even after expiry. It cannot retire a live source. Before dispatch, each explicit `accept` saves its digest with the same private proof. A retry of `accept` still matches only its supplied digest. `resume` sends all previously attempted digests to that source and checks the returned offer against that set and holder. At 128 distinct attempts new digests are refused rather than evicting a possible commitment. Both ends must support `resume`; older proof-only records require an explicit retry with the reviewed digest.

For an uncommitted attempt, `action:"abandon"` closes that proof at the source before clearing local state and allowing forget. Retry abandonment if its reply was lost. It cannot cancel a retirement. Pause/reconnect or shutdown fences pending writes and replies, not already dispatched effects. Keep both stores and the original source reachable: after retirement there is no writer until delivery succeeds. Admission or verifier refusal or lost storage can prevent recovery. No rollback, offline takeover or automatic failover.

Trust both host implementations, local administration, clocks, one live process per home and durable non-rollback storage. Never clone or restore a stale authority or membership database. Recovery copies fork another ID. The source retains its frozen record locally and cannot host that ID again. This is not consensus or protection from a malicious host.
