# The window

The seed's chrome: sidebar, notch, navigation, keys, menus, zoom, introduction, motion, looks, settings, notifications, design taste.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- main.js split (2026-11-30): `seed/main.js` was 3,424 lines and the file the owner's agent changed most (126 of 30
  days' publishes), so every sidebar or phone change meant reading and editing all of it. Its methods now live by part:
  `sidebar.js` (the tree, conversations, runs, row marks, the switcher), `row-menus.js` (a row's menus, their dialogs,
  Hold to delete and the dissolve) and `phone.js` (the drawer, the phone frame, the pan), each a mixin
  (`Sidebar(Base) => class extends Base`) that `Window extends RowMenus(Sidebar(Phone(View)))` takes, so `this` is
  the window and every method moved verbatim; `chrome.js` holds what they share (`HELD`, `ROOM`, `MENU`, `INDENT`,
  `names`, `key`, `same`, `toward`). `main.js` keeps the sheet, the trail, keys and zoom (1,881 lines). Mixins, not
  views of their own, because the parts read and write the window's state everywhere (`this.spaces`, `this.rail`,
  `this.fly`, …): views would have meant passing it around and a different design, not a move. Tried: check-views
  all null, no new tsc-ts errors against the old file, and in a scratch home the sidebar, a row's menu, Rename… and
  the rail's flyout. A home whose agent edited main.js (the owner's: ~115 hunks) conflicts once on this update;
  resolve by carrying each hunk to the file its method now lives in.
- Design lint (2026-11-29): the seed said "colours come from `theme.js` and nowhere else" only in prose, and its own
  files had drifted: 18 colours written in `main.js`, `notch.js`, `ui.js`, `look.js`, `onboarding.js`; hover fading by
  0.75, 0.86, 0.88 or 0.9 and disabled by 0.4, 0.45 or 0.5; corners of 5, 7 and 10 beside `radius`; text at 11, 11.5
  and 13.5 beside `type`; thirteen line heights. Now `theme.js` names what was missing (`clear`, `paper(cx)`, `scrim`,
  `shade`, `dim`), the files read it, and `seed/checks.json` ships three rules: `colours`, `fonts`, `line-height`.
  The owner's constraint: coherent, not opinionated, and never harder for an agent to edit. So the rules say where a
  value lives, never which value: sizes, distances and corners are never refused, and the measures of one thing (a
  row's height, an icon's size, the 6 between an icon and its label) stay plain numbers. A first pass that named every
  distance (`space.xxs`, `xsm`, `smd`, a `lineHeight` scale; 206 lines in 27 files) was thrown away: it made the files
  read worse, and tried against a restyled home (`git merge-file`, the owner's) it conflicted ten times in `parts.js`
  alone. The kept change is 84 lines. The onboarding's four made-up looks keep their palettes (excepted by path). A
  rule matches only a colour in a drawing call (`.bg(`, `.text_color(`, `.border_color(`, `.shadow(`, `.paint_path(`),
  so a space's `theme` export and its data are free; `// fixed colour` at the end of a line lets a QR code stay black
  on white. Visible changes, all small: chat step print 13.5 to 13 and 11.5 to 11, check box corners 5/7 to 6, tile
  and notch-call corners 10 to 8, one hover fade, line heights snapped to 1.2/1.4/1.5/1.6.
  `brain/test/checks.test.ts` holds every line of `seed/` to the seed's own rules, so the default cannot drift again.
  A home gets `checks.json` as a new file by the merge; only lines a later publish adds are checked, so nothing of
  theirs is refused in place.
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
- The introduction (`seed/onboarding.js`) fills the window at the first start. It opens with a splash
  (`seed/onboarding/splash.js`, always dark): the icon's ring draws itself as a filled band between two ellipses,
  the inner one higher so the near side is thicker, under a soft glow (a box shadow of an empty oval), then
  "Welcome to Spaces", "The app that you build." and "Show me" (Enter, →). Then one made-up window tells the story
  in five scenes (`seed/onboarding/story.js`: the app starts empty, a wish becomes a space, a space updates itself and
  is used, the whole app changes by asking, an invited relay plan updates beside private runs), each a function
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
- Reduced motion: `host.reducedMotion()` (`src/theme.rs`) reads `NSWorkspace.accessibilityDisplayShouldReduceMotion`,
  and `calm()` in `motion.js` asks it at most once a second. When it is on, `enter` and `tween` draw what is new in its
  place and the introduction does not turn by itself. The kernel sets GPUI's `reduce_motion` from it at start, which
  stills the native spinners and shimmer.
- Motion (`seed/motion.js`): the runtime animates only a change between two renders of an element with an
  `id`, so `enter` draws an element once where it starts and asks for the next frame; `tween` re-renders the
  view until a number has arrived. A view that was shown before is not rendered again by itself: the window
  calls `restage()` and `cx.notify(view)` when the sheet changes (`turn` in `main.js`), which is what makes a
  space come in again. To see motion, record the window (a capture of an inactive window can be a stale frame
  from the middle of a transition). A window that is entirely covered, or whose app is hidden, draws nothing,
  so what just came into it would be pictured at its start, which is empty: `src/look.rs` makes such a window
  draw for a second before the agent's `look` is taken. Keep that longer than the slowest entrance.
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
- Notifications (`notify` of an updater, `brain/src/updates.ts`) are posted by the app, not by `osascript`: the brain
  publishes the newest ten on `host/notify`, numbered, and `src/notify.rs` posts those it has not with
  `UNUserNotificationCenter`, so they carry the Spaces icon and name, show while Spaces is in front (the delegate's
  `willPresent`), and a click opens the space (`ui.emit open`). A run that is not an app bundle (a debug build) posts
  them with `osascript`, as Script Editor. The app asks macOS with the first notification, never at its start: asked
  at launch on 2026-11-17, the question came out of nowhere and was answered Don't Allow. It tells the brain what macOS allows
  (`host.notifier`: allowed, denied, unasked, script) after each one and whenever the window comes to the front, and
  Settings › General (`seed/settings/app.js`, its Notifications group) shows it, with Open System Settings when denied
  (`notifications.openSettings`, the Notifications pane at the app's bundle id), Send a test (`notifications.test`),
  and a switch per space with an updater (`quietSpaces` in config.json). To test it, run the release bundle
  (`scripts/bundle.sh release`) with `open -n --env SPACES_HOME=<home> --env SPACES_DEV_INPUT=1
  target/release/Spaces.app`. Its bundle id is the installed app's, so the macOS question and the person's answer
  apply to both: tell the person before a test can ask it. `log show --predicate 'process == "usernoted"'` shows
  each notification's delivery and the app's authorization.
- Settings is `seed/settings.js` with one view per section in `seed/settings/`; a space's own section is its
  `settings.js` (topic `space-settings`, published with `spaces`). While it is open `main.js` shows its
  sections in the sidebar (`sections`) and remembers what was open before (`back`).
- Settings regrouped (2026-11-29, settings-redesign): the sections were in build order, General last, and "Updates"
  read as Spaces' own update while it listed the spaces' updaters; one space's refresh, notifications and keys were in
  three sections. Now, by topic as a Mac's: General (appearance, zoom, notifications, Spaces' version and update),
  Models, Agent, Spaces (`settings/spaces.js`: a row per updater with update now, a bell for its notifications and
  the pause switch, then `keys.js` as a group), Devices, Data & history (`settings/data.js`: where the data is, Undo,
  Start over, the brain additions that were at Agent's foot). Old ids still open their new place (`MOVED` in
  `settings.js`: notifications → app, updates and keys → spaces). Tried in a scratch window, every section clicked.
- Window (bt-window): a space's `main.js` may export `badge`, `actions`, `notch` and `order` (SPACE.md `order:` in
  `hints.ts`, wins), read in `load` in `seed/main.js` and decided in `seed/lib/rows.js`; drops are routed by `dropTo`
  as the guide always said (Settings' section, a space with `drops` while its notch is closed, else notch, chat, home).
  `seed/steps.js` holds `TOOLS` and `drawStep`; `seed/layout.js` the shared sizes; the head of `seed/lib/bus.js` lists
  every bus message (keep it when adding one); `notch` takes `{ text }`. `rows.test.ts`; tried in a scratch window with
  `fixtures.py` spaces.
- Look (bt-look): a theme is a restyle, not a recolour. Asked "a cosy autumn theme", a default install changed only
  `theme.js` and `DESIGN.md`, because "The look" opened with "The whole look is `theme.js`"; now it tells a named value
  from a look, and `seed/skills/app-look/SKILL.md` says how to restyle in small in-place edits. Tried on Opus 5.5 in
  scratch homes, old guide against new: the new restyled `ui.js`, `parts.js`, `home.js`, `chat.js`, `notch.js` for
  autumn; "make the accent pink" stayed `theme.js` and `DESIGN.md` on both.
- The mark is the loop (2026-12-04): with the icon redrawn as one painted stroke that loops (`release.md`), every
  place that drew the ring draws that stroke instead: `seed/ring.js` (`ring`, `ringMark`, and `band`, which the
  introduction's splash now uses too) and `src/ring.rs` for the window before the app loads. Names and timings are
  unchanged, so no caller moved; `thick` now means the stroke's width at 340 across (34 by default, 46 small). The
  stroke crosses itself, so neither side paints one outline of it: both cut the middle line (four cubic curves, the
  icon's `MARK_CURVES`) into pieces of 20 points and fill each piece's outline with round ends, overlapping. Tried in
  a scratch window: a sheet of it at 150, 84, 40, 24, 20 and 18 across and at six shares, the notch's mark, and the
  window's own wait at start; `cargo test ring::`. Not seen: the introduction's splash itself (only `check-views`).
- The waiting ring (2026-11-28): every wait the window draws itself (its own Spaces starting, reaching a paired
  computer, the first copy coming over) is the introduction's ring, 84 wide with a thicker band, in a loop: nothing for 450 ms, drawn in
  1.1 s, at rest 0.5 s, taken away from where it began in 0.8 s (`src/ring.rs`, a `canvas` that paints one path; the
  kernel asks for the next frame while `turning`). The generic `Spinner` is gone from those screens, and the words of
  a paired wait still come after four seconds. `seed/ring.js` is the same ring for a space (`ring(id, cx)`), matched
  by its numbers, not shared code: the kernel's screens come before any copy of the app. With less motion asked of
  the system both are the whole ring, still.
- A space lays itself out by the sheet's width, never the window's: `sheetWidth()`, `narrow()` and `margin()` in
  `seed/ui.js`, which `main.js` sets each time it draws (`setSheet`: the window less the sidebar or rail and the
  gutter) and redraws the view in sight after a resize or ⌘B (`relayout`). `parts.js` asks them for a card's padding,
  a table's sideways scroll (`across`) and `segmented` widths; it used to ask `phone()`, so with the sidebar open in a
  760 pt window columns and tables ran past the sheet's edge, and the agent's `look({ width: 386 })` drew the Mac's
  layout (tables squeezed to one word a line) while the phone scrolled them. Nothing sets the sheet in `look.js`, so
  there it is the stage's width. Found by a QA sweep of a copy of the owner's app, 2026-11-20.
- A dialog's button runs after the handler that opened it returned, so a `cx` kept from then is dead: `attempt` in
  `main.js` takes the colours (`look`) instead of a `cx`, and Rename space, which passed the menu's `cx`, threw "cx is
  no longer valid" and never renamed (2026-11-20). Esc over a space hands the keyboard to the window itself
  (`escape` in `main.js`): the field's own Escape blurs first, so the notch never saw it had the keyboard, and every
  shortcut went dead until a click. The space menu opens below the first four rows of the sidebar, above the rest.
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
- An action bound in the kernel (`UndoLastChange`, `ReloadApp`, `ResetApp`) is handled on the app, not on an
  element, and deferred: an element's handler is not reached when nothing has the keyboard, and the window
  cannot be updated from inside its own key dispatch.
- The colour behind selected text (chat answers, the composer, any `TextView` or `Input`) is `selection` in
  `theme.js`, the accent at 40 % dark and 25 % light, and follows a space's accent. gpui-component 0.9.1's semantic
  theme document has no `selection` field and applying it leaves `theme.selection` alone, so without the token the
  text kept gpui's default, `#1d4ed8` at 30 %, which barely shows on the dark sheet. `apply` in `src/theme.rs` reads
  `colors.selection` from the palette and sets `theme.selection` itself. Checked by dragging across an answer with
  `dev.input` and reading the pixel in `window.snapshot`: `(52,72,113)` dark over `(26,26,29)`, `(200,216,245)` light.
- 2026-11-29, a new conversation of a space opened in full. The notch's Open button showed only once its conversation
  existed, and the only full page for a new conversation was home's, which starts one of no space: a conversation
  could not be started in a space with the whole prompt field (model, thinking, the context meter). Now Open is there
  for a new one too: the notch sends `new-in` `{ space, text }`, `main.js` keeps `newIn` (the sheet shows `Chat` with
  no id, "‹ <space>" over it, kept across a publish in `open`), and `Chat` hands `space` to its `Composer`, whose first
  send makes the conversation in that space (`chats.send(..., { space })`), the one the space uses from then on.
  `newIn` is set by the `select` the message sends (`newFor`): a bus message is handled after the sender's handler
  returns, so setting it before emitting `select` was cleared by that select. Back (‹ or ⌘[) from an unsent one opens
  the space. Tried in a scratch window: the draft went along, the first message made a Groceries conversation that
  `assistants` named, and ‹ opened Groceries with it in the notch.
- A space that is still loading (2026-11-29). Moving to a space drew its empty state until its data answered, and a
  window of another computer listed spaces its copy of the app did not have yet, which drew "could not be opened ·
  Ask to fix" until the copy arrived and the window loaded anew. Now `step` in `seed/main.js` notes what a new view
  follows (`noting`/`answered` in `seed/lib/brain.js`; a view's `init` runs in the turn after `cx.new` returned, so
  the noting ends one turn later) and `level` draws `ring()` until every `data/` topic answered, `WAIT` (6 s) at
  most; a step with no view draws the ring for `GRACE` (15 s on a client, 6 s after a publish here) before it says
  why. Parts take null for data that is slow by itself (`loading`, `table`, `bars`, `kpis`, `stat`, `tiles` in
  `seed/parts.js`), breathing at 20 frames a second while one is drawn. Tried in a scratch window with `watch` of
  `data/*` held 2.5 s in the brain and one key 9 s: the ring at 1.3 s and still at 3.5 s. The parts' places were
  seen with that key late (a table filled, the chart's place beside it, then its bars), but before the ring was
  wired; the hand-over from the ring to a space with one card still loading, at `WAIT`, was not watched. With nothing held, the space is there in under 250 ms with no ring. Not tried on a
  real paired client: the grace for a missing file is read from the code only.


## A publish keeps what the person had open (2026-11-30, publish sweep)

A publish used to mount a whole new copy of the app, and `keep.rs` carried over only scroll offsets, field text and
focus, so 42 things reset (notch closed, folds, unread dots, filters, a dialog, a press, the sketch page). Now:
- `kept(key, defaults)` / `kept.save` in `seed/lib/brain.js` keep plain state in sessionStorage for the next copy:
  the notch (`{ space, open, size, history }` and the draft), the chat's folds and scroll, unread and runs-open in
  `main.js`, a question's ticks (`question:<chat>/<id>`).
- `main.js` `moveOn()` follows where the person went in the old copy while the new one loaded; `remember()` waits
  for the first show, so a hidden copy never writes the trail.
- A change to one space's own files swaps that space alone (`swap(ids, commit, cx)`; the brain's `swappable`
  announces `app { window: false, swap }`); the window, sidebar and notch stay the same entities.
- A space's web page is taken over by the new copy unless its `web/` changed (`keepFills`, `PAGES` in webview.rs).
- The kernel's `take_over` waits while a dialog is open (60 s at most, then closes it) and while a press or a drag
  is held (10 s), and sends a mouse move after it so hover is right.
Tried in a scratch window: dialog with typed text held until Cancel, a held scroll (row 47) kept, ticks kept, a
press delayed the swap to its release, three unread dots kept, the hovered row stayed lit.

## UI polish pass (2026-12-04, branch ui-polish)

The aiforui.dev/polish workflow (break-ui, fix-layout-shift, mobile-native, review-animations, emil-design-eng),
translated from web rules to GPUI ones: truncation is `min_w_0`/`oneLine`, stable figures are
`font_features("tnum")`, motion is `motion.js`. Web-only rules (tap highlight, 100vh, input zoom) have no counterpart.
- Long and odd data: `parts.js` rows, chips, bars, tables and headings keep to one line; kpis wrap their change
  badge under the figure on a narrow card instead of cutting the figure; deltas cap at ±999%+.
- No shift: numeric columns, timers and badges are tabular; `button`/`dialogButton` take `holds` (labels whose
  widest sets a min width) so "Copy link" → "Copied" does not move what is beside it.
- Touch (vendor/gpui-fast, PATCH.md): a resting finger shows `active` styles; a tap used to press and release at
  once on lift. Tried on the Mac only; check on an iPhone.
- Motion: `instant()` from a shortcut's handler (⌘B, ⌘[, ⌘1–9, ⌘N) makes what it brings arrive at once and the
  chrome not glide (`quick()`); glide 280 ms, chart growth 480 ms with at most 200 ms of stagger.
- Tooltips (vendor/gpui-base, PATCH.md): along a row of icon buttons the next trigger's enter came before the last
  one's leave, and the late leave hid the switched tooltip, so no label showed. Hides are now keyed by trigger.

## Renders under 16 ms (2026-12-11, branch pulse-spaces-render-under-16ms)

The person's `app_errors` was full of "a script render call has run for over 100 ms", naming no view. The runtime
now names it (`docs/notes/testing.md`). Measured on a copy of the owner's home and data (91 spaces): the only render
over 100 ms was a space of the owner's own (code review, 137 ms: 3,000 runs filtered and counted again at each
render), and the window's own was 27 ms, all of it the sidebar's rows of an area with 50 spaces. `spaceRows`
(`seed/sidebar.js`) filtered every space for each row and for each space within it, and built each row's
right-click menu (its items, the hold-to-delete row) at every render though at most one is open. It now finds each
space's children once per render, and builds a row's menu only while it is open; a closed one is forgotten by
`arrived` as `menu` would, so it still comes in when it opens. The window's slowest render: 27 → 9 ms. Rule for
spaces: work out what a render shows from thousands of records once per change of the data or the filters (a
`derive()` keyed on the list's identity and the filters), never at each render.


### A long conversation list (2026-12-11)

Reproduce on a disposable heavy home with `brain/bin/frame-bench.mjs` (testing.md). The old list could
fail before one full draw: every row that entered scheduled its own timer, hitting 1,024 outstanding
host tasks. `motion.js` shares wakeups by context and delay, not globally (or one view wakes in place
of another). With the first 100 conversations alone, the sidebar still built every space, chat and
hidden chat menu on each window render. `sidebar.js` and `phone.js` now pass descriptions and stable
keys to one virtual list. Build the actual elements in the range callback: a measure and a paint can
ask for the same row twice. Keep visible state in the window, not in a row that can scroll away.

`chatPage` in `lib/rows.js` counts the first 100 **after** matching a tab; Show older adds 100 to that
list only. The brain, search, unread transitions, run parents and work indicators still see the entire
history. `indexChats` replaces one linear search per conversation and one per space with one pass per
revision. Save unread once, only when it changed; the previous loop saved 5,000 times even on a rename.

2026-12-12 · The fifth intro scene keeps the personal look and puts an invited relay beside Runs. The simulated meeting point changes without a network call. Device pairing is for another computer of your own; invitations go through connection management, without requiring model setup. Checked the first launch, pairing, relay update and model screen on fresh scratch homes.

2026-12-12 · A personal desktop has no computer picker in the sidebar, onboarding or Devices. Pairing is distinct
from membership; a connected space opens by local ID. Devices offers host selection only to clients already
served by a paired computer. Old kernels get a recovery action only while away, not a new way to leave.
Checked the full sidebar, rail, Devices and a private draft on a scratch Mac with connected and offline pairings.

2026-12-12 · The standalone window loaded the optional management pages at import time. Load them only if installed. With the whole Shared directory absent, a separately staged client opened an existing entry and changed the same published ticket as the phone and Mac; with it present, Connections and the read-only draft preview also opened.

2026-12-12 · Connections and placement. `window.ui/source-pins` uses a non-space owner so pinning inside
another space never puts a connection in that space’s data. The sidebar, rail and More draw references, not
new space modules. `levels` keeps the local space mounted and gives the expanded reader a separate scroll
area. `source-reader.js` uses only inert blocks (or an exact validated shared document and records); no guest
program is needed. A transient reader does not enter the saved trail or the agent’s location. The registry
uses no source topic: refresh on open, after actions and every 20 seconds while browsing, never from closed
pins. `brain/test/source-places.test.ts` exercises the controls and stale responses. Checked the views and
pictured a synthetic narrow index, offer and inset with disconnected `check-views` (not device interaction).
A pin under a space is a sidebar child; a pin in it is an inset. Neither changes the original’s rules.
On the host the reader can stage a single-line text edit or chat message. Decisions and receipts belong
in Connections, not in a remote program. Verified both layouts, a reviewed edit, offline refresh and
revocation on two independent desktop homes over loopback. A narrow render is not a physical phone trial.

2026-12-13 · Connections → Dependencies stays on the personal host. The Access tab opens the same
review before a disconnect. Open a rule by local ID, never by its private title. A disconnected layout
shows an ID rather than retaining the remote title. [Three-home trial](../connections/dependencies/README.md).

2026-12-13 · Pending questions in side chats. The global question card obscured the side composer; dismissing it answered the original. Skip the overlay while viewing a side chat, keeping sidebar indicators. Type a follow-up with a synthetic question parked, return the reply and compare the entire parent topic including revision before answering.

### Record recovery (2026-12-13)

Settings › Data & history opens settings/recovery.js only on the host. A scratch window with an empty
account directory deleted a book, edited another, restarted and searched by title. Preview and Restore
appended only the missing book. A later conflicting rename required Overwrite current values; its status
was left alone. Stop and clear removed the list's history, not its records.

2026-12-14 · Record recovery › Manage lists › Compare duplicates. Scratch trial at 1280×800:
match shopping by first word, choose the right quantity for two Oat milk entries and keep
both aisle and brand. Keep Oat flour separate. Match two research links by exact URL and
choose Keep both on note. Restart; change the milk quantity to 6, tick it and change flour
to 3. Preview undo on the shopping merge, not a whole-key rollback. The second milk returned
with its brand; all three edits and both lines of the bookmark note remained.

2026-12-18 · Explore and Shared are lazy Settings sections. Keep both in the full registry for existing links, but use navSpaces for the sidebar, keyboard positions and phone navigation. Resolve parents against visible IDs so a nested space stays reachable. Settings has no current space, so Shared names its target on every page link. Checked fresh and upgraded scratch homes, including a saved link and Manage connections → Back; phone-window-sync covers tabs and nested spaces.

2026-12-19 · Check windowProps in init, not only after openWindow resolves: the permanent handle list is populated after mount.

2026-12-19 · timing_is_not_a_publish_error checks the render logger target and level. The warning still goes to stderr.

2026-12-19 · The crash-reports topic counts exports separately and sent stays zero. Check the first-run question and General toggle. No endpoint or delivery consent is implied.

2026-12-19 · Closing the tour no longer enqueues a second navigation. The normal finish action selects home inline; a following open is last.

### Shared branches on desktop (2026-12-21)

The list of spaces shown from a paired computer used to lose all parents. Resolve the published tree first,
including folder-based nesting, then send only the nearest visible ancestor on that device. Never send a
folder or unshared parent in the hint. The source can suggest a different parent per device (spaces.placeOn);
this changes no grant. A receiver on an older build or with an older source gets no automatic nesting.

The desktop's shown.js resolves local moves first (empty string pins a root, missing means automatic),
then same-computer parent hints, then the group for that computer's remaining roots. Don't cache hints as
moves. Reused rows must take new hints and missing targets must not erase a choice. Bind legacy placements
to the first observed source identity because a client slot can be reused after Forget. Move into… →
Follow original placement clears a move. Tested arrival, pinning, restart, source suggestion and reset
through a pair of disposable desktop homes on one Mac. See brain/test/shown-tree.test.ts for edge cases.

## What draws the window again (2026-12-21, branch window-redraws)

Two things redrew the whole window for changes it does not show. `on` in `lib/bus.js` notified its view after every
message on the bus, whatever its name, and the window listens to dozens of names: ten `typing` messages were thirteen
draws. It now notifies only for a message of its own name. And `remote/devices` is told again every few seconds with
when each paired device was last seen, while the window keeps only their ids and names: an `onValue` of `follow` can
answer `SAME` (`lib/brain.js`) when nothing it draws changed, and the view is not drawn. Anything else keeps drawing as
before. A listener that relied on being drawn for another's message must listen to that message.
Tried: `brain/test/seed-redraws.test.ts` (both tests fail on the old files), and in a scratch window with a counter in
`render`, ten unrelated messages: 13 draws before, 0 after. The slow sidebar found the same day in a home whose agent
had rewritten it was already solved here (2026-12-11 above).

2026-12-22 · Point to change and image text search are gone (owner: too opinionated for the product). Both were ways of
working that shipped to everyone, with tracing in gpui-shell and an image index in the brain that only they used. The
brain deletes the index it left in a home (`image-text.sqlite`). Do not bring either back as a default.

2026-12-23 · "Fix this" on a view that throws while drawn (`on_fix_request` in the vendored gpui-shell, `fix-view` on the bus, `fixView` in `main.js`): the agent of the space in sight gets the error, the page and the record's id. Publish draws views with no record, so such a page passes it; drawing pages with real records at publish is not done.

2026-12-23 · `on()` of `lib/bus.js` runs one loop per view, not one per message name: the window held hundreds of the runtime's 1,024 tasks at rest and stopped drawing. It returns `{ cancel }`. The zoom level is `solid` only while it shows: hidden, it took the presses at the sheet's top right.

2026-12-24 · A tooltip stayed on screen after its element had gone: seen as one space's tooltip over the next space.
Hides were keyed by the trigger's bounds (2026-12-04), so an element that moved while its tooltip was up could never hide
it (reproduced: a row pushed down 200 points). They are keyed by the trigger now, and the overlay looks at it while it
is up (`vendor/gpui-base/PATCH.md`, "A tooltip goes with its trigger"). The "+" of `addRow` was a mark that looked like a
button; it is one now, with `state.submit()` and `state.focus()`.

2026-12-26 · Settings › Devices offers “Include spaces from other computers” only below a device with nothing withheld. Checked in a scratch desktop window with two devices: only one had the switch and both clicks matched `spaces.sharing`.

2026-12-26 · `draft-field.js` owns the native field's displayed version. A `dev.input` click and typing in an inactive scratch window did not always produce a focus event. Protect the caret from the first edit too, and check the actual text before applying any refresh. A paired edit between two insertions then left the second insertion at the same caret. Repeated scratch publishes carried text and selection through the native field; one earlier swap retained text but the next synthetic input did not land.

2026-12-26 · The native hand-over carries text, not the version or files. Keep them together in session storage per field and check the destination before reuse. Rebinding a temporary chat id must not call `set_value`: it interrupts composition. A single-line input strips newlines, so the short notch uses the full field’s multiline state with one visible row. Tested with controlled native field events in `seed-drafts.test.ts`.

2026-12-26 · Settings › Devices on a phone now explicitly chooses one computer. Chats stays the chosen app’s
list, even with multiple saved pairings. `phone-window-sync` checks the choice, desktop separation and named
away message. The native tab handler must not intercept Chats before the app hears it.
