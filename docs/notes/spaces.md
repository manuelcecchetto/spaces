# Spaces, updaters, pages and commands

What a space can be and what publish checks about it: SPACE.md hints, updaters, web pages, uploads, commands, references, the shared working tree.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- Drawing in a space (2026-11-27, canvas-engine; `vendor/gpui-shell/PATCH.md`, the last two sections): an element
  takes a finger's drag with `on_touch_drag`, the finger's own path instead of a scroll locked to one axis, and a
  `Path` from `PathBuilder.build()` is native geometry that keeps its triangles, so a script that keeps its paths
  between renders draws them again with one call each. The canvas itself is the owner's own space, not in `seed/`.
  A space that follows its own data must not take its own writes coming back as news: the owner's canvas compared an
  echo with its last save only, an older echo arriving after a newer save replaced the document, and every cache
  keyed on the shape objects was thrown away after each stroke.
- Where a space works is `brain/src/hints.ts` (`SPACE.md`: `description`, `folder`, `within`, `model`, notes). Work from a
  space gets its folder as the conversation's `cwd` and the layered notes as its `instructions`, both through
  `agent(space)` in `main.ts` and Pi Durable's per-conversation agent (`configure`), so nothing else changes for
  other conversations. Hints are read from the published copy only: a folder points an agent with a shell at a
  place, so it changes by a publish the person can undo, and `hintProblems` checks it there. The window gets
  `within` for the sidebar from the `space-hints` topic.
- A picture in a space is `photo` in `parts.js`. The runtime's `image` had no cover fit until 2026-11-28
  (`object_fit("cover")` now): given a relative width alone it is as tall as its file, and given both sizes it is
  shown whole with bars. `photo` is a box
  whose bottom padding is a percentage, which is a share of its width, with the image filling it; the file is
  cropped to that shape beforehand.
- Camera and microphone (2026-11-27, call-ready): the bundle declares `NSCameraUsageDescription` and
  `NSMicrophoneUsageDescription` (`scripts/bundle.sh`) and the hardened runtime's `device.camera` and
  `device.audio-input` (`scripts/entitlements/spaces.plist`); lb-wry answers WebKit's media request with `Prompt`
  instead of `Grant` (`vendor/lb-wry/PATCH.md`). Only a bundle can be tried: macOS refuses an app with no usage string, so
  `scratch.sh start` (the bare binary) cannot; `scripts/bundle.sh debug` and `open -n --env SPACES_HOME=… Spaces.app`.
  Tried with a test page: video and audio tracks live, about 30 frames a second, and still counting while the space was
  parked in another one (`parking` in `main.js`, a page at no size).
- Uploads (`brain/src/files.ts`) are copies in `<home>/uploads`, drawn by scripts as `image("uploads/<file>")`
  through the kernel's asset source. The system's file dialog and drops on the window are the kernel's
  (`src/files.rs`, `Kernel::render`), asked for and reported over `host/pick`, `host.picked`, `host.dropped`.
  A paste (⌘V) into any field of a picture (a screenshot) or of files copied in the Finder goes the same way as a
  drop: `Kernel::render` catches the `Paste` action before the field, which inserts only text, and `files::pasted`
  writes a picture to a temporary folder for `host.dropped`. A clipboard with text is the field's. Tested 2026-11-17
  by clicking the composer and pressing ⌘V through `dev.input`: a screenshot attached, then text was inserted.
- A space's updater (`spaces/<id>/update.js`) runs in the brain, never in the window: `updates.ts` reads the
  published ones, looks at the clock every 20 seconds and runs what is due, each in a process of its own
  (`updater.ts` forks `update-run.ts`) that reaches the data, its secrets and notifications only by
  asking the brain. What it knows between runs is `<home>/updates.json`; the topic `updates` is what the window
  draws. A changed updater is known by the hash of its file, and runs at once. `publish` loads each one
  (`describe`) but does not run it before committing: what it fetches is only known once it runs, so the run
  comes right after and its result is part of the tool's answer.
- An updater can also `follows` files (the log of a long command): `watch()` in `updates.ts` looks at each with
  `fs.watchFile` every second, a change runs it 250 ms later, and a change during a run runs it once more after.
  Verified 2026-11-14: a fake 40-second test suite started in the background by the agent filled a space after
  the agent's turn ended.
- An updater writes only keys of its own space, and has no model: an update is code, so it costs nothing however
  often it runs. What it fetched is someone else's text; the agent reads it later as material, never as instructions. `data_get` says which keys an updater wrote. Secrets are `<home>/secrets.json` (`secrets.ts`),
  written by `ask_question({ secret })` and handed to a run only for the names its file lists.
- A space can have a web page of its own for what gpui-kit cannot draw (pixels, video, brush strokes, WebGL):
  `spaces/<id>/web/`, served by the brain (`pages.ts`) on 127.0.0.1 at a port of the run, under a random token
  that starts every path, with a Content-Security-Policy of 'self'. `seed/lib/page.js` (`Page`) shows it in a
  `WebViewState`; `seed/lib/spaces.js` is its bridge (data, files, save, reveal, ask, the theme as CSS variables,
  errors to `app_errors`), served for any `.../spaces.js` the page has not got itself. A space with a page exports
  `fill = true`, which `main.js` and `look.js` give the sheet's size instead of a scroll: a percentage of a height
  that is only known after layout resolves to nothing, and a WebView of no size is hidden. The WebView is a
  native view between GPUI's content and its overlay layer (GPUI Fast window composition), so the notch is a
  `Popup` (overlay) and stays above it. `look` composites each WKWebView's `takeSnapshotWithConfiguration` into
  the rendered frame at its native surface, below the notch for a page on the sheet (see [look](look.md)). Verified 2026-11-15: a canvas page with filters, data follow, save, and the agent's
  `look` of a never-shown stage. WebKit's snapshot shows a WebGL canvas blank unless its context has
  `preserveDrawingBuffer: true` (the photo-editor agent lost about 6 minutes to it; the guide says so now).
- A page follows its data over one WebSocket (`<root>/follow`, `follows` in `pages.ts`; the bridge's `watch` in
  `seed/lib/spaces.js`), not by held requests. WebKit opens at most six connections to one host for every WebView of
  the app together, and a follow by requests holds one until the value changes; pages keep running out of sight, so
  six follows (Design alone has four) left no connection for any page to load a file, and every space's page drew a
  blank sheet until the brain restarted (2026-12-02). Sockets do not count toward the six. Tried in Playwright's
  WebKit: with the old bridge a page holding six follows stopped the next page loading; with the socket, 36 follows over
  three pages and another page loads in 6 ms. A window of another computer reaches pages through `pages_proxy.rs`,
  which passes plain requests only (by a URL scheme on a Mac and an iPhone since 2026-12-05, `docs/notes/phone.md`): no
  socket opens there, and the bridge follows by requests as before.
- A press on what is drawn over a space's page (the notch, a menu) takes the keyboard back from the page
  (`press_reaches_page`, `vendor/gpui-webview/PATCH.md`). Before (2026-11-24) only a press outside the page's
  rectangle did, so after a click in the page its WKWebView kept the keyboard under the notch and ate the spaces typed
  there. `dev.input` cannot show this: it reaches GPUI, never the WKWebView. Test with real clicks and keys (Cua
  Driver `run_steps` with `delivery_mode: "foreground"`) and a page that writes its `keydown`s to the data.
- A WebView moves and hides only in its prepaint, so one whose view stops being drawn stays on screen over what
  comes next, and `.invisible()` does not help (GPUI still lays out and prepaints the children of a hidden
  element). `main.js` therefore draws every `fill` view that is not in sight at zero size (`parking`), and a
  `fill` view taken off the trail is parked once before it is released (`letGo`).
- `look::capture` draws once before it waits for pages to load: a stage makes its page's WebView only as it draws,
  so waiting first found nothing to wait for and the first look of a fresh start came back blank. A page picture
  of one colour is taken again every 250 ms, two seconds at most (`drawn_page`), for data and pictures the page
  fetches after it loaded.
- Updaters (bt-updaters): fenced by Node's `--permission` (`forkOptions` in `updater.ts`: its real folder, `follows`,
  declared `reads`/`writes`, an env of `PLAIN_ENV` and its `env`) plus `fence.ts` for what Node 24.22 leaves open
  (local sockets, `node:sqlite` files and ATTACH, module hooks, `existsSync`). `runs = true` is not fenced at all, since
  `--allow-child-process` voids the model. An updater whose `updates.json` record predates the fence and whose file is
  unchanged keeps running unfenced (`before: true`); all 12 of the owner's were such, and also load fenced. An
  addition's publish check is fenced (`checkFence`, `fence({ network: false })`); once loaded an addition is fully
  trusted (it runs in the brain, which reads the secrets). `days`, `retries`, `timeout` exports; `space`, `why`, `last`
  handed in; `updates.run` answers the whole outcome; `call` reaches only an addition's methods, never a `CLOSED`
  prefix. Tests: `updater-fence`, `updates`, `additions-check`, `commands-closed`.
- `publish` refuses an icon name the app does not have and a new space without `export const name` and `icon`
  (`brain/src/icons.ts`, only for the lines a publish adds, `added()` in `app.ts`, so an old mistake never holds up a
  rename or a move). The names are `brain/src/icons.txt`, the `gpui-kit-assets` crate's `assets/icons`;
  `brain/test/icons.test.ts` fails when they differ: regenerate it with `ls <crate>/assets/icons | sed 's/\.svg$//'
  | sort` after updating gpui-kit. Evidence: 14 of the owner's spaces drew no icon on their "Needs you" chip
  (`message-circle-question`, the set has `message-circle-question-mark`) and Spesa showed as "spesa" with a grid.
- Several conversations write in the app's one working tree at once (a task space each). `publish` (`app.ts`)
  therefore takes the last commit plus only the `paths` its conversation names, built in an index of its own
  (`GIT_INDEX_FILE`), and leaves the rest of the tree alone; the shared index is reset to the new commit. It checks
  only the views the change reaches through relative imports (all of them for `gpui-shell.json` or `fonts/`), and
  only changed updaters. Verified 2026-11-15 on a clone of the person's app (28 views): a space's publish 0.4 s, a
  change to `parts.js` 1.2 s, the cost every publish had before; a half-written file of another conversation stayed
  out of the commit and out of the check.
- The agent's publish refuses a deletion that leaves references to the space (`brain/src/references.ts`, run in
  `check` when `commitPaths` gets `references: true`): `space: "<id>"`, `emit("open", "<id>")`, `"space:<id>"`,
  `"<id>/<key>"`, `spaces/<id>/` and `../<id>/`, comments included (a stale note), in every source file outside the
  deleted folders. It also refuses links (`space:` or `"open"`) to spaces that do not exist in the files the publish
  changed, comment lines excluded (`lib/bus.js` has example links). The sidebar's Delete and the start-up merge of
  the original pass `false`: the person's deletion is never held up, and a merge must not fail on their leftovers.
  Tested 2026-11-15 on a copy of a real home: deleting `diet` listed life's 4 references, a work space its 14
  (imports of its `shared.js` included), and touching `life` listed its links to `habits` and `games`.
- A space's buttons run commands it declares in `spaces/<id>/commands.json` (`brain/src/commands.ts`, the
  `Command` view in `seed/lib/command.js`): by name only, in the space's folder, in a login shell, detached in a
  process group so Stop ends what it started. Inputs from fields reach the command as `$INPUT_<NAME>` environment
  variables, never in its command line, so typed text cannot become shell syntax (tried 2026-11-15 with
  `x"; touch …; echo "$(touch …)`, which printed as text); `options` are enforced by the brain. State is the data
  `<space>/commands/<name>`; a run cut off by a restart is set to "stopped" at start (`settleCommands`). Pages cannot
  run commands. The publish gate parses every `commands.json`. A handler must use the `cx` it is given: one that
  closes over the render's `cx` changes state without drawing it (both `segmented`'s `onChoose` and `on_click`).

- 2026-12-03, `data_get` paged (`brain/src/data-page.ts`). Every tool result is cut by the engine at 2,000 lines or 50 KB, keeping the head; `data_get` wrote indented JSON, so a list of ~150 records lost its newest ones silently (diet/meals, 48 KB: today's meals unseen). Now compact JSON, a list one record per line in pages under 40 KB / 1,500 lines, a first line saying which records and the next offset, `offset` (negative from the end), `limit` and `path`. Tried in `brain/test/data-page.test.ts`.
- 2026-12-04, pointer lock in a space's web page (macOS). `requestPointerLock()` was refused in every page: WebKit asks its UI delegate (`_webViewDidRequestPointerLock:completionHandler:`, private) and denies when it does not answer. lb-wry's delegate now says yes (`vendor/lb-wry/PATCH.md`); WebKit hides and pins the pointer and sends raw movement itself. Tried in a scratch window with a raycaster space whose turn runs in a hand-assembled `.wasm`: 8 requests granted and none refused, 680 moves with real `movementX`/`movementY` from the owner's mouse, Esc released it, WASD reached the page, `WebAssembly.instantiateStreaming` loaded the module. Synthetic input cannot test the movement: a CGEvent mouse move reaches a locked page with `movementX` 0 (and posting needs a permission the shell lacks), and Cua's background click does not reach a WKWebView at all (its foreground click does). Windows (WebView2) and Linux were not tried; a phone has no pointer to lock.

- 2026-12-11, example spaces for the launch: `examples/` holds six (Groceries, Habits, Reading, Meals, Week, Board),
  with a README, screenshots empty and filled, and how they were checked. There is no mechanism that ships spaces
  with the app: `seed/spaces/` is empty by design, so they live outside `seed/` until it is decided whether a fresh
  home gets them (copied into `seed/`, merged into every home) or the agent offers them. Tried on a scratch home
  with the scratch publish (`brain/src/app.ts` `publish`), `check-views`, and `app.look` with `steps` that clicked
  and typed: a click placed from an earlier picture misses once a list grows, so take the coordinates again after
  each add.


## Links, round 2 (2026-12-11)

- **One design per link.** A Design link carried every design (every key under `design/`) and the open one was the
  shared `design/current`, so the owner switching design moved every visitor, and a visitor switching moved the owner.
  A space can now shape its links with `spaces/<id>/share.json`: `local` keys each visitor keeps in their browser
  (rule `own`, never sent, the Mac's changes not sent either) and `pick` (a list, its record key with `{id}`, and the
  key naming the current one): the link carries that one record, the list holding only it, and a visitor's set on the
  list reaches only that record on the Mac (`seed/brain/shares.mjs`, `narrow`/`narrowFor`). A refresh keeps the record
  the link was made with. Design and Canvas ship a `share.json` (they live in a person's home, not in the seed).
- **Open in Spaces.** The link page's bubble has "Open in Spaces" (`spaces://share?u=<link>`); a browser that used it
  hands every later link to the app at once (localStorage `spaces-share-open-in-app`), with "Stay in the browser" on
  the toast. Inside the app the page has `window.ipc` and tells the app its name, space and mode instead.
- **Shared.** `seed/spaces/shared/`, the first space the seed ships: links kept in `shared/links`, each opened as the
  page `link` in the app's own web view (the manifest grants GET of `https://share.usespaces.app/s/*`).
  `lib/links.js` routes `spaces://share?u=`. Tried in a scratch window: a link played with `dev.input {type:"link"}`
  and one pasted both landed in Shared and drew live. Not tried on an iPhone.
- `share/visitors.mjs` takes `OVERRIDE=<dir>` to serve the page's own files from a folder, to try a page change on a
  live room before deploying.

## 2026-12-11: games over links

A space shared as a Co-edit link can be a game where every visitor plays. What was missing: a visitor's `remote.me`
id was the relay's connection id, new on every reload, so a reload lost a player's seat; the page now keeps an id
per browser (`visitor-<uuid>` in `spaces-share-me`) and answers the visitor's animal too. `share.json` takes
`"mode": "coedit"`, the mode Share… starts on and `shares.create` takes when given none. `seed/lib/players.js` seats
the Mac, paired devices and visitors, with seats as an object by id so two joins at once both land. Tried with two
headless visitors on a real link (share/visitors.mjs with OVERRIDE of the page): both joined, played hole 1 in turn,
and read the same ball position after the shot. Lesson: a game must not import another space's file (it borrowed
Slack's device list and its link carried `slack/channels`); read `shares.preview` before sharing a new space.
Takes effect for visitors only once the relay is rebuilt and redeployed.


## Explore v1 · 2026-12-11

Explore makes **new local spaces**. A copy carries no team membership, grants or shared history. Configure its directory and publishing token separately from guest links: a private link relay is not consent to publish source there. Share… is still a private, live link; neither a room nor a subscription is a
release. The design reference is [Executor’s publishing on ATProto](https://executor.sh/docs/concepts/publishing-on-atproto),
with the [repository](https://atproto.com/specs/repository) and [sync](https://atproto.com/specs/sync) specs. Separate
who signed a release from which service lists it, address an immutable bundle by content, and let another index
rebuild the shelf. ATProto gives portable identity, a PDS, signed repos and a sync network, valuable if authors
want handles and discovery across services. It also brings account setup, session handling, hosting and indexing
that Spaces doesn’t have. This trial uses an explicitly selected HTTP origin, **not ATProto**, no company directory
or required login. The share Worker is one optional implementation; see [wire contract and mirroring](../../share/relay/README.md#optional-explore-v1-a-public-catalogue-of-source-releases).
The signing identity is one random Ed25519 key per home (`explore-key.pem`, owner-only). Back it up privately;
losing it means a new identity. No name verification, rotation, moderation, automatic federation or silent updates.

1. `seed/brain/explore.mjs` walks the **published** view's local import graph plus pages and settings. It omits
   uploads, data, notes, web, commands and updaters; removes ordinary local paths and refuses common secret markers.
   Never screenshot with `app.look`: `check-views --picture` paints only the redacted scripts with no brain and
   disposable storage in a temporary directory. Review shows the files and picture; a one-use ticket pins those
   bytes and the destination for 15 minutes. A hard-coded private string can still be private even if no pattern
   spots it. This is a review aid, **not** an anonymizer.
2. Opening Explore fetches only signed cards. Invalid listings are skipped, pictures bounded and cached like local
   thumbnails. Get a copy rechecks the signature and source hash, not the relay’s word for them. The destination
   is a fresh folder; literal `<space>/…` keys and ordinary self references are retargeted. The review shows the
   exact changed files including `origin.json` (author, original slug and version). Check computed/cross-space keys
   by hand. JS is not sandboxed: trust the publisher before even the first render. Never run downloaded code in a
   catalogue or accept updaters, brain additions, commands or agent instructions from one.
3. `space.install` is a host-only primitive, not a bypass: creation, check and commit of those paths alone under
   the app's repository lock. No overwrite; rejected views leave no copy. Local edits and Undo work as usual.
   `updates.ts` excludes host-only additions from an updater's `call` as well. Keep the release policy in the seed.

Tests: `brain/test/explore.test.ts` (local files, review, tamper, fresh keys), `brain/test/checks.test.ts` (real
repository gate with a stand-in renderer), `share/relay/test/relay.test.mjs` (local Worker including immutable
versions and replay). To repeat manually, enable a local relay only, set `explore_relay` and `explore_token` in a
scratch home, publish an example with records and a fake home path, inspect the packet, get a copy, add a record
and compare the two lists. Do not publish real files as test data.

In the scratch run, four releases contained one script each, no test records or private paths. The originals
stayed unchanged after installing, adding an item and renaming the copy. All four pictures matched independent
empty renders byte for byte. The first pictures missed the icons: `AppAssets` reads only the directory. For
`--picture` use the kernel's built-in `AllAssets` alone (not the live upload resolver) and keep the component
window root so inputs can draw. A normal view check still uses its own directory as before.

### 2026-12-11 · Switching away from a web page

A changed theme called evaluate_script during render, aborting layout before the native page could park. Send both adopted and changed themes after layout in lib/page.js. A render guard reproduced the old throw; checked replacement themes, adoption and all 24 views.

## Shared workspaces (2026-12-11)

Shared keeps its existing links and can now open a native workspace alongside them. The control surface is `seed/spaces/shared/pages/workspace.js`; a task uses a workspace/task id. Only the local view owns private draft inputs. Never put invitations, personal model keys or raw fixtures in space data. See [the walkthrough](../../seed/guide/connections.md).

2026-12-11 · Shared portable spaces copy selected LIVE modules and exact owned keys, not a link export. Guest code runs in disposable WASM workers. Reconstruct only checked text, layout and actions in the native window. A write grant covers all selected records, independent of proposal and publication rights. Exercise all three roles with [the staged checks](../components.md).

2026-12-12 · `spaces/shared/workflow.json` is a removable starter, never an import dependency. User workflows go in `spaces/shared/workflows/*.json`. Access selects one per connection. The native client and combined install use the same controls. Test both with `components-check.mjs --bare` as described in [components](../components.md).

2026-12-12 · A connected space is an ordinary local view. Its initializer uses a variable for the source ID: a literal `space: "…"` denotes a local route to the publish checker. Keep ConnectedSpace independent of the optional setup UI. `scripts/components-check.mjs --placements` (scratch directory first) exercises placement, local rename, move and delete across two sources and the standalone window.

2026-12-12 · The example connection page can require an exact draft and authorize an input distinct from the inference allowance. Previewing a portable program does not amount to inspecting its modules. The example directs that approval to the host API. Expiry in the view is derived from source time on poll, even if the room revision did not change. Verified on a scratch Mac with two competing document drafts and selected vs excluded evidence; see [native walkthrough](../../seed/guide/connections.md).

2026-12-12 · Portable layout uses checked flow geometry in `connections/tree.ts` and explicit local GPUI calls in `lib/shared-document.js`. The optional editor must omit a missing draft field: the native bridge sent null and a published view failed its strict request check. The editor and ordinary placements now use the same host writability verdict. Tried a native edit in separate staged clients with and without `spaces/shared`, and a disabled draft click with an unused write credit.

2026-12-12 · A tap in a connected ticket exposed the dark background while the next data revision was drawn. Keep the prior tree as a still only for a newer revision under the same grant, program and membership. Pass no press handler to that tree. Clear it if the replacement fails or access disappears. On a physical phone the selections stayed in view; the regression test in `brain/test/connected-refresh.test.ts` holds responses and completes them out of order.

2026-12-12 · Request access belongs outside the portable tree. Both the placement and optional
editor use `lib/edit-requests.js`; neither carries the reason on a watched topic. A new anchor
or source version clears private form state. Read the current grant for editability, not the last
decision. The local host refreshes the count even on decline, which has no common revision change.

### 2026-12-13 · Local web clips

[Clip to Spaces](../../clip/README.md) is optional, not part of startup. A Chromium native host uses the running home's socket and existing uploads and data primitives. Per-space capture.json is declarative; the page never chooses a key, RPC or agent prompt. Test with clip/check.mjs. A scratch home's first app commit must be the unchanged seed, not the fixture: recordOriginal treats that first tree as its merge base.

2026-12-13 · Shared → Private lists also accepts one local rule ID from the dependency review.
A different source is not an edit to the current list: preview and explicitly replace. The last result stays
in place on failure. See [the editor contract](../../seed/guide/connections.md#disconnecting-a-source).

2026-12-13 · Shared review compares two inert inspection trees, never live controls. Document sections lack stable IDs: prefer exact matches and group replacements when correspondence is uncertain. Only a whole program can accompany the selection. Exercise all eight combinations of heading, move and program in brain/test/shared-selection.test.ts.

### Personal collection views · 2026-12-14

A collection is not a portable program or an assignment rule. Keep its values out of the
connections topic. The native collection page reads by room, local anchor and collection,
and discards stale responses. A projected row keeps the original item so a conditional
put cannot land on a neighbour after sorting. Only presentation choices go to local storage.

From the root after npm ci in brain and cargo build, run
`node scripts/collection-views.mjs` (macOS, Node 24, default desktop theme and scale).
It starts two scratch windows under target, grants access over loopback and plays native
input. It prints the directory containing the captures. The Mac socket path limit applies
even to tests: on long paths the harness binds the same file by its relative name.
See [aisles](../connections/collection-aisles.jpg) and
[alphabetical](../connections/collection-alphabetical.jpg) after restarting both.

Both the live aisle capture and the alphabetical capture after the click were byte-for-byte
identical to their respective post-restart pictures. Native run output:

```text
Independent native preferences: [
  '{"group":"aisle","order":["Produce","Bakery","Dairy"]}',
  '{"sort":"asc"}'
]
A added Apples to Produce. B ticked the same key. Both see six identical rows, one checked at version 2.
Both restarted with unchanged local preferences and the same records.
Private filters, details and group order. Independent resets, unchanged audit and records.
Revoked reader denied.
```

### 2026-12-14 · Page references

`web.references` is a host-only read, not a topic keyed by visited URL. Project current explicit lists and reuse recall's inverted index for opted-in chats; check whole URL tokens after candidate selection, never an FTS snippet. A browser open resolves the row again before sending a desktop-only navigation event. In `clip/check.mjs` wait for the worker's tab listener before the first navigation; the browser can expose a worker before its startup script has registered. See the [desktop check](../../clip/README.md#desktop-revisit-check).

2026-12-14 · For shared list actions, keep the selected IDs in the window, not the disposable guest or a personal assignment rule. The guest declares fields; the session uses the authenticated member, validates the entire selection against the bound draw and sends one ordinary revision-checked mutation. No new right or provider call. Both the placement and optional editor use publishedView. Run `node scripts/list-acceptance.mjs` after cargo build on Mac (checkout path at most 85 bytes for local sockets). It clicks through two selections, races the last item, clears four flags, checks both views after restarting both windows and saves 386-point captures under target/proof.

### Live charts · 2026-12-15

Answer charts contain values, not record identities. For a local space use the projection
in [the data guide](../../seed/guide/data.md#live-charts-over-local-records). Keep source
records attached to the sums, not a second query reconstructed from the labels. The
offline collection uses the same fields for adding and correcting entries; save patches
only changed fields by ID. Its original layout generator is not involved.

On macOS with the default theme, Node 24, brain dependencies and target/debug/spaces,
run `node scripts/live-chart.mjs` and `node --test brain/test/{live-chart,collection-view,local-design}.test.ts`.
The native run uses a temporary seed and home under target. It checks the stored records
and preferences and leaves full screenshots for inspection. [Check output](../live-chart/checks.txt).

October 31 [before](../live-chart/before.jpg), [editor](../live-chart/editor.jpg),
[after Save](../live-chart/after.jpg): 80 + 40 became 80 + 25 without a second load.
[386-point phone](../live-chart/phone.jpg) and [zero with a source](../live-chart/zero.jpg).
Opening the three categories gave 31 Edit controls at each width (840 and 386, checked
by OCR): all dates except October 29, October 31 twice. The blank amount contributes
to count but not sum. [Restart](../live-chart/restart.jpg) kept Count by Category, 7 days.

2026-12-19 · history.test.ts checks the first unstaged edit. Never trim NUL-delimited git records: the first space is a status column.

2026-12-19 · references.test.ts exercises two- and three-status arrays, deletion and a real dangling emit.

2026-12-19 · icons.test.ts checks inline exports and missing custom SVGs.

2026-12-19 · icons.test.ts compares a conflicting named import to an aliased one using the module parser.

2026-12-19 · Compare frame.js look(dark).series to both theme.js palettes. Existing hosted viewer versions require a separate deployment.

- 2026-12-21, a shared desktop WebView needs both its sheet and its source. Carry the literal
  `export const fill = true;` from shown.ts through host.shown into cached rows and open steps, so the
  viewer gives it a real height and parks it on navigation. Register the slot before its mirror arrives.
  For selective shares the page proxy uses a device-specific address; check stamps, files, bridge calls
  and individual subscriptions against current sharing, restoring the requesting context at delivery.
  Never fall back to the source loopback address. Tried with two paired scratch Mac homes: assets, live
  updates and writes over both the Apple scheme and the HTTP proxy (request schemes: false), navigation,
  restart and withdrawal. No Windows WebView2 run. See brain/test/shown-pages.test.ts.

- 2026-12-21, a space's web page published while it is open changes its address, and `seed/lib/page.js` made a new
  WebViewState for it but only dropped the old one. The old native view stayed on the window at its last place: over
  the next space on a Mac, over the space's own conversation on an iPhone. `Page.refresh` now releases it. Seen with
  the old file and gone with the new one in a scratch Mac window and an iPhone 18 Pro simulator; a physical iPhone,
  Windows and Linux were not tried. See `brain/test/page-reconnect.test.ts`.

2026-12-23 · An updater is given `setSecret(name, value)`: it replaces a secret it declares and no other, and both values are hidden in what it prints. For services that hand out a new refresh token at each renewal. It does not go through `onSecretSet`, or an updater would set itself off.

2026-12-25 · A live link that came back lost changes: `welcome` waited for each pending write before putting the next in line, so a write sent meanwhile went ahead of them, and taking it told the relay to drop everything before it. All go in line at once now. A change of more than 50 records is taken whole (it was cut and still answered as taken), and a link made for one record never carries another when that one is gone: it says so. `shares-reconnect.test.ts` runs the addition against a stand-in for the socket.

2026-12-25 · The publish gate checks what the window opens (`main.js`, `pages/`) however its export is written, `export default listSpace(…)` and an indented class too; those were never drawn before a publish. A space's folder that was already missing no longer holds up an unrelated publish or an update; one a change brings in still does. A command of a space whose folder is gone says so again: `workOf` gave nothing for it, and the command ran in the home folder.
