# What disconnecting East studio changes

[Before](before.jpg) · [Disconnected](paused.jpg) · [After redirect](after.jpg)

The native window opened all three references: Production calendar (a pin), Assignments
(a Compact layout), My morning list (an assignment rule). Disconnect left all three in place.
Redirecting only the calendar to West studio left two dependencies. After restarting the personal
home, opening the same sidebar row showed West studio’s live assignment. The other pin still
pointed to the original West schedule. No new invitation, data import or grant.

The inventory reads registered local references, not arbitrary scripts or history. New Chat
can ask by exact name or anchor without sending a query to the sources. The synthetic model
tested tool routing, not language understanding. A connected status is not a network health check.
See [controls and limits](../../../seed/guide/connections.md#disconnecting-a-source).

## Repeat

From the repository root with Node 24, brain dependencies installed and a matching debug kernel:

    SPACES_KERNEL="$PWD/target/debug/spaces" node scripts/connections-acceptance.mjs --dependencies
    node --test brain/test/{dependencies,source-*,personal,portable,connected-refresh,connections-live,connections}.test.ts
    npm --prefix brain run typecheck

Use a short scratch path for Unix sockets. This trial kept all three homes inside a long worktree,
so the local harness used shorter home directory names and the socket tests shortened long socket
filenames. No external accounts, hosted models, real recipients or device pairing. The native captures
are from a separate run with the same fixture and actual input. The tests also exercise a standard
installed placement, two whole-brain connections, permission loss before commit, duplicate names,
layout conflicts and a changed checkmark between list preview and replacement.

## Local result

```text
Before: 1 pin, 1 layout, 1 private list. Stale review refused. Synthetic tool saw counts only.
After restart: 2 left on East; moved pin and untouched pin live on West. Private note and last list intact. No pin content, private rules or checks transferred.
ℹ tests 93
ℹ suites 0
ℹ pass 93
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 13710.776083
Type check: exit 0. Native views: 30/30 rendered without error.
```
