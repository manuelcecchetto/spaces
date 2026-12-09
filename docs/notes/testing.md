# Checking and measuring

Checks, scratch windows, dev input, profiling, crashes, speed.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- A worktree's first build (2026-12-05, faster-builds): each worktree has its own `target/`, so its first `cargo
  build` compiled everything, 7.5 minutes on this Mac, and the folders add up to hundreds of GB. Worktrees under
  `~/Code/.worktrees` now compile through sccache (`.cargo/config.toml` and `rustc-wrapper.sh` in that folder, on the
  owner's Mac, not in the repository; the main checkout is left as it was). Three things each cost a full run to
  find. sccache keys a crate by the folder it is compiled in, so a second worktree missed 197 crates, the vendored
  ones and all above them: `SCCACHE_BASEDIRS` set to the worktree's root takes it out of the key. The root must be
  found from `OUT_DIR` as well as `CARGO_MANIFEST_DIR`: a registry crate lives in `~/.cargo`, and only its build
  script's output names the worktree, which made 170 more miss between two worktrees while each rebuilt itself fully
  from cache. And path crates build incrementally, which sccache refuses unless `SCCACHE_ALLOW_INCREMENTAL=cache`.
  Measured, debug profile, `cargo clean` first: 7 min 31 s with nothing cached, 2 to 4 minutes in another worktree
  with 666 of 685 crates taken from the cache. What is left is what sccache never caches (the 154 build scripts,
  proc-macros and the binary) and the few crates that bake their own folder in. Read `sccache --show-stats` for the
  hits; `SCCACHE_LOG=debug SCCACHE_ERROR_LOG=<file>` on the server prints each crate's key, and comparing two
  worktrees' keys is how the misses were found.
- The launch sweep (2026-11-28): fourteen read-only agents listed 91 bugs a stranger would hit, and eight more fixed
  them by part, each on a branch merged here. What was wrong, what changed where and how each was tried is in
  `sweep-notes/<part>.md` (kernel, window, field, chat, settings, words, parts, updaters): read the one for the files
  you touch. Left open there: a picture replaced by a publish stays cached until restart, a publish whose window
  fails to load is already live, and the menu bar panel's render error.
- The publish gate renders each view once with no props, so code that runs only after a click (the open notch, a
  page reached by a link) is not checked by it: click through it with `dev.input` before calling it done.
  Evidence: `flex_shrink()` without an argument passed every check and broke the window at the first link.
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
- If Cargo says no `proptest` (or any crate) matches a version that crates.io has, its cached index entry is
  stale: delete that one file under `~/.cargo/registry/index/*/.cache/<2>/<2>/<name>` and build again. Evidence:
  2026-11-14, `test-support` was set aside as unresolvable for this reason, and the app shipped asking for Screen
  Recording instead.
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
