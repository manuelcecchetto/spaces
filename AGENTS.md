# Spaces

A GPUI app whose whole interface is scripts that the app's own agent edits. Read [README.md](README.md) first.

## The three parts

| Part | Where | Rule |
| --- | --- | --- |
| Kernel | `src/` (Rust) | Stays small. It owns the window, the runtime, the brain process and recovery. Anything a person could want to change belongs in the app, not here. |
| Brain | `brain/src/` (TypeScript on Node, no build step) | Owns state. Everything that changes over time is a topic (`topics.ts`) a client follows with `watch`; nothing is pushed. |
| App | `seed/` (JavaScript on gpui-shell) | The default interface. It must stay readable by the agent that will edit it: small files, a comment on why, no cleverness. |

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
- `src/kernel.rs` mounts `<home>/live` and remounts when the `app` topic moves. `src/module.rs` is the whole
  script-to-brain bridge: one function, `call(method, params)`. `src/theme.rs` is the `host` module.
- `brain/src/app.ts` is the publish gate (check, commit, export). `chats.ts` and `chat.ts` turn conversations into
  the views the app draws. `agent.ts` is the agent's tools and prompt; the prompt text is the app's own, `seed/prompts/`
  (`role.md`, `app.md`), and the design rules `seed/DESIGN.md`. `look.ts` with `src/look.rs` is how the agent sees
  the window.
- Everything the brain knows is passed on, because whatever the window cannot see, the person cannot have the agent
  show or change. A turn of `chat/<id>` carries `usage` (tokens, cost in US dollars, replies), `model` and
  `stopReason`; the view carries `context: { used, window, model }` (`chat.ts`, the window from `windows` in
  `main.ts`). Each model of `settings` is pi's record minus `headers` and `baseUrl` (`describeModel`).
  `chat.entries` pages through a conversation's raw entries, and `brain.describe` lists every method (with its
  `about`, the third argument of `handle`) and topic.
- Design taste (2026-11-26): rules taken from Emil Kowalski's skills, Vercel's interface guidelines and the Taste skill,
  translated for a native app (`seed/DESIGN.md` Motion, Words and Layout; the space-design skill's §4b, worst real data;
  `plural` in `seed/lib/format.js`). Letter-spacing rules were left out then: the runtime had no tracking (it has since 2026-11-28, `letter_spacing`). Tried by building a
  reading and a running space on Opus 5.5 in two scratch homes, old rules against new, with the same data: the new
  ones wrote "1 page" and gave the books a filter; both drew "0.0 km −100%" mid-week and a stray mark for an empty
  pace, which the skill now names.
- How spaces are designed (`seed/DESIGN.md`, `seed/skills/space-design/`) came from the owner's own copy on
  2026-11-16: dense, a `kpis` strip with `delta` badges on top, `table`s for lists with figures, the most important
  data highest, `spaceLook(accent)` from `seed/space-look.js` (neutral greys, flat cards, outlined controls, one
  accent per area of life, the system font), and never sample data. A list that grows is narrowed (`segmented`,
  `picker`, `searchField`) and sorted by its header (`table(..., { sort, onSort })`), with the count shown and the
  choice kept. The example the agent copies (`example.js`, `example-page.js`) is a spending space built that way;
  it was clicked through in a scratch app (dropdown, sort, search, the page a row opens).
- The agent's instructions are the app's: `agent.ts` reads `prompts/role.md` and `prompts/app.md` from the published
  copy (`LIVE`), so the agent changes how it works by publishing them and Undo takes that back; a file missing there
  is read from `seed/` as the bundle ships it (`SEED` in `app.ts`), which also covers a home whose merge of a new
  original is waiting.
- The app adds to the brain (`brain/src/additions.ts`): `<app>/brain/<name>.mjs` default-exports a function given
  `brain` (`method`, `topic`, `tool`, `instructions`, `call`, `follow`, `every`, `onStop`, `schema`), and everything
  it adds is named after the file (`<name>.x`, `<name>/x`, `<name>_x`), so it cannot take the brain's own names.
  `main.ts` loads the published files after every method is registered and again on each change of the published
  copy (`whenLive` in `app.ts`, called by `goLive`), taking a file's last additions away first. The publish check
  loads a changed file in a child process (`additions-check.ts`, where `call` never settles), and a file that fails
  at load is skipped and reported on the `brain-additions` topic (Settings › Agent, "Added by your spaces") and in
  the agent's `brain_additions` prompt section. A rejection or exception whose stack runs through `<live>/brain/`
  is put on that file (`startAdditions`) instead of ending the brain; any other still ends it, as before. Imports
  are cached by URL, so a file is imported with `?v=<commit>`, and a module it imports is read once per run.
  Verified 2026-11-16 in a scratch home: an example from `app.md` loaded and its tool was used by the agent, a
  file throwing at load and one throwing from a timer left the brain up, a publish of a throwing file was refused,
  and a published change to `role.md` applied to the next message.
  The engine's other hooks (2026-11-24, `brain/test/brain-hooks.test.ts`): `afterResponse`, `beforeRequest`,
  `beforeProviderRequest`, `onYield` and `beforeCompact` are the engine's own (`GenerationTask`, `CompactionTask`), in
  the same extension, through `ask` (two seconds, a throw passes over). `afterResponse` returning `{ model }` after a
  failed reply calls `chats.move` (a pick of that chat, as the person's): the engine's retry phase reads the agent
  again, so a retryable failure (a 503) goes on on the new model, and a non-retryable one (a usage limit,
  `NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN` in pi-ai's `utils/retry`) ends the run, which `runEnded` continues
  (`chat.continue`). `SWITCHES` (3) moves in a row without a good reply, then it stays; `onYield` at most `IN_A_ROW`
  (5) a run. `afterRun` is not the engine's `afterRun` (that one holds the run open, and is not asked after a
  failure) but the busy-to-idle edge in `chats.ts`. `afterTool` may return `{ output }`, which replaces the result
  the model reads. Operations: `chat.fork`, `chat.continue`, `chat.reset`, `chat.compact`, `chat.note` (a passive
  `write` of a kind `<name>.<what>`, never `pi.`/`app.`). Tried in a scratch window with an addition moving
  `synthetic` to `synthetic-2` and "synthetic fail <error>" (`dev-model.ts`): a usage limit ended the run and it went
  on with "Answered on synthetic-2."; a 503 was retried there; afterRun saw both ends; fork, note, compact and reset
  wrote their entries.
  `brain.beforeTool(fn)` (one per file, 2026-11-24) is the engine's own `beforeTool` of `ToolTask`, in the same
  extension as `afterTool`: asked with `{ chat, space, tool, args, nested }` for every call, nested ones too; the files
  in order, `{ args }` passed on, the first `{ block }` wins and is named after its file. Unlike the engine's default
  (a throw blocks), a file that throws, hangs past two seconds or answers something else is passed over and the call
  runs: a broken addition must not stop the agent. An addition's tool gets `execute(args, call)`: `chat`, `space`,
  `id`, `signal` (the engine's `context.abortSignal`, which Stop aborts), `output` and `details` (`api.output` and
  `api.details`); `reduce` shows a running call's slot output and details from `pi.live.tools`, and a result's
  `details` on its step. Before, the brain handed a tool only its arguments. `agent.run` takes `model` and `id`, and
  `agent.stop {id}` aborts it. No feature (subagents, approvals, memory) is shipped: these only stop holding back
  what the engine gives, so people build those by asking. `brain/test/before-tool.test.ts`; tried in a scratch window
  with "synthetic tool <name> {json}" (a block, live output, a Stop click reaching the tool, `agent.run` on
  `synthetic-2` stopped by id).
  `brain.afterTool(fn)` (one per file) is asked after each top-level tool call with `{ chat, space, tool, failed,
  context }`, `context` read from the newest assistant entry with usage (`used`/`window`/`model`, as the view's);
  what it returns becomes an `api.diagnostic`-style remark (code `addition_note`, `NOTE_CODE` in chat.ts) at the end
  of the result, which `withoutNotes` keeps out of the transcript. One `ToolTask` hook in `startAdditions` serves
  every file, so reloading a file does not touch the registry; the files are asked together, two seconds each.
  Before it, an addition could reach a running conversation only by `chat.send`, a steer the person saw as "You
  steered" and the agent read only after its current step (the owner's context nudges, 2026-11-21).
  `brain/test/after-tool.test.ts`; tried 2026-11-21 in a scratch window with the synthetic model.
- The brain's own opinions are app files (2026-11-26, the owner: build capabilities, not features). How a long task runs
  to its end, the notes of a project on the first call there, the agent's notifications and when a conversation moves
  into a space were brain code nobody could change by asking; they are `seed/brain/finish.mjs`, `project-notes.mjs`,
  `alerts.mjs` and `moves.mjs`, loaded as any addition, and the brain keeps only general primitives they stand on:
  `afterTool` is told `args`, `cwd` and `instructions`; the `here` topic (`ui.ts`); `notifications.post`, `chat.place`,
  `folder.notes`; `onYield`'s limit of five is now in a row without a tool call between (`afterTool` resets it), since
  `finish.mjs` loops on purpose. `brain/test/defaults.test.ts` loads each file with a made-up brain. Something new the
  brain would decide for the person goes the same way: a primitive in the brain, the decision in `seed/brain/`.
- The app is one file per part, because the agent edits it by part: `main.js` (the chrome and the sheet),
  `home.js`, `chat.js`, `composer.js`, `notch.js`, `question.js`, `theme.js`, `motion.js`, `ui.js`,
  `parts.js`. `connect.js` is signing in to a provider, shared by Settings › Models and the welcome `home.js`
  shows while no model is connected.
- The introduction (`seed/onboarding.js`) fills the window at the first start. It opens with a splash
  (`seed/onboarding/splash.js`, always dark): the icon's ring draws itself as a filled band between two ellipses,
  the inner one higher so the near side is thicker, under a soft glow (a box shadow of an empty oval), then
  "Welcome to Spaces", "The app that you build." and "Show me" (Enter, →). Then one made-up window tells the story
  in five scenes (`seed/onboarding/story.js`: the app starts empty, a wish becomes a space, a space updates itself and
  is used, the whole app changes by asking, it is their software against a roadmap's feature request), each a function
  of its time that plays once and holds, under a card with its line and Back/Next (←, →, Enter); the owner asked for
  it on 2026-11-20 because the four people alone did not say what Spaces is. Then four made-up spaces
  (`seed/onboarding/`: engineer, trading, decks, diary, in that order: dark, dark, light, light), each a file that exports its `Look` and draws with `parts.js`
  and its own artwork from made-up data, in a made-up sidebar, under the line "Whether you are a software engineer, a
  crypto bro, a punkie or a princess, this space is for you." The window glides from one look to the next over 900 ms
  (`compose`, `between`, `wearComposed` in `theme.js`, stepped every 33 ms) instead of cutting; `between` writes an
  opaque colour with six digits, since views add their own opacity to one (`${colors.ok}24`), and an eight-digit
  result threw "not a valid color literal" mid-glide. The artwork is in
  `seed/assets/onboarding/<scene>/`: full-colour SVGs through `image()` (resvg, with no fonts, so words stay in the
  scene) and bitmaps made from generated images (polaroids, faces, deck art). `scripts/onboarding_art.py` draws
  the SVGs from seeded code and remakes the bitmaps from a folder of raw images; the window caches a picture by its
  path, so restart it to see one redrawn. Each change of person calls `restage()`, so its cards come in
  and its figures count up again. The people turn every 6.5 s until the person picks one (sidebar row, a name of the
  line), then wait 15 s; the marks under the card are the six steps. "Get started" goes to connecting a model: `connect.js` with `{ tiles: true }`, the
  two plans most people pay for, ChatGPT and Claude, as tiles in one row with their marks (`seed/assets/logos/`, the
  site's monochrome SVGs, tinted by the text colour), a row of a few more (GitHub Copilot first) and a menu of the rest; which model is chosen in the composer and Settings, not here. Every other setting keeps its default. "Open Spaces" (or "Skip for now") writes `onboarded: true` to config.json and the window shows home. The brain's `settings` topic says
  `onboarded`; without the key it is true when the home held conversations or spaces at the brain's start
  (`used` in `brain/src/main.ts`), so a home from before the introduction never sees it by itself. `main.js` shows
  it for `onboarded: false` once per window, and for `emit("onboarding")`, which Settings › General ("Show again") and
  the menu's Spaces › Show Introduction (`ShowIntroduction` in `src/kernel.rs`, a `ui.emit` to the brain) send;
  `emit("onboarding", "close")` ends it. While it is shown `dress()` does nothing and the backdrop is taken away.
  Try it in a new `SPACES_HOME` with an empty `PI_CODING_AGENT_DIR`.
- Drawing in a space (2026-11-27, canvas-engine; `vendor/gpui-shell/PATCH.md`, the last two sections): an element
  takes a finger's drag with `on_touch_drag`, the finger's own path instead of a scroll locked to one axis, and a
  `Path` from `PathBuilder.build()` is native geometry that keeps its triangles, so a script that keeps its paths
  between renders draws them again with one call each. The canvas itself is the owner's own space, not in `seed/`.
  A space that follows its own data must not take its own writes coming back as news: the owner's canvas compared an
  echo with its last save only, an older echo arriving after a newer save replaced the document, and every cache
  keyed on the shape objects was thrown away after each stroke.
- Reduced motion: `host.reducedMotion()` (`src/theme.rs`) reads `NSWorkspace.accessibilityDisplayShouldReduceMotion`,
  and `calm()` in `motion.js` asks it at most once a second. When it is on, `enter` and `tween` draw what is new in its
  place and the introduction does not turn by itself. The kernel sets GPUI's `reduce_motion` from it at start, which
  stills the native spinners and shimmer.
- A view is made with `cx.new` in `init` or an event handler, never in `render`: there it throws ("cx.new(Class,
  props) cannot run during render"). The checks render each view once with no data, so they miss a branch that
  only some brain state reaches, such as the welcome. Run that state for real: `pgd-first` style, a new
  `SPACES_HOME`, an empty `PI_CODING_AGENT_DIR` and a PATH without `~/.local/bin` (where `claude` is),
  which is a Mac that has never run the app.
- Motion (`seed/motion.js`): the runtime animates only a change between two renders of an element with an
  `id`, so `enter` draws an element once where it starts and asks for the next frame; `tween` re-renders the
  view until a number has arrived. A view that was shown before is not rendered again by itself: the window
  calls `restage()` and `cx.notify(view)` when the sheet changes (`turn` in `main.js`), which is what makes a
  space come in again. To see motion, record the window (a capture of an inactive window can be a stale frame
  from the middle of a transition). A window that is entirely covered, or whose app is hidden, draws nothing,
  so what just came into it would be pictured at its start, which is empty: `src/look.rs` makes such a window
  draw for a second before the agent's `look` is taken. Keep that longer than the slowest entrance.
- The agent's `look({ space })` never moves the person's window. The kernel opens a stage (`follow_stage`,
  `open_stage`, `Stage` in `src/kernel.rs`): a window that is never shown, with the published copy's
  `look.js` mounted as an application of its own (a new generation, so its modules are not the window's),
  draws it until the space has come in, and takes one picture a sheet high per page by moving the content up
  between them. A GPUI view is only rendered again when notified: change what the stage shows through its
  entity with `cx.notify()`, or every page is the same frame. Do not cut pictures with `sips --cropOffset`: it
  is ignored when the crop reaches the bottom edge, and the whole image comes back.
- Navigation inside spaces is a trail in `main.js` (`open`, `go`, `backTo`, `levels`): links push steps, the way
  back (`backLink` above the title, drawn by `page()` in `ui.js` from `wayBack`, which `turn()` sets and then redraws
  the view in sight; over the top left corner for a `fill` step) and ⌘[ pop them, the sidebar and `emit("open")` start a new trail. Every step stays drawn,
  stacked, the ones under the last `invisible()`: GPUI keeps a scroll position (and any element state) only while
  its element is drawn each frame, so a page taken out of the tree comes back scrolled to the top. Do not wrap
  the levels in an element whose id changes (the `stage-N` wrapper): the element ids of everything under it
  change too, and the state is lost the same way. The window tells the brain where the person is with a `here`
  message on the `ui` topic, which `whereIs()` in `brain/src/ui.ts` keeps for the line a message from a space
  opens with.
  A publish loads a new copy whose views are new entities, so GPUI's element state (kept under paths holding the
  views' entity ids) would start empty: `vendor/gpui-shell/src/keep.rs` notes every scroll area and text field under
  a name without them and hands offsets, text, selection and the keyboard to the new copy at the swap (`take_over` in
  `kernel.rs`; the focused field is noted in `mount`, before the copy loads and takes the keyboard). To test it in a
  scratch window, publish with `app.undo`: copying files into `live` by hand is not a publish, the window never hears.
  Scroll restoration is not guaranteed on iOS: on the iPhone 18 Pro simulator, Back from a detail opened at
  the bottom of a long space returned to the top on both the original and the pull-to-refresh change.
- A click is the innermost pressable element's (2026-11-28, click-through; `vendor/gpui-fast/PATCH.md`): before, every
  element with `on_click` under the pointer heard it, so a checkbox or a "+" inside a row pressed the row too. And the
  file dialog is a sheet of the window in front (`prompt_for_paths` in `src/local.rs`, GPUI's free panel only when no
  window is in front or one already has a sheet): the free panel went behind the window at the next click on it, and
  "+" seemed to do nothing. Screen capture is denied to the agent's shell; Cua Driver's `get_window_state` of a scratch
  window (its own pid) pictures native dialogs, which `app.look` does not.
- Attaching (2026-11-28, click-through): `keep` in `brain/src/files.ts` copies a file into the uploads, and attaches
  a folder or a file over `LIMIT` (100 MB) where it is, as a link in the uploads whose `path` is the person's own
  (`upload` resolves it; `folder: true`); both were skipped without a word before. From another computer such a file
  cannot be sent and `local::read` says so (`action-error`). The small notch draws what was attached and the pictures
  of an answer and of the call under way (`prose`, `picture` in `seed/lib/pictures.js`, shared with `chat.js`); pulled
  tall, files dropped on it go to the field in sight (`attach` to `notch-chat`). `brain/test/keep.test.ts`; seen in a
  scratch window with `SPACES_DEV_MODEL=1` and "synthetic pictures".
- A pasted or dropped file shows at once (2026-11-28): `files::hand_over` posts `drop-started` `{ id, count }` before
  the brain keeps the files and `drop-ended` after, `main.js` sends them on as `attaching` to the field they are for,
  and `attachments` in `ui.js` draws `waiting` empty tiles with a spinner. On the iPhone a pasted photo was read as PNG
  (`read_from_clipboard` in `vendor/gpui-ios`): seconds of the main thread and tens of megabytes sent to the Mac in
  base64, with nothing in the field meanwhile. It is now the clipboard's own JPEG or PNG bytes, else JPEG at 0.85.
  The tiles were seen in a scratch window (`ui.emit` of `attaching`); the iOS half was only compiled
  (`cargo check --target aarch64-apple-ios-sim`), not timed on a phone.
- The launch sweep (2026-11-28): fourteen read-only agents listed 91 bugs a stranger would hit, and eight more fixed
  them by part, each on a branch merged here. What was wrong, what changed where and how each was tried is in
  `sweep-notes/<part>.md` (kernel, window, field, chat, settings, words, parts, updaters): read the one for the files
  you touch. Left open there: a picture replaced by a publish stays cached until restart, a publish whose window
  fails to load is already live, and the menu bar panel's render error.
- A phone that folds open (2026-11-28, tried on the iPhone Duo simulator): `main.js` lets a phone whose screen is squat
  (`SQUAT`, long side over short under 1.7; a phone is 2 and more) turn sideways with `host.orientations`, and at
  `DOCKED` (820) wide the sidebar stands beside the sheet (`docked()`), with no menu button, scrim or drawer pan. An
  upright-only app on a screen held sideways is drawn by iOS scaled down in the middle, and `UIScreen.bounds` and
  `nativeBounds` both report that box, so the screen's size cannot tell the inner screen; its shape can. Closed, the
  cover screen sideways (678 wide) keeps the drawer. The simulator's fold and rotation are Device Hub's buttons
  (`simctl` has none); `simctl io screenshot --display 1` is the cover screen and `--display 3` the inner one.
- The publish gate renders each view once with no props, so code that runs only after a click (the open notch, a
  page reached by a link) is not checked by it: click through it with `dev.input` before calling it done.
  Evidence: `flex_shrink()` without an argument passed every check and broke the window at the first link.
- Where a space works is `brain/src/hints.ts` (`SPACE.md`: `description`, `folder`, `within`, `model`, notes). Work from a
  space gets its folder as the conversation's `cwd` and the layered notes as its `instructions`, both through
  `agent(space)` in `main.ts` and Pi Durable's per-conversation agent (`configure`), so nothing else changes for
  other conversations. Hints are read from the published copy only: a folder points an agent with a shell at a
  place, so it changes by a publish the person can undo, and `hintProblems` checks it there. The window gets
  `within` for the sidebar from the `space-hints` topic.
- `app.look` waits in the same queue as the agent's own `look`, which an agent calls right after it publishes,
  so a picture asked for at a publish arrives seconds late (7.5 s once): anything brief after a publish (the
  sidebar's green mark) is missed. Record the screen instead (`pgd-shots/film-pid.sh`, with `FILM_PID` for a
  scratch home other than the main one).
- A home whose agent restyled `main.js`, `chat.js`, `parts.js`, `motion.js` or `DESIGN.md` does not take a
  change to the same lines at start ("the same lines were changed here and there"); asking its agent "Update the
  app to the new version, keeping my design" merges it by hand (about 45 s each for the three design homes,
  which also chose their own values, such as a fainter mark). Check a seed change against those homes with
  `git merge-tree --write-tree --name-only HEAD original` in `<home>/app` before calling it shipped.
- The agent's looks are queued in `brain/src/look.ts`: the host draws one stage at a time and its topics hold only
  the newest request, so looks asked for together used to overwrite each other and time out.
- A picture in a space is `photo` in `parts.js`. The runtime's `image` had no cover fit until 2026-11-28
  (`object_fit("cover")` now): given a relative width alone it is as tall as its file, and given both sizes it is
  shown whole with bars. `photo` is a box
  whose bottom padding is a percentage, which is a share of its width, with the image filling it; the file is
  cropped to that shape beforehand.
- What the agent says is named by turn and place (`naming` in `chat.ts`), the same while it is written and once
  it has an entry: a name that changed at the end made the window draw the answer anew, which showed as a blink.
- The newest turn of a conversation is as tall as the transcript (`landed`, `fill` in `chat.js`), so the
  message just sent lands at the top and the list is at its end at once, which is what lets it follow the
  answer. The `MessageScroller` adds 8 under its last row: a fill taller than the transcript by even a point
  leaves the list "scrolled up", with the jump button showing and no following.
  `seed/skills/<name>/SKILL.md` are the app's skills: `agent.ts` puts each one's `description` in the prompt,
  and the agent reads the file. `skills/space-design/example.js` is a View, so the publish gate keeps it valid.
- On a Mac the open notch is pulled bigger by its edges (`edges`, `grab`, `pull`, `drop` in `notch.js`); past
  `FULL` tall it holds a `Chat` made with `bound: true` (`grown`), which shows the conversation the notch hands it
  and ignores the window's `select`, sized by `height` rather than the window's. While a pull is under way a clear
  layer over the whole window (`pulling`) takes the pointer, because `on_mouse_move` only reaches the element under
  it. A grown notch ignores hover-out and a press elsewhere. A child view that follows a conversation from inside
  its own `render` is never sent it: `Chat` takes up its holder's conversation in a `cx.timer.after(0, ...)`
  (found 2026-11-18: the grown notch stayed empty with the right id and zero turns). Tried with a scratch window on
  the phone's scratch brain (`SPACES_BRAIN_SOCK`), `dev.input` `down`/`drag`/`up` and `app.look`.
- The Mac's menu bar (`menus` in `kernel.rs`): Spaces (About, Settings, Services, Hide, Hide Others, Show All,
  Quit), File (New Chat, Export as PDF), Edit (gpui-base's input actions with the system's `OsAction`s, and Undo Last
  Change to the App), View (sidebar, Ask, Reload; macOS adds Enter Full Screen itself), Go (Back), Window
  (Minimize, Zoom, and what macOS adds), Help (Show Introduction, Reset). The app's own items are its script
  actions (`gpui_shell::action::ShellAction`), bound in the kernel too so each shows its shortcut: a menu reads its
  key equivalents when it is set, before `main.js` binds them. macOS greys an item out unless the active window's
  focus path handles it (`App::is_action_available`), so `main.js` focuses its root at start; read the menus with
  System Events (`AXMenuItemCmdChar`), and expect every window item greyed out while the window is not in front.
- On Windows the system draws its title bar, and an element marked `window_control_area("drag")` is a caption to it
  (`HTCAPTION` in gpui-fast-windows' hit test), so the system takes every press there, even on a button drawn over it:
  the sidebar's button sat in the drag band of the traffic lights and did nothing on Windows (2026-11-24). `main.js`
  marks no drag area there (`WINDOWS`, from `platform()` of "os") and puts the button at the left edge (`LIGHTS`). The
  sidebar's edge drags its width (`sideEdge`, 200 to 420, kept as `sideWidth` in localStorage); what moves with it
  glides only when it is not being dragged (`glide()`). Seen on a Mac in a scratch window; not yet on the PC.
- A space's web page on Windows (2026-11-24) is drawn into GPUI Fast's composition like the Mac's: WebView2 through a
  composition controller (`with_composition_visual_target` in `vendor/lb-wry`, PATCH.md) whose root visual is the
  native surface's DirectComposition visual, which the engine stacks between the window's content and its overlays.
  Before, wry made it a child window, which covers everything, so the notch, menus and dialogs went under the page.
  A visual gets no input from Windows: `vendor/gpui-webview/src/windows_composition.rs` registers the surface's
  `on_input`, which the engine calls only for the pointer over the page and not under an overlay, and sends it on with
  `SendMouseInput` (device pixels from the page's corner); a press gives the page the keyboard (`MoveFocus`), and the
  page's cursor (`CursorChanged`) is set on each move. `GPUI_DISABLE_DIRECT_COMPOSITION=true` falls back to the child
  window. Tried on the PC with a scratch home's test page: the open notch over the page, a click on the notch's field
  stayed the notch's and the same spot pressed the page's button once it closed; hover, typing, wheel and a resize
  worked; with composition off the page covered the notch again. A right-click menu and a dialog over a page were not
  opened there (they are the same overlay layer as the notch).
- The menu bar's notch (2026-11-24, Mac): `src/tray.rs` puts the app's ring in the menu bar (`NSStatusItem`, a
  template PNG `assets/tray.png`, so macOS tints it). A click opens a `WindowKind::PopUp` panel (non-activating: the
  app in front stays in front) under the icon, mounting the published copy's `seed/tray.js` in a runtime of its own,
  as a stage is (`open_tray` in `kernel.rs`). `tray.js` is `Notch` with `tray: true` (`alone` in `notch.js`): always
  open, no space, writing to a conversation of no space, kept in `localStorage` `tray:chat`; History and New chat are
  home's conversations. The panel measures its content (`Panel`, `on_children_prepainted`) and resizes to it. It closes
  on a second click, Esc (`host.tray("close")`), losing the key window, and "Open it in the window" (`host.tray("open")`).
  The two copies share the process's bus, so the panel's notch ignores `notch` and `attach` messages. For tests:
  `dev.input {"type":"tray"}` clicks the icon, `"tray": true` on any input plays it into the panel, and
  `app.look {"tray": true}` pictures the panel. Tried in a scratch window with the synthetic model: opened, typed,
  sent, answered and grew, Esc closed, reopened on the same conversation. Not yet tried: a real click on the icon and
  a click elsewhere (screen capture is denied to the agent's shell). Windows' tray is not built.
- The whole window zooms (2026-11-24): ⌘=, ⌘− and ⌘0 (`zoomBy` and `zoomed` in `seed/main.js`, also View › Zoom In,
  Zoom Out, Actual Size in `kernel.rs`), kept per window in the `local` key `settings/zoom` (each Mac or client its own; in `data` one client's ⌘= zoomed every window, 2026-11-24) (Settings › General › Zoom, a `picker`),
  and the level shows over the sheet's top right corner for 1.6 s with Reset (`zoomLevel`). Scripts call
  `window.set_zoom(n)` / `window.zoom()`, the engine's `Window::set_zoom` (`vendor/gpui-fast/PATCH.md`, "A window
  zooms as a whole"). The window's points are then the Mac's divided by the zoom: what the host lays in AppKit points
  (a backdrop's area in `showBackdrop`, a page's place in `look::frame`) is multiplied by it, and the traffic lights do
  not zoom. `dev.input` goes through `dispatch_platform_event`, so a played click is in unzoomed points, as a real
  one. A phone keeps its own size. Tried in a scratch window: 125% clicks, 75%, a restart keeping it, a web page.
  `set_zoom` tells the window's bounds observers at the end of the effect cycle, not at once: a saved zoom is set
  from `main.js`'s `init`, inside the kernel's mount, and the kernel's own bounds observer then leased the kernel a
  second time, so every Windows client at 125% aborted at start in 0.1.18 to 0.1.21 (2026-11-26; a Mac at 100% never
  called it). A `SPACES_HOME` run is never a client, so reproduce with a copy of `Spaces Client` beside the home.
- Keys on a Mac. Kernel: ⌘Q, ⌥⌘Z (undo the last change), ⌥⌘R (reload the app). `main.js` (`bind_keys`): ⌘N new
  chat, ⌘B sidebar, ⌘, Settings, ⌘[ back (also from a space's conversation in full to its space, `back`), ⌘P PDF,
  ⌘K the field where the agent is asked (the notch over a space, else the conversation's or home's: `type`
  messages to `Composer`), ⌘1-⌘9 the sidebar's top spaces (`nth`). Esc (`escape`, an `on_key_down` on the window's
  root, reached once a field's own Escape propagates) closes the notch, grown or not; in a conversation the agent
  works in, two within 900 ms stop it and the first says so under the field. Enter sends, Shift-Enter breaks the
  line. Opening a conversation puts the keyboard in its field; any other change of what the sheet shows, and the
  notch closing with the keyboard in it, hand it to the window's root (`keys`). GPUI dispatches a key on a focus
  handle that is no longer drawn from the window's root, outside the script's tree, so before this every shortcut
  went dead after the notch closed or Home's field gave way to the conversation, until a click (2026-11-18).
- A conversation of a space opened in full shows "‹ <space>" over its transcript (`way` in `chat.js`, the name from
  `backing` in `main.js`); it and ⌘[ open the space with the conversation in its notch. On a phone it stands beside
  the menu button.
- There is no strip along the top and no column beside a space. The notch (`seed/notch.js`) is the way to the agent
  from a space: `main.js` hands it the space, the conversation (`along()`: the sidebar conversation whose agent
  called `show`, bus message `beside` `{ space, chat }` sent before `open`, else the one the space uses), in `hand()`. Every window of the brain (another Mac, a phone) hears that `beside`/`open` pair on the `ui` topic, so a
  window follows it only when the person is in that conversation there (`follows` in `main.js`: open in full, or in
  the notch while it is open, which the notch says with `notch-shown`; with the notch closed the owner has dropped
  something in the top space of an area and stays there), and lets the `open` by otherwise. A window the conversation was written from
  (`written-here`, kept by `chats.send`/`agent.here`/`agent.ask` in `seed/lib/brain.js`) marks the space's row instead
  (`away`, `shownAway`, kept in sessionStorage as `shown-away` because a publish reloads the app; `news` draws it as
  the unread dot, `noticed` clears it) and keeps the conversation for that space's notch. Until 2026-11-27 a window
  followed every conversation written from it, so with several agents at work it left what the person was reading
  at each `show`. Tried in a scratch window with "synthetic tool show {…}": typed in sight, the window went; sent to
  a conversation typed earlier while on another space, it stayed and the row got its dot, gone on opening it with
  the conversation in the notch; sent by `scratch.sh call` (not written there), nothing.
  Before (2026-11-24) a second Mac on a shared brain jumped to every space the main Mac's agent showed. It is painted as the window's tint over a solid `pane`: GPUI has no per-element
  backdrop, so the real glass cannot show through anything drawn over the sheet. A script cannot focus a field,
  so the notch draws a zero-size element tracking its own focus handle just before its field (`tab_index(0)`, the
  field's own Tab order) and calls `handle.focus()` then `window.focus_next()` (`type`); `tab_index` on an
  `Input` itself is ignored with a warning. GPUI does not always report the pointer leaving before a press
  elsewhere, so `on_mouse_down_out` clears the hover too. Verified 2026-11-15 with `dev.input`: a click on the
  closed notch and ⌘K both put typed text in the field.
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
- Text fields a space can style (2026-11-27, text-styles): a script reads a field's selection (`selected_range()`, the
  `select` event) and paints ranges of its plain text (`set_styles`, `styles`), so a rich composer is built by asking and
  none is shipped (`seed/prompts/app.md`, "What the runtime guide leaves out"). The ranges are one list of
  `TextDecoration`s on every input mode, composed after the code editor's layers and slid with each edit (vendor
  gpui-base and gpui-shell PATCH.md). A space's ⌘B must be bound in context `"<its context> > Input"`: a binding with
  no context counts as deepest, so the window's ⌘B (sidebar) beat one in the space's own context. Neither vendored
  crate's tests run from the workspace (`cargo test -p gpui-base` refuses; a standalone build of gpui-shell does not
  compile with the patched gpui-base), so it was tried in a scratch window with a test space (`dev.input` `key` takes
  `keystroke`, not `key`): ⌘B bolded a selection, ⌘I styled typing live and again typed plain, the select event
  followed the caret.
- Camera and microphone (2026-11-27, call-ready): the bundle declares `NSCameraUsageDescription` and
  `NSMicrophoneUsageDescription` (`scripts/bundle.sh`) and the hardened runtime's `device.camera` and
  `device.audio-input` (`scripts/entitlements/spaces.plist`); lb-wry answers WebKit's media request with `Prompt`
  instead of `Grant` (`vendor/lb-wry/PATCH.md`). Only a bundle can be tried: macOS refuses an app with no usage string, so
  `scratch.sh start` (the bare binary) cannot; `scripts/bundle.sh debug` and `open -n --env SPACES_HOME=… Spaces.app`.
  Tried with a test page: video and audio tracks live, about 30 frames a second, and still counting while the space was
  parked in another one (`parking` in `main.js`, a page at no size).
- A window's own view choices (2026-11-24): `local` in `seed/lib/brain.js` has `data`'s `get`/`set`/`follow` but keeps
  the value in that window's `localStorage` (`local:<key>`) and tells its followers over the bus. With a phone, a
  second Mac or a team on one brain, a period, filter, sort or tab kept in `data` moved every window at once (the
  owner's Analytics period flipped from 24h to 7d when another client picked it). Spaces decide per key: what the space
  is about is `data`, how a window looks at it is `local` (`seed/prompts/app.md` "Data", the space-design skill's "Keep
  the choice"). A key read locally for the first time starts from the shared value, so a moved space opens as left.
- How fresh a space that updates itself is stands at the end of its title's line (`freshness` and `setFresh` in
  `seed/ui.js`, set by `freshen` in `main.js` from the `updates` topic; a `fill` space has it in its top right corner),
  not in the notch, which is the conversation's: it is about the space. ⌘R (`update_space`, also View › Update Space
  in `kernel.rs`) runs the open space's updater. A first try put it on a line of its own under every title, which
  the person found terrible: a space with an updater must not look taller than one without (2026-11-18).
- Scripts are not told of a resize, and a view may not `set_props` on another while it renders. The kernel
  reports the window's size (`host.window`, topic `window`); `main.js` decides the layout in `arrange()`, from
  handlers only.
- The script runtime has no locale data: `toLocaleString()` does not group digits. Use `number()` and
  `dayName()` from `seed/lib/format.js`.
- A conversation of a space is an ordinary conversation with `space` in its metadata (`chats.ts`), on the `chats`
  topic with the others. A space has any number of them and uses one at a time: the one the person last started
  or picked (`chat.use {space, chat}`, kept as `inUse` in the `app.chats` document; no `chat` means a new one,
  made by the space's next message), else its latest. `assistants` (`{space: chatId}`) lists the one each space
  uses, and `chat.send {space}` without a `chat` writes to it. The notch has New chat and History; a row of the
  sidebar that belongs to a space carries its icon and opens the space with that conversation in the notch, open
  (`visit` in `main.js`, bus message `notch`). Conversations made before this were named after their
  space; `retitle` names them for their first message at the brain's start. A conversation started from home
  moves into any space it `show`s, and one of a space into a space within its own (`inside`, from `space-hints`;
  2026-11-27: a release asked for in the project's space goes to its releases space) or one with no conversations
  yet, such as one it made for its task; `chat.place` leaves the space it came from using no conversation, so the next
  message there starts a new one instead of landing in its latest older one (`seed/brain/moves.mjs` on `brain.afterTool` of `show`, through `chat.place`; until 2026-11-26 `moveTo` in
  the brain): the guide gives every long task a space,
  and since 2026-11-20 tells a home conversation about one existing space ("redo the analytics") to `show` it first.
  Before, only a space with no conversations took one, so such a home chat stayed in the sidebar beside the space: the move is kept in the brain, while a conversation brought along by `show` (`attached` in
  `main.js`) lives only in the window and is gone after the next publish reloads it. What the agent asks
  with `ask_question` is listed in `questions`; `chat.answer` resolves it and `chat.stop` cancels it. Since
  2026-11-28 (bt-hooks) one without a secret parks its call and survives a restart; one for a secret still waits in
  memory (`chats.ask`), and a restart loses it.
- A message from the person is placed as an entry of the app's own kind (`app.said` in `chat.ts`) whose data holds
  what they wrote and attached; the model's text around it (where it was sent from, where the files are) is not
  shown. A message sent while the agent works carries `steer` and becomes a step of the turn it steered, so the
  turn and its clock go on; until its entry exists it waits in `ChatStore.steering` and shows as queued.
  Stop aborts what still waits there and gives it back (`chat.stop` answers `{ text, files }` of the submissions
  that were really aborted, not those already placed); `chats.stop` in `seed/lib/brain.js` emits `unsent`, and the
  composer or notch showing that conversation puts the words before what is typed and the files back (2026-11-24:
  a steer stopped before the agent read it was lost). The synthetic model reads a steer at once, so a click cannot
  beat it: try it with `chat.send` then `chat.stop` at once through `scratch.sh call`.
  An open work fold shows all its steps. A turn whose open work has more than `SPLIT` (24) steps is rows of the
  virtual transcript of its own, one per step (`rowsOf`, `sync` in `seed/chat.js`), so only the steps on screen
  are built; a shorter turn is one row, which keeps the newest turn as tall as the transcript. Until 2026-11-19 a
  turn was always one row and the fold drew only its latest 24 steps behind an "N earlier steps" line.
  The fold is open while `turn.live` (the run goes on). It was open "until there is an answer", and a reply's words
  are its answer until a tool call follows them, so it closed and opened at every narrated step and the view jumped.
- A conversation's view (`follow` in `brain/src/chats.ts`) is reduced from a `ConversationTranscript` of
  pi-durable, merged with every value of the conversation's watch and loaded back to the newest reset when the chat
  is first followed. The watch's entries are a window that drops its oldest at 400 (to 200): reduced from the window,
  a long run pushed the turns before it, and its own first steps and the person's message, out of the transcript,
  and the window, its turns fewer, started its list again at the bottom. A gap (entries a stalled watch skipped) is
  loaded at once.
- A tool call's step (`reduce` in `brain/src/chat.ts`) carries the start of its input and output (`INPUT_LIMIT`,
  `OUTPUT_LIMIT`, 4,000 characters), `size` (all the output's characters), `startedAt`/`endedAt` (from the result's
  `durationMs`) and the `timeout` the call asked for (`timeoutOf`, as pi-gna's `toolTimeoutMs`). Opening the step asks
  `chat.output {chat, call}` for both whole; `opened` in `seed/chat.js` shows the input, the output (400 lines, then
  "Show all", as pi-gna's `Clipped`), the line count and Copy input/output, and the row ends with "4.2s / 30m".
  Every cut goes through `cut()`, which never ends inside a surrogate pair: `slice(0, 4000)` split a flag emoji
  (2026-11-21, a fetched page), the brain wrote a lone `\ud83c`, the window's reader dropped the whole `chat.watch`
  answer without an error, and the conversation showed blank while it ran. A scrolling `div` inside the transcript
  (`MessageScroller`) does not take the wheel; a `TextView` with `.scrollable(true)` does, so the boxes are that
  (`scrolling`, the text in a fence, `verbatim`). `brain/test/tool-output.test.ts`; tried in a scratch window with
  "synthetic read <file>" (599 lines, a flag at character 4,000) and "synthetic 2 9000".
- Sends, stops and question answers respond locally before RPC (2026-11-26, `seed/lib/chat-actions.js`). The brain
  only echoes the optional `chat.send.reference` in `said:<ref>` turn ids (steers already use `note:<ref>`); never
  reconcile by text, since identical consecutive sends are valid. The overlay is separate from each follower's
  patch ledger, and ignores older revisions from another follower. A local negative chat id resolves in place;
  do not clear attachments or reset the scroller on that acknowledgement. Stop says Stopping, masks stale busy
  patches until idle, and gates a later send behind cancellation, so the later send is not aborted. Only the
  brain's confirmed unread-steer return restores those steers (`unsent:<chat>:<place>` in sessionStorage until its field takes
  them). Answers keep typed text in memory until confirmation, including secrets. Tests: `chat-actions.test.ts`;
  scratch QA injected ten-second delays and rejections without changing the shipped RPC behavior.
- The window follows a conversation with `chats.follow` (`seed/lib/brain.js`), which calls `chat.watch {chat, rev,
  epoch}` and is sent what changed since `rev` (`Ledger` in `brain/src/patches.ts`): for each turn that changed, its
  fields when they changed, its number of steps and the steps that changed. `applyPatch` (`seed/lib/turns.js`) puts
  them in place and keeps the objects of turns that did not change; `chat.js` remeasures only the rows that changed.
  A revision of another run of the brain (`EPOCH`) gets everything, and a patch that does not fit is asked for again
  whole. The topic `chat/<id>` stays whole for anything else. `node --test brain/test/patches.test.ts` runs the
  ledger and `applyPatch` together over thousands of random revisions (`node --test brain/test/*.test.ts` runs every brain test; `node --test brain/test/` does not find them); `SPACES_HOME=<home> node
  brain/bin/patch-check.ts <chat>` follows a running brain's chat both ways and compares them at every revision.
  Measured 2026-11-17 on a 400-step synthetic turn after five long turns: 1202 revisions equal, 1.35 MB of patches
  against 777 MB whole.
- A long task runs to its end (`seed/brain/finish.mjs`, the app's own addition on `brain.onYield`; until 2026-11-26 `brain/src/finish.ts`): when the agent answers
  while the task of the conversation's space (`<space>/task`, read with `data.get`) says "working", the
  run goes on with a message from the app (starting `[From the app, not the person]`, which `reduce` shows as no
  turn of the person's) saying it is not done and what done means: CI green on the newest commit, review threads
  answered and resolved, the bots run again. The agent ends it by setting "done", "waiting" (it needs the person or
  something outside blocks it) or "failed". After `TRIES` (3) answers in a row that left the task unchanged the run
  ends and the log says so; Stop ends it at once. The guide ("A space for a long task", "Following a long command")
  had the agent start a watcher, say the space follows it and end its turn, which left CI, failures and reviews to
  the person; it now waits with a deadline, the bash tool's `timeout` parameter (`gh pr checks --watch` with
  `timeout: 1800`, a command through `tee` into the space's log; macOS has no `timeout` command) and loops on failures and review comments. A message from a space no longer says "keep it short".
  Tested 2026-11-17 by `node --test brain/test/*.test.ts` and in a scratch window with the synthetic model: a working
  task got three nudges and ended, a done one none.
- Project notes: a space with a folder starts with the AGENTS.md (or CLAUDE.md) of the folder and of each folder above
  it inside the home folder (`projectNotes`, `workOf` in `brain/src/hints.ts`), each up to 48,000 characters and cut
  past that with a line naming the file (`noted`; it was 12,000, which cut a 21,000-character
  AGENTS.md of the owner's in half). Every conversation, one started from home too, gets the notes of a folder it works in the first
  time a tool works there (`seed/brain/project-notes.mjs` on `brain.afterTool`, from `folder.notes`; until 2026-11-26
  `brain/src/folder-notes.ts`, a `wrapTool` of read, edit, write and bash): the folder of a
  file read, edited or written, or the one a command starts with `cd` into or runs `git -C` in. They come as an addition's note
  (code `addition_note`; it was `folder_notes`, still left out of old transcripts), which pi-durable renders at the end of the result as a `<harness>` block,
  once a conversation in a run of the brain. A file is known by its text, not its path: a git worktree's copy of
  notes the conversation already has (from the checkout, or its instructions) is one line, "Same as the notes of
  <file>", and a copy that differs on its branch is given. Prompting the agent to read them was the other way, and
  the one a model forgets.
  `reduce` takes them out of the output the chat shows (`withoutNotes`). Tested 2026-11-17 by `node --test
  brain/test/*.test.ts` and in a scratch window with "synthetic read <path>": the first read in a project got its
  two files outermost first, the second nothing. A scratch run with `HOME` set to its home looks for notes only
  inside that home.
- Links to spaces in a chat: the agent writes `[Name](space:<id>)` or `space:<id>/<page>/<record id>` in markdown
  (`seed/prompts/app.md`), and the answer's `TextView.markdown` in `chat.js` and `notch.js` takes
  `.on_link_click(followLink)` (`seed/lib/bus.js`), which turns them into `go(...)` and hands `http(s)` to the browser.
  "synthetic links <space>" to `spaces-dev/synthetic` answers with one; tested 2026-11-19 in a scratch window: a click
  opened the space.
  The publish check's dangling-link rule (`referenceProblems` in `brain/src/references.ts`) skips `.md` files: the
  guide's examples (`space: "weather"`) refused a publish of `prompts/app.md` on 2026-11-19 and left the person's
  copy behind the original. A deleted space named in a Markdown note is still reported.
- Pictures in a chat: the markdown view draws only pictures it may fetch (the web, which a view's policy does not
  grant), so `reduce` (`withPictures` in `brain/src/chat.ts`) finds the local pictures a text or answer references
  (`![alt](path)`, absolute, `~/` or `file://`) and `pictureAt` (`brain/src/files.ts`) copies each into the uploads
  once (`shown-<hash>.<ext>`, cached by path, time and size) with its size read from its first bytes (`sizeOf`); a
  tool's image results become `images` on its step (`pictureOf`). `prose` in `seed/chat.js` splits the markdown at
  lines of nothing but pictures and draws them there at their shape (720 by 520 at most alone, 352 by 260 beside
  another), outside fenced code; a picture inside a line leaves its alt text and is drawn after the text; a web
  picture becomes a link. A click opens it in Preview (`files.show`, only the uploads). "synthetic pictures" to
  `spaces-dev/synthetic` tests all of it.
- A link to a file in an answer (`/path`, `~/path`, `file://`; `fileOf` in `seed/lib/bus.js`) opens it in the Mac's
  app for it through `files.open` (`brain/src/open.ts`); something that would run (an app, a script, an executable
  with no known kind) is only shown in Finder, since a link can come from anywhere. A preview column beside the sheet
  was built and tried on 2026-11-20 and kept out of the product at the owner's choice; it lives in their own copy.
- The markdown view of an answer draws no picture at all (no asset access for a TextView: an icon, an SVG of our own,
  a data URL and the brain's 127.0.0.1 all came out blank, 2026-11-20). So `seed/answer.js` (`richText`) cuts an
  answer into parts: a line of links to files or spaces (`- [a.md](/x/a.md): what it is`) is a row drawn by the
  app with each one's Lucide icon (a space's own, from `knowSpaces`, called by `main.js` as spaces load; a file
  opens in its app); a fenced
  block whose language is a key of `BLOCKS` (`chart`, `stats`) is drawn by that function from its JSON; the rest
  stays markdown. A new kind is one entry of `BLOCKS` and a line in `seed/prompts/app.md`. "synthetic blocks" to
  `spaces-dev/synthetic` answers with every kind; tested 2026-11-20 in a scratch window: rows, figures and both
  charts drawn, a space row opened the space.
- Notifications (`notify` of an updater, `brain/src/updates.ts`) are posted by the app, not by `osascript`: the brain
  publishes the newest ten on `host/notify`, numbered, and `src/notify.rs` posts those it has not with
  `UNUserNotificationCenter`, so they carry the Spaces icon and name, show while Spaces is in front (the delegate's
  `willPresent`), and a click opens the space (`ui.emit open`). A run that is not an app bundle (a debug build) posts
  them with `osascript`, as Script Editor. The app asks macOS with the first notification, never at its start: asked
  at launch on 2026-11-17, the question came out of nowhere and was answered Don't Allow. It tells the brain what macOS allows
  (`host.notifier`: allowed, denied, unasked, script) after each one and whenever the window comes to the front, and
  Settings › Notifications (`seed/settings/notifications.js`) shows it, with Open System Settings when denied
  (`notifications.openSettings`, the Notifications pane at the app's bundle id), Send a test (`notifications.test`),
  and a switch per space with an updater (`quietSpaces` in config.json). To test it, run the release bundle
  (`scripts/bundle.sh release`) with `open -n --env SPACES_HOME=<home> --env SPACES_DEV_INPUT=1
  target/release/Spaces.app`. Its bundle id is the installed app's, so the macOS question and the person's answer
  apply to both: tell the person before a test can ask it. `log show --predicate 'process == "usernoted"'` shows
  each notification's delivery and the app's authorization.
- The agent notifies too (`seed/brain/alerts.mjs` on `brain.afterRun` and the `questions` and `here` topics, through
  `notifications.post`; until 2026-11-26 `brain/src/alerts.ts`, called from `ChatStore`): when a run ends (its answer, or why it
  stopped; not a Stop of the person's) and when it waits on `ask_question`, only while the person is not watching
  that conversation: the window is not in front (`host.active`, sent by `kernel.rs` at start and on every activation
  change), or it shows neither the conversation in full nor its space (`here` now carries `chat`). It goes through
  the same `host/notify` with a `chat`; a click sends `ui.emit visit {chat}`, which `main.js` opens with `visit`.
  Switch: Settings › Notifications › Agent (`agentNotifications`), under the main switch and `quietSpaces`. The
  phone gets none while its app is closed: that needs APNs and a relay. Tested 2026-11-20 with the synthetic model in
  a scratch window: away notified, watching and Stop did not, the switch silenced it.
- `SPACES_DEV_MODEL=1` gives the brain the model `spaces-dev/synthetic` (`brain/src/dev-model.ts`, pi-ai's faux
  provider): a message "synthetic 200 3000" makes it work for 200 steps (thinking, a sentence, a `seq` command of
  about 3000 characters of output) and then answer, at `SPACES_DEV_MODEL_SPEED` tokens a second (400). With
  `"model": "spaces-dev/synthetic"` in a scratch home's config.json it tests long turns, scrolling while they run,
  and the transcript, with no account.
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
  the rendered frame (`src/look.rs`); the frame's overlay is drawn first, so an open notch over a page is
  under the page in a picture. Verified 2026-11-15: a canvas page with filters, data follow, save, and the agent's
  `look` of a never-shown stage. WebKit's snapshot shows a WebGL canvas blank unless its context has
  `preserveDrawingBuffer: true` (the photo-editor agent lost about 6 minutes to it; the guide says so now).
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
- Code mode (`brain/src/codemode.ts`): pi-durable's `codemode` tool, so the agent writes one JavaScript script that
  calls its other tools (`tools.bash`, `tools.read`, `tools.data_get`, MCP tools) as nested calls and only the script's
  output reaches the model. QuickJS in a worker thread (`CodemodeSandbox`, 256 MB), `models: false` (no classifier or
  image models in scripts). The other tools stay offered directly. On unless config.json has `codeMode: false`
  (Settings › Agent › Tools › Scripts); `applyCodeMode` installs or uninstalls the extension at start and in
  `applyConfig`. Tried 2026-11-22 in a scratch window on Haiku 5.5: one step ran four `bash` calls and answered
  right; off, the model said it had no such tool, on again it had. The Nov 17 debug binary showed "could not start"
  (`connect` missing in `host`): use the release `spaces` of the same Rust for a scratch window.
- Diagrams (`seed/diagram.js`): `diagram(text, cx)` in a space and a fenced `mermaid` block in an answer (`BLOCKS`
  in `answer.js`) draw Mermaid text natively. Pele (`seed/lib/pele.js`, MIT, the npm package's `dist/pele.js` with a
  comment on top; update it by copying the new file) lays the text out and returns SVG; `layout` reads that SVG into
  rects, circles, paths and words with their places and `drawDiagram` draws them as elements and `window.paint_path`
  lines, in the theme's colours, kept by text and width. Not `image()` of the SVG: resvg does not know the app's
  `fonts/`, so labels fell back to a serif face, and a picture file under `assets/` never reached a Windows client
  window (2026-11-22). Pele loads in the script runtime in about 50 ms and lays a diagram out in 1 ms. Classes `ok`,
  `bad`, `warn`, `now` on a node colour it with no `classDef`. `steps` in `parts.js` is the numbered steps of a task.
  How a task's page is laid out (steps always, a diagram only for behaviour, columns by kind of work, never files
  and line counts) is `seed/prompts/app.md`, "How a task space is laid out", agreed with the owner on mocks that day.
- Maths (`seed/math.js`, 2026-11-26): LaTeX drawn natively, as the diagrams are. MathJax 3 (`seed/lib/mathjax.js`,
  Apache-2.0, 1.5 MB, built by `scripts/mathjax/build.sh`) runs in the window's own runtime, about 3 ms a formula, and
  gives SVG whose glyphs are paths (`fontCache: "none"`); `shapesOf` reads it into fills and strokes in ems and `paint`
  draws them with `window.paint_path` in the text's colour, baseline on the words'. No brain, no picture file, no font:
  it shows the same on a phone. An answer's paragraph with `$…$`, `$$…$$`, `\(…\)`, `\[…\]` or an `align`-like
  environment is drawn by `drawMathText` (words, bold, italic, code, links, bullets, headings; `prose` in `answer.js`),
  every other paragraph stays markdown; a fenced `latex` block is one formula. `$5 or $10` and backticks stay words.
  Spaces get `math(tex, cx)` and `mathText(text, cx)`. Built from MathJax's TypeScript source with
  `useDefineForClassFields: false`: its ES5 files assign `prototype.toString`, which the runtime refuses ("'toString'
  is read-only"), and with define-semantics class fields the TeX handler is undefined at start. MathJax 4 was 113 MB
  with fonts loaded asynchronously. `look.js` loads Pele and MathJax before a stage is pictured, or a `look` caught
  formulas and diagrams as their source. "synthetic math" to `spaces-dev/synthetic` answers with every case.
  Tried in a scratch window: a task space with a state diagram and a sequence diagram, and "synthetic blocks".
- The window reports what it holds, a line a minute, to `~/Library/Logs/Spaces/window-telemetry.jsonl`
  (`src/telemetry.rs`, `ShellRuntime::memory` in vendor/gpui-shell): the script heap as QuickJS counts it, script views
  and copies of the app alive, handlers, the frames GPUI drew that minute and its live layout nodes. The owner's Monitor
  space reads it beside `footprint`. `SPACES_TELEMETRY_DIR` and `SPACES_TELEMETRY_EVERY` (seconds) send a scratch
  window's lines elsewhere and sooner. First finding (2026-11-22, scratch window, eight `app.undo` reloads): copies of the
  app alive went 1 to 9 and the script heap 8.8 to 53 MB, never freed: QuickJS keeps every module ever loaded, and each
  load of the app is a new generation of all of them (`AppModules` in `engine/quickjs/mod.rs`). So every publish grows
  the window for good, by the size of the whole app's scripts. An idle window drew 0 frames a minute.
  Fixed the same day: each copy of the app after the first, and each `look` stage, gets a runtime of its own
  (`Kernel::fresh`), freed with the copy (`PATCH.md`, "A runtime per copy of the app"); 40 publishes on a copy of the
  owner's app went 245 to 611 MB before and 208 to 223 MB after. Application generations are numbered across the
  process: numbered per runtime, the copies had the same number and `keep.rs` handed over no text or keyboard.
- Settings is `seed/settings.js` with one view per section in `seed/settings/`; a space's own section is its
  `settings.js` (topic `space-settings`, published with `spaces`). While it is open `main.js` shows its
  sections in the sidebar (`sections`) and remembers what was open before (`back`).
- Every provider row in Settings › Models and in `connect.js` leads with `providerMark` (`seed/marks.js`): its mark
  from `seed/assets/logos/` (MIT, `@lobehub/icons-static-svg`; `-color.svg` in brand colours through `image()`,
  the rest in one colour through `svg()` tinted by the text), its first letter for a provider with none, and a
  dot for its state (green signed in, amber signing in, red failed, grey signed out). An account takes its
  provider's mark. A brand colour that disappears on the dark tile (Fireworks' purple) uses the one-colour file.
  The composer's model menu and pill draw `providerLogo` (the same mark with no tile, 14 pt) before each provider's
  group and the model in force, and name each model without its brand (`shortName`: "Opus 5.5" under Claude).
- Model names: Claude Code labels a model the Anthropic catalogue does not know yet "<Label> (Claude Code)"
  ("Fable (Claude Code)" for claude-fable-5-2); `brain/src/model-name.ts` names it from its id instead ("Claude Fable
  5.2"), as T3 Code's `formatModelSlugName` does. Test: `brain/test/model-name.test.ts`.
- Models newer than the pi release (GPT-6.2 on ChatGPT, 2026-11: pi-ai 1.6.0 still stops at 6.1) come from pi's
  catalogue online (pi.dev), which `ModelRuntime.create()` does not read by default and which is read only for a
  provider signed in to. `refreshCatalogue` in `main.ts` reads it after the start, every six hours and after each
  sign-in, into pi's `models-store.json`. Before, a new Mac had no 6.2 (a teammate, 2026-11-20); the owner's had it
  only from a hand-written `~/.pi/agent/models.json`. Verified with an empty `PI_CODING_AGENT_DIR` and a stand-in
  ChatGPT login: no 6.2 before the refresh, 6.2 after it and after an offline restart.
- Nothing a person sees says pi: Settings, home and the agent speak of Spaces. Providers are shown by what people
  pay for (`NAMES` and `providerName` in `providers.ts`, also on each model of the `settings` topic as
  `providerName`): one Claude, which is Claude Code (the plan, its accounts "Claude · <name>"), with pi's
  `anthropic` provider listed as "Anthropic API" under Another provider. Settings has Models (the model, thinking
  and accounts; `providers` is an old id that opens it), Agent, Updates, Keys and General (id `app`). A space's menu
  has "Runs on…" once more than one provider can be used, which writes its SPACE.md's `model` (`space.model`).
- Providers are pi's (`brain/src/providers.ts`): `ModelRuntime` reads pi's own `auth.json` and `models.json`,
  so signing in or out in Settings changes pi in the terminal too. Run the app with
  `PI_CODING_AGENT_DIR=<scratch dir>` before testing a sign-in or sign-out; never against the real one.
- Providers that ship with the app are pi packages listed in `PACKAGES` in `providers.ts`, loaded with jiti from
  the `pi.extensions` entry of their `package.json` (Node does not strip TypeScript under `node_modules`) and
  registered with `registerNativeProvider`. `@earendil-works/pi-claude-code` is pinned to a commit of its GitHub
  repository; it is not on npm. Its Opus models reject a request with thinking off ("thinking.type.disabled is
  not supported"), so a call without a thinking level (`think` in `main.ts`) passes one.
- `brain/patches/` holds fixes to packages that upstream does not have yet, applied by `patch-package` after every
  `npm install` (`postinstall`). The pi-claude-code patch keeps a request at Anthropic's four cache breakpoints
  (upstream issue #40); drop it when the pinned commit has that fix. It also makes `createClaudeCodeProvider`
  take an account (`{ id, name, configDir }`): upstream has no multi-account support (pi issue #5502 was closed
  unbuilt), so keep that part of the patch until it does.
  It also sends a tool result marked as an error as text only, with a note that its images were left out: Anthropic
  rejects an image there ("all content must be type `text` if `is_error`"), Claude Code drops it, and the relay
  then threw "Claude Code request lost a image block in user message N" on every later request of that conversation
  (2026-11-20: a failed `run_steps` of the computer tool, which returns a screenshot). `brain/test/claude-code-error-image.test.ts`.
  It also lets `createClaudeCodeProvider` take `cwdOf(sessionId)`: Claude Code tells the model the directory it was
  started in ("Primary working directory"), the connector started it in the brain's own (`/` for the app), and every
  conversation on Claude was told `/` and spent a step on `pwd`. `brain/src/claude-cwd.ts` notes each conversation's
  agent `cwd` under its Pi session id in a `beforeRequest` hook, and the connector starts `claude` there.
  `brain/test/claude-cwd.test.ts` (a stand-in `claude` that must answer `auth status` first). Verified 2026-11-20 in a
  scratch home with Haiku: it quoted "Primary working directory: <home>/app". A scratch window needs a binary built from
  the current `src/`/`vendor/`: the Nov 17 debug binary could not resolve the `bus` module and showed "could not start".
- More accounts of a provider are config.json's `accounts`, each registered as a provider of its own by
  `syncAccounts` in `brain/src/providers.ts` at start and on every config change, named "<Claude|ChatGPT> · <name>".
  Claude: `{ provider: "claude-code", id: "claude-code-<n>", name, folder }`. Claude Code keeps each login in its own
  Keychain entry when `CLAUDE_CONFIG_DIR` is set (`Claude Code-credentials-<sha256(folder)[0:8]>`); signing in and
  out runs `claude auth login --claudeai` / `logout` with that folder (`claudeLogin`, as pi-gna's
  `resources/pi-auth.mts` does), and nothing is stored in pi's auth.json. `claudeEnv` throws for an id that is neither
  `claude-code` nor a Claude account, so no cleanup can sign the default login out. ChatGPT:
  `{ provider: "openai-codex", id: "openai-codex-<n>", name }`, a copy of pi's `openai-codex` provider under that id
  with its models re-tagged (`copyProvider`), so pi keeps its OAuth login apart in auth.json (one credential per
  provider id; pi in the terminal ignores ids it does not know) and the stream takes the account from that token.
  Its sign-in page gets `prompt=login` so the browser asks which account; pi's "login method" question is answered
  "browser" and its paste prompt reworded. "Add account" (`addAccount`) signs in at once; its steps stand under the
  provider's line (the `login` topic's `adding`), and the account is listed only once signed in. Every sign-in of
  an account goes through `checkAccount`: one signed in as the provider's own login or another account's (same
  email / same `chatgpt_account_id`) is signed out and refused, saying to switch account on claude.ai or
  chatgpt.com or use a private window (the steps have "Copy link"), since the provider's page signs in whoever the
  browser is; an account still named "New account" takes the email (Claude: `claude auth status --json`; ChatGPT:
  the access token's profile claim). An add that does not end signed in takes the account away again, its reason
  kept under the provider's line. Evidence: 2026-11-17 the person's adds vanished with the reason drawn in the
  removed row; reproduced with a stand-in `claude` (`PI_CLAUDE_CODE_COMMAND`) that signs a folder in as the pasted
  "code", which is how to test this without real accounts. Remove signs it out (and deletes an app-made Claude folder). Which provider an id is a login
  of is `kindOf`. The model of a conversation is chosen in `agent(space, chat)` in `main.ts`: the person's choice,
  then the space's `model:` (inherited, `modelOf` in `hints.ts`), then an addition's `brain.model`
  (`chooseModel` in `additions.ts`); a name that cannot be used is logged and passed over. While testing, sign in
  and out only with scratch accounts, never the person's own: `claude auth status` is read-only, and a ChatGPT login
  copied into a scratch `PI_CODING_AGENT_DIR` is safe only while it is unexpired (a refresh rotates the token).
- A provider error the person met is reproduced with `node brain/bin/replay.mjs <home> <conversation> <last entry>
  [connector dir]`: it sends the conversation's history up to that entry through one pi-claude-code checkout,
  reading `brain.sqlite` read-only. Compare an old and a new checkout (`git worktree add` of the connector, with
  its `node_modules` linked). Evidence: 2026-11-14, the "tool_use.id: String should match pattern" 400 of a
  conversation switched to Claude Code came back on the old pin and was gone on the new one. A replay does not
  carry what Claude Code adds at that moment (reminders, attachments), so a request-shape error may not come back.
- The agent's sections (`sections` in `agent.ts`) are its instructions, and Pi records every change to them as a
  patch in each conversation's history. Nothing that moves goes in them: no times, counts or "minutes ago".
  Evidence: 2026-11-14, "last ran N minutes ago" in `updaters` made 55 of the 70 patches in the person's
  conversations.
- A new brain capability is a `handle(...)` in `brain/src/main.ts` plus a wrapper in `seed/lib/brain.js`. The
  kernel does not change.
- The website, usespaces.app, is `site/`: `python3 site/build.py` writes `site/dist` (not in git), and
  `python3 -m http.server -d site/dist` shows it. It has six pages (home, how it works, examples, your data,
  questions, download) and a 404, each a function in `build.py`. Everything a visitor reads is in `words.py`, and
  each line there names something the app does: check a new claim against the code before writing it, and leave
  out what is undecided (price, a release date). `draw.py` draws the window, the dashboards and the small pictures
  in HTML and SVG from fictional data (Atlas; mara-lind, theo-brandt, ines-okafor, jon-vale), never from a real
  space. The look is black and white with greys; the only colour is the state chips of what is drawn. The hero, the
  heading of every other page and the last call are the icon's scene at the size of the page: `ground()` draws the
  pavement and the painted circle as one SVG with the icon's camera (a joint is four projected corners, the ring
  its two edges walked round), in the stage's own units so the window stands in the circle at every width. The
  stage's scale `--s` is `--fit`, which an inline script in `<head>` sets before the first paint (`FIT` in
  `build.py`), with `@media` steps when there is no script, so nothing moves and the page is whole without it. It was
  `tan(atan2(100vw - 40px, 1600px))` in CSS until an iPhone's WebKit read that angle as radians (-1.29): the stage
  showed flipped and folded over the headline in Chrome and Safari on iOS. No trig in CSS; check phones in
  Playwright's WebKit (`~/Code/.worktrees/pgd-webkit`). A window that is not in front runs the page's animations slowly,
  so a screenshot of it shows half-faded text: look at such a window with reduced motion emulated. Icons are the
  app's Lucide set (`site/icons`, with its licence). The AI providers are shown with their real marks in one colour
  (`site/logos`, from the MIT package `@lobehub/icons-static-svg`), only for providers the app signs in to
  (`seed/connect.js`, pi's providers). How to write such a page is the `landing-page` skill.
- The first page's hero turns by itself through ten people's windows (`site/personas.py`, looks in `site/personas.css`,
  loaded on the home page only): each its own sidebar, space, four floating cards and look, as people restyle their own
  Spaces, and not dashboards by default (a diary, a recipe, a tour, a timetable, a map). No pills or picker: the owner
  asked for it to loop on its own. Artwork is the introduction's (`site/art/`, from `seed/assets/onboarding/`); Japan's
  coast is Natural Earth 1:50m (public domain) projected into `site/japan.json`. Check every persona at 1440 wide in
  WebKit by toggling `.on`, not one.
- The build is a draft unless `--live` is given: every page says `noindex` and `robots.txt` turns crawlers away.
  For search engines and language models it writes a title, description, canonical address and share picture into
  each page, JSON-LD (`SoftwareApplication`, `WebSite`, `FAQPage`, a trail), `sitemap.xml`, `robots.txt`,
  `llms.txt` and `llms-full.txt` (the whole site as Markdown, from the same words). `check()` stops a build with a
  title over 60 characters, a description outside 70 to 160, a link to a page or part that is not there, anything
  loaded from another site, or an em dash. `static/` is copied as it is: the icons `scripts/icon.py` draws, `og.jpg`
  (`python3 site/og.py`, which needs Chrome and Pillow), and Cloudflare's `_headers` (files in `/assets` have a
  hash in their name and are kept for a year; the `pages.dev` address is `noindex`). The two greys of text read at
  4.5 to 1 or better on every ground. Measured 2026-11-16 with Lighthouse (mobile, a local server): 100 for
  performance, accessibility, best practices and SEO on all six pages.
- There is no public build, so `BUILD` in `words.py` is `None`: the download page says so and no page links to a
  file. Set it (version, address, size, date, notarized) when there is one. Publishing the site needs the owner's yes.
- Spaces updates itself (`brain/src/update.ts`, topic `update`, Settings › General). The brain reads
  `https://usespaces.app/update.json` 20 s after start and every 6 hours: `{ manifest, signature }`, the manifest a JSON
  text in base64 (`version`, `url`, `sha256`, `size`, `date`, `notes`) signed with Ed25519. Only the public key is in
  the code (`KEY`); the private key is `~/.spaces-signing/update-ed25519.pem`, never in git. A newer version is
  downloaded into `<home>/update`, checked (size, SHA-256, bundle id, version, `codesign --verify`) and its app copied
  out; Restart to update (`update.install`) writes a small shell script that waits for the window and the brain to end,
  swaps the bundle beside itself (the old one kept until the new one is in place) and runs `open -n` on it, logging to
  `~/Library/Logs/Spaces/update.log`; the brain ends the window with SIGTERM. An app the brain does not run from a
  bundle (`target/`), or one translocated or on a disk image, does not update. The new version merges its original as
  any new version does. A release runs `python3 scripts/release-manifest.py <dmg> --notes "…"` after the upload,
  which writes `site/static/update.json`, and the site is deployed with it: publishing that file is what offers the
  update to every copy, so it needs the owner's yes like the rest of a release. A copy older than the first build with
  this file has no updater and is updated by hand once.
  Tested 2026-11-19 with a scratch 0.1.6 bundle against a local server and a test key (`SPACES_UPDATE_URL`,
  `SPACES_UPDATE_KEY`, which also let the image be on 127.0.0.1): a click on Restart to update came back as 0.1.7 with
  its home; a description signed with another key and an image with one byte changed were refused, nothing staged.
  Node's `fetch` (undici) threw an uncaught assertion in its parser against that server, which ended the brain; the
  updater uses `node:http`.
- The source stays private: the DMG is the only thing published. It lives in the R2 bucket `spaces-downloads`, served
  at `https://download.usespaces.app/` (the bucket's custom domain; its root lists nothing), one object per version
  (`Spaces-<version>-arm64.dmg`, uploaded with `npx wrangler r2 object put … --remote` and
  `--content-disposition 'attachment; filename="Spaces.dmg"'`). The site links only to `/download/Spaces.dmg`, which
  `site/static/_redirects` sends there with a 302, so a new version is an upload, a new line there and `BUILD`, and
  `check()` accepts an address `_redirects` serves. 0.1.0 went out 2026-11-16, ad-hoc signed and not notarized, so
  the page says how to Open Anyway. Set `notarized` only once the uploaded DMG was built with the Developer ID.
  The app's interface and brain ship as readable JS and TS inside the bundle; only the Rust kernel is compiled.
- Open source (2026-11-28): Apache-2.0 (`LICENSE`, `NOTICE`, `TRADEMARKS.md` for the name and ring). A build ships
  `THIRD-PARTY-LICENSES.txt`, written by `scripts/licenses.mjs` from `cargo metadata` for the target (the packages
  the program links, not build scripts) and `brain/node_modules`, each licence text once; `bundle.sh` and
  `package.ps1` call it, so a new dependency needs nothing. A vendored copy keeps its upstream licence file. Nothing
  that names a person, a machine, an address or an account goes in this repository: signing identities come from
  the environment (`SPACES_SIGN_IDENTITY`, `SPACES_IOS_IDENTITY`), and `.wrangler` is ignored (its cache held the
  Cloudflare account). The public history starts at one commit; the history before it is private.
- The Windows build is made on a PC reached over ssh (which one is the releaser's own note, not this file's):
  PowerShell (no `&&`), a checkout that is not a git repository (`git archive HEAD` here, `scp`, `tar -xf` there),
  Rust with MSVC, then `scripts\windows\package.ps1 -NoBuild` writes
  `target\windows\Spaces-Setup-<version>.exe`. The installer goes to R2 as `Spaces-Setup-<version>.exe`, and `_redirects` sends
  `/download/Spaces-Setup.exe` there. Installed silently (`/VERYSILENT`) and started in the desktop session it ran.
- Signing and notarizing (2026-11-19): `SPACES_SIGN_IDENTITY="Developer ID Application: <name> (<team id>)"
  SPACES_SIGN_KEYCHAIN=~/Library/Keychains/spaces-codesign.keychain-db sh scripts/dmg.sh` builds, signs, notarizes
  (notarytool profile `spaces-notary` in that keychain, `SPACES_NOTARY_PROFILE`) and staples; about 3 minutes at
  Apple. Unlock the keychain first with the password in `~/.spaces-signing/keychain-password` (it is not the login
  keychain, whose password the owner does not have). `scripts/sign.sh` signs every Mach-O file inside out (found by
  their bytes, `scripts/macho.py`) with the hardened runtime and a timestamp, retrying the timestamp server, which
  dropped one of 14 the first time. Entitlements: the kernel needs `allow-jit` (QuickJS's JIT maps its code with
  `MAP_JIT`), Node `allow-jit`, `allow-unsigned-executable-memory` and
  `disable-library-validation` (`scripts/entitlements/`). Check a build as a download would be: a quarantined copy
  (`xattr -w com.apple.quarantine "0081;<hex time>;Safari;"`) through `spctl -a -t open --context
  context:primary-signature` for the DMG and `spctl -a -t exec` for the app, both "Notarized Developer ID". A worktree
  whose `brain/node_modules` is a link once packed the link (codesign: "invalid destination for symbolic link in
  bundle"); `bundle.sh` copies its contents now.
  A release is bundled from the main checkout's own `brain/node_modules`: after a merge that moves the engine run
  `npm ci` in `brain/` before `scripts/dmg.sh`. 0.1.25's first image (2026-11-28) carried pi 1.5.2 under 1.7 code,
  notarized fine, and its brain stopped five times at start; only the stranger's-Mac run showed it.
- The bundle carries everything it runs: its Node, the brain's packages, git and ripgrep. A Mac without Apple's
  Command Line Tools has only the stub `/usr/bin/git`, and 0.1.0, which relied on it, stopped at the brain's first
  `git init` (the window opened and nothing worked). `scripts/git.sh` fetches dugite-native's git (pinned, checked,
  trimmed of Git Credential Manager, LFS and scalar: 23 MB, with git's COPYING and where its source is) into
  `Resources/git`; `scripts/rg.sh` fetches ripgrep into `Resources/bin`. The kernel names them (`SPACES_GIT`,
  `SPACES_BIN`), and `brain/src/git.ts` puts the bundled git first on the PATH, with `GIT_EXEC_PATH` and
  `GIT_TEMPLATE_DIR` (this build finds neither by itself), only when the Mac has no working git (`xcode-select -p`
  decides for `/usr/bin`, which never brings up Apple's prompt), and `bin/` last; it runs at start and again after
  the login shell's environment replaced the PATH. Test a release as a stranger's Mac: install from the DMG and run
  `Contents/MacOS/Spaces` under `env -i HOME=… USER=… SHELL=/bin/sh PATH=/usr/bin:/bin:/usr/sbin:/sbin
  DEVELOPER_DIR=/nonexistent SPACES_HOME=<new>` (with `PI_CODING_AGENT_DIR=<empty>` for no sign-ins); the log says
  `git: the app's own`. 0.1.1 passed that on 2026-11-16: first start, a publish, the agent's shell, Undo.
- Settings › Devices is listed on a phone too (2026-11-28): 0.1.26 shipped it for desktops only, and with no sidebar
  on a phone nothing there listed, switched or added a computer. On a phone the section is `connected()` in
  `seed/settings/phone.js`: the computers with Show and Forget, and "Scan a code…". Not yet tried on a phone.
- Releases are built on GitHub since 0.1.26 (2026-11-28): the public repository `manuelcecchetto/spaces` holds only
  the clean lineage (local branch `public`: each release is one `git commit-tree` of branch `open-source`'s tree on
  top of it, never main's history), and its `.github/workflows/release.yml` builds a tag `v<version>` for the Mac
  (signed and notarized from repository secrets, `SPACES_NOTARY_KEY*` in `scripts/dmg.sh`), Windows and Linux into a
  draft release. Then by hand: publish the draft (the REST API by release id; `gh release edit` does not find a
  draft by tag), `scripts/release-manifest.py` with the DMG downloaded from the release, `_redirects` and `BUILD`,
  and the site deploy. R2 is no longer used. A just-published asset can answer 404 for some minutes: read it back
  before deploying the site. The phone is `UPLOAD=1 sh scripts/ipa.sh` from this Mac.
- The site is the Cloudflare Pages project `usespaces` (usespaces.pages.dev, and usespaces.app once its DNS record
  exists). To publish: `python3 site/build.py [--live] && npx wrangler pages deploy site/dist --project-name
  usespaces --branch main`, gated on the build's exit code, then read `robots.txt` and a page's headers back from
  the address. Published 2026-11-16 as a draft. wrangler's sign-in can add a domain to the project (the Pages API)
  but cannot write the zone's DNS, so the `CNAME` of a new domain is added in the dashboard.

- The brain triage (2026-11-28, branch `brain-triage`, twelve workstreams merged): 111 findings on what the brain,
  kernel, runtime and phone held back from the app, each built as a primitive (a parameter, a hook, a topic, a binding,
  a method) whose default is the behaviour before, with every decision a person might want otherwise in an editable
  `seed/brain/*.mjs` or a seed constant. `seed/prompts/app.md` names each capability where it belongs. The bullets
  below are one per workstream; tests are in `brain/test/` (230 at the merge) and `cargo test --bin spaces`.
- Conversations (bt-chats): `chat.send` takes `whenBusy` ("steer", "followUp", "reject"), `whenIdle` and `onAbort:
  "keep"` (`sendMode` in brain.ts, the engine's `InputSubmissionDraft`; a follow-up is `Said.followUp`, shown as a
  `queued` turn until placed; `ChatStore.stop` keeps a kept one in `steering`). `reduce` reads `pi.live.compactions`,
  `compactionFailure`, `nestedTools`, `generation.retry.at`, `deferred.pollAt` and `pi.compaction` entries
  (`turn.compacted`, not steps, so a restyled `chat.js` meets no new step kind). `chat.usage` reads `UsageDoc`;
  `chat.search` pages `conversation.entries` (2,000 entries a chat, linear, no index); `chat.archive`/`archived`/
  `restore` (`Meta.archived`). `chat.note` takes `edits` (omit/replace, checked to be the chat's entries). Decisions moved
  to app files: the message frame (`seed/brain/frame.mjs` on `brain.beforeSend`, word for word what `ChatStore.send`
  wrote), titles (`titles.mjs` on `brain.title`), `compact_context` guidance and the "-sol" refusal (`context-gc.mjs`,
  a `beforeTool` now told `model`), and `brain.conversation` (no default file). Tests: `send-mode`, `live-view`,
  `chat-history`, `notes`, `send-hooks`, `defaults`; tried in a scratch window on the synthetic model. A home that
  deletes `frame.mjs` also loses the line telling the agent not to `show` the space it was asked from.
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
- Engine (bt-engine): the pi family at 1.7.0, bumped together and installed for real. One way only: a store written by
  1.7 cannot be opened by 1.5.2 (`task_too_old`), so a person's home that ran it must not get a 1.5.2 build again.
  Hook results are tagged since pi-durable 1.6.1; `additions.ts` keeps the addition API and tags what it gives the
  engine (`brain-hooks.test.ts`). Tool slots can be `sleeping`/`waiting`: a step's `status: "waiting"`, drawn without
  shimmer. Pictures from every tool are fitted by one lazily loaded Photon (`fit-images.ts`, given to `createCodingTools`
  and `createFitImagesExtension`), so `read` shrinks a picture over 2000×2000 instead of refusing it. `data.test.ts`
  fails if a patch of pi-durable appears or `#clear` stops dropping old revisions.
- Hooks (bt-hooks): an addition's tool returns `call.result({ … terminate, handoff, addTools })`, runs `call.tool`, owns
  a child run `call.run` (`tx.createConversation` with task ownership; `wait: false` + `call.park({ runs })` +
  `call.ran`), parks `call.park({ keys, until })` woken by `calls.signal` on `app.wake` keys `<file>:<key>` (who may: this
  Mac, an addition, or the device that wrote the chat's last message). `brain.tool` takes the engine's registration
  fields (`toolOptions`). `beforeTool` may `{ sleep }` (a `GateSleep`; the `calls` topic from `watchTaskGraph`); the
  hooks are installed before `Harness.open` and a gate awaits `ready()`, since the engine reruns held gates on open and
  a held call once ran ungated after a restart. `onYield`/`afterTools`/`afterAnswer` may hand `{ work }` to a file's
  method, run as the task kind `app.addition-work` (no time limit, Stop aborts, rerun after a restart); `afterAnswer`'s
  extension is installed only while a file gives it. `ask_question` without a secret parks (`replay: "safe"`, rebuilt
  into `questions` at start from `parkedQuestions`), so a question survives a restart; with a secret it stays in
  memory. Tests: `parked-calls` (a real Harness on the faux model, closed and reopened), `hooks-closed` (fails if
  `brain` gains commits, tasks, signals or documents). Tried with `kill -9` of the brain in a scratch window.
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
- Runtime (bt-native, vendored gpui-shell and gpui-fast, PATCH.md): `object_fit` and `grayscale` on `image`, web
  pictures checked against `network.hosts` (`text_view::web_image`, a blocking client: the host's GPUI http client is
  the null one), script drag and drop (a drag's end matched by payload: the element is drawn anew with a new handler
  id), file drop on an element, `ScrollHandle` (`on_scroll` read at prepaint, since the area's wheel listener stops the
  event), `window.measure_text`, `font_features`, more motion properties (colours, padding, rotate), force touch, aux
  clicks, the back gesture, `host.pointer`, and `letter_spacing` (applied after shaping, keyed on the asked font ids:
  keyed on shaped runs it tracked every label of the family). Not built: real transforms, backdrop blur, radial
  gradients, masks (they need a vendored gpui-fast-apple). `bindings_test.rs` holds them to the declarations.
- Window (bt-window): a space's `main.js` may export `badge`, `actions`, `notch` and `order` (SPACE.md `order:` in
  `hints.ts`, wins), read in `load` in `seed/main.js` and decided in `seed/lib/rows.js`; drops are routed by `dropTo`
  as the guide always said (Settings' section, a space with `drops` while its notch is closed, else notch, chat, home).
  `seed/steps.js` holds `TOOLS` and `drawStep`; `seed/layout.js` the shared sizes; the head of `seed/lib/bus.js` lists
  every bus message (keep it when adding one); `notch` takes `{ text }`. `rows.test.ts`; tried in a scratch window with
  `fixtures.py` spaces.
- Runs (bt-runs): SPACE.md `tools:` and `thinking:`, `agent.run`'s `tools`, `modelTools`, `thinkingLevel`, `files`,
  `instructions`, `maxTurns`, `cwd`, `details` (`RunAsk` into `agent()`; a filter is the engine's enabled tools, so
  code mode is held to it too, stored by name only: `asChange` casts). The `runs` topic and `app.runs` document
  (`runs.ts`, newest 100), which survive a restart because the submission id is kept and waited on again
  (`RunStore.load`). `brain.wrapTool`, `brain.wrapSection`, `brain.shell` (`createBashTool({ prepare })`),
  `brain.secret` (additions read secrets), `afterResponse`'s `response` (the brain wraps the harness's models to add
  `onResponse`, keyed by the engine's provider session id), config.json `fallbackModels` and `engine`
  (`engineSettings` in `engine.ts`, only known fields of the right type), `modelsError` on `settings`. Tests: `runs`,
  `agent-config` (fails if a file but brain.ts reaches `agent.run`, or a subagent tool ships).
- Store (bt-store): `data.keys` and `data.delete` (`describeKeys`, `deleteData`; a null leaves `app.keys`),
  `app.history` and `app.revert` (a `Spaces-By:` trailer on each publish; `revert` builds the tree with
  `git merge-tree --write-tree` and checks it like a publish), the page bridge's `data.about`, `changes`, `remote.me`,
  `here` and `keep` routes (`pages.ts`; commands, secrets, `agent.run`, history and delete stay out; its server is
  `unref()`ed, or a test importing it hung for 16 minutes), and `checks.json` (`hazards.ts`, matched on the lines a
  publish adds; `off` names only `display-in-state`). Tests: `data`, `history`, `page-bridge`, `checks` (fails if an
  addition gains a way to the gate).
- Updaters (bt-updaters): fenced by Node's `--permission` (`forkOptions` in `updater.ts`: its real folder, `follows`,
  declared `reads`/`writes`, an env of `PLAIN_ENV` and its `env`) plus `fence.ts` for what Node 24.22 leaves open
  (local sockets, `node:sqlite` files and ATTACH, module hooks, `existsSync`). `runs = true` is not fenced at all, since
  `--allow-child-process` voids the model. An updater whose `updates.json` record predates the fence and whose file is
  unchanged keeps running unfenced (`before: true`); all 12 of the owner's were such, and also load fenced. An
  addition's publish check is fenced (`checkFence`, `fence({ network: false })`); once loaded an addition is fully
  trusted (it runs in the brain, which reads the secrets). `days`, `retries`, `timeout` exports; `space`, `why`, `last`
  handed in; `updates.run` answers the whole outcome; `call` reaches only an addition's methods, never a `CLOSED`
  prefix. Tests: `updater-fence`, `updates`, `additions-check`, `commands-closed`.
- MCP (bt-mcp): OAuth for an http server with no Authorization header of its own (pi-mcp's `createMcpAuthProvider`,
  state in the secret `mcp-oauth-<server>`, `mcp.signIn`/`finishSignIn`/`signOut`), resources (three tools offered once
  a server has the capability, and `mcp.resources`/`templates`/`read`), `toMcpModelContent`, structured results for
  scripts (`createMcpResultSchema`, any JSON when the server's schema does not compile), one code mode namespace per
  server (`mcp-<server>`, and an addition's tools under its file's name), progress and `list_changed`, the
  `mcp-notifications` topic, config.json `codeModeLimits` (a deadline written into the script's options line, the only
  place pi-durable reads one). Sampling and elicitation stay unadvertised (`mcp.test.ts` reads what `initialize` sent).
- Look (bt-look): a theme is a restyle, not a recolour. Asked "a cosy autumn theme", a default install changed only
  `theme.js` and `DESIGN.md`, because "The look" opened with "The whole look is `theme.js`"; now it tells a named value
  from a look, and `seed/skills/app-look/SKILL.md` says how to restyle in small in-place edits. Tried on Opus 5.5 in
  scratch homes, old guide against new: the new restyled `ui.js`, `parts.js`, `home.js`, `chat.js`, `notch.js` for
  autumn; "make the accent pink" stayed `theme.js` and `DESIGN.md` on both.
- Docs (brain-triage): every app-facing method of the brain has an `about` (`brain/test/abouts.test.ts` fails for a new
  `handle()` without one, `host.*` and `dev.*` aside; with the abouts taken out it failed), and app.md names the
  methods and topics that were never mentioned (`spaces`, `space-hints`, `space-settings`, `assistants`, `published`,
  `update`, `login`, `brain-additions`, `app.look`, `window.snapshot`, `chat.answer`…). Checked against
  `brain.describe` on a scratch home's brain: 108 methods, none without an about but `host.*`/`dev.*`. The sentence that
  an addition cannot read secrets was false and is gone.

## The installed app

- `scripts/bundle.sh` makes `target/<profile>/Spaces.app`: the kernel in `Contents/MacOS`, and in
  `Contents/Resources` the brain with its packages, `seed/` beside it (the brain finds it at `brain/../seed`, as in
  the repository), a copy of the Node that built it (`node`) and `icon.icns`. `resources()` in `src/brain.rs` is
  how the kernel knows it runs from a bundle; run from `target/` it uses the repository and the `node` on the
  PATH. `scripts/install.sh` copies the bundle to `/Applications` (`--restart` quits the app, swaps and reopens it,
  then checks by inode that the running executable is the installed one: an app relaunched mid-install by something
  else runs the old build from `Spaces.app.old`, and `open` only brings it forward), `scripts/dmg.sh` packs it in a disk image.
- The disk image's window (2026-11-27): `scripts/dmg.sh` packs the app with dmgbuild (1.6.5, in a virtual environment
  of its own under `target/dmg-tools`, made on the first run) from `scripts/dmg_settings.py`, which writes Finder's
  `.DS_Store` itself, so no Finder is scripted. The picture (`assets/dmg/`, drawn by `scripts/dmg_art.py`, committed)
  is the icon's pavement from above with a painted ring round Applications; sizes and spots are
  `scripts/dmg_layout.py`. Three things cost a round each: the window's size includes the 32-point title bar while
  icons and picture are measured from under it; a Finder with the path and status bars on (the owner's) takes 56
  points off the bottom, so nothing that matters is in the last 56 and the picture runs 40 past the window; and Finder
  writes the icons' names black on a light Mac and white on a dark one, so the ground is a mid grey both read on, not
  the icon's near-black. Seen mounted on a dark Mac with both bars on; not seen on a light one, and the signed,
  notarized run of the whole script was not made. dmgbuild still calls `hdiutil`, which macOS 27 warns about.
- A stranger's first minutes (2026-11-28, first-run; tried with 0.1.26 and the fix under `env -i` with a bare PATH, no
  Claude Code, an empty `PI_CODING_AGENT_DIR`). The introduction's provider tiles are a `Connect` view made while
  `onboarding.js` loads, and nothing drew them again when the `login` topic changed: Sign in on Claude without Claude
  Code looked dead until Back and Next. `onboarding.js` now notifies `this.connect` on each `login` and `providers`
  value. Without Claude Code, signing in asks to install it (`claudeLogin` in `providers.ts`, a `select` step) and runs
  Anthropic's `curl -fsSL https://claude.ai/install.sh | bash` into `~/.local/bin` on the person's yes, then signs in
  (about 15 s, then the claude.ai page). Never bundle Claude Code: its licence does not allow redistribution. The login
  shell: tcsh and csh refuse `-ilc` and are asked with `-ic` (`shellArgs`); whatever the shell does, `addKnownPaths`
  then adds `~/.local/bin`, Homebrew's and npm's folders that exist, so a slow or failing profile no longer hides an
  installed `claude`. With no preferred model, the first everyday one is chosen (`SPECIAL` in `brain.ts`): a Gemini key
  chose Deep Research Max preview. A provider's error is one sentence (`plainError` in `chat.ts`): a wrong key's first
  message showed fifteen lines of nested JSON. Home offers "Used AI agents a lot? Start from how you work", which puts
  `STARTER` in home's field unsent (bus message `draft`). Still open: a key is not checked when it is added.
  A space's icon may be its own SVG (2026-11-28): `export const icon = "./icon.svg"` (`glyphOf` in `main.js` makes it
  `spaces/<id>/icon.svg`), drawn by `icon()` in `ui.js` with `svg()`, so tinted by the text colour like Lucide's; with
  `#original` it is drawn with `image()` in its own colours. `iconProblems` refuses one that is not there. Tried in a
  scratch window: a stroked triangle tinted, a two-colour logo kept. Before, only a Lucide name worked, and a publish
  refused any other.
- An app opened from the Dock has launchd's environment (PATH `/usr/bin:/bin:/usr/sbin:/sbin`), so the kernel sets
  `SPACES_LOGIN_ENV` in a bundle and the brain reads the login shell's environment (`brain/src/shell.ts`, about
  1.3 s, overlapped with making the app ready and awaited before `ModelRuntime.create()`). Without it Claude Code
  is not found and keys exported in a shell profile are missing.
- The repository's `seed/` is the original, kept thin; each home holds the person's own copy, changed as they like
  and merged with each new original. The installed app's home is `~/Library/Application Support/Spaces`, a run
  from the repository's is `Spaces-dev` (`home()` in `src/kernel.rs`), so they never share a copy.
- A home is the person's own system, built over months; once the app is released, Start over is never an answer
  to an update. Every new original must reach every copy by merging, with the agent resolving what git cannot,
  and a copy that cannot take one is a bug in how originals are recorded or shipped, to be fixed there. Evidence:
  2026-11-14, a home started over before `recordOriginal` existed conflicted in ten files with the next original
  and could only be brought forward by starting over again (the owner had nothing in it yet).
- Everything that brings the original into a home goes through `recordOriginal` in `brain/src/app.ts`: the start's
  merge and Start over, which commits with the original as a second parent. A copy put back any other way meets
  the next original as changed by hand, line for line, and conflicts in every file. A home that cannot merge
  says so in Settings › General (`behind` on the `app` topic, a dot on the Settings row), and a publish that brings
  the original in clears it.
- A build older than the home (an older bundle opened again) ships an original whose tree is already on the
  `original` branch; `recordOriginal` then keeps the tip and takes nothing in. Before that check, the older original
  was committed as the newest and merged, which took the newer original's changes back out of `main.js`. Evidence:
  2026-11-15, an old bundle launched for 7 s on a home a newer build had just merged; tested both ways with a clone
  of that home (the old seed leaves it alone, a newer seed is still merged).
- Never point a computer-use tool (`computer_get_app_state`, `computer_click`, ...) at "Spaces" while a
  build from `target/` runs on the person's home: the tool finds the app by name or bundle id and launches the
  installed bundle, which then shares the home with the running build. Read a process's accessibility tree by pid
  instead (`AXUIElementCreateApplication(pid)`, a few lines of Swift). Two brains on one home also share
  `brain.sock`: the second removes the first's on exit, so `bin/call.ts` cannot reach the one still running.
- The brain reads its stdio and `brain.sock` with `readLines` and writes with `line` (`brain/src/rpc.ts`), never
  Node's readline: readline ends a line at U+2028 too, and passes a socket's errors to an interface nobody listens
  to, so a client that disconnected mid-answer (EPIPE) stopped the whole brain and the window with it. Evidence:
  2026-11-17, a script reading the person's 181 data values over `brain.sock` stopped their brain twice; it is
  covered by `brain/test/rpc.test.ts`.
- Try a bundle on a scratch home without the person's: `open -n -g --env SPACES_HOME=<dir> --stdout <log>
  --stderr <log> target/release/Spaces.app`, then find its pid with `pgrep -f` and `ps eww`.
- To see where a bundle's windows really are (a stage that should not be on screen, a window behind another),
  list them with `CGWindowListCopyWindowInfo` for its pid: a few lines of Swift, compiled once with `swiftc`.
- The app was called pigna-spaces until 2026-11-16. What kept the old name, on purpose: the bundle id
  `dev.pigna.spaces` (nobody sees it, and a new one is a new identity to the system), `window.pigna` and
  `pigna.js` as second names of the page bridge (`seed/lib/spaces.js`, `brain/src/pages.ts`) for pages written
  before, and this repository's folder. Everything else is Spaces: the bundle `Spaces.app` with the executable
  `Spaces` (the cargo binary is `spaces`), the homes `~/Library/Application Support/Spaces` and `Spaces-dev`, the
  logs in `~/Library/Logs/Spaces`, and the variables `SPACES_HOME`, `SPACES_DEV_APP`, `SPACES_DEV_INPUT`,
  `SPACES_BRAIN_DIR`, `SPACES_NODE`, `SPACES_RENDER_LOG`, `SPACES_SIGN_IDENTITY`, `SPACES_SIGN_KEYCHAIN`,
  `SPACES_NOTARY_PROFILE`, `SPACES_INSTALL_DIR` (the old
  `PIGNA_…` names are not read). A command of a space gets its space's id as `SPACE_ID`.
- A home from before the rename comes over at the installed app's first start under the new name: `src/moved.rs`
  copies `…/pigna-spaces` to `…/Spaces` (beside its place, then one rename; clones on APFS) and never changes the
  old folder, which stays as a backup. It refuses while the old app's brain answers on its socket. It leaves
  `moved-from.json` in the copy; `brain/src/moved.ts` then rewrites the two folder paths in the app's files as one
  commit, and tells the agent (section `earlier_name`) that paths in earlier conversations name the backup.
  `scripts/install.sh` quits the old app and moves its bundle to the Trash. To try it without the person's home,
  run the bundle's executable with `HOME` set to a folder that holds a copy in `Library/Application Support/
  pigna-spaces` (and `PI_CODING_AGENT_DIR` on the real one, to be signed in), with every updater `paused` in the
  copy's `updates.json` so none runs. Evidence: 2026-11-16, 19 spaces and 32 conversations came over that way, 7
  files rewritten, the old copy byte for byte as before.
- Before installing, try the merge of each changed seed file into the person's copy: `git show <installed>:seed/<f>
  > /tmp/base && git merge-file -p "<home>/app/<f>" /tmp/base seed/<f>`; exit 0 is a clean merge. Give it the base
  as a real file: with `<(git show …)` it reports conflicts that are not there. Evidence: 2026-11-16, `home.js`
  showed 2 conflicts through a process substitution and none through a file, the person's copy being the base.
- Linux (2026-11-28, linux-port; tried on a ROG Ally running Bazzite 43, KDE Plasma on Wayland, over Tailscale). Linux is
  "any Unix but Apple's" (`LINUX` in `src/paths.rs` and `brain/src/system.ts`): state in `$XDG_DATA_HOME/Spaces`
  (`~/.local/share`), logs in `$XDG_STATE_HOME/Spaces/logs`, files opened with `xdg-open` (detached: some openers
  wait), shown with the file manager's `org.freedesktop.FileManager1.ShowItems` over `gdbus` (folder opened if none
  answers), pictures made smaller with ImageMagick (`magick`, else `convert`) in `brain/src/files.ts`, and the agent's
  shell `$SHELL` or bash. The installed folder holds the program beside `brain/`, `seed/`, `node` and `bin/rg`, as on
  Windows (`resources()` in `src/brain.rs`); restart and crash reopen run the program itself. Off a Mac the system
  draws the title bar (`appears_transparent` only on macOS, `WINDOWS` in `seed/main.js` is "not macOS"), the shortcuts
  are Ctrl (`key!` in `kernel.rs`; `secondary-` in scripts already is), and the hints say so (`keys()` in
  `seed/ui.js`, "Ctrl+Alt+Z" for ⌥⌘Z, Windows too). Notifications are `notify_toast.rs` (GPUI's Linux notifications
  over D-Bus), the window's app id is `dev.pigna.spaces` (the desktop entry's `StartupWMClass`). Two fixes were needed
  to compile: `TCP_KEEPIDLE` for Apple's `TCP_KEEPALIVE` (`remote.rs`), and gpui-webview's page zoom, which only the
  Mac's surface has (`vendor/gpui-webview/PATCH.md`). Bazzite is immutable: build in a Fedora distrobox with the
  `-devel` packages of `scripts/linux/README.md`; the program then runs on the host, whose GTK 3, WebKitGTK 4.1 and
  Vulkan libraries are there. Compiling with 16 jobs on its 11 GB froze the Ally (out of memory): `-j 6`. Over ssh,
  `nohup` and `setsid` did not outlive the session there; `systemd-run --user` does, and is how a window is started
  on the desktop from ssh. A whole-black picture from `spectacle` was the display asleep, not the app:
  `kscreen-doctor --dpms on`. Tried: the introduction drew; paired with a scratch home on a Mac it showed that Mac's
  spaces; as a brain of its own, a Mac paired with it and connected. Not tried: a space's web page (WebKitGTK is
  X11-only in gpui-webview, so it runs under XWayland), notifications, the file dialog, `xdg-open` of a link, the
  gamepad, Game Mode (gamescope) rather than the desktop, an ARM machine. Self-update is off (DMG only).
- The waiting ring (2026-11-28): every wait the window draws itself (its own Spaces starting, reaching a paired
  computer, the first copy coming over) is the introduction's ring, 84 wide with a thicker band, in a loop: nothing for 450 ms, drawn in
  1.1 s, at rest 0.5 s, taken away from where it began in 0.8 s (`src/ring.rs`, a `canvas` that paints one path; the
  kernel asks for the next frame while `turning`). The generic `Spinner` is gone from those screens, and the words of
  a paired wait still come after four seconds. `seed/ring.js` is the same ring for a space (`ring(id, cx)`), matched
  by its numbers, not shared code: the kernel's screens come before any copy of the app. With less motion asked of
  the system both are the whole ring, still.
- The icon is drawn in code by `scripts/icon.py` (Pillow only, no generated image): a white circle painted on a
  city pavement, a space marked out on the ground. The pavement is drawn flat from above and then seen through a
  camera (`DISTANCE`, `ELEVATION`, `TURN`), so the ring is a true circle in perspective; the tile has the bright
  rim of an iOS icon (`rim`). One run writes `assets/icon.png`, `assets/icon.icns`, and the tile alone for the
  app's home (`seed/assets/spaces.png`) and the landing page (`site/app-icon.png`). `src/dock.rs` shows `icon.png`
  in the Dock when the app runs from `target/`.

## Checking a change

- Rust: `cargo build`.
- Brain: `npm --prefix brain run typecheck` (tsc-ts).
- App: `cargo run -- check -d seed` checks only the window. A view nested in another is not rendered by its
  parent's check, so check every view module as an entry of its own, the way a publish does:
  `cargo run -- check-views seed $(cd seed && rg -l '^export default class \w+ extends' -g '*.js')`, or run the app.
- A class method defined twice in a view is not an error in JavaScript: the later one silently replaces the earlier,
  and `check-views` passes unless it renders the branch that calls the lost one. Check the seed for it with
  `cd seed && npx -y tsc-ts --allowJs --checkJs --noEmit --skipLibCheck --target es2022 --module esnext
  --moduleResolution bundler $(rg --files -g '*.js' -g '!spaces/**') | rg 'TS2393|TS2300'`, which must print nothing
  (ignore the other errors: no declarations are loaded). Evidence: 2026-11-20, the sidebar's amber `tint(key, cx)` for a
  waiting question replaced the backdrop's `tint(color)`, and every space whose backdrop the window tint leaves out
  failed to render with `cannot read property 'theme' of undefined` in `tone`. The backdrop's is `surround` now.
- A publish checks every view in one process (`check-views`, `src/checks.rs`, called by `checkViews` in
  `brain/src/app.ts`), started without a Dock icon (`WindowingRequest::Headless`, registered as a UIElement). The
  runtime's own `check` takes one entry per process and starts as a regular app: one launch per view put twenty
  icons into the Dock on each publish of the installed app and took about a second each on a busy Mac. It stays a
  process apart from the window, so a view that hangs or crashes cannot take the person's window with it; the entry
  with no result line is the one it stopped on. Evidence: 2026-11-14, 23 views, 6.1 s and 23 launches before,
  0.8 s and one launch after; a publish with its check took 1.0 s.
- Then look at it and use it: `SPACES_DEV_APP=seed SPACES_HOME=<scratch> cargo run`. With `SPACES_DEV_APP`
  (or `SPACES_DEV_INPUT=1` on a published copy) the kernel plays input the brain passes on (`src/dev.rs`), so
  clicks and keys can be tried without a person:
  `node brain/bin/call.ts dev.input '{"type":"click","x":120,"y":141}'`, `'{"type":"text","text":"hello"}'`,
  `'{"type":"key","keystroke":"cmd-b"}'`, `'{"type":"drop","x":600,"y":300,"paths":["/abs/photo.jpg"]}'`. Coordinates are the
  window's, in points. The system's file dialog cannot be driven this way: answer a waiting `files.pick` with
  `host.picked '{"n":1,"paths":[…]}'`.
- Profile the installed app's CPU in place: record per-second CPU of its process tree from `ps` cumulative times,
  and open it with `open -g --env SPACES_RENDER_LOG=<file> /Applications/Spaces.app` for each view class's
  script renders and GPUI's per-frame phases (`vendor/gpui-shell/PATCH.md`). A covered scratch window draws no
  frames, so animations can only be measured on the person's window. The release binary is stripped; name the
  frames of a `sample` by building the same release with `CARGO_PROFILE_RELEASE_STRIP=false` in another target
  directory and matching the two binaries' function starts (`xcrun dyld_info -function_starts`) by size order:
  about 91 % match, and same-size generic instances can be misnamed. Evidence: 2026-11-16, the window took 21 % of a
  core while an updater ran because each spinner step rebuilt `main.js`; 6 to 8 % once the spinner was a view of
  its own.
- A panic on the window's thread ends the program with no system crash report (GPUI draws from system callbacks).
  `src/crash.rs` writes it to `~/Library/Logs/Spaces/crash-<unix time>.log` with a backtrace and opens the
  installed app again if it had run 20 s. Look there first when the person says the window closed. A display set in
  a hover, press or focus style crashed it once (`vendor/gpui-fast/PATCH.md`); the brain refuses it at publish
  (`brain/src/hazards.ts`).
- Start a scratch window so its pid is the window's own: `nohup sh -c 'cd "$H" && exec env SPACES_DEV_INPUT=1
  SPACES_HOME="$H" <repo>/target/debug/spaces' >"$H/run.log" 2>&1 & echo $! >"$H/pid"`. Written as
  `cd "$H" && … & echo $!`, the pid is the shell's, a later `kill` misses the window, and each test leaves one
  more Spaces in the Dock. Before handing back, check `pgrep -f target/debug/spaces` is empty, killing
  only those whose `ps eww` shows a scratch home. Evidence: 2026-11-16, five scratch windows and an orphan brain
  were still running after their tests, and the person saw a Dock full of Spaces.
- An occluded window does not draw, so bring it to the front before a screenshot, and capture the window by its
  id (`screencapture -l`) or check it is frontmost before capturing a region: a region captures whatever is
  there.
- `SPACES_DEV_APP=seed` shows no spaces (the `spaces` topic lists the published ones), so anything about a space,
  its assistant included, is tried on a published copy: a fresh `SPACES_HOME` with `SPACES_DEV_INPUT=1`.
- A change to `seed/` reaches an existing home at the next start: `takeInOriginal` in `brain/src/app.ts`
  commits the seed to the home's `original` branch and merges it. A home whose app conflicts with it keeps its
  old files (the brain logs "the app is behind the original"); **Reset to the Original App** replaces them and
  keeps the spaces. Evidence: 2026-11-14, a home made by the first version ran the new brain with the old
  window, so `ask_question` waited on a card that home could not draw.

## Facts that cost time once

- A space lays itself out by the sheet's width, never the window's: `sheetWidth()`, `narrow()` and `margin()` in
  `seed/ui.js`, which `main.js` sets each time it draws (`setSheet`: the window less the sidebar or rail and the
  gutter) and redraws the view in sight after a resize or ⌘B (`relayout`). `parts.js` asks them for a card's padding,
  a table's sideways scroll (`across`) and `segmented` widths; it used to ask `phone()`, so with the sidebar open in a
  760 pt window columns and tables ran past the sheet's edge, and the agent's `look({ width: 386 })` drew the Mac's
  layout (tables squeezed to one word a line) while the phone scrolled them. Nothing sets the sheet in `look.js`, so
  there it is the stage's width. Found by a QA sweep of a copy of the owner's app, 2026-11-20.
- `publish` refuses an icon name the app does not have and a new space without `export const name` and `icon`
  (`brain/src/icons.ts`, only for the lines a publish adds, `added()` in `app.ts`, so an old mistake never holds up a
  rename or a move). The names are `brain/src/icons.txt`, the `gpui-kit-assets` crate's `assets/icons`;
  `brain/test/icons.test.ts` fails when they differ: regenerate it with `ls <crate>/assets/icons | sed 's/\.svg$//'
  | sort` after updating gpui-kit. Evidence: 14 of the owner's spaces drew no icon on their "Needs you" chip
  (`message-circle-question`, the set has `message-circle-question-mark`) and Spesa showed as "spesa" with a grid.
- A dialog's button runs after the handler that opened it returned, so a `cx` kept from then is dead: `attempt` in
  `main.js` takes the colours (`look`) instead of a `cx`, and Rename space, which passed the menu's `cx`, threw "cx is
  no longer valid" and never renamed (2026-11-20). Esc over a space hands the keyboard to the window itself
  (`escape` in `main.js`): the field's own Escape blurs first, so the notch never saw it had the keyboard, and every
  shortcut went dead until a click. The space menu opens below the first four rows of the sidebar, above the rest.
- A long conversation lagged with its work open: past 4,096 live paragraphs gpui-base walked its whole table of
  retained text layouts at every paragraph drawn (`vendor/gpui-base/PATCH.md`), 3 to 5 s a frame. Reproduce a long
  chat with the synthetic model: `SPACES_DEV_MODEL=1 SPACES_DEV_THINK=7 SPACES_DEV_MODEL_SPEED=40000`, "synthetic 190
  3000" (570 steps, 690,000 characters of thinking), then open its work before scrolling: a folded turn never
  shows it. What was left after the native fixes was the list itself: it builds each
  visible row anew every frame, and a turn was one row. A turn whose open work has more than 24 steps (`SPLIT` in
  `seed/chat.js`) is now rows of its own (head, each step, tail), spliced as they change, with `row_gap(0)` on the
  `MessageScroller` (`vendor/gpui-shell/PATCH.md`): 2.9 ms a frame, all steps shown, no "earlier steps" line. Profile a release built with `CARGO_PROFILE_RELEASE_STRIP=false
  CARGO_PROFILE_RELEASE_DEBUG=line-tables-only`, and read `SPACES_RENDER_LOG` for the time per frame.
- A home that cannot take in a new original tells every agent not to use `ask_question` (`original_app` in
  `brain/src/agent.ts`), so "the agent cannot ask me anything" means `behind` is set: read it with `watch` on `app`.
  Two ways it happened on 2026-11-19: untracked files a space generated (`thumbs/`) counted as unpublished edits
  (`takeInOriginal` now uses `--untracked-files=no`), and an original the agent took in by hand without a merge,
  so git still saw it as waiting. Bring it in with a real merge (`git merge original`, keeping the person's side),
  as a clone first; a publish then clears `behind`.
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
- Several conversations write in the app's one working tree at once (a task space each). `publish` (`app.ts`)
  therefore takes the last commit plus only the `paths` its conversation names, built in an index of its own
  (`GIT_INDEX_FILE`), and leaves the rest of the tree alone; the shared index is reset to the new commit. It checks
  only the views the change reaches through relative imports (all of them for `gpui-shell.json` or `fonts/`), and
  only changed updaters. Verified 2026-11-15 on a clone of the person's app (28 views): a space's publish 0.4 s, a
  change to `parts.js` 1.2 s, the cost every publish had before; a half-written file of another conversation stayed
  out of the commit and out of the check.
- `window.resize` does nothing to a window that is never shown (the look stage): its viewport and
  `render_to_image` keep the size it was opened with. A shorter picture is cut from a whole one
  (`look::capture`'s `height`). Evidence: 2026-11-15, the last page of every look and every short space was a
  full page, repeating the bottom of the page before.
- A new home has no `original` branch until `recordOriginal` makes one at its first commit; before 2026-11-15 the
  start merged a branch that did not exist and every new home said a new version was waiting. Found from a dot on
  Settings in a fresh home's screenshot.
- Memory grows about 2.5 MB per publish and 1 MB per look (release, JIT off, measured with `app.undo` loops): one
  `ShellRuntime` loads every copy of the app as a new application generation, and QuickJS keeps a loaded module for
  the life of its context. A fix needs a runtime per copy (dialogs live on the default runtime's root), not a
  change in the app.
- A space is deleted from the sidebar: a right click on its row opens a `Popover` with `mouse_button("right")` (left
  clicks still reach the row), and "Hold to delete" calls `space.delete` once held for a second (`deleteRow` in
  `main.js`). The brain (`deleteSpace` in `app.ts`) moves the space's folder and those of the spaces within it aside,
  publishes their removal as one commit, and puts them back if the check refuses (another space imports a file of
  theirs). Data keys stay. `dev.input` takes `button: "right"` to try it. Held, what is deleted falls apart: the
  press asks for `app.snapshot()` (the host pictures the window at its own size as a PNG, `window_snapshot` in
  `look.rs`, about 0.1 s in a release build), and `Dissolve` (`vendor/gpui-shell`, `dissolve.rs`) paints the rows and
  the page in sight from it as dust while the window goes home under them; the deletion's publish follows when the
  dust has settled (`motion.dissolve.total`). The menu opens above the row so the picture shows the row and the spaces
  within it uncovered. Many pieces as script elements are too heavy (every element is laid out and materialized each
  frame); one native element painting sprites is cheap.
- A space's look (`export const theme` in its `main.js`, `Look` in `theme.js`) is worn by the whole window while it is
  open: `dress()` in `main.js` lays the looks of the spaces it is within and its own over the app's (`wear`), and
  `host.theme` makes every view draw again (`repaint_scripts`, `vendor/gpui-shell/PATCH.md`). `look.js` wears it for
  the agent's picture of a space without touching the native tokens (`wear(looks, false)`). Its `backdrop` is a page
  of the space's `web/` folder that `src/backdrop.rs` puts as a WKWebView, in a holder view that places it and rounds
  its corners (masking WebKit's own layer hides it), between the window's blur view and GPUI's view, so it shows
  through what GPUI draws see-through, takes no clicks and costs GPUI no frames; a new one fades in over the last once
  loaded. By default it lies under the sheet only (`area` from `showBackdrop`), and the root then paints the window
  tint around the sheet (`tint` in `main.js`: strips and corner pieces) instead of over everything, because the root's
  `colors.window` is mostly opaque; `{ page, window: true }` covers the whole window. Its address carries `pages.stamp`, git's tree of the folder at the published commit, so only a publish
  that changed it reloads it; the same page with a new look gets `spaces.retheme` instead. `look()` of the window lays
  the backdrop under the frame; `window.snapshot` (the dissolve) leaves it out. Measured 2026-11-15 (debug): a still
  photo costs nothing; a full-window WebGL shader at display rate about 17 % CPU across WebKit's processes and 7 % in
  the app (WebKit's layer commits on the main thread), nothing while the window is covered.
- The agent searches and reads the web with `web_search` and `web_fetch` (`brain/src/web.ts`): `mcp.ts`'s MCP
  client over streamable HTTP to Exa's hosted server (`https://mcp.exa.ai/mcp`, tools `web_search_exa` and
  `web_fetch_exa`), which works without an account at a rate limit. The secret `EXA_API_KEY` (asked with
  `ask_question` as a secret) is sent as `x-api-key`; requests carry a generic client name and nothing about the
  person. `webSearch: false` in config.json leaves the tools out. Chosen 2026-11-15 from
  the independent boards (openbenchmarks, Artificial Analysis): the top group is within a few points, and Exa is the
  only one of it that needs no key.
- The window opens where it was (`src/place.rs`): its frame, the display's UUID and `windowed`, `maximized`
  (zoomed) or `fullscreen` in `<home>/window.json`, written by `Kernel::sized` 120 ms after a move, resize or full screen settles. GPUI's frames
  are relative to their display, so the display is matched by UUID (`display_id` in `WindowOptions`); a display
  that is gone, a frame that no longer fits, and the first start open it maximized on the main display, with 1040 x 720
  in the middle as the frame to come back to, written to `window.json` at once so the first save keeps it. `WindowBounds::Fullscreen` carries
  the frame to come back to, and GPUI enters full screen on open. GPUI on macOS reports a zoomed window as
  `Windowed` at the zoomed frame, so `window.is_maximized()` (its frame equals the screen's visible frame) marks it
  `maximized` and the frame kept before stays; `Maximized(frame)` opens at that frame and zooms. `host.window` publishes only a changed size, so a
  move draws nothing again. A background AXPress on the green button does not enter full screen (the app must be
  active); test the restore by writing `"state": "fullscreen"` instead.
- Settings › Agent (`seed/settings/agent.js`) shows and changes what the agent reaches beyond the app: `webSearch`
  and the `EXA_API_KEY` secret, `computerUse` with Cua Driver's state (`computerStatus()` runs `cua-driver --version`
  and `permissions status --json`, which never start its daemon; without the daemon both grants are `null`, unknown),
  `mcpServers` (each one's `enabled`, tool count or problem; the rest is edited in config.json, opened with `open -t`),
  and `instructions` and `skills`, chosen with `settings.choose`: the host's file dialog with `directories`, which
  returns paths and copies nothing, unlike `files.pick`. config.json applies as soon as it is saved, from Settings or
  by hand: the brain watches the home folder (editors replace the file), then `applyConfig` installs the `app`
  extension again (web tools), calls `mcp.reload()` (a server whose entry did not change keeps running) and
  publishes `settings`.
- Thin lines in GPUI: a left (or any single) border on a square box draws one device pixel whatever its width,
  while the same border on a box with a corner radius draws its full width; draw a straight line as a filled bar
  (`.w(1.5).bg(color)`), and keep it on whole device pixels. A see-through line colour shows every place two pieces
  meet: use a solid one (`blend` in `main.js`). Evidence: 2026-11-16, the sidebar's tree lines looked detached; pixel
  columns of a 2x `window.snapshot` showed 3 px curves and 1 px straight runs. Measure such things in that snapshot
  (taken after one `look` so a covered window has drawn), not by eye in a scaled picture. ⌘⌥R in a scratch window did
  not load a `main.js` copied into its `live/` in 3 of 4 tries that day: restart the window to test a change.
- A waiting question (`questions` topic, each with its `chat` and `space`) marks the sidebar (`asks`, `waits`,
  `tint` in `seed/main.js`): the conversation's row, the space's row, a folded space holding it, and in the rail a
  dot on the icon. To see it in a scratch window behind others, have its agent call `look` with no arguments (it
  makes a covered window draw) and read the image from the transcript; `chat.send` with `space` starts a space's
  conversation, `agent.run` ignores `space` for that.
- With the sidebar a rail it shows only the spaces at the top; the spaces within one fly out beside its icon under
  the pointer (`aim`, `flyTo`, `flyout`, `toward` in `seed/main.js`). Rows and the flyout tell the window what the
  pointer is over in their `on_mouse_move` (`hit`, `inFly`), which runs before the window's own. A move inside the
  triangle from where the pointer left the icon to the flyout's near edge keeps the flyout, so a diagonal path may
  cross other icons; a rest of `AIM` there lets what is under it count. `dev.input` `move` tests this in a scratch
  window. The icon's corner dot stands for the flyout's spaces too (a question's amber over an update's blue),
  a publish to one of them washes the icon green, and the flyout's rows end with the same marks as the wide
  sidebar's (`flyMark`). Home lists no spaces: the sidebar has them.
- The menu of a space's row (right click; `spaceActions`, `moveRows`, `renameSpace` in `seed/main.js`) renames it
  (`space.rename`: the `export const name` of its main.js), moves it (`space.move`: the `within` of its SPACE.md; a
  space whose folder is inside another's stays within that one, which is said and changes nothing), opens its
  settings section and its folder (`space.reveal`), exports it, and deletes it. Each change is one publish
  (`renameSpace`, `moveSpace` in `brain/src/app.ts`), refused while the space's files have unpublished edits, which
  would otherwise be published half done.
- Export as PDF (Export as PDF in that menu, or ⌘P for the space or page in sight; `exportPdf` in `seed/main.js`, `space.export` in
  `brain/src/main.ts`): `drawForPrint` in `look.ts` draws the space or page in sight on the look stage as wide as
  the sheet, in pages as tall as A4 at that width, at full resolution (`print` on `host/stage`). Each page breaks
  where nothing is cut (`capture_page` and `quiet_break` in `src/look.rs`): the lowest band of 6 pt in the page's
  lower half whose rows are alike and have at most 12 colour changes across, which text, bars and pictures never
  pass; the next page starts there, and the rest of the page takes the sheet's colour. What is left under the last page with nothing on it (the space's bottom padding) is no page. `look.js` lays the sheet (`pane`, a little see-through) on white or black paper: alone it is drawn over black, and a light sheet came out as grey as `panel`, so cards vanished from exports and from the agent's `look` (fixed 2026-11-17). `pdf.ts` writes them as a PDF of DCTDecode JPEG pages, no library, into `~/Downloads/<title>.pdf`
  (then "<title> 2.pdf"), and `open` shows it. Text is not selectable; a table that goes on to the next page has
  no header there; the stage draws the space anew, so a view's own state (a scrolled list, a chosen date) is its default. Tested
  2026-11-16 on a copy of a real home (copy `brain.sqlite` with `sqlite3 .backup`, or the spaces show no data):
  four spaces of 2 pages each broke between table rows every time. A covered window does not
  draw, so screenshots of a scratch window behind others show its first frame; test exports through `space.export`.
- Light or dark is `appearance` in config.json ("system", "light", "dark"; Settings › General). `src/appearance.rs` sets
  it on `NSApp.appearance`: before the window opens (read from config.json, so the first frame is right) and as the
  `settings` topic changes. GPUI reads `NSApp.effectiveAppearance`, so `theme::apply`, the glass and pages'
  `prefers-color-scheme` all follow with nothing else to switch. Tested 2026-11-16 with the system dark: Light
  switched the whole window at once, and a restart opened light from its first frame.
- A release carries no path of the Mac it was built on. `scripts/bundle.sh release` remaps Rust's own paths (panic
  locations from `~/.cargo/registry`, the repository) with `--remap-path-prefix`, and `brain_dir()` finds the
  repository from the executable instead of `env!("CARGO_MANIFEST_DIR")`. Check before sharing: `rg -l -uuu -a
  '<username>' target/release/Spaces.app` prints nothing; the installed build before 2026-11-15 had 2,468.
  `bundle.sh` leaves out `brain/node_modules/.cache` (jiti's compile cache, which names the repository's path): 0.1.6's
  first DMG had one such file, found by that scan.
- The agent's publish refuses a deletion that leaves references to the space (`brain/src/references.ts`, run in
  `check` when `commitPaths` gets `references: true`): `space: "<id>"`, `emit("open", "<id>")`, `"space:<id>"`,
  `"<id>/<key>"`, `spaces/<id>/` and `../<id>/`, comments included (a stale note), in every source file outside the
  deleted folders. It also refuses links (`space:` or `"open"`) to spaces that do not exist in the files the publish
  changed, comment lines excluded (`lib/bus.js` has example links). The sidebar's Delete and the start-up merge of
  the original pass `false`: the person's deletion is never held up, and a merge must not fail on their leftovers.
  Tested 2026-11-15 on a copy of a real home: deleting `diet` listed life's 4 references, a work space its 14
  (imports of its `shared.js` included), and touching `life` listed its links to `habits` and `games`.
- MCP servers (`brain/src/mcp.ts`, on `@earendil-works/pi-mcp`): the built-in `computer` (Cua Driver) and the
  person's `mcpServers` in config.json (the shape Claude Code, Codex and Cursor share; `${NAME}` is a stored secret
  or an environment variable). Every server tool is registered deferred as `mcp__<server>__<tool>`, offered only once
  loaded by `tool_search` or `use_computer`: Cua Driver 0.52 lists 61 tools with 193 KB of schemas, about 50k tokens a
  request if offered at once. Tool lists are kept in `<home>/mcp-tools.json`, so the tools are registered at start
  without starting a server and a loaded tool keeps its name across restarts; the extension `mcp` is installed again
  when a list changes (the registry publishes at once). The computer starts only on `use_computer`, because
  `cua-driver mcp` launches CuaDriver.app's daemon; it connects, lists the tools, checks the grants
  (`check_permissions` with `prompt:false`, as the driver's own identity), and loads the core loop with
  `control.addTools`. `computerUse: false` turns it off. Accessibility and Screen Recording belong to
  CuaDriver.app (`cua-driver permissions grant`), never to Spaces. A call that only reads (`readOnlyHint`) is
  `replay: "safe"`; every other call is never repeated after a restart.
- The person's own instructions and skills reach every conversation only when their copy's `config.json` names them
  (`"instructions": ["~/.pi/agent/AGENTS.md"]`, `"skills": ["~/.pi/agent/skills"]`; section `personal` in
  `brain/src/agent.ts`, read at each conversation's start). The app ships with neither key; never put a path of the
  developer's into the seed. `writeConfig` keeps keys it does not know, so Settings does not drop them.
- A space's buttons run commands it declares in `spaces/<id>/commands.json` (`brain/src/commands.ts`, the
  `Command` view in `seed/lib/command.js`): by name only, in the space's folder, in a login shell, detached in a
  process group so Stop ends what it started. Inputs from fields reach the command as `$INPUT_<NAME>` environment
  variables, never in its command line, so typed text cannot become shell syntax (tried 2026-11-15 with
  `x"; touch …; echo "$(touch …)`, which printed as text); `options` are enforced by the brain. State is the data
  `<space>/commands/<name>`; a run cut off by a restart is set to "stopped" at start (`settleCommands`). Pages cannot
  run commands. The publish gate parses every `commands.json`. A handler must use the `cx` it is given: one that
  closes over the render's `cx` changes state without drawing it (both `segmented`'s `onChoose` and `on_click`).
- Cancelling a task (`cx.spawn(...).cancel()`) does not abandon a brain call it is waiting on: when the answer comes,
  the rest of the task runs. `follow` in `lib/brain.js` stops itself after every wait for this reason. Evidence:
  2026-11-15, New chat and a message while another conversation streamed showed the old one's answer over the new.
- A markdown `TextView` does not take its container's text color: set `.text_color()` on the view itself
  (`vendor/gpui-shell/PATCH.md`).
- Anything animated with GPUI's `with_animation` redraws the view it is in and every view around it at the display's
  rate: one `Spinner` in the sidebar kept the window at 17 to 22 % CPU while an agent worked, wherever the person
  looked. `vendor/gpui-shell` draws `Spinner` and repeating `ShimmerText` on a clock of about twelve steps a second
  (`paced.rs`, `PATCH.md`): 4 to 5 %, 8.7 % while an answer streams. A view that animates continuously in its own
  code (a timer that calls `cx.notify()` every frame) costs the same; step it slowly. Found by swapping both for static
  elements in a scratch copy (0.3 to 0.8 %), after timing the chat's JavaScript showed 0 ms an update.
- A release build used to grow slower with every publish until a click took over 5 s; a debug build never did.
  gpui-shell runs QuickJS on the interpreter in debug builds and tiers hot functions up with quickjs-jit in release
  builds, and with the JIT on, each copy of the app a publish loads made one render of `main.js` slower (2 to 21 s of
  JavaScript, main thread at 100 %). `vendor/gpui-shell` keeps every build on the interpreter (`PATCH.md` says when to
  remove it). A slowness the person sees in the installed app is reproduced with a release build only: run
  `target/release` (or a build with `CARGO_PROFILE_RELEASE_STRIP=false CARGO_PROFILE_RELEASE_DEBUG=line-tables-only`
  for `sample`) on a scratch home holding a copy of their `app/`, replay an agent turn that publishes a few times, and
  time clicks through `dev.input`. Evidence: 2026-11-15, unpatched 3 to 5 s per click after the first publish;
  patched, 65 to 140 ms per click over eight publishes and 0.3 % CPU when idle.

- gpui-shell and Pi Durable are experimental and pinned (`=0.9.1`, `^1.5.2`). The script API is in the generated
  `gpui-kit.d.ts` (about 1 MB: search it, do not read it); `cargo run -- types -d <dir>` writes it.
- `.line_height(22)` is 22 times the font size. Write `"22px"` or a multiplier.
- A "gpui-component" element accepts only some style methods; an unknown one throws when the view renders.
- A render failure in a nested view is drawn in the window but not logged, so neither the kernel nor the agent's
  `app_errors` sees it. The publish gate checks every `export default class … extends View` module for this reason.
- A value read inside `harness.commit` is a view of the stored document that ends with the commit (Pi Durable's
  overlay). Copy it out as plain JSON before keeping or publishing any part of it. Evidence: 2026-11-14,
  `addData` spread the old list's records into the list it published, every following `watch` of the key failed
  with "Cannot use a settled overlay", and the space stopped updating after its first record.
- `data_add` (`addData` in `data.ts`, `data.add(key, ...records)` for views and updaters) appends a batch of
  records in one commit, so records added at the same time are all kept; ten concurrent adds kept all ten. It takes
  a batch because each tool call is a model turn: the agent adds what one step found in one call.
- `gpui_kit::assets::Assets` embeds only the icons the component library uses; `AllAssets` is most of Lucide but not
  all of it (no `history`, no `messages-square`). An icon name it lacks draws nothing and reports nothing, and the
  publish gate does not catch it: check the name in `~/.cargo/registry/src/*/gpui-kit-assets-*/assets/icons/`.
  Evidence: 2026-11-14, the History button of a space's top strip was an empty gap until `clock` replaced `history`.
- Scripts cannot focus a text field by name (no `focus()` on `InputState`/`TextareaState` yet);
  `window.focus_next()` reaches the first field of a dialog.
- Two pressable elements with the same id in one window take each other's clicks: the press shows (it flashes)
  and no `on_click` runs. An id drawn once per item of a list carries the item's id (`account-add-${provider.id}`).
  Test a control by clicking it with `dev.input`, in a state where every list it is drawn in has more than one
  item: calling its brain method proves nothing about the button. Evidence: 2026-11-17, "Add account" did nothing
  once ChatGPT and Claude were both connected; every scratch test had one of them and called `addAccount`.
- In a task, `cx` speaks for the view whose turn is running. A continuation woken by a promise another view
  resolved runs in that view's turn, so its `cx.notify()` and `cx.spawn()` are the other view's and the nested
  view never re-renders. This is why `seed/lib/bus.js` goes through the brain's `ui` topic.
- A box shadow is drawn under the element's fill and shows through a translucent one.
- GPUI gives a press to every element under the pointer, the one laid over and the one under it. The script runtime
  has no `occlude()`, so a surface drawn over other content stops it with `solid` from `seed/ui.js` (a mouse-down
  and scroll handler that calls `cx.stop_propagation()`; its children still get the press first). Without it the
  column over a space's edge pressed the space's links under it. Elements made `invisible()` take no pointer, so the
  trail's earlier pages are safe.
- A state (`InputState`) made in an event handler is released before a dialog opened there is drawn; make it
  in `init`.
- A publish never blanks the window. `Kernel::mount` loads the new copy and draws it hidden (`invisible()`, which
  takes no pointer) behind the copy the person sees; `main.js` says `host.ready("window")` (`src/ready.rs`) once its
  spaces and chats are in and the trail is restored, waiting for a pause in typing, and `take_over` swaps it in, or
  after ten seconds. While it restores, `hold(true)` from `motion.js` makes what it draws already be in place, so
  nothing comes in again; it lets go 150 ms after the swap, before the publish mark (announced 800 ms after the
  load). Drafts of the prompt fields live in `sessionStorage` (`draft:<place>`), which outlives the copy. The
  runtime caches modules per application generation and resolves paths canonically, so one space cannot be reloaded
  inside a running copy; the hidden swap is what makes a publish look like only that space changed. Verified:
  2026-11-14, the frame before and the first frame after a swap on Analytics were pixel-identical.
- A look waits for `look.js` to say `host.ready("stage")` (it holds motion, so the space is drawn as it ends up),
  draws once to ask for its pictures, waits 250 ms, then captures each page at once. Before, it forced 28 frames
  45 ms apart and waited 250 ms a page, and the brain ran `sips` on every page: 5.6 s for four pages of Analytics,
  0.8 s now in a release build. `save` in `src/look.rs` resizes to 1400 px before it lays the glass over grey;
  in a debug build that loop takes about a second a page, so time looks in release.
- Pictures for `look` are drawn by the window's own Metal renderer: `window.draw(cx).clear(cx)` builds the frame
  and `Window::render_to_image()` draws it into a texture and reads it back (`picture` in `src/look.rs`). Nothing
  is read off the screen, so macOS never asks for Screen Recording, and a covered or hidden window pictures as
  well as a visible one. `render_to_image` needs gpui-kit's `test-support` feature, which adds functions and
  changes nothing at run time (the gated paths run only in GPUI's test mode). Only the window's own renderer
  can draw its frame: a separate headless renderer has its own glyph atlas, so text would be missing. Glass has
  nothing behind it in such a picture, so `save` lays it over a plain grey of the window's appearance.
- If Cargo says no `proptest` (or any crate) matches a version that crates.io has, its cached index entry is
  stale: delete that one file under `~/.cargo/registry/index/*/.cache/<2>/<2>/<name>` and build again. Evidence:
  2026-11-14, `test-support` was set aside as unresolvable for this reason, and the app shipped asking for Screen
  Recording instead.
- A window shown at (-30000, -30000) is pulled back by macOS until an edge of it is on the display: the stage
  showed a 40-point strip at the top left, over everything, during each look. The stage is opened hidden.
- `WindowBackgroundAppearance::Blurred` blurs the whole window; GPUI has no per-element backdrop blur.
- Synthetic clicks and keys do not reach the window from a coding agent's shell (macOS drops them without the
  Accessibility permission). Use `dev.input` (above), which dispatches inside the app.
- Measuring speed. `node brain/bin/nav-bench.mjs <home>/brain.sock <x,y> <x,y> [rounds]` clicks two rows in turn
  (needs `SPACES_DEV_INPUT`) and times each click to the window's `here` message; `node brain/bin/brain-ping.mjs
  <home>/brain.sock` times the brain's answers, also on the installed app. CPU at rest: `top -l 3 -s 2 -pid <pid>
  -stats cpu`, and `sample <pid> 3 1 -file <out>` for where the main thread goes (time in `mach_msg2_trap` is idle).
  A covered window draws nothing, so a test window behind others idles near 0% even when something in it animates
  without end: compare with a visible window before calling an animation cheap. Evidence: 2026-11-14, the person's
  window idled at 19-30% while every test window read 0.3%; after the update it read 0-8%. The release build is
  stripped, so sample a debug build on a copy of the home (`app/` without `update.js`, values copied with
  `data.get`/`data.set`, never `brain.sqlite`, whose durable runs would resume) to read the stacks. Evidence: 2026-11-17, a
  copied `brain.sqlite` resumed the person's running turn in the copy, which failed only because the copy had no login.
- `node brain/bin/call.ts app.look` answers `{ jpeg }`, the same picture the agent's `look` tool gets
  (`src/look.rs`). It needs no activation, no permission, and works on a covered window, so prefer it to
  `screencapture` for checking a change, for the installed app too. It does not show the real blur of the glass
  or the traffic lights, which macOS draws: only a region capture of the frontmost window does.
- An action bound in the kernel (`UndoLastChange`, `ReloadApp`, `ResetApp`) is handled on the app, not on an
  element, and deferred: an element's handler is not reached when nothing has the keyboard, and the window
  cannot be updated from inside its own key dispatch.
- The colour behind selected text (chat answers, the composer, any `TextView` or `Input`) is `selection` in
  `theme.js`, the accent at 40 % dark and 25 % light, and follows a space's accent. gpui-component 0.9.1's semantic
  theme document has no `selection` field and applying it leaves `theme.selection` alone, so without the token the
  text kept gpui's default, `#1d4ed8` at 30 %, which barely shows on the dark sheet. `apply` in `src/theme.rs` reads
  `colors.selection` from the palette and sets `theme.selection` itself. Checked by dragging across an answer with
  `dev.input` and reading the pixel in `window.snapshot`: `(52,72,113)` dark over `(26,26,29)`, `(200,216,245)` light.
- The agent compacts its own context at the end of a phase of a long task with `compact_context`
  (`brain/src/context-gc.ts`), the same tool, fields and wording as pi-context-gc in pi. pi-context-gc itself needs a
  patched pi (`requestCompaction`), so Spaces does not load it: the tool asks Pi Durable for a manual compaction
  (`Conversation.compact`) with the checkpoint as the summarizer's instructions. Durable summarizes in the background
  and places the summary at the next step boundary, so the run never pauses; the call's arguments are in the
  verbatim tail, and Durable's threshold and overflow compaction are unchanged. The transcript the person reads keeps
  every entry; the step shows as "Tidied up context" with the phase it closed. Claude sees the smaller context too:
  pi-claude-code turns off Claude Code's own compaction and replays Pi's history. Checked with the dev model's
  "synthetic compact 12 60000" (a `pi.compaction` entry with `reason: manual` whose summary carries the checkpoint's
  "Completed phase", and all 12 steps done) and `brain/test/context-gc.test.ts`.
- A conversation runs on the model it was last configured with, and Durable configures it only when told. The
  model menu in a chat therefore calls `chat.configure` (`ChatStore.choose`): the chat keeps the pick (`chosen` in
  its `app.chats` entry, which beats a space's `model:` and the `brain.model` hook), is configured at once, and runs
  on it from its next step, also mid-run. The pick is that chat's only (2026-11-24, the owner: a model picked in a new
  chat stayed the model of every chat after it): the default is Settings › Models (`settings.set`), the level of
  thinking is kept per chat too (`thinking`), and what is picked in the field before the first message is held by the
  composer (`pending`) and sent with it (`chat.send {model, thinkingLevel}`), so the chat starts on it. Tried in a scratch window with the dev models: Synthetic 2 and High picked
  before the first message, its reply came from synthetic-2 at high, config.json kept synthetic/medium, ⌘N showed
  the default again, and a later Settings default reached only new chats. Each entry also keeps `model`,
  the model in force, which the prompt field shows (filled from the conversation's own config for older chats when
  they open). Before, the menu only wrote config.json and the field showed that default, so a chat started on
  `claude-code/default` and switched to GPT-6.2 Sol mid-run showed Sol while 60 replies came from Opus (2026-11-17).
  Checked with the dev provider's two models: a click on "Synthetic 2" during "synthetic 40 300" moved the very next
  reply to `synthetic-2`.
- A change to a seed file reaches the person only if it merges into their copy of the app (`app/`, branch `main`):
  at start the brain merges `original`, and on a conflict it keeps their copy and skips the whole update (`behind`
  in `app.ts`). Their agent edits the shipped views too (the person's composer.js gained Ultrafast and a context
  ring), so the first version of the per-chat model change conflicted twice and never arrived. Before installing a
  change to a view people customize, clone their app (`git clone "$HOME/Library/Application Support/Spaces/app"`
  into `~/Code/.worktrees/`), commit the new seed onto `original` there and merge it into `main`; move inserted lines
  away from where their copy changed until it merges, and run `check-views` on the result.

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
  sign-in on a client, Windows, and a phone, which still cannot open a file (`open_with_system` does nothing on iOS).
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
- A space's web page does not show on a phone: the brain serves pages on 127.0.0.1, which on the iPhone is the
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
