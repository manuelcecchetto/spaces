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
