# The brain

Start-up, the data store, who did it, the engine, storage failures and the brain triage's store and docs work.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- The brain starts in two parts (2026-11-23, measured against 0.1.13 in a scratch window: first answer 2.7 s to 0.6 s,
  everything loaded 4.3 s to 2.1 s). `brain/src/main.ts` loads only small modules, makes the app ready, seeds the
  topics known from files (and `settings` from `<home>/settings-kept.json`, what the last run published), answers
  `ready` and `watch`, then imports `brain.ts`, which is everything else. A request for a method not registered yet
  waits for `settled()` (`rpc.ts`); a `watch` of a topic not seeded yet waits for it (`follow` in `topics.ts`), and of
  `data/`/`chat/` for the storage (`provideStore`). So `main.ts` and what it imports (`app.ts`, `home.ts`) must not
  import pi. The login shell is awaited only before the first settings, after the conversations are listed. The window
  shares one `watch` per topic among its views (`followed` in `seed/lib/brain.js`), loads `lib/pele.js` and
  `onboarding.js` when first needed, and a publish moves the checked copy into place instead of exporting twice.
  `SPACES_RPC_LOG=<file>` writes a line per answered request.
- Cold start under a second (2026-12-11, branch pulse-spaces-cold-start-1s). Measured with `scripts/cold-start.sh
  <home> <binary> 10`: launch to the first frame drawn after the app says `ready("window")` (sidebar, conversations and
  the place it opened on). Before, median 1.17 s on a fixture home and 1.19 s on a copy of a real app (100 spaces), quiet
  Mac; the window waited for the `chats` topic, which came only once `brain.ts` had imported pi (about 0.45 s of
  compiling) and opened the storage, and every request the window made meanwhile queued behind that one busy Node
  thread. Three changes: (1) the list of conversations and `assistants` are kept in `<home>/chats-kept.json`
  (`CHATS_KEPT`, written by `ChatStore.tell` at each change, at rest) and seeded by `main.ts` like `settings-kept.json`;
  the real list replaces it when it differs; (2) with that list seeded, `main.ts` loads `brain.ts` only once the window
  says it is shown (`brain.shown`, sent once by `src/ready.rs`), or after 1.5 s; a first start (no file) loads at once
  as before; (3) Node's compile cache in `<home>/cache/node` (`NODE_COMPILE_CACHE`, set by `src/brain.rs`, taken out of
  the brain's environment by `compile-cache.ts` so commands do not inherit it, written with `flushCompileCache` once
  `brain.ts` loaded), and the window starts the brain before it makes its window and runtime (`wake_own` in
  `kernel.rs`). After, 10 runs each: 0.51 s fixture, 0.61 s real copy (quiet); run alternately with the old build under
  load 10 to 22: 1.57 s to 0.66 s and 1.92 s to 0.76 s. What is left: Node itself and `ensureApp`'s five git calls
  (about 0.4 s to the brain's first answer), the window's 0.25 s to its first frame, and loading the app's scripts
  (0.07 to 0.15 s). A space's own data (`data/<key>`) still comes once the storage opens, about 0.5 s after the window
  is shown, as before: what the brief called "the last space drawn" is its frame, its data fills in after.
- The app's data keeps no history (2026-11-23). A document is read by taking its newest full copy (`base`) and
  replaying every change (`delta`) after it, all in memory at once, and `app.value` never made a full copy: the
  owner's store reached 7.5 GB in 60,000 revisions, one key 4.7 GB, and reading it ended the brain at Node's memory
  limit, so the app came up blank. Now every write of a value is a full copy (`checkpointWhen: () => true` in
  `data.ts`; a write replaces the whole value, so its delta was as big anyway), and Pi Durable drops a session
  document's older revisions when it stores one (`#clear` in its `storage/sqlite/commit.js`). `setData` stores
  nothing when the value is the one already there, and tells no view. `app.keys` and `app.chats` take a full copy
  every `REPLAY_LIMIT` (64) changes. A key written before this keeps its old revisions until its next write, and
  the file does not shrink without a `VACUUM`: the freed pages are reused. `brain/test/data.test.ts`; on a copy of
  the owner's five largest keys a read went from 4.5 s and 1.3 GB of memory to 13 ms after one write.
  A home from before 0.1.15 is cleaned once, app quit and store saved first, with `brain/bin/drop-history.ts`
  (reads each value as the brain does, stores it as one copy, compares, then `VACUUM`): the owner's store went
  from 8.8 GB to 895 MB in under a minute (2026-11-24). Other installed copies shed history key by key as they write.
- Who did it (2026-11-27, multiplayer): `caller()` in `brain/src/rpc.ts` is an `AsyncLocalStorage` set by `answer(line,
  reply, by)`: "host" for stdio and the local socket, the device id for a sealed connection (`remote.ts`), and `as(by,
  work)` for the brain's own writers (`agent:<chat>` in the data tools, `update:<space>`, `command:<space>/<name>`,
  `addition:<file>` for `brain.call`). Read it before the first await of anything resumed by other work (`chats.send`
  takes it first). `setData`/`addData` keep `{ by, at }` beside the value in the same document (no history, still one
  full copy) and tell the `changes` topic; `data.about` reads it. `Said.by` stamps a message; the turn and its "note"
  step carry it. Devices have `profile` (any JSON up to 16,000 characters, never read by the brain) and a name, both
  changed by the device itself or by the host (`remote.profile`, `remote.name`, `remote.me`; `remote/host` for this
  Mac). Only Rename in Settings › Devices is drawn: avatars, presence and history are the person's to ask for
  (`seed/prompts/app.md`, "Who did it"). `brain/test/remote.test.ts` and `data.test.ts`; the caller test fails with
  the device id taken out of `answer`.
- The agent's sections (`sections` in `agent.ts`) are its instructions, and Pi records every change to them as a
  patch in each conversation's history. Nothing that moves goes in them: no times, counts or "minutes ago".
  Evidence: 2026-11-14, "last ran N minutes ago" in `updaters` made 55 of the 70 patches in the person's
  conversations.
- The brain triage (2026-11-28, branch `brain-triage`, twelve workstreams merged): 111 findings on what the brain,
  kernel, runtime and phone held back from the app, each built as a primitive (a parameter, a hook, a topic, a binding,
  a method) whose default is the behaviour before, with every decision a person might want otherwise in an editable
  `seed/brain/*.mjs` or a seed constant. `seed/prompts/app.md` names each capability where it belongs. The bullets
  below are one per workstream; tests are in `brain/test/` (230 at the merge) and `cargo test --bin spaces`.
- Engine (bt-engine): the pi family at 1.7.0, bumped together and installed for real. One way only: a store written by
  1.7 cannot be opened by 1.5.2 (`task_too_old`), so a person's home that ran it must not get a 1.5.2 build again.
  Hook results are tagged since pi-durable 1.6.1; `additions.ts` keeps the addition API and tags what it gives the
  engine (`brain-hooks.test.ts`). Tool slots can be `sleeping`/`waiting`: a step's `status: "waiting"`, drawn without
  shimmer. Pictures from every tool are fitted by one lazily loaded Photon (`fit-images.ts`, given to `createCodingTools`
  and `createFitImagesExtension`), so `read` shrinks a picture over 2000×2000 instead of refusing it. `data.test.ts`
  fails if a patch of pi-durable appears or `#clear` stops dropping old revisions.
- Store (bt-store): `data.keys` and `data.delete` (`describeKeys`, `deleteData`; a null leaves `app.keys`),
  `app.history` and `app.revert` (a `Spaces-By:` trailer on each publish; `revert` builds the tree with
  `git merge-tree --write-tree` and checks it like a publish), the page bridge's `data.about`, `changes`, `remote.me`,
  `here` and `keep` routes (`pages.ts`; commands, secrets, `agent.run`, history and delete stay out; its server is
  `unref()`ed, or a test importing it hung for 16 minutes), and `checks.json` (`hazards.ts`, matched on the lines a
  publish adds; `off` names only `display-in-state`). Tests: `data`, `history`, `page-bridge`, `checks` (fails if an
  addition gains a way to the gate).
- Docs (brain-triage): every app-facing method of the brain has an `about` (`brain/test/abouts.test.ts` fails for a new
  `handle()` without one, `host.*` and `dev.*` aside; with the abouts taken out it failed), and app.md names the
  methods and topics that were never mentioned (`spaces`, `space-hints`, `space-settings`, `assistants`, `published`,
  `update`, `login`, `brain-additions`, `app.look`, `window.snapshot`, `chat.answer`…). Checked against
  `brain.describe` on a scratch home's brain: 108 methods, none without an about but `host.*`/`dev.*`. The sentence that
  an addition cannot read secrets was false and is gone.
- The brain reads its stdio and `brain.sock` with `readLines` and writes with `line` (`brain/src/rpc.ts`), never
  Node's readline: readline ends a line at U+2028 too, and passes a socket's errors to an interface nobody listens
  to, so a client that disconnected mid-answer (EPIPE) stopped the whole brain and the window with it. Evidence:
  2026-11-17, a script reading the person's 181 data values over `brain.sock` stopped their brain twice; it is
  covered by `brain/test/rpc.test.ts`.
- One window and one brain per home, and a brain that fails comes back by itself. Two brains on one home write
  the same storage: on 2026-11-19 the agent ran `Spaces --version` (an unknown flag then started the whole app), the
  second brain reset a reply the first was still streaming, the first saved one more piece into it, and that
  `pi.live` delta could not apply. Pi Durable ends the Harness on any storage error, so every start failed and every
  conversation and updater showed blank. Now: the kernel takes `<home>/spaces.lock` (`src/home_lock.rs`) and a
  second copy on the home exits; the brain will not start while another answers on `brain.sock` (`recover.ts`);
  unknown `--flags` print the usage; before the storage opens the brain replays the `pi.live` documents and sets a
  delta that cannot apply aside in `<home>/recovered/` (`repairLiveDocuments`, tested in `brain/test/recover.test.ts`);
  a storage error makes the brain exit 75 and the kernel starts a new one (`Brain::supervised`, at most 5 starts in
  5 minutes, then "Spaces stopped working" with Start again), sending it again what it keeps (`KEPT`). The kernel's
  follows use `Brain::watch`, which waits through a restart. In an installed app the brain writes to
  `~/Library/Logs/Spaces/brain.log`. Tried: a second window on a scratch home exits; a planted bad delta is set
  aside at start; a brain killed under a running window comes back and the window draws; six kills end on the
  stopped screen, whose Start again opens a new window on the home.
- `dev.followers` (from `bin/call.ts`) counts the clients waiting on each topic. After a publish the old copy's
  watches stay pending until their topic next changes, then end: the count rises with each publish and falls
  back as topics change. It is not a leak of running loops (`ScriptView`'s drop cancels the copy's tasks).
- A value read inside `harness.commit` is a view of the stored document that ends with the commit (Pi Durable's
  overlay). Copy it out as plain JSON before keeping or publishing any part of it. Evidence: 2026-11-14,
  `addData` spread the old list's records into the list it published, every following `watch` of the key failed
  with "Cannot use a settled overlay", and the space stopped updating after its first record.
- `data_add` (`addData` in `data.ts`, `data.add(key, ...records)` for views and updaters) appends a batch of
  records in one commit, so records added at the same time are all kept; ten concurrent adds kept all ten. It takes
  a batch because each tool call is a model turn: the agent adds what one step found in one call.

## Publishes that disrupt less (2026-11-30, publish sweep)

- `reach(changed)` in `app.ts` says whether a change reaches the window at all and which web pages; a change to
  notes, updaters or `brain/` loads nothing, and the publish tool returns without waiting (0.3 s measured).
- Bursts: a publish within `BURST` (1.2 s) of the last told load announces `window: false` and one delayed
  `window: true`; seven quick publishes loaded three times instead of seven.
- `additions.ts` reloads only files whose sha1 changed: an addition's closures and timers live through a publish.
- `look`/`show` wait only for their own conversation's publishes, not another's updater run (1.4 s look during a
  20 s updater).
- `checkViews` splits more than 12 views into up to four processes, each in an APFS clone of the copy (`cp -cR`;
  the check writes the entry into the folder's manifest, so shares cannot share a folder): 113 views 22 s to 8 s.
- The publish result names a space view that has a `segmented`/`picker`/`searchField` and no `local`/`kept`
  (`forgetful`), so the agent keeps the choice itself.
- Left: exporting the whole tree each publish (0.4 s measured, not worth the risk), and work a view started that the
  swap cuts off (design-12; would mean keeping old copies alive, which was the leak below).

### data.edit (2026-12-03)

Ticks on a phone's shopping list came back unchecked: the space ticked by `data.get` then `data.set` of the whole list,
and a phone sent several taps within a millisecond, so each write started from the same list and the last one undid
the others. `data.edit { key, edits: [{ id, set?, remove? }] }` (`editData` in `data.ts`) changes records by id in one
commit, as `data.add` already did for additions; it is `data.edit` in views, web pages and updaters and `data_edit` for
the agent, and app.md tells agents to use it for ticks, renames and removals. Tried: two tests in `data.test.ts` (the
race lost with get/set, kept with edit), and three parallel `data.edit` calls on a scratch home.

### data.commit (2026-12-25)

Two saves of the same field: the later one won and nobody was told. A change over two keys (the Habits example removing
a habit and its ticks) could be half made. `data.commit` (`commitData` in `data.ts`) compares what the caller read and
makes every write in one `harness.commit`, or writes nothing and answers with what is there now. It shares `appended` and
`edited` with `addData` and `editData`; the old methods stay as they were, so an older paired brain still takes them and
refuses the new one by name. A tolerated no-op stays one (an edit of a missing record); an insert whose id is there is a
conflict, because the other writes usually depend on it. `shown.ts` checks every key named, compared ones too, and again
before a conflict is told. JSON drops an undefined field, so the wrappers send it as null: left out, an expectation
would silently be none. Co-edit links now queue one sealed batch (see 2026-12-26 below).
A commit can change more keys than `changes` keeps, so `shares.mjs` sends all of a link's keys when it missed some; it
also looked only at the last 16 of 32. Tried: `data.test.ts`, `shown-gate`, `updates`, `page-bridge`, `shares-reconnect`.

### A stored list reached views as null (2026-12-11)

After a restart, an addition could be the first reader of `data/<key>`. Its `brain.follow` used `wait`, which
created a null topic at revision 1. A window's later `watch` skipped loading the stored value because `loadData`
saw an existing topic. This was not a settled overlay: the watch succeeded with null. Additions now use the same
`follow` as windows, which loads stored topics before waiting (`brain/test/addition-follow.test.ts`).

Scratch check: `data_add` and `data_edit`, then three publishes changing home and a following addition kept all
25 rows. Restarting with that addition before opening the list gave 25 stored but 0 drawn. A no-op edit left it
empty; a real edit restored it until restart. With the fix the same home drew 25 on first read, after three more
publishes and after another restart, without writing the list.

## Connections (2026-12-11)

Independent homes share a workspace without using device pairing. `brain/src/connections` owns the SQLite record, role and allowance checks, direct TLS listener, execution and local connection registry. `brain.ts` loads it only after opt-in and exposes one host-only command and a read projection. `SPACES_HEADLESS=1` in `main.ts` keeps the normal private socket alive after stdin closes. Keep this separate from remote.ts. See [protocol and verification](../connections.md).

2026-12-11 · Spaces separates Session (native clients and brains) from Client (brain-owned listener, replicas and authority). A standing approval is local, not part of a remote snapshot. Job acceptance and reply are separate fenced writes. Reporting keys have no member identity or read access. Recovery forks a new room without restoring permissions. See [the operating limits](../connections.md) and `brain/test/connections-live.test.ts`.

2026-12-12 · Private collections are outside the common room snapshot, with separate read/write/projection budgets, optional per-key leases and revision checks. Replacing read invalidates dependent grants. Inference rechecks authority after asynchronous model selection. Recipes belong to the local connection; keep event transforms in host-private storage, never the serialized room. See [Connections](../connections.md).

2026-12-12 · Connection anchors are local, random and stable until forgotten. Never use an invitation's room ID alone to resolve a placement. `pack` serializes only wire fields; including local metadata broke client restart at the invitation length limit. Session epochs fence job acknowledgement across pause and reconnect. External admission is an optional additional incoming check; see docs/connections.md for its socket contract and persistent configuration. `connections-live.test.ts` exercises outages, restart, delayed acknowledgement and slow collection projection.

2026-12-12 · Losing a join reply must not lose membership. Session saves a holder before redemption; the optional verifier binds identity in the join transaction. A pending read is not a cache lease. Host output and receipt commit together after rechecking authorization. See docs/connections.md and brain/test/connections-live.test.ts (simulated verifier, connection drop, database restart, cancellation and epochs). The standalone navigator is optional client/navigation.ts. With shared examples and that entire client UI removed, three scratch processes passed scripts/components-check.mjs --bare.

2026-12-12 · Use descriptive names for the connection protocol, storage, RPC and topic (`connections`), agent tool (`connected_space`) and invitation text (`spaces-invite:`). See [source preview migration](../components.md#moving-an-earlier-source-preview). The SQLite format and membership credentials are unchanged.

2026-12-12 · Local file publishing and publishing a team draft are exclusive modes. The latter requires `shared_draft` on the calling agent in addition to `publish`. Resolve a placement from the active anchor and validate the standard local wrapper, never parse a destination from it. Identify a proposal from its transaction, not the last draft in a refresh: two agents may share the same member, revision and clock. A later read can supersede an earlier one without erasing its write receipt. Run `SPACES_KERNEL="$PWD/target/debug/spaces" node scripts/connections-acceptance.mjs --placed` (also exercised with `seed/brain` absent in an isolated copy), plus `node --test brain/test/connections-live.test.ts` for dropped confirmation and inverted reads. See [architecture limits](../architecture-status.md).

2026-12-12 · Keep a grant’s original deadline: renewing a proposal or claim must not extend an existing approval. A question and selected evidence are separate from the model budget. Check again in the result transaction, not just before it. The hosted task client persists the operation before dispatch and refuses an older authority without disclosure support. See [grant boundaries](../connections.md#narrowing-a-grant), `connections-live.test.ts` (injected clock, controlled runtime, real loopback transport), and `scripts/connections-acceptance.mjs --authority` with optional editors removed. The host trusts local administration, not proof of human presence.

2026-12-12 · Portable inspection is two fresh reads around one disposable evaluation, not a flag on a write. In `connections/guest.ts` freeze the guest clock (including the PRNG seed), supply replayable temporary IDs, and check the returned promise with the worker’s VM handle. `portable.test.ts` changes authority between reads; `connections-acceptance.mjs --inspect` exercises a restricted synthetic agent without the optional examples. See [the boundary](../connections.md#inspect-a-portable-interaction).

2026-12-12 · Authorization to send, confirmation of an outside effect and permission to deliver output are distinct.
An unusable answer or a disconnected caller cannot erase a confirmed effect. Conversely a host reservation is
not a provider confirmation. Keep scoped entries out of the common document and narrow their current readership
rather than restoring the original approval list on completion. `scoped.test.ts` covers these boundaries and
`connections-acceptance.mjs --actions` interrupts the authority after an independent write. See [the contract](../connections.md#scoped-actions-and-individual-records).

2026-12-12 · A hosted text loop is not a personal agent session. `connections/setups.ts` records the start and spends each turn before handing it to the shared adapter. Keep derived-input approval separate from exact output release. A repeated request can return progress, so even that path needs disclosure verification. Fence outstanding replies on permission loss and offer replacement without serializing unrelated operations. A cancelled provider may ignore its signal: release the slot and also check the original cancellation token on late continuations. `hosted.test.ts` holds actual TLS replies and tests both sides of those races; `connections-acceptance.mjs --hosted` removes the editable additions from every home.

2026-12-12 · Model access for personal runs is a separate grant from reviewing a workspace task. Check the link before sending selected input and again on delivery. Reserve once, debit once at authorized dispatch, and recheck when the adapter constructs the payload. Listener stop aborts active inference. `borrow.test.ts` holds TLS replies, changes membership and checks verifier continuity. A model receipt says nothing about whether a local tool ran.

2026-12-12 · One home can be a scoped member, lender, dependent tool authority and future successor at once. Check the original local anchor even for collections; fence replies after membership loss. Reserved effects and completed disclosures have different recovery rules. Retirement needs a durable proof, digest and retained connection on the recipient before the old writer goes away. Exercise the [six-home trial](../relationships.md) with the editable examples removed.

2026-12-12 · Numeric presses could dispatch a different handler on redraw. `Session.view` now binds the draw, device and current grant, then the source checks the final room revision. Keep `connections` host-only. A paired window uses only `connections.view` on a verified published placement. An older authority or unidentified write grant is not sufficient. `portable.test.ts` covers concurrent clicks, time-dependent actions, renewal, lost replies and replay. See [the boundary](../connections.md#publish-one-design-for-different-windows).

2026-12-12 · Personal lists consume only the settled success path of Session.refresh, not emit (also called on local edits and cache changes), and cannot turn a failed private save into a connection denial. Keep the revision and the full result in the same local write. The connection topic carries no rule or private list; the editor reads them via a local-only method. See [protocol and limits](../connections.md#private-lists-from-a-connected-space).

2026-12-12 · A direct source shares the listener, not membership. The single-use offer and the holder
use different keys. Refuse direct offers on installations requiring membership admission or verification.
`connections/source-home.ts` maps only the original's operations. `originals.ts` records the request before
acting and checks the current rule again before dispatch. Compare the reviewed version inside the data
transaction, after the last asynchronous read. An updater cannot join an unrelated run. Disconnecting cannot
undo a command once dispatched. Test with `node --test brain/test/source-access.test.ts`.

2026-12-12 · Edit requests are not a new permission. Store the reason under a private operation
receipt, never on a space, task or audit event. The local owner decides against the reviewed
revision and calls the existing space grant logic inside the receipt transaction. Test rollback
by refusing the receipt write after granting, and check a previously drawn action at the exact
source deadline (`brain/test/edit-requests.test.ts`).

2026-12-13 · [Disconnect impact](../connections/dependencies/README.md) is a local query, not another replica.
Keep rules out of watched topics and model input. A redirect rechecks the target and the pin inside the edit
guard. Private list replacement binds both old and new results to the preview; never carry checkmarks or
revision cursors across sources just because record IDs match.

2026-12-13 · A selected draft is not an edit of its parent. Use a distinct recompose operation so an older authority cannot silently treat it as an ordinary proposal. Keep derivedFrom on the new draft, require its own exact approval even with blanket permission, and return the transaction's proposed ID. See connections.test.ts.

### Local task clients (2026-12-13)

The incoming [MCP adapter](../external/README.md) is not the outgoing model client. Keep its three tools
separate from management, device pairing and connection grants. The access ledger is a private durable document,
not app data. A decision saved before or after a separate append would lose or duplicate a task after a crash.
The addData guard can therefore consult the transaction and commit a receipt alongside the append.
external.test.ts restarts after SIGKILL and races two approvals. The host page watches only a revision;
the list of clients and exact eligible records comes from host-only inspection.

### Local record recovery (2026-12-13)

Keep app.value newest-only. Recovering a single deletion does not require replaying full lists.
data.ts writes inverse record information in the same commit, in separate host-only, checkpointed
app.recovery and app.recovery.rules documents (limits in seed/guide/data.md). No data key, topic or
model tool exposes the journal. Startup and hourly sweeps plus reads and recording prune expired entries.
Record history is deliberately bounded even across keys; serialized payload limits do not include SQLite
overhead or pages available for reuse. Each retained write rewrites the bounded journal, so keep high-rate
feeds out. The restore receipt hashes the exact selected effect, not the whole list; recheck it in the
write transaction to preserve intervening unrelated edits. See brain/test/data.test.ts for restart, stale
preview, newer field conflicts, null vs absence, privacy, clear, expiry and storage under repeated writes.

### Duplicate review (2026-12-14)

Record recovery reads the list owner's relative duplicates.json rule from the live tree, never
a caller-selected file. Compare, separate and merge share one candidate scan. A receipt binds
the rule and both full records, not the rest of the list. The host checks it again inside the
write commit. Never split the merge into two ordinary history entries: trimming could keep
only half an undo. One entry holds both originals and the survivor, or the whole write fails.
Undo consumes it, refusing a reused ID and reverting only fields still at the merged value.
See data.test.ts and seed/guide/data.md for bounds and examples.

2026-12-15 · Check the current writer on both preview and restore. A connection can replace
a list without changing the selected effect, so a valid receipt alone does not establish ownership.
The regression in data.test.ts replaces the survivor between preview and undo.

### 2026-12-15 · Keep the workflow out of the protocol

A default in seed reaches existing homes too. Check both the visible controls and the verbs
accepted by the host. The private record transport stays; the calendar exchange does not.
[Interval arithmetic](../examples/intervals/availability.mjs) is a source-only example, tested with
`node --test docs/examples/intervals/availability.test.mjs`. Portable batches edit one declared
boolean, never infer an owner. Pre-release sharedList declarations need an explicit flag and label.
Do not reinterpret them as consent to a different write.

[External access](../external/README.md) requires a personal declaration and a separate grant.
Do not resolve just a space ID at approval: a renamed field could redirect a pending append.
The two-home test covers independent field shapes, wrong targets, crash recovery and revocation.

2026-12-19 · data.test.ts checks that a second patch keeps the first patch and cannot resurrect a removed record.

2026-12-19 · history.test.ts checks later independent and conflicting edits. A temporary inverse commit gives Git 2.39 the same merge base.

2026-12-19 · data.test.ts races ten inserts. A losing first open reads the winner and applies the ordinary reopen edit. Generic append is unchanged.

2026-12-19 · data.test.ts closes and reopens SQLite between an accepted delivery and replay. Receipts use the relay room stream and sequence, not visitor-chosen ids.

2026-12-19 · The durable document definition needs an explicit base policy even for write-once records. Verify with typecheck as well as SQLite restart.

2026-12-21 · Native checkpoints use a small harness-only patch, not a storage patch. data.test.ts now limits the
exception to those three harness files and still checks actual revision retention. See models-and-tools.md.

### 2026-12-21 · Sequential tool rounds

Spaces defaults `engine.toolExecution` to `"sequential"` in `engineSettings`, even for missing or invalid
configuration. Earlier builds dropped the field and inherited parallel execution. `"parallel"` opts back in,
except when a tool declares `executionMode: "sequential"`. This orders one reply's calls, not separate chats or
calls made inside a script. `runs.test.ts` checks configuration. In a two-call harness trial, the second slot
had no task ID during the first call by default, and had one with the parallel override.

## Native multiplayer (2026-12-21)

A replacement snapshot loses concurrent edits; undoing it can erase another device’s work. A managed object remains the original app.value. Its bounded gesture journal, grants, receipts, conversation and model reservations are metadata, not ordinary data reads. Apply gestures to a detached copy in one transaction. Reject overlaps; never resolve one by bumping a draft's revision. Only a value change wakes data followers. Public messages use a separate sequence. A shared question reserves a turn before tool-free inference; the ordinary transcript never enters the prompt.

brain/test/multiplayer.test.ts exercises overlapping paths, UTF-16 splices, lost acknowledgements after reopening SQLite, device-specific undo, permission changes and synthetic assistant dispatch. The adoption contract and limits are in seed/guide/data.md. No installed space is opted in automatically.

2026-12-26 · `device()` alone credited a window for its agent’s edits. Multiplayer now stamps `caller()` and, for
non-window writers, `via` (the granting device). Match both on receipts, undo, messages and presence; revoke by
device. No rewrite of old window receipts. Only a separate `multiplayer.agentGestures` choice can target an agent
receipt by author, ID and revision. `multiplayer.test.ts` uses SQLite and loopback pairings with colliding IDs.

## Paired desktop offers (2026-12-21)

A side is a reusable directory, not an identity. Bind personal requests and cached sessions to the pairing,
and authorize by the authenticated device at the source, including for devices shown everything. See
[desktop offers](../../seed/guide/desktop.md). Host-only policy, proposals and receipts live outside shared
data. A request reserves its ID before dispatch; restart never replays running jobs. Unsharing deletes the
offer. The standalone Docker backend uses a fresh CLI config to avoid inheriting proxy credentials.

Run brain/test/desktop.test.ts with TEST_DESKTOP_HOST pointing to a matching native executable for real headless
validation. TEST_DESKTOP_SOCKET and TEST_DESKTOP_IMAGE opt in to disposable local Linux jobs (cgroup v2).
The default run uses loopback, two temporary homes, a stand-in validator and no daemon.

### Project-backed compute (2026-12-21)

A disposable job need not start empty. Source setup snapshots regular files or selected Git blobs at a pinned
commit, checks the preview digest again and stores an offer-specific working copy. Host paths never enter the
job. Image runners are conveniences, not permission boundaries. The project transport in isolated.ts uses Python
inside the container; scratch must allow execution for selected executable scripts. Test it with a real image,
not just a mocked runner. Save only named paths on normal program completion (including failed tests), in one
SQLite transaction with the receipt. On revoke keep saved work for source review but discard access. There is
no write-through or automatic integration into a host repository. See [the configuration guide](../../seed/guide/desktop.md).

2026-12-22 · Undoing several of your own steps on one field, newest first, was refused: the undone step and its undo
both counted as later changes. A pair that cancels out is now skipped in `gestures.ts`, except for text, which still
shifts through both. An undo that was itself undone no longer cancels, and another device's change still conflicts.
`multiplayer.read` tells only the source's own window which devices may write, so a picker can show them. Tried with
two paired scratch windows on one whiteboard: a shape arriving while another was drawn, undo and redo on each side,
the source stopped and started with drawings waiting, and access removed during a gesture. Not on physical devices.

2026-12-22 · A Co-edit link replaced a whole object with `data.set`, which a multiplayer object refuses, so a visitor's
changes to one were lost. `shares.mjs` now sends only what the visitor changed as gestures, fitted again on a conflict,
as the source computer. Tried on a scratch home against a managed whiteboard, without a real browser link or the relay.
`brain/test/shares-rules.test.ts` covers the changes and their limits.

2026-12-23 · `data.add` skips a record that is already in the list with the same id and the same content: a watch that lost the answer sends again. Another record with that id is still added.

2026-12-25 · Undo in `gestures.ts`: when every later change of a field was itself taken back, the undo applies as it is, for text too; before, two of your own edits of one text could not both be undone. Found with tear (github.com/anomalyco/tear) and property tests; the same campaign found nothing in the data store under overlapping calls, the chat patches or the script merge.

2026-12-26 · A link used to refit a visitor’s change after a conflict. `seed/brain/shares.mjs` now compares the
fields or paths seen at the gesture, not delivery, in `data.commit` (whole-value guard on the exact snapshot used
for a patch). One managed object gets at most one gesture, never split or retried. Check every comparison and
write before reading. Narrow the picked list on acknowledgement and conflict too. Retry only a failed internal snapshot
comparison, at most three times, with the original visitor guards. A final separate object set with `withResult:true`
stores the actual changed keys in the transaction, excluding itself. Co-edit carries this result alongside the
sequence and digest of the opened request. A pending gesture records its id first: on interruption check `mine`
as the same visitor before comparing again. Collect uses `data.deliver` with the digest, retaining older receipts. `brain/test/shares-reconnect.test.ts`
uses isolated visitor contexts, sealed socket messages and SQLite; `shares-rules` checks one-gesture limits.

2026-12-26 · `paired.ts` shares one outstanding watch per session and (topic, revision, epoch). A caller leaving detaches locally. Even with nobody left, that one watch waits for a change or disconnect; cancelling it at the source could cut off other calls on older peers. A sealed error proves an address just as a successful answer does. Both ends assemble split frames once, at the same size limit. Ordinary requests time out after 20 seconds without incoming bytes on that session, watches never do. See [passing on spaces](phone.md#2026-12-26--passing-on-spaces).

2026-12-26 · `drafts.ts` keeps unsent prompts in `drafts.json` by destination, outside space data, chat entries and recall. A topic carries only a wake-up. Read and save check the actual caller; `shown.ts` checks again on delivery. Each window sends edits in sequence, with the version it started from. The atomic replacement includes its receipt: replay after a lost reply must not resurrect a sent copy. `drafts.test.ts` exercises restart, conflict, private reads and the unchanged uploads mirror.

2026-12-26 · Drop a writer’s receipt on unpairing or after 30 days without a save. Check at startup, pairing changes and writes. Older numeric receipts get 30 days from upgrade. Keep one high-water mark: the greatest revision of any dropped receipt. A writer without a receipt must have read at least that revision before its first attempt. Retries keep that original revision. An ambiguous retry returns `expired` without changing the host; the window keeps unconfirmed words locally with a warning instead of replaying them. A never-attempted offline edit gets its revision on reconnect.

2026-12-26 · Co-edit keeps 32 decisions per room in `shares/<id>/receipt`, newest at the top so `withResult` still records the exact success with the writes. A replay of an add followed by an edit used to duplicate the row. Return a retained decision by sequence and digest or report an unknown outcome below the high-water mark. After a gesture, check the visitor’s own `mine` if saving the decision fails. If unreadable, close without `took`: a later acknowledgement would drop that admission too. Tested with lost answers and injected failures in `shares-reconnect.test.ts`.
