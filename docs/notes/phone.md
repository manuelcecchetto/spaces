# The phone and other devices

iPhone builds, pairing, remote, standalone clients, sides, gestures, keyboard, photos, TestFlight.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- Native text selection on the iPhone (2026-12-03, branch `native-select`): selection is now iOS's own where it can
  be, rather than drawn to look like it. In a focused text field (the composer) a `UITextInteraction` plus a
  `UITextSelectionDisplayInteraction` on the window's view give iOS's caret, highlight, handles, magnifier and its
  glass Cut | Copy | Paste | Select All menu (`set_text_interaction` in `vendor/gpui-ios/src/ios/text_input.rs`); it
  begins only inside the field's bounds, so taps and scrolls elsewhere still reach the app. On iOS 17+ the display
  interaction is what draws the caret at all, and iOS reads the highlight from `selectionRectsForRange`, which needed
  `EntityInputHandler::selection_bounds_for_range` in gpui-base. In read-only text (messages, spaces) gpui-base still
  runs the long press and the handles, but the menu is iOS's own (through the hidden `TextInputView`, with an empty
  `inputView` so no keyboard comes) and a dragged handle shows iOS's magnifier (`UITextLoupeSession`);
  gpui-component's drawn menu is hidden by `TextSelection::set_platform_menu`. `SPACES_DRAWN_SELECTION=1` brings the
  drawn selection back for a comparison. Traps found: iOS's edit menu calls `textInRange:` with nil (a panic on a
  non-optional `&UITextRange`); on one line a dragged end handle read as the start, because the finger sits a pixel
  off the held end's middle (now within half a line). Tried in the iPhone 18 Pro simulator with real taps through
  Device Hub: composer caret, double tap on a word, menu, tap outside; long press in an answer, menu, handle drag with
  the magnifier following the finger. Desktop `cargo build` and `cargo test --bin spaces` (60) pass; gpui-base's own
  tests have the same 30 failures with and without the change. Not tried on a phone. Left: iOS's own handles in
  read-only text would need a non-editable `UITextInput` over the window's whole selection, which spans many views;
  scrolling through a real `UIScrollView` is a separate step.

- The client/brain exchange across background, resume and lost links (2026-12-03, branch `phone-sync`): a read-only
  sweep found 70 defects that came down to nine causes, fixed together. The contracts the parts now keep: a brain
  `EPOCH` in every `watch` answer, so a reused revision after a restart is seen; watches end with their connection;
  the paired link is a queue of requests written by its own thread (never the UI thread), a request leaves the queue
  before its frame is written and is never sent twice, a non-watch request waits 10 s at most, `Brain::retire()` on
  Forget, and `host.active` and the last `here` are replayed on every session; a Mac has a stable `host` id in the
  pairing and refuses an unknown device with a line naming it; `host.linked()` and the bus message `link { up }` tell
  scripts the link's state; a paired window swaps a quiet publish on `mirrored { commit }`; `chat.send`, `chat.stop`
  and `chat.answer` take an `op` and answer a repeat with the first result. A view's `follow` owns its own watch: a
  watch shared between views froze every follower once the view that asked was released (Back), since a released
  view's promise never settles. Tried: brain tests (328), kernel tests (59), every view drawn, and Back/reopen with
  data changed in between in a scratch window. Not tried on a phone or the simulator; each lane's note says what to
  check there.
  - *rust-link*: The phone wrote a byte buffer under the UI caller’s mutex. Losing a connection while flushing a later frame could replay an already-applied prefix. Clearing all waiters separately from switching the queue could reject a call and then deliver it. `src/brain.rs`: each paired Brain now has a FIFO of unsent requests with their waiters, and one writer that serializes, seals and sends off the caller thread. Under a single state lock it moves a request to the current session’s attempted map before writing. A lost session fails only the attempted calls; after 10 disconnected seconds an unsent non-watch expires, while watches keep waiting. A new session replays current focus and place before queued work. Retirement clears work and presence and does not reopen. `on_link` notifies on the link thread; read `connected()` for the initial value. `src/remote.rs`: numeric routes dial while names resolve. The race ends only after a sealed frame authenticates a candidate (a read-only probe also works with a Mac that sends nothing unsolicited). Keep that frame for the reader. A bare EOF is a connection error. Only an explicit unknown-device line for the pairing’s host, or a legacy hostless pairing, is a re-pair hint. Plaintext is not proof: keep the file and retry. A sealed Forget notice ends the authenticated session immediately and sets aside only the matching pairing. An offline last device cannot hear a stopped listener. Verification: desktop `cargo build` passed. The host-in-link test first failed (`null` rather than `studio`). The full `cargo test --bin spaces` currently cannot compile the other lane’s old `Pairing` literal (`src/sides.rs:407`, missing `host`). All 17 tests from the two actual source modules passed in a standalone rustc test target with the same Cargo dependencies and a no-op logger, including the gated writer, offline timer, retirement, presence and loopback authenticated session. See `build-rust-link.log`, `test-rust-link.log`, `unit-rust-link.log` and `red-rust-link.log` beside this note. No app, real brain, simulator or phone ran. Follow-ups: rust-window must retire before clearing/replacing every forgotten side, including the last, create a fresh Brain for the replacement, update its test fixture and rerun the full suite. Confirm resume/reconnect and re-pair on a real phone before release. Ten seconds bounds an individual unsent call; it does not make drafts durable across process death or make Stop cancel an unsent chat-layer retry.
  - *rust-window*: The first copy and later publishes now use one sequential app watch. A transfer failure asks for the latest snapshot after 1, 2, 4, then 8 seconds, without consuming the revision, until the pairing ends. Only a selected, complete app can mount. File replies are checked against the listed size and 48-bit SHA-1 content stamp; the worker checks the app revision/commit/epoch again before selection. Unchanged files come from the selected generation. A torn legacy `live/` cannot bootstrap the window; a legacy copy matching its manifest can. Uploads remain independent of app installation. The existing transport still owns connection retries. Apple and Linux exchange directory entries atomically: a running runtime’s canonical import root stays the same, which matters for a quiet space-only publish. A symlink pointing at immutable generations alone would *not* suffice: the script runtime canonicalizes its root. The kernel emits `mirrored {commit}` on the side bus after selection. On Windows the selector is an atomically replaced file between two completed slots; a changed generation currently needs a full remount rather than importing via the previous slot. See needs-rust-window.md. The native bus and Apple notification followers now keep event numbers per brain epoch, baseline on first attach or a changed epoch, and continue across an ordinary dropped connection. A legacy server without an epoch still baselines after a failed watch. A replacement credential starts a fresh Brain, policy, bus and notification cursor; an old notification cannot route its reply through a different pairing reusing that slot. Ambiguous notification-action outcomes warn rather than retry an action that might already have run. Every side now exposes its own linked state to scripts. New codes match stable host identity; only a saved legacy pairing uses address fallback. Forget retires even the last slot. Paired persistent storage is identity-scoped, including migration of the old store, so a delayed write from a forgotten computer cannot become the new computer’s local choices. The kernel observes GPUI’s real scene phases (already emitted by vendored UIKit); activation still reports presence. Long actual background intervals reconnect, short ones probe, Control Center inactivity does neither. The welcome screen includes the other computers. Drops and pastes capture the side before upload; after switching, the attachment is cancelled explicitly, never delivered to the replacement side. Changed: src/kernel.rs, sides.rs, mirror.rs, files.rs, bus.rs, notify.rs and theme.rs. No vendor or other lane’s files changed. Desktop `cargo build` succeeded; `cargo test --bin spaces`: 59 passed, 0 failed. The host-collision regression failed against the pre-fix comparison. New coverage includes scripted interrupted first/update copies and superseded revision, generation visibility and failed/retired selection, legacy-copy integrity, same-epoch replay/new-epoch baseline, last-side retirement and storage isolation, and inactive vs actual background. No application, brain, simulator or phone launched. See red-rust-window.log, build-rust-window.log and test-rust-window.log here.
  - *brain-link*: 2026-12-03 — A generic watch used to compare only the revision: a list seeded at revision 1 after a restart could leave the phone waiting on its old revision 1. `topics.ts` now exports the per-process `EPOCH`; `main.ts` accepts an optional epoch and returns it on both immediate and parked replies. No change to event payloads, sequence numbers, audience filtering or legacy revision-only waiting. `remote.ts` ties a close signal to each socket; `rpc.ts` scopes it to watch/chat.watch and `topics.ts` removes that watch’s resolver at close, including when a slow open finishes after close. Accepted operations and a second connection of the same device are independent. New pairings carry a durable UUID (`remote.json` host.id, `pairing.host`, `&host=` in the link). Existing host names, profiles and paired keys stay in place. A valid unknown-device hello gets the refusal line; a malformed hello or unreadable store does not. Forget writes a final sealed notice to each open session and closes it; later requests cannot enter while the notice flushes. If the last phone was already offline, the listener stops and no notice can be delivered. Five focused regressions failed before the patch: equal-revision snapshot without epoch, orphaned watches after disconnect, missing host identity, no explicit refusal, no sealed revocation. Afterward `node --test brain/test/{remote,rpc,devices,qr}.test.ts`: 37 passed. Includes forgetting the only connected phone, two sessions for the same device, an accepted write waiting across disconnect, legacy and same-epoch waiting and other-epoch catch-up. `git diff --check` clean. Full brain typecheck passed once; on the final edit its only five errors were other lanes’ new chat tests (chat-actions, chat-operations, send-hooks and send-mode); rerun at integration. No app, phone or live brain run.
  - *follow*: 2026-12-03 — View-owned watches and retained camera picks Back releases the page and its native callbacks without settling its JS host promise. Sharing that promise can therefore freeze both a survivor and a reopened page. Each follower now owns its host call, retry and (rev, epoch) cursor; the loading indicator shares no promise or payload. This intentionally trades one watch per topic for one per live subscription. Old brains without an epoch still work; the new brain returns a snapshot when a revision number is reused across a restart. Missing local preferences retry only the initial read on transport failure, without replacing an intervening local choice. On iPhone the composer and notch use the same attachment menu. Cancellation stays quiet. A selection keeps its bytes in the live field until acknowledged or discarded. A failed transfer opens “Attachment not added” with Retry and Discard; Retry uses the same upload operation and does not reopen the camera. This is not persistence across a publish or process exit. Server-side deduplication of files.receive is a separate handoff (needs-follow.md). The app guide now uses data.add for a new record and data.edit for changes by id rather than replacing lists from a device snapshot. Also wired the window link, place snapshot and stop target into the chat-ops contract. Checks: 5 regression cases run red before implementation. 7 seed tests plus 8 existing data tests passed; the menu test records actual choices and drives Retry twice against a stub transport. Brain typecheck passed; seed duplicate-method scan (59 files) returned no TS2393/TS2300, not a clean general seed typecheck. Syntax and diff checks passed. No scratch window, device build or install. Run check-views after the integrated host supplies linked(); verify the error menu layout, retrying a real camera capture and Back/reopen on a paired iPhone.
  - *chat-ops*: 2026-12-03 — Conversations across a lost paired link An RPC rejection from a broken link says nothing about whether the Mac acted. Send, Stop and Answer now reuse one operation id per press; the Mac shares in-flight work and its exact settled receipt, scoped by caller, chat (including an unnamed new chat) and method. A placed, non-queued send reference also proves acceptance in the window. An explicit refusal still restores the draft. Stop replays its original unread return, never guesses what to restore. The same receipt helper, requested by follow for files.receive, remembers successful upload metadata only and permits explicit retries of failed selections. Stop is bound to the displayed submission (to the generation task in afterRun, or the exact local send receipt before its ID arrives). The brain reads the committed run before touching its question or queued inputs, then aborts/waits only its captured task, following generation handovers of that submission. A continued run can share the prior turn's first entry, so the first entry alone isn't an adequate identity. Global question filtering distinguishes runs; the list projects only still-pending writes, not stale transcript busy or an acknowledged bubble still awaiting its patch. Each send snapshots the window's place at press time, for both conversation choice and beforeSend. The notch suspends its working clock while disconnected. A timer hold verifies the question, armed timer and deadline; an unconfirmed hold doesn't claim to have paused the timer. Evidence: regression tests failed on the old behavior (red-chat-ops.log, red-chat-brain.log); 50 tests from chat-actions, chat-operations, questions-addition, send-mode, send-hooks, live-view, patches passed together. Includes real harness cases for reusing a new conversation, stale Stop leaving the successor's question/input alone, replaying the exact unread return, and the message frame naming the supplied record. Brain typecheck passed; seed duplicate-method scan had no TS2393/TS2300 (not a general seed typecheck). JS syntax and scoped git diff --check passed. Limits: receipts are in memory as specified (64 completed per caller/chat, up to 256 scopes; in-flight work is separate). This is not durable exactly-once delivery after brain restart, receipt eviction, or destruction of the client runtime. No app, scratch window, device build, install or commit. Integrator: check-views with the integrated host, then verify real phone lock/resume, handover mid-send/Stop/answer/hold, camera Retry, and the offline notch (including its grown transcript). Rust link/host work remains independent of this lane.
  - *web-pages*: 2026-12-03 · Phone web pages. WebKit shares six HTTP slots across its pages and the paired proxy cannot upgrade a socket. The stock page bridge now holds one bounded POST for all of a page’s subscriptions when its WebSocket is refused. The Mac validates every topic, loads its stored value before inspecting its revision, and wakes waiting page batches from the shared data-change topic. Quiet batches finish after four seconds so even six parked pages yield their slots; stopping a follow does not send its callbacks any more. The existing direct socket and single-watch endpoint remain compatible. The native Page retries root/stamp lookup in view-owned work, supersedes late replies on link-up or a relevant publish, and keys WebView adoption on the root plus the digest of that space’s web directory. Returning to the same Mac process and unchanged files preserves the page; a new root or a changed directory creates one new navigation even if a later unrelated publish hid the change. A lost save reply is not a refusal. The bridge does not reissue writes; following an ambiguous append of records with stable ids it reads the list once and warns if the ids are already present, without claiming it knows which append committed. This is not a durable exactly-once operation id; a page must not blindly retry its own failed save. Test-first: the old bridge had six held fetches and a generic save error; the old Page did not retry, and the old server returned 405 for a batch. All 18 focused tests pass (page-bridge, page-reconnect, phone). A six-slot loopback HTTP pool served a seventh file with every page quiet; a socket-refusal double exercised cursor delivery, changing subscriptions and stop. A headless Page fixture rendered with error:null from a private copy of the seed (the checker itself rewrites the manifest). No duplicate-method diagnostics. The final concurrent brain typecheck had one unrelated chat-lane diagnostic, test/chat-actions.test.ts:21, TS2345. Re-run after integration. No physical iPhone, production app, brain process or scratch app window was run. On-device follow-up: hand off networks with a page open, restart the Mac app and publish A then B while offline; verify A reloads only when its files or root change.
  - *window*: 2026-12-03 — An ordinary lost link leaves the phone’s mounted content intact; being the computer shown does not mean the socket is up. The window now reads `host.linked()` on draw (true if an older host lacks it), wakes on the existing local `link` channel without routing status notices as URLs, keeps the sheet navigable with a small Reconnecting… label, and gives connection state precedence in Devices. The notch timer is chat-ops’ part, and the forgotten welcome/picker only exists in Rust. A quiet publish reached the window over the app topic independently of the kernel’s file copy. `watchApp` now waits for the matching `mirrored` commit on a paired side, in either arrival order; if a slower mirror catches several observed space changes at once, those spaces swap together from the local copy. No new import runs for duplicate notices. The brain’s own window still swaps immediately after its opening snapshot. The root also installs the chat action link listener and the bus captures this window’s place when it emits `here`. `node --test brain/test/phone-window-sync.test.ts brain/test/phone.test.ts`: 9 passed. The baseline eagerly swapped paired commits and described the offline Mac as shown; the slower-copy and first-snapshot tests cover back-to-back notices. Targeted strict tsc-ts of the new test passed. Seed duplicate-method filter: no TS2393/TS2300 in 59 files; not a clean general seed typecheck (no generated host declarations here). Skipped check-views with the old host under the plan; native placement, socket transitions and phone behavior require integrated QA.
- Apple Watch (2026-12-01, branch `watch-spaces`): a native SwiftUI companion app in `watch/` (XcodeGen
  `project.yml`, `xcodegen generate`, `xcodebuild -sdk watchsimulator`; bundle id `app.usespaces.phone.watchkitapp`,
  embedded in the phone app's `Watch/`), since watchOS gives apps no Metal layer GPUI could draw into and HealthKit
  workouts need Apple's session APIs. A watch space is `spaces/<id>/watch.json` (workout or tracker), never code (App
  Store 2.5.2); `watch.spaces` lists them (`seed/brain/watch.mjs`, an app addition, so a Mac needs no new brain for it). The watch never reaches the Mac: a watch app may not
  keep a raw socket (TN3135) and on its own LTE has no Tailscale. It sends `{ method, params }` as `json` over
  WatchConnectivity, and `src/watch.rs` on the phone relays it on the phone's connection (any `watch.*`,
  `data.add`, `data.get`); `transferUserInfo` queues what was recorded out of reach, and iOS launches the phone app
  in the background to deliver it. A first version posted sealed HTTP to the Mac directly; dropped because the owner
  wants a companion, and the watch could not reach the Mac away from home. Found on the way: `media` declared its
  video functions but registered only `open` on iOS, so the phone app panicked at launch on main since native-media
  (`PHONE_LESS` in `src/media/mod.rs`). Tried on the iPhone 17 + Ultra 4 simulator pair against a scratch brain: the
  watch listed Run and Water through the phone; a 42 s simulated run landed in `run/workouts` (by the iPhone's id);
  with the phone app quit, a Glass press woke it in the background and landed in `water/log`. Launch arguments for
  that: `-simulate -open run -start -end 40`, `-open water -press Glass`. A simulator phone app keeps its home in its
  container (`get_app_container … data`), not in `SIMCTL_CHILD_SPACES_HOME` when iOS launches it in the background.
  How it looks comes from the declaration too: `tint`, `layout` (stack, hero, rings, grid), `hero`, `colors`. Not tried: an App Store review of the companion.
- Apple Watch v2 (2026-12-01, branch `watch-spaces`): every space on the wrist, not only watch spaces. `watch.home`
  (the person's `brain/watch.mjs`, an app addition) gives the sidebar's tree with each space's name, an SF Symbol
  mapped from its Lucide icon, its tint (its own accent, else its area's) and a glance `{ figures, ring, bars, list,
  note }`: the space's own `<id>/glance` key when it has one, else worked out from its data for the spaces the addition
  knows (Run, Diet, Roma, Usage, Services, Meetings, PRs, Spesa, Gym, Release queue), else from a task space's
  `<id>/task` (asked with `watch.glance` when opened, to keep the home under WatchConnectivity's ~64 KB: 88 spaces are
  27 KB). `watch.ask` sends to the space's conversation (`chat.send`, `whenBusy: "followUp"`, a frame asking for a
  watch-sized answer) and `watch.reply` reads it back; the watch polls every 2 s and matches the turn by what was asked,
  since the turn before shows until the new one lands. The phone relays any `watch.<name>` (`allowed` in
  `src/watch.rs`). Complications (`watch/Widgets`, WidgetKit `AppIntentConfiguration`, bundle
  `app.usespaces.phone.watchkitapp.widgets`, its own App Store profile) read the app's cache through a keychain group
  (`Shelf` in `watch/Shared/Home.swift`, `<team id>.app.usespaces.shared`): App Groups cannot be registered through
  the App Store Connect API, while the team's profiles already allow any keychain group of the team; `ipa.sh` narrows
  each bundle's `keychain-access-groups` to that one. Found on the way: `JSONSerialization.data(withJSONObject:)`
  raises an Objective-C exception (the app dies) on a top-level null, so check `isValidJSONObject` first; a request sent
  while the phone app is still connecting to the Mac can stay unanswered, so a call gives up after 20 s and tries once
  more. Tried in the simulator pair against `watch-home` (`SPACES_DEV_MODEL=1`; set config.json's `model` to
  `spaces-dev/synthetic`, not the `provider/provider/id` form, which falls back to a real account): `-home <file>`
  reads a saved `watch.home`, `-open <id> -ask "<words>"` asks, `-faces <dir>` draws the complications to PNGs (a face
  cannot be edited from a script), `-end` scrolls a page to its end. The simulator returns to its clock after a few
  seconds in the background of a screenshot loop; the answer showed before it did.
- The phone's floating buttons (2026-11-29): the Ask button wore Lucide's sparkle and a stock spinner, on a black disc
  under a translucent `glass` fill, which read as another app's. Now `ringMark` in `seed/ring.js` is the agent's mark
  (the ring, band 36 of 340 so it reads at 20 wide), `ring(..., { thick, quiet: 0 })` is the loader on the button and
  the pull-to-update cue fills the ring with the finger; `afloat` is a soft disc 36 across (`raised` over the sheet's `pane`, no outline, no shadow), picked by the owner from four tops drawn side by side.
  Native Liquid Glass was weighed and left out: it is drawn by iOS, so no theme could restyle it, and Windows, Linux
  and older systems would need this drawn button anyway. Seen with `look({ phone: true })` on a card drawing each state.
- Watch spaces made of screens (2026-12-01, branch `watch-spaces`): the owner's rule, people build their own spaces
  and cannot ship watch versions, so the watch app knows primitives, not spaces. A watch.json with `screens` is played
  by `watch/SpacesWatch/Screens.swift` (elements, actions, triggers, a workout session) over `Expr.swift` (a small
  expression language: names, operators, lambdas, list and time functions); `watch.load` reads the data it names, cut
  to fit one message. Gym, Run and Water were rewritten as screens alone and tried in the simulator pair against
  `watch-home`: a set, the rest ring, the summary, and every set and the session landed in `gym/sets` and
  `gym/sessions`. A declaration keeps its old `kind` fields beside `screens` so builds before screens still play it.
  Trap: an `if` element's own `when` must not be read as the generic "leave out while false", or its else never
  draws. The simulator phone app must run with its pairing (plain `simctl launch`), not `SPACES_BRAIN_SOCK`, or it
  never answers the watch. Talk (`Talk.swift`), after Claude's watch app: dictation at once, the Spaces ring drawing
  itself while the agent works, the answer read aloud with AVSpeechSynthesizer, mic and stop; `watch.ask` takes
  `chat`/`fresh`, `watch.chats` and `watch.stop` are new, and a Talk complication opens `spaces://talk`.
- A phone that folds open (2026-11-28, tried on the iPhone Duo simulator): `main.js` lets a phone whose screen is squat
  (`SQUAT`, long side over short under 1.7; a phone is 2 and more) turn sideways with `host.orientations`, and at
  `DOCKED` (820) wide the sidebar stands beside the sheet (`docked()`), with no menu button, scrim or drawer pan. An
  upright-only app on a screen held sideways is drawn by iOS scaled down in the middle, and `UIScreen.bounds` and
  `nativeBounds` both report that box, so the screen's size cannot tell the inner screen; its shape can. Closed, the
  cover screen sideways (678 wide) keeps the drawer. The simulator's fold and rotation are Device Hub's buttons
  (`simctl` has none); `simctl io screenshot --display 1` is the cover screen and `--display 3` the inner one.
- The Duo's rail is ours to draw in (2026-12-02, Duo simulator, cover screen 466x678 pt): iOS reports the safe area as
  right 84, top 0, and draws only the camera, the time and the status ring at the top of that column. Two 48 pt
  buttons drawn by `phone.js` at the column's centre (`edges.right`), from y 160, showed under the ring uncovered, and
  real clicks in Device Hub on them reached their handlers. So the menu, new chat and Ask buttons (and the tabs) can
  move into the rail without a native toolbar. A scratch brain and phone need separate homes: the phone takes its
  pairing from `<SPACES_HOME>/pairing.link` (from `remote.pair`), and with `SPACES_BRAIN_SOCK` alone it stays unpaired.
- Settings › Devices is listed on a phone too (2026-11-28): 0.1.26 shipped it for desktops only, and with no sidebar
  on a phone nothing there listed, switched or added a computer. On a phone the section is `connected()` in
  `seed/settings/phone.js`: the computers with Show and Forget, and "Scan a code…". Not yet tried on a phone.
- Devices (bt-devices): `files.read` refuses a device the app's home (but `live/`, `uploads/`) and the usual credential
  places, compared resolved and case-folded (`kept` in `open.ts`; a deny list, since linked files are anywhere).
  `handle(…, about, { hostOnly })` in `rpc.ts`, checked in `dispatch` and `invoke` (so `brain.call` and relays too):
  `remote.pair`, `remote.unpair`, `secrets.set`, `secrets.remove`, `app.reset`, `dev.input`, `providers.logout`. No
  roles. A device's web page writes as that device (`pagesRoot` runs `fromDevice(from, () => as(from, …))`). Topics
  `here/devices` (every window's place and `active`, `ui.ts`; `here.active` stays the host's) and
  `notifications/all` (with `device`/`except`; `host/notify` is the Mac's share). `remote/devices` has `connections`
  and `lastRequest` (`TOLD_EVERY`, a minute). `mirror.json` in the app decides what a phone copies (`mirrorRules`,
  `MIRROR` the default, `seed/mirror.json` equal to it). Tests: `remote`, `devices` (a profile never reaches the prompt;
  pairing and refusals stay where they are).
- Kernel and phone (bt-native): a host module `native` (`src/native.rs`: menus, Dock, windows of their own, hot keys,
  login item, accent, sounds, clipboard beyond text, the tray item), deep links (`src/links.rs`, held until
  `ready("window")`, routed by `seed/lib/links.js`, which opens only `spaces://space/<id>`), notification sounds,
  threads, levels and actions (`extraOf` in `updates.ts`, a `UNNotificationCategory` per set in `src/notify.rs`, answers
  on `notifications/answered`), `look` with `steps` (played by `dev::play` into the stage, 180 ms between) and
  `phone: true` (`theme::pose`, 402×874), a file drag out (`drag_files` in the vendored `materialize.rs`). The phone:
  QuickLook and the share sheet (`src/phone.rs`; `openHere` no longer refuses there), haptics, one location fix
  (`NSLocationWhenInUseUsageDescription`, no "always"), web pages through `pages_proxy.rs` for every remote window,
  stepping aside under `COVERS` (`seed/lib/page.js`), notifications aimed at a device (`notify::follow_device`, while
  its app runs: no push relay), and `host.orientations` (vendor/gpui-ios `set_orientations`). Not tried: haptics and a
  banner on a device, a link from Launch Services, a real file drag, Windows. The welcome and stopped screens stay Rust:
  no copy of the app exists yet when they show. `kernel-native`, `kernel-kept` (recovery stays in the kernel), `phone`
  tests and `cargo test --bin spaces`.
- iPhone simulator (spike, branch `spike/ios`): the phone is a window of the Mac's brain. `SPACES_BRAIN_SOCK` makes
  `Brain::spawn` connect to a running brain's `brain.sock` instead of starting node, and `crate::DESKTOP` switches
  off AppKit, WebKit backdrop, pictures, file dialogs, notifications and window placement. Build with the private
  toolchain and `cargo build --target aarch64-apple-ios-sim --bin spaces`, put the binary in a `.app` as `Spaces` with
  `ios/Info.plist` and `ios/AppIcon60x60@*.png`, `codesign --sign -`, then `xcrun simctl install` and
  `SIMCTL_CHILD_SPACES_HOME=<home> SIMCTL_CHILD_SPACES_BRAIN_SOCK=<home>/brain.sock xcrun simctl launch`. A
  simulator process reads Mac paths, so the home and socket are the Mac's. `SIMCTL_CHILD_SPACES_DEV_INPUT=1` lets
  `dev.input` click it in points. Evidence: 2026-11-17, a copy of the person's spaces rendered, and a `data.set` of
  `diet/meals` showed on the phone within 0.6 s.
- A phone reaches the Mac's brain over the network, with no server in between (`brain/src/remote.ts`,
  `src/remote.rs`): `remote.pair` gives it a device id, a 32-byte key and the Mac's addresses (its `.local` name, LAN
  and Tailscale addresses) for `<phone home>/pairing.json`; each session derives a key per direction from the device
  key and two fresh nonces (HKDF-SHA256) and seals every JSON line with ChaCha20-Poly1305 and a counter. The phone
  mirrors `live/` and `uploads/` (`src/mirror.rs`) and runs the app's scripts itself; it connects in the background,
  because iOS stops an app that holds its main thread while a scene connects. Covered by `brain/test/remote.test.ts`
  (a stranger, a wrong key, a tampered frame, an unpaired phone and paths outside the app are refused).
- A phone follows the Mac to new addresses (2026-11-27). The addresses in `pairing.json` were those of the day it was
  paired, so after the owner's Mac restarted and Tailscale signed it in as a new machine (a new 100.x address, the old
  one offline) the phone could no longer reach it. Now the Mac sends `{ hosts, port }`, sealed and with no `id`, as its
  first message of every session (`serveConnection`), and the phone keeps it in its pairing (`remote::moved`, through
  `read_replies`' handler of unasked messages in `brain.rs`): any one address that still answers is enough to learn the
  rest. A phone that already lost every address must be paired again once. Older phones read past the message (no
  `id`). `brain/test/remote.test.ts` (fails with the send taken out) and `a_pairing_follows_the_mac_to_its_new_addresses`;
  tried with a scratch Mac (`SPACES_REMOTE_PORT=47901`) and a desktop client whose pairing held a dead address and
  127.0.0.1: after one connection it held the Mac's `.local`, LAN and Tailscale addresses and connected by the LAN one.
- Pairing is Settings › Phone on the Mac (`seed/settings/phone.js`): a QR code (`brain/src/qr.ts`) of the link
  `spaces://pair#p=<port>&i=<id>&k=<key, base64url>&h=<hosts>`, which the iPhone's Camera opens Spaces with
  (`ios/Info.plist` claims the scheme; `Pairing::from_link` and `on_open_urls` in `kernel.rs` keep it as
  `pairing.json`). An unpaired phone shows how to pair instead of exiting; its connection waits for the file. A new
  code replaces one never scanned, the list is the topic `remote/devices` with `connected`, and Forget closes the
  phone's connections at once; a phone the Mac refuses twice sets its pairing aside and asks to be paired again. A
  new link ends the phone's connection (`remote::drop_link`), so it reaches the Mac of the new pairing at once. The
  QR encoder is checked against Apple's Vision decoder (every version, damaged copies, encoder mutants), which a
  test cannot run; `brain/test/qr.test.ts` pins its structure. `xcrun simctl openurl` stops at iOS's "Open in
  Spaces?" alert, which only the Simulator app (gone in Xcode 27) could answer: write `pairing.json` to test after it.
- Clients are standalone (2026-11-27, the owner: "you click stuff on clients and stuff happens in the pc"). The rule,
  said in `brain/src/device.ts`, `src/local.rs`, `seed/DESIGN.md` (Principles) and `seed/prompts/app.md` ("Every window
  is a Spaces of its own"): the brain holds the state, and the window a person presses in does the act. Before, a
  picture pressed in a chat on the PC opened Preview on the Mac, a file link opened in the Mac's app, the "+" opened the
  Mac's file dialog, ⌘P wrote the PDF to the Mac's Downloads and opened it there, a sign-in opened the Mac's browser, and
  a web page's save and reveal acted on the Mac. Now a request from a paired device is marked for everything it sets
  off (`fromDevice`, an `AsyncLocalStorage` of its own that `as()` does not take away; set in `answer` and, for a
  page's request forwarded from a device, by a one-use pass header in `pages.ts`), and `openWith`, `reveal` and
  `choose` call `onlyHere`, which throws for a device: a leak written later fails loudly instead of popping up on the
  other computer. The window does the act itself: `host.away`, `host.save` (Downloads under a free name, or a copy
  under `<home>/opened/`, cleared at each start), `host.open`, `host.reveal`, `host.pick` (`src/local.rs`, which owns
  one channel to the app's thread); `files.read` gives a file's bytes (100 MB), `space.export` answers a device with
  the PDF's bytes; `pages_proxy.rs` answers a page's save, reveal and `files.pick` on the client. A sign-in started on
  a client opens its page with `cx.open_url` from the `login` topic (`providers.openPage`). What is only the brain
  computer's is not offered on a client (`away()` in `seed/lib/bus.js`): Show folder, Show in Finder, Open settings
  file, Cua Driver's permissions, adding instructions and skills, the macOS notification row. The other way round was
  leaking too: a click on the Mac's notification and Help › Show Introduction went through `ui.emit`, which every
  window follows; they now post to the window's own bus. And `here` was one place for everyone: `whereIs(by)` keeps one
  per window, the `here` topic stays this computer's. An addition gets `brain.device()` and `brain.onlyHere()`.
  `brain/test/remote.test.ts` (fails with `fromDevice` taken out of `answer`), `local.rs` tests. Tried with a scratch
  host and a client window of it, each with a `HOME` of its own (`SPACES_DEV_OPENS=<file>` logs what would be handed
  to the system; `"window":"client"` on a `dev.input` plays it only there): a picture and a file link opened the
  client's copies, ⌘P put Spending.pdf in the client's Downloads and none in the host's, a folder link was refused
  with its sentence. Not tried: the file dialog and a web page's save (nothing can press a system dialog here), a
  sign-in on a client and Windows. (A phone opens files since 2026-11-28: QuickLook, `src/phone.rs`; see 2026-12-11 below.)
- A desktop is paired with another computer's Spaces by its link (2026-11-22): `spaces://pair#…` reaches it through
  `on_open_urls` (Mac, `CFBundleURLTypes` in `bundle.sh`) or as the program's argument (Windows, the installer's
  `HKCU\Software\Classes\spaces`; `hand_over_link`), or from the clipboard (the Spaces menu, Settings › Devices
  "Paste link…"). Every link asks (`Kernel::connect`, a system prompt) before the pairing is kept; `host.connect`,
  where the person pasted it themselves, does not. The installer's `pairing.link` is taken in at start
  (`sides::take_pairing_link`). The program holds the lock of its own home and of each paired home.
- One window, every Spaces it knows (2026-11-28, `src/sides.rs`, `docs/seamless-switch.md`; before, 2026-11-25, a
  switch started a second app on the other home and quit the first, which the owner found too disruptive, and a
  device held one pairing). A **side** is one Spaces a window can show: this computer's own ("here", a desktop) with
  its brain a child of the program, and one for each paired computer, in `<own> Client`, `<own> Client 2`, … (a phone:
  its home, then `<home> 2`), each with its sealed link (`Brain::paired`) connected from the start and its copy of
  that app mirrored there. Everything a copy of an app reaches is its side's: a `Policy` per side (gpui-shell
  PATCH.md, "Two applications' files") holds its `brain`, `host`, `bus` and `native` modules, its `localStorage`
  (`<home>/data/store.json`), its `sessionStorage` (kept while the program runs, which is how a side comes back on the
  space it was left on) and the `@<side>/` prefix of its file paths, which `Assets` in `kernel.rs` strips. Load or
  mount anything of a side inside `sides::under(side, …)`, never bare, or it gets the shown side's modules.
  `Kernel::show_side` loads the other side hidden as `incoming` and `take_over` swaps it in on `host.ready("window")`,
  as a publish does; `Kernel::shown` then moves what is the window's (theme tokens and backdrop kept per side in
  `theme.rs`, appearance, menus, `bus::show`, `log::route`, `host.active`, the file `<own home>/side`).
  `crate::remote()` now means "the side shown is a paired one" and changes at a swap: code that has a side or a brain
  asks `side.here` or `brain.away()`. The own brain starts at launch only when its home has `app/` or is the side
  shown (`Brain::own`, `wake`), so a computer installed only as a client starts none until asked. `host.spaces()`,
  `show(id)`, `forget(id)`, `scanPairing()` are the script's side of it (`computers()` in `seed/lib/bus.js`, the
  sidebar's `switcher`, Settings › Devices); `sides()`, `switchTo`, `connection()`, `disconnect()` stay for a paired
  computer's older `main.js`. `brain.stay`/`brain.hold` are no longer called (an older Spaces' staying brain is still
  taken up at `wake`). Tried with three scratch homes on one Mac (`SPACES_REMOTE_PORT` 47901/47902, pairings with
  host 127.0.0.1, `dev.input {"type":"link","url":…}` to open a pairing link without the system's question): own →
  A → C → A → own in one process, Settings left open on C was there on return, C forgotten while shown fell back to
  own, paired again from its link while running, and a restart opened on the side shown last. `scratch.sh look`
  pictures whatever the window shows (the own brain answers), so a paired side can now be pictured too.
  The same three-way swap was tried on the Windows PC (a release build started in the desktop session with a
  scheduled task `/IT`, driven by `brain\bin\call.ts dev.input`) and on the ROG Ally (Bazzite, `systemd-run --user`),
  each paired with two scratch Macs: one process throughout, and back to its own Spaces, which Windows could never do
  before. The iPhone compiles (`cargo check --target aarch64-apple-ios`) and was not run: a phone build is of main.
  Not tried: a notification's click opening another side, a phone with two pairings, a paired computer running an
  older Spaces whose `main.js` only knows `host.sides()`.
- The iOS keyboard needs the text field to report its length: gpui-base's `InputBaseState` did not implement
  `text_length_utf16`, so the hidden UIKit text view never became first responder (`vendor/gpui-base/PATCH.md`).
  The keyboard's height is `host.phone().keyboard`; the kernel runs every view's script again when it or the safe
  area changes (`gpui_shell::repaint_scripts`), since an inset change alone only redraws.
- On a phone (`host.phone()` is not null) `main.js` draws the Mac's window at a phone's size: the glass with the
  sheet, the sidebar as a drawer behind a menu button at the top left, no stock iOS controls. It keeps clear of the
  safe area the phone reports and gives the sheet's bottom corners the screen's radius less the gutter
  (`cornerBottom`, read with `effectiveRadiusForCorner`). Measured on an iPhone 17 Pro and the iPhone 18 Pro
  simulator (402x874 pt, safe area 62/34, corners 62): the sheet's edge stays 8.1-8.3 pt from the screen's curve.
  While the keyboard is up the sheet ends a gutter above it. The notch rises from the bottom of the sheet (`dock` in
  `notch.js`), the first screen keeps its field at the bottom, and keyboard hints are left out. Anything laid over the
  sheet takes the press with `solid()`: without it a tap on the drawer or the notch also pressed the space under it.
  A navigation row is `ROW` tall (`ui.js`): 40 on a phone, where a finger chooses it, and the sidebar's tree lines
  follow it. The sheet starts 4 points under the status bar; the menu button (40 points, a 22-point icon, glass) floats
  in its top-left corner over what scrolls, and `page()` puts the title on the same line, beside it
  (`MENU_BUTTON` and `LEAD` in `ui.js`). A page with a way back puts that link on the button's line and the title
  under it; a space that fills the sheet puts it beside the button (`levels` in `main.js`). `backLink` is
  `self_start`, so it is re-centred there with `self_center()`. Closed, the notch is its match in the bottom-right corner (`knob` in
  `notch.js`): sparkles, a spinner while the agent works, an amber, green or red dot for a question, done or stopped;
  a tap or a pan up opens it, concentric with the sheet's corner. It replaced a tab at the bottom's middle that read
  as awkward. Both stand on `afloat` (`ui.js`), opaque paper with a hairline: the glass colour alone is meant over
  the blurred window and let the page's text show through. A band above the sheet held the button alone and cost about 50 points of
  every screen. The space's scroller adds no top room on a phone, so a space's title and Settings' stand level with
  the button alike (measured: the title's capitals and the icon centred within 2 points). `check-views` renders the
  Mac's layout, so it does not run `phone()`: a name clash there (a second `MENU` in `main.js`) only showed on the
  phone, as "This view could not be rendered".
- Gestures on a phone: GPUI turns a finger's pan into scroll events locked to its first direction, delivered where
  the pan started, with phases (`on_scroll_wheel`'s `touch_phase`) and coasting after a quick release. `Pan`
  (`ui.js`) follows a pan along one axis: across, a pan to the right that starts within 28 points of the screen's left edge pulls the drawer out and follows
  the finger (from anywhere it fought every sideways gesture, and the user found it unbearable), a pan to
  the left on it or beside it pushes it back, and a flick or more than half decides where it settles (`slide` in
  `main.js`). While a finger holds it the drawer is drawn with a zero-length transition, which records where it
  is, so the glide on release starts there. A touch that catches a fling starts with no movement: decide on the
  first step that moves. The Ask panel is a sheet with a grabber (`grip` in `notch.js`): a pan up on the tab brings
  it up under the finger, a pan down on its grabber and title row takes it down and it goes past 96 points or on a
  flick, and a press on the space only drops the keyboard. Every step of a pan goes to what is under the point it
  started at, so its place (`notch-place`) takes the pan and stays put while only what is drawn in it moves: when
  the moving layer took the pan, it slid out from under the finger at the first step and the space got the rest.
  The height to pull it up by is its place's, read from the event's `bounds`. UIKit itself drops the keyboard on a pan down of 24 points (`gpui-ios`'s `handle_keyboard_dismiss_touch`).
  GPUI let a fling no one could see (a pan that moved a drawer) coast for two seconds and swallowed the next tap as
  a catch; a fling now coasts only while it moves a scroll container (`vendor/gpui-fast/PATCH.md`). Try gestures in
  the simulator with `dev.input`'s `touch` (one phase) and `swipe` (a whole touch over `ms`), which go through GPUI's
  own recognizer; a tap within a second of a flick is the check for coasting.
- Pull to update on a phone is for the open scrolling space with an updater. Its inner listener sees touch
  start/end and owns the pull once it starts; the outer listener only sees scroll packets GPUI couldn't use.
  Count downward travel there, not the travel that scrolls back to the top or the coasting after release.
  Check a real in-flight update, not just `check-views`: the latter misses the running branch of `freshness`.
  `ShimmerText.new` takes only the text; give it a stable id with `.id(...)`.
- What is set into the bottom of a phone's sheet a gap in has bottom corners of the sheet's radius less the gap
  (`sheetFoot` in `ui.js`), and reaches down over the home bar with its controls above it: the open notch, and the
  field of the first screen and of a conversation (`Composer`'s `docked`). Measured: 13 pt from the sheet's side and
  13 pt from its end.
  On a phone a page keeps a 12-point margin (`MARGIN`) and starts 20 points under the sheet's top, a `card` keeps
  12 inside, a `table` too wide for the sheet scrolls sideways (`across` in `parts.js`, a column without a width
  counts 140 points), and a `segmented` gives each option the width of its own words. A scroller that moves keeps
  the pan, and a pan stays on its own axis (`vendor/gpui-fast/PATCH.md`): with neither, a pan across a table also
  pulled out the drawer, and a pan up over it scrolled it sideways instead of the page. The user wants wide tables
  to scroll, not to lose columns (2026-11-18).
  Narrow layout is `page`, `setting` and `column`'s job (a title keeps 200 pt and its actions wrap under it, a
  control wraps under 180 pt of words, a column's minimum is capped at the screen), and the agent's guidance
  (`prompts/app.md`, `DESIGN.md`, the space-design skill) has spaces checked with `look({ space, width: 386 })`.
- A page of another computer comes through a URL scheme, not a local server (2026-12-05, `src/pages_proxy.rs`,
  `gpui_shell::page_scheme`, gpui-shell PATCH.md "A page from the host"). What was wrong: since 2026-11-28 the phone
  showed pages from a server on its own 127.0.0.1 that passed each request over the sealed link (built 2026-11-22
  for desktop clients, where it was fine). It is started once and its port kept in a `OnceLock`; iOS closes a
  suspended app's listening socket, so after the app had been in the background every page load was refused and the
  WKWebView stayed white (Design and the pitch deck on the owner's phone, and "webviews are white squares" on
  2026-11-28). Nothing reported it: a page that never loads cannot log. Now on a Mac and an iPhone the page's root is
  `spaces-page://<brain>/<token>` and the web view hands each request to `asked`, which answers on a thread of its own
  through the same `forward` the server used (`here` still keeps save, reveal and the file dialog on the device).
  Nothing listens, so nothing dies. The app's `lib/page.js` asks `pages.root` with `{ schemes: true }`, and only then
  does the kernel answer with the scheme: a paired computer whose app is older has a bridge that builds its address
  from `URL.origin` (which a custom scheme does not have) and keeps the server, as do Windows and Linux, whose web
  views treat custom schemes differently and were not tried. The bridge (`lib/spaces.js`) cuts its root from the
  script's address as written, opens no socket over a scheme (one bounded follow request, as through the server) and
  sends a Blob as its bytes: WebKit hands a scheme handler a Blob's request with no body (a kept file arrived as 0
  bytes). A page that does not arrive now says so: `lib/page.js` runs a line in each document that finishes loading
  (a page, or the JSON error answered in its place) and waits 10 s for it on a window of another computer, then
  draws "This page did not arrive from the other computer" with Try again, and loads it again when the link comes
  back. A scheme's origin is a secure context in WKWebView (`isSecureContext` true), as 127.0.0.1 was. Tried with two
  scratch homes on one Mac (host on `SPACES_REMOTE_PORT`, a client home with its `pairing.link` in `<home> Client`):
  the page loaded from `spaces-page://b1`, followed a value set on the host, wrote as its device, kept a file of 19
  bytes, round-tripped 300 000 characters; with the host stopped it said "Waiting for the Mac…" and loaded by itself
  when the host came back; a space with no page drew the "did not arrive" state. The same in the iPhone simulator
  (a phone home with its `pairing.link`, plain `simctl launch`): the page loaded from `spaces-page://b1` with
  `isSecureContext` true and `navigator.mediaDevices` present, and loaded again after the app had been behind Safari
  for 45 s. Not tried on a real phone when this was written: only a device suspends the app, so the white sheet
  itself cannot be reproduced on a Mac.
- (Before 2026-11-28.) A space's web page does not show on a phone: the brain serves pages on 127.0.0.1, which on the iPhone is the
  phone (in the simulator it is the Mac, so it worked there and was white on the device). `lib/page.js` says the
  page is on the Mac instead. Showing it would take serving the page through the sealed link (a custom URL scheme
  in the WKWebView). wry's `set_bounds` does nothing on iOS (`vendor/gpui-webview/PATCH.md` frames it), and native
  views stand over all GPUI content, so such a page would also have to step aside under the drawer and the notch.
- A real iPhone: debug builds need `rust-embed`'s `debug-embed` (the icons are otherwise read off the Mac's disk), and
  a free personal team signs with a certificate whose key is in a keychain of its own, because the login keychain's
  password can differ from the Mac's. Install and read with `xcrun devicectl device install app`, `process launch`
  (`DEVICECTL_CHILD_<VAR>` for its environment), `capture screenshot`, and `copy from --domain-type
  appDataContainer` for `Library/Application Support/Spaces/spaces.log`, where a phone's stderr goes. Uninstalling
  the team's last app takes back the phone's trust in it (Settings › General › VPN & Device Management). A locked
  phone takes an install but refuses `process launch`.
- Photos on a phone: the "+" of a field opens a menu of the photo library, the camera and Files (`photoMenu` in
  `ui.js`), and `files.pick()` there is the library, so a space's own "add a photo" works unchanged. `host.photos(source)`
  (`src/photos.rs`) presents the system's pickers: PHPicker for the library (up to 20, ordered; PNG/JPEG/GIF kept,
  HEIC and the rest sent as JPEG), `UIImagePickerController` for the camera, `UIDocumentPickerViewController` (as
  copies, several) for Files. objc2-photos-ui binds PHPicker for macOS only, so it is reached by class name and
  `msg_send!`, and its delegate method is declared by name on the delegate. It resolves with names and base64; the phone
  sends it with `files.receive`, which keeps it as `keep` keeps a file (`brain/test/receive.test.ts`). The Mac's
  `files.pick` asks the Mac's window through `host/pick`, which a phone does not answer: the dialog would open on the
  Mac. `UIApplication.keyWindow` is nil in an app with scenes, so the picker is presented from the scene's key
  window; with the application's the picker never appeared. The camera needs `NSCameraUsageDescription`. The
  simulator has no camera, and `dev.input` cannot tap inside the system's picker: a pick is tried on the iPhone.
- TestFlight (2026-11-23): `sh scripts/ipa.sh` makes `target/ios/Spaces.ipa` from the iOS release binary (the private
  toolchain, `cargo build --release --target aarch64-apple-ios --bin spaces`), signed with the Apple Distribution identity
  `SPACES_IOS_IDENTITY` names, from `spaces-codesign.keychain-db` with the App Store profile in `~/.spaces-signing`; `UPLOAD=1` validates
  and uploads it with altool. The version is Cargo.toml's, the build number the UTC minute. The icon is
  `ios/AppIcon.png` (1024, the scene with no corners or rim; `scripts/icon.py`), turned into `Assets.car` by actool;
  `ios/PrivacyInfo.xcprivacy` declares file timestamps (C617.1). Apple refused the first upload until
  `UIRequiredDeviceCapabilities` held `arm64`. `node scripts/asc.mjs <METHOD> <path> [json]` is the App Store Connect
  API with the key in `~/.spaces-signing/asc.json` (it times out now and then: try again). The app record is
  "Spaces - The app you build" (id 6838434960; "Spaces" was taken), its internal group "Team" gets every build.
  Nothing goes to external testers without the owner's yes.
- A phone that was never paired opens on a welcome (`welcome` in `kernel.rs`): what Spaces on an iPhone is, three
  steps, and "Scan the code", the app's own QR scanner (`src/scan.rs`, AVFoundation by class name as PHPicker is), which
  keeps the first Spaces link it reads as `pairing.json`. A paired phone that cannot reach the Mac offers "Scan a new
  code" under its message. The simulator has no camera, so the scanner is tried on the iPhone.
- A phone back from sleep: a conversation's watch (`chats.follow` in `seed/lib/brain.js`) ended at the first lost
  connection, unlike `follow`, so chats stood still after the phone slept until the app was killed (2026-11-22, the
  owner). It now waits and asks again. The link also has TCP keepalive (20 s idle, 10 s apart, 4 probes;
  `keep_alive` in `remote.rs`), and the kernel drops it when the app comes back after 20 s away (`ASLEEP`), since a
  connection a NAT forgot may never error.
- A phone opening: the window is up in 0.1 s; the time is the Mac. It tries every address of the pairing at once
  (`remote::connect`): one after another, each that did not answer (the home network's, away from home) cost its
  3 s timeout. With a copy of the app it opens with that copy and brings it up to date behind it (`kernel.rs`), and
  `mirror.rs` writes the fetched files together at the end, so the copy that is loading is never half new. The Mac
  lists only what a phone runs (`listFiles` in `remote.ts`): no `*.d.ts`, `jsconfig.json`, `*.md` or space web
  pages, and of the uploads only pictures; 3.9 MB of a 44 MB published app in 2026-11. A file is stamped by a hash
  of what it holds, since a publish writes every file of `live/` anew. The runtime no longer writes its editor
  declarations into a published copy (`set_editor_files`, 35 MB of `gpui-kit.d.ts` there): only a development
  source folder gets them. Waiting, the screen shows the icon and a spinner from the first frame, what it needs
  after 4 s, and a bar while a first copy comes over (`mirror::FETCHED`/`WANTED`).
- A touch fling coasts while each step of it moves something: a scroll offset, or any view told to draw again
  (`NOTIFIED` in gpui-fast's `app.rs`). With only the offsets, gpui-base's bounce (which wraps `overflow_y_scrollbar`
  areas and moves itself) never counted, and nothing coasted after the finger lifted. `solid()` occludes what lies
  behind it (`occlude()`, added to gpui-shell): a scroll area behind the phone's drawer took swipes in its capture
  phase, so the drawer's list did not scroll over a conversation. Occluding, a surface hidden but still laid out
  blocks the window: the drawer's backdrop is solid only while it shows.
- Messages between views (`lib/bus.js`) stay in their copy of the app (`src/bus.rs`, the `bus` host module): they
  went through the brain's `ui` topic, so a press in a phone's sidebar showed the space on the Mac too and did
  nothing while the phone's connection was being made again. What the brain sends (the agent's `show`, a drop on
  the Mac's window) is passed on to every copy (`bus::follow`); "here" goes only to the brain. A watch fails when
  the connection goes: `follow` in `lib/brain.js` and `bus::follow` wait a second and read the topic afresh, where
  they used to stop and leave the view as it was until the app started again. The kernel's own watch of the
  published app does the same on a phone, and mounts again only when the copy changed meanwhile: it used to end at
  the first lost connection, so the phone took no publish until it was started again (an iPhone suspends a
  backgrounded app's connection; 2026-11-18 a conversation stayed at "Working" after it had finished).
- Since 2026-11-22 the phone shows the system's own edit menu (`UIEditMenuInteraction` on gpui-ios's hidden text
  view, `Window::show_edit_menu`/`NativeEditMenu` in gpui-fast): its items send the field ⌘X/⌘C/⌘V/⌘A as key presses
  (gpui-base binds them with `cmd` on iOS too), so the kernel's `Paste` capture runs as on a Mac, and a tap on the
  system's Paste reads the clipboard with no prompt. `read_from_clipboard` on iOS returns a picture as PNG, which the
  kernel sends with `files.receive` and posts on this copy's bus as `drop`: a pasted picture attaches. The menu needs
  the text view to be first responder, which it is while the keyboard is up. The drawn menu below is the fallback
  where the platform has none. Simulator `dev.input` touches toggle the keyboard, so try paste on the iPhone.
- Before that, a long press in a text field on the phone opened an edit menu drawn by the app: Cut and Copy over a selection, Paste, Select All
  (`EditMenu` in gpui-shell's `materialize/components/edit_menu.rs`, drawn by every script `Input` and `Textarea`).
  gpui-base worked out the selection and the menu but drew nothing, so there was no way to paste. iOS refuses an
  app's own clipboard read ("Paste denied silently" in the `pasted` log) unless the person taps the system's paste
  button, so a `UIPasteControl` lies over the drawn Paste item (`Window::show_paste_control`, gpui-fast;
  `set_paste_control` and `pasteItemProviders:` in gpui-ios) and pastes as typed text. A script cannot tap that
  button: `dev.input` `{"type":"paste","text":…}` hands text to the field the way it does.
- A space whose conversation is working has its name shimmer in the sidebar (`busy` on `navRow`), and a folded
  space or a rail icon does for the spaces within it, so a running chat shows without scrolling down to the
  conversations. gpui-shell's `ShimmerText` drew its band in the text's own colour on a phone (it read the band's
  colour from theme tokens that were not the app's) and only 20% off it on the Mac; the band now goes 60% from the
  text's own lightness toward the far end (`shimmer_highlight_color` in `components/shell/paced.rs`).
- Fields for prose ask for keyboard suggestions (`suggestions: true` on `InputState.new`/`TextareaState.new`): the
  chat's composer, the Ask field and a question's own answer. gpui-base keeps correction and suggestions off unless
  asked, so the phone's keyboard offered none.
- A phone copies the uploads when it connects, so a picture a conversation made since (the agent's screenshots, a
  picture a tool read, `shown-*` in `files.ts`) was an empty frame. `Assets::load` in `kernel.rs` now fetches a
  missing upload from the Mac when it is first drawn (`mirror::upload`, blocking: images load off the main thread).
  A picture in a conversation is never wider than a phone's column (`picture` in `chat.js`).
- Only the Mac answers what is drawn off screen and sizes it: a phone neither follows `host/stage` (the agent's look
  of a space, a PDF's pages) nor reports `host.window`. A connected phone reported its 402x874 as the window, so a
  PDF made on the Mac came out at the narrowest width, 560, in the layout a narrow sheet gets, and the phone also
  answered the stage, with "render_to_image not implemented" (2026-11-18). Both are `crate::DESKTOP` in `kernel.rs`.
- A scratch brain for a phone checks the merged app with `SPACES_HOST_EXE`: point it at a build that has the host
  functions the seed imports (`host.phone`), or every publish is refused with "Could not find export".
- A bar of tabs instead of the drawer (2026-12-04, the owner: "fewer and fewer phone apps have a sidebar"): `phone.js`
  draws a pill of tabs over the bottom of the sheet (Chats, the first `TABBED` spaces at the top of the sidebar or the
  ids in `TABS`, More with the other spaces first and Settings last) and a round new-chat button; a tab's list stands
  over the sheet, an arrow in the top-left corner goes back to it, a pan from the left edge goes back. A foldable open
  sideways keeps the sidebar beside the sheet and no bar. The notch grows into the conversation in full when pulled up
  by its grabber and comes back with a pull down on the conversation's top band (`grip`, `sinkFromFull` in notch.js,
  `pullDown` in phone.js), from the owner's copy. `host.tabBar` (src/phone.rs) lays iOS's own UITabBar over the window
  on iOS 26+, and `shape.dock = "native"` hands the tabs to it (SF Symbols from `SYMBOLS` in phone.js), with New chat
  as its last tab. Tried on the iPhone 18 Pro simulator (iOS 27.2) against a scratch brain: the drawn bar, More, a
  space's tab, the notch up into full and back down by `dev.input`; the native bar by a real click through Device
  Hub, since `dev.input` goes through GPUI and never reaches a UIKit view. Traps: a scratch brain beside the person's
  needs its own `SPACES_REMOTE_PORT` (47823 is theirs), and `dev.input` touches take `"phase":"began"` and
  `"window":"client"` or the Mac's window plays them too. The owner chose the native bar as the default ("iOS's own Liquid Glass, that can be restyled if needed"): a look sets
  `shape.dock = "drawn"` for its own. Tabs wear the app's icons (`icon`, an SVG of the window's assets drawn with resvg
  as a template image), the SF Symbol only when it cannot be drawn. Not tried on a real phone.

- 2026-12-14, the tab bar over a space's chat: iOS keeps its native bar until told to remove it. In
  `seed/phone.js`, guarding the call to `nativeBar` with the visibility flag skipped the hide request just as
  the sheet gave the bottom edge back to the composer. Update the native bar on both transitions and guard
  only the drawn fallback. The regression in `phone-window-sync.test.ts` failed before the fix. Reproduced on
  a paired iPhone 18 Pro simulator (iOS 27.2): open chat in a space and dismiss the keyboard. After the fix,
  the field takes a tap, the draft and Send stay visible, and swiping chat down restores the selected tab.
- 2026-12-04, the system tab bar across computers: with two computers paired on the iPhone, the Mac's Liquid Glass
  bar stayed over the Windows PC's Spaces after a switch and covered it, because the bar is one UIKit view on the
  window and `host.tabBar` laid down whatever any copy of an app asked for, also a copy behind the one in sight.
  Now `src/theme.rs` keeps each side's last bar (`BARS`, like the palettes and backdrops), lays it only for the side
  in sight, and `shown_changed` puts the shown side's bar back (or takes it away when that side never asked for one,
  so its drawn bar shows). Checked: `cargo check` for the desktop and `aarch64-apple-ios`, `cargo test --bin spaces`;
  not yet tried on the device.
- Shared link page over the tab lists (2026-12-11): on the iPhone a link opened in the Shared space stayed on top of
  everything after pressing a tab (Spaces, Projects…): the tab's list is drawn over the sheet, and a native web page
  stands over all the app draws. `lib/page.js` already steps aside for `drawer-shown`/`notch-shown` (`COVERS`);
  `spaces/shared/pages/link.js` had its own WebView and did not. It now follows the same messages and moves its page
  out of its bounds while one is open. Not yet tried on a device.
- Any file link opens on the iPhone, readable (2026-12-11, branch `pulse-phone-open-any-file`). The brief assumed the
  phone could not open a file; it already could since 2026-11-28 (`openHere` in `seed/lib/bus.js`: `files.read` over
  the paired link, `host.save(…, "opened")`, `host.open`, which on iOS is `phone::preview`, QLPreviewController with
  Share and Save to Files, or the share sheet for what QuickLook cannot show). Tried first, unchanged, in the iPhone 17
  simulator against a scratch brain: a PDF, a PNG and a .docx linked in an answer each opened in QuickLook. What was
  wrong: QuickLook on iOS shows a Markdown file as its source flush against the screen's edge, code and JSON the same
  in a proportional font, and takes `.ts` for a video (it offered "Save Video" in the share sheet). Now `local::readable`
  turns such a file into a page first (`<name>.html` among the opened copies): Markdown rendered with markdown-rs
  (GFM, already in the build through gpui-base; raw HTML written out as text), JSON indented, other text escaped in a
  monospaced `<pre>`, light or dark as the phone is. By extension (`TEXT`), or no extension; not over 4 MB, not when
  it is not UTF-8 or holds a NUL: those go to QuickLook as they are. The desktop is unchanged (it hands the file to
  its own app). `local::tests::markdown_is_shown_rendered_and_other_files_as_they_are` (fails with `readable` returning
  the path); `cargo test --bin spaces` 67 passed. Pictures, before and after: `screens/phone-open-any-file/`.
  `preview_show` and the preview column are not in the seed (the owner's own `preview.js`/`brain/preview.mjs`); in
  the product an answer's file link already goes to `openFile`. Dev model: "synthetic files <path>…" answers with a
  link to each file. Not tried on a device.

- Files in and out on the iPhone (2026-12-11, branch `pulse-phone-files-and-share-sheet`). Before, `files.pick()` on a
  phone opened only the photo library, so a space's "add a file" could never take a PDF; Export as PDF was not offered on
  a phone (it had no Downloads); a web page's save landed in the app's Documents, where nobody looks; and Spaces was
  not among the apps another app's share sheet offers. Now: `files.pick()` on a phone opens the system's menu at the
  finger (`host.menu`, the same Photo library / Take a photo / Files as the field's "+", `SOURCES` in
  `seed/lib/brain.js`) and falls back to the library on an app or iOS without that menu; `app.exportPdf` on a phone
  keeps the PDF as an `opened` copy and opens the share sheet (`host.share`), and the row menu says "Share as PDF"
  there; a page's `files.save` on a phone opens the share sheet as well (`pages_proxy.rs`). Getting files in:
  `ios/Info.plist` declares `CFBundleDocumentTypes` (any `public.item`, rank Alternate), so Spaces shows in another app's
  share sheet and Files' "Open in"; iOS opens the app with a `file://` URL, `src/links.rs` sorts it as `Opened::File`
  and hands it over as a dropped file (`files::hand_over`), so it lands in the prompt field in sight, and nothing is
  sent for the person; the Inbox copy iOS made is deleted once kept. `vendor/gpui-ios` opens the URL's security scope
  first (PATCH.md), for a file opened in place. Tried in the iPhone 18 Pro simulator against a scratch Mac window
  (`SPACES_REMOTE_PORT=47840`, a `filetest` space with two buttons): the menu came up from `files.pick()`, Share as
  PDF of Reading showed the share sheet with "Reading · PDF Document · 263 KB" (with Spaces itself among the apps), and
  `simctl openurl file://…/Documents/Inbox/Q3%20notes.txt` put "Q3 notes.txt" in home's field and in the Mac's
  `uploads/` (`docs/notes/screens/phone-files/`). Control: an app built from main logged "not a link of Spaces" for
  the same URL and kept nothing. `brain/test/seed-follow.test.ts` covers the pick and the export (both fail on
  main's seed), `links::tests` the `file://` sorting. Traps: `space.export` needs a Mac window to draw the PDF, so a bare
  scratch brain answers "no window answered" (start the scratch host as a window); `simctl openurl` takes only a file
  inside the app's container; a space with no `extends View` draws nothing and logs nothing on the phone.
  Not done here, and why: a real Share extension (an `.appex` like `ios/notify`, so "Spaces" appears for a web link or
  text from Safari, and for a space chosen in the sheet) needs its own bundle id, App Store profile and an App Group or
  keychain hand-off to the app, since an extension cannot hold the paired link itself; the document types cover files
  (Mail attachments, Files, Photos as files) without any of that. A link from Safari is not taken yet. Not tried on a
  device: the system's picker and share sheet need a real press, and Photos' share sheet lists Spaces only for files.

2026-12-12 · Supersedes the November window-switch design. A desktop with an app or store is personal. A fresh
one defaults to personal; `desktop-role` can request a dedicated client. Preserve older installer links and prior
paired selections on client-only machines. Device credentials do not place spaces. Match installer links only
after enumerating locked slots. An unrelated host does not inherit legacy data by reusing an address.
Desktop pairing errors use the app bus: a direct root notification during its own update panicked. Failed a
scratch credential write, confirmed the previous connection still worked and retried without losing a draft.
A push tap may navigate only on its displayed, matching origin. Older pushes without an origin still display
but do not navigate. Checks: scratch Mac with loopback-only pairings, Rust tests, iOS cargo check and Swift
type check. No real notification delivery, camera or physical phone test.

2026-12-12 · The phone could watch connections but could not even draw a portable view: the full dispatcher is host-only. Keep that dispatcher closed. Verified the narrow view method over real paired transport on a fresh iOS simulator and a loopback-only scratch Mac, not the socket shortcut. The mirrored renderer wrapped the same ticket and print brief as desktop. Touch, scroll, return after relaunch and revocation while the personal brain was stopped worked. The previous screen remained visible while disconnected. No physical sleep, push, camera pairing or offline execution proof.

2026-12-12 · A development-signed optimized iPhone build received a sandbox token but registered for
production. The APNs service follows the signed environment, not Rust's debug assertions. Pass the app's
entitlements to `ios/push-environment.sh prepare` before signing and run `verify` afterwards, also on
development builds (see `push/README.md`). Without the marker the phone skips registration. The Mac already
replaces a cached handle when the environment changes. Local signing and routing tests are not push delivery.

2026-12-18 · Chats across personal pairings. Each phone connection follows its own chats topic. The phone renders the combined list natively so neither editable app receives the other’s titles. A tap checks the live pairing identity and chat again, queues select on its own bus until listening, then shows that side. No last-active guess or replay of a send. Manage opens the current app’s list. On cold start the waiting screen also offers Chats. Use the native Chats tab with older homes; the drawn dock and top arrow need the updated phone script.
Verified on iPhone 17 simulator against separate Mac homes with colliding chat IDs, and against Windows and Mac test homes over real paired links, including a relaunch and reading replies back on each host. No physical device installation.

### 2026-12-19 · Dock actions and chat geometry

The phone-local Liquid Glass controls preference needs both the native dock and
`host.barActions?.()`. Back and Ask are bar items; New chat is a separate button,
not a tab selection. The same large theme margin reaches their safe-area constraints
and the full chat field (subtract the gutter already supplied by the sheet). Keep the
scroller above the real footer: adding blank space to the transcript alone leaves
its jump button behind the tabs. A held Ask gesture needs the dock gone before release.

Tested on a 402-point iOS 27.2 simulator with a paired scratch home. Use XCTest for
UIKit taps; GPUI input alone cannot exercise native buttons. Check a run and a chat
scrolled away from the latest message, then repeat with the software keyboard visible.

### 2026-12-21 · A brain with no window: publish, show and look

`SPACES_HEADLESS=1` brains (a server, a PC reached only over ssh) had no window, so publish failed its check
("cannot open windows while headless"), show broadcast to nobody, and look waited 20 s for "no window answered".
Publish keeps its check on the brain: with `HEADLESS`, `checkShare` sets `SPACES_CHECK_WINDOWLESS=1` and
`src/checks.rs` draws each view on gpui's in-memory platform (same views pass, same broken renders and unknown
style methods fail). The check is never handed to a client: a client could lie, and it holds the old revision.
Show and look go to the paired device whose window wrote last in the conversation (`chats.lastWriter`), only on a
headless brain; a brain with a window still broadcasts on `ui`, so older phones keep working. Show posts on
`ui/<device>`; the kernel turns it into `shown-open` on the window's own bus and `main.js` opens the `~side~space`
row inside that window, never switching sides. Look publishes `look/<device>` with the commit just published and
`stage/<device>` (the gate rewrites the device's `stage` watch to it); the kernel draws on a stage from that side's
mirror only if its copy is that commit, and answers `host.looked` with base64 `pictures`, never paths. Only the
asked device's answer is heard. Steps are refused there: they run live handlers and would write the brain's data
from a window that only views it. `ui/`, `look/` and `stage/` topics of another device are refused in `watch`.
With no device behind the turn, show and look say so instead of "Shown" or the timeout.
Tried between a headless brain on the PC and a scratch Mac client on its own home: publish refused a dangling link
then went live, show opened the space as its row in the Mac's window, look came back as a 1400×615 picture of it,
and the failures read as written. Open: a device shown only some spaces cannot start a conversation there.

### 2026-12-21 · The viewer's own agent in another computer's shared spaces

Decided by the owner: when someone has only some of a brain's spaces, their own AI answers, not the brain's. The
viewer's brain reads each pairing a desktop keeps beside its home (`<home> Client*/pairing.json`, `paired.ts`) and
opens the same sealed session a window does; `paired_spaces` lists what each computer shares, and `data_get`,
`data_set`, `data_add`, `data_edit`, `data_keys` take `computer`. Nothing here is a permission: the other brain's
`shown.ts` gate decides every request, and now trims `data.keys` to the shared spaces' keys (it listed every key
before). No publish or updater runs there. `brain/test/paired.test.ts` drives it over the real link; removing the
trim fails it. Tried with a Mac scratch window paired to a headless PC brain sharing only one of two spaces: the
Mac's agent listed and changed the shared one there, and both reads and writes of the other were refused.

## Presence on a shown space (2026-12-21)

2026-12-26 · `shown.ts` gates `multiplayer.agent` and `multiplayer.agentGestures` like the other object calls.
A remote chat number is local to its authenticated pairing. Test: `multiplayer.test.ts`, including hide and re-show.

One source, one managed object. Its multiplayer topic carries only a wakeup. A fresh read checks the device again; a known version transfers presence alone. The server stamps the writer, the client chooses a view ID. Keep cursor coordinates in the document’s frame and discard stale text positions. Hiding the space clears that device’s positions, wakes the view and invalidates old requests even if it is shown again. This is not person-level identity or a replacement for the existing trust required to pair.

Tried three sealed loopback pairings with two writers and a reader, disconnect, expiry and hide during inference, plus clicks in a disposable native Mac space. Not a physical phone test.

- 2026-12-21, a desktop-only component broke iPhone startup. An older phone loads the
  Mac's newer window even though it has no SpaceFrom exports. A named import in
  seed/shown.js failed while linking, before host.shown could be checked. Use a
  namespace and check both constructors before listing secondary rows or mounting
  one. The primary paired home still supplies the phone's normal spaces and pages.
  Reproduced the exact missing export on an older iPhone simulator binary. Without
  changing that binary, checked recovery, cold launch, a native space and a WebView
  with a live update from a paired scratch Mac. brain/test/shown-tree.test.ts links
  the module against both complete and incomplete component sets.

- 2026-12-22, a newly paired phone loaded forever. Since nothing is shared until asked, its watches of `spaces`,
  `chats` and `settings` were answered null: `main.js` threw on the null list and waited for settings that never came.
  Now `shown.ts` gives a device its own list of spaces, wakes refused watches when sharing changes, and checks a
  waiting answer against the sharing in force when it is delivered. Revisions of a redirected watch are counted from
  2^40, so the cursor of one topic never matches the other's, for the kernel's watches too, which send no epoch; reset
  to 0 on each watch instead, they were answered at once for ever. Home says what to do on the other computer. A space
  in the list before its files, and the step open on it, are made again on `mirrored` (`recover`). Tried on an iPhone 18 Pro simulator with a scratch Mac: nothing, one space and everything
  shared, live and after a relaunch. Not a physical phone. See `brain/test/shown-gate.test.ts`.

2026-12-23 · A device with only some spaces shared gets no `brain/` file, no asset that only other spaces use, and the uploads the shared spaces name (`foreign`, `uploadsOf` in `shown.ts`). From data, a name counts only with the random id or hash it is kept under: a device may write that data, and could otherwise name a guessable one. From a space's own code a built name counts by its start. The mirror deletes uploads no longer listed, which clears those copied while everything was shared; not seen on a second Mac.

2026-12-23 · What a paired device may read was checked before 0.2.7, first by trying it. A rule read the path as text and the disk took other spellings for the same file (`lib/../spaces/diet/main.js`, `Spaces/diet/main.js`), so a device with one space could read the files of all, the brain's and the agent's instructions; it was so in 0.2.6 too. `asWritten` in `shown.ts` lets through only the path as the folder lists it, and nothing inside a linked folder. Also closed: a space deleted while hidden, `data.delete`, `files.read` and whatever takes `space` for a hidden one, uploads and assets only hidden spaces use, an entry of `shown.json` that says nothing (it shared everything). `prompts/`, `skills/`, `guide/` and the root's `.md` no longer go to a device with some spaces. Left as it is: a device with everything less some spaces still has the conversations and the agent, which can read the hidden ones, so hiding is not a wall there; a device with only some spaces has neither. A device that remembers an upload's random name can still name it in a space it has. A push to a phone that is away (`seed/brain/push.mjs`) now follows the same rule (`shared`): before, every notification of this computer went to every registered phone.

### 2026-12-26 · Passing on spaces

A device with every local space can separately receive the spaces other paired computers show this computer. Only the host grants `spaces.passOn`; hiding one local space clears it. `through/<device>` follows each original’s shown list once, keyed by the same host digest as `data_home`, not by the pairing folder. `through.call` uses this computer’s existing pairing and never retries a write. Restrict watch topics and page actions as well as method names: otherwise a full pairing could pass on chats. A disconnected device loses its own waits, not another device’s.

Removing or replacing a pairing closes its old session. A grant or pairing lost after sending a write leaves its outcome unknown, not refused. Check the original before doing anything else. The relay checks mirror roots (`live`, `uploads` or absent) and accepts only page files, uploads, batch follows and allowed bridge calls, before the original checks its own permissions.

`brain/test/through.test.ts` exercises both sealed hops with isolated stores: a large picture, silence versus progress, shared and abandoned watches, a held write during revocation or replacement, and an older original without `remote.me` or `data.commit`. It counts incoming frames at the original to check refused requests never arrive.

2026-12-26 · A pairing name or profile does not prove a device is the owner's phone. `drafts.allow` is host-only, default off and requires a current pairing with `hidden: []`. Narrowing sharing removes it. The switch governs the words of unsent prompts. An attached file is an upload like any other. A device with everything already has the uploads mirror; no draft filters on file requests and no masking screenshots. A grant from the host is not consent from the person typing: migrations and edits before the first answer stay on their device. Covered by the draft gate and window tests, not iOS.

2026-12-26 · One computer on a phone. Supersedes the November multi-host phone, December 18 chat picker and
first-pairing Watch relay. Read `side` before dialing. Only the chosen pairing starts; switching pauses its
outbox and closes the socket before opening another. Forget returns to setup. An installer link asks before it replaces
the selection. The kernel follows `through/<device>` for embedded rows and wraps calls in `through.call`;
those routes have no pairing, presence, chat list or push registration. Each mirror belongs to the two identities,
not a slot. The stand-in in `brain.rs` exercises the topic, file verification, data, offline and withdrawal.
Watch spaces, workouts and saved state carry the origin of their home snapshot. Only discovery asks for the
current selection. Older requests (no computer field) use the remembered first pairing, live or queued, or fail.
Queued notification answers and transfers wait on disk. Each call during a flush has an 18 s deadline. After an
interruption, repeat an insert, or an add/edit only after reading that all its ids are absent. An uncertain item
is kept as readable `.review.json` and reported once. An edit does not recreate a missing record.
Old push registrations may still deliver generic alerts; only the chosen pairing’s words are shown, and tapping
another known origin asks first. A transfer with no known origin stays in `watch-unassigned.jsonl` for recovery.
Tried with two saved pairings and a sealed loopback stand-in in the iPhone simulator: different Chats lists,
opening a passed space and withdrawing it while visible, switching back, link loss and
recovery, and Forget returning to setup. For a meaningful typing test, the settings fixture needs `thinkingLevels`.
This does not test the passing server, APNs, Watch delivery, camera or first-pair confirmation.

2026-12-26 · Follow-up checks: `watch/Tests/Origins.swift` round-trips the cache and checks that a generic push
still carries its destination. The Rust phone tests cover interrupted deliveries, legacy routing, cold file opens,
cover notices, cancelling a dial and reconnecting after an unseeded topic. A phone waits for its own window to
listen before uploading a file; delete only a successfully attached iOS Documents/Inbox copy. The passed page
keeps `fill` and parks under a tab list even when the mirror arrives after the cover notice. No `phoneChats` call
remains in seed. Draft durability belongs to one-drafts, not a second store in the phone fields.

2026-12-26 · Tried as one, in an iPhone simulator with two scratch desktops: B shares a list with A, A passes it on. The phone paired with A alone listed it while open, ticked an item that B kept as written by A, followed B's own changes, and lost the row and the open page when A switched passing on off. With B away a tap did nothing and said nothing: `ShownSpace` in `seed/shown.js` now says whose computer is out of reach. A phone with a pairing and no `side` file (one from before) opens on that computer; with `side` = "unpaired" it asks. Not tried: a real phone, push, the Watch, the camera.

2026-12-26 · Passing on spaces includes `multiplayer.agentGestures` for reading the chosen computer’s agent receipts, not `multiplayer.agent`. The original checks the space, generation, session and writer. `through.test.ts` exercises both hops and refusals.

2026-12-26 · Attachments never hold the field. A picker swiped away tells no picker delegate, so the "+" span until the next pick; `src/photos.rs` now also hears `presentationControllerDidDismiss:`, and `photoMenu` in `ui.js` draws nothing for a picker that is only open, so one that says nothing costs nothing. What was chosen shows as tiles with a cross (`photosComing`, `stopPhotos`), several picks at once; the bus says `photos-chosen` before the files are read. The library and the camera take videos too: a library video is read as a file, its size checked first (100 MB each, 150 MB a pick, said when over); a recording stops at 45 s. Over 1 MB of base64 a pick goes in pieces (`files.piece`, then `files.receive` with lengths), so other calls are not behind a video and a retry goes on from what arrived; pieces given up go after an hour. Tried in the simulator by an XCUITest that drives the system's picker (activating the app by its bundle id reaches what `dev.input` cannot): swipe, Cancel, an 84 MB video compared byte for byte, two videos together, a stop halfway, one of 151 MB refused. Not tried: a real iPhone, the camera, a video in iCloud.

2026-12-26 · "Save Video" and "Save Image" in the share sheet did nothing. `ios/Info.plist` had no `NSPhotoLibraryAddUsageDescription`, so iOS asked for the whole library instead; once that was refused the button stayed there, saved nothing and said nothing. With the key iOS asks only to add. Reproduced and fixed in the simulator with `simctl privacy revoke photos`: 0 saved with the old plist, the video and the picture with the new one, the video byte for byte.

2026-12-26 · An agent asked from a phone could use other computers' spaces with passing on switched off. The tools' `computer` argument (and `paired_spaces`, `paired_desktop`) went straight to `askPaired`, past the check the phone's own window has in `through.ts`. `forChat` in `brain/src/agent.ts` now asks which device the conversation's current message came from and needs it in `passingOn()`, before the call and again before the answer. This computer's own conversations are unchanged; one whose device cannot be told is refused.
