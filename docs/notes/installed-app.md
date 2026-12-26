# The installed app and the person's home

Bundles, a stranger's first minutes, homes, originals and merges, the rename, getting a seed change into a person's copy.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- 2026-12-11, keeping customizations on update. Agents edit the shipped scripts themselves by design: a
  publish records the resulting files, not a replayable intent. Git treated two additions at the same spot (menu
  rows, imports) as a choice between them, holding back the whole release. Rather than limit what is editable
  or send a home's scripts to a model, `takeInOriginal` now builds the merge away from the working tree with
  `git merge-tree --write-tree` (Git 2.38+). For conflicting JS blobs only, `merge-script.ts` retries by line,
  then by token, joins distinct named additions and keeps an owner's color or number for the same theme property.
  A repair must parse and pass the update gate with **every** view before the two-parent commit can go live.
  A draft, an unsafe overlap, or a failed check leaves the previous app in place. Start over is not involved.
  Test with `node --test brain/test/{original,merge-script}.test.ts`. Plain `merge-tree` now predicts only the
  first pass: to check a release, run `ensureApp()` with a disposable copy of the pre-update repository (both
  branches), the incoming seed and `SPACES_HOST_EXE` set, check `behindOriginal()` and verify both sets of edits.
  A synthetic owner on 0.1.36 → 0.1.38 reproduced conflicts in `main.js` and `row-menus.js`; these are release
  snapshots, not a replay of a private home. A later historical replay exceeded the 2,000-edit limit on a heavily customized window. Allow up to 6,000 edits with a 2.5 s deadline per diff; refuse instead of guessing when either limit is reached.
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
- `scripts/bundle.sh` makes `target/<profile>/Spaces.app`: the kernel in `Contents/MacOS`, and in
  `Contents/Resources` the brain with its packages, `seed/` beside it (the brain finds it at `brain/../seed`, as in
  the repository), a copy of the Node that built it (`node`) and `icon.icns`. `resources()` in `src/brain.rs` is
  how the kernel knows it runs from a bundle; run from `target/` it uses the repository and the `node` on the
  PATH. `scripts/install.sh` copies the bundle to `/Applications` (`--restart` quits the app, swaps and reopens it,
  then checks by inode that the running executable is the installed one: an app relaunched mid-install by something
  else runs the old build from `Spaces.app.old`, and `open` only brings it forward), `scripts/dmg.sh` packs it in a disk image.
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
- A change to `seed/` reaches an existing home at the next start: `takeInOriginal` in `brain/src/app.ts`
  commits the seed to the home's `original` branch and merges it. A home whose app conflicts with it keeps its
  old files (the brain logs "the app is behind the original"); **Reset to the Original App** replaces them and
  keeps the spaces. Evidence: 2026-11-14, a home made by the first version ran the new brain with the old
  window, so `ask_question` waited on a card that home could not draw.
- A home that cannot take in a new original tells every agent not to use `ask_question` (`original_app` in
  `brain/src/agent.ts`), so "the agent cannot ask me anything" means `behind` is set: read it with `watch` on `app`.
  Two ways it happened on 2026-11-19: untracked files a space generated (`thumbs/`) counted as unpublished edits
  (`takeInOriginal` now uses `--untracked-files=no`), and an original the agent took in by hand without a merge,
  so git still saw it as waiting. Bring it in with a real merge (`git merge original`, keeping the person's side),
  as a clone first; a publish then clears `behind`.
- A new home has no `original` branch until `recordOriginal` makes one at its first commit; before 2026-11-15 the
  start merged a branch that did not exist and every new home said a new version was waiting. Found from a dot on
  Settings in a fresh home's screenshot.
- A release carries no path of the Mac it was built on. `scripts/bundle.sh release` remaps Rust's own paths (panic
  locations from `~/.cargo/registry`, the repository) with `--remap-path-prefix`, and `brain_dir()` finds the
  repository from the executable instead of `env!("CARGO_MANIFEST_DIR")`. Check before sharing: `rg -l -uuu -a
  '<username>' target/release/Spaces.app` prints nothing; the installed build before 2026-11-15 had 2,468.
  `bundle.sh` leaves out `brain/node_modules/.cache` (jiti's compile cache, which names the repository's path): 0.1.6's
  first DMG had one such file, found by that scan.
- A change to a seed file reaches the person only if it merges into their copy of the app (`app/`, branch `main`):
  at start the brain merges `original`, and on an unresolved conflict it keeps their copy and skips the update (`behind`
  in `app.ts`). Their agent edits the shipped views too (the person's composer.js gained Ultrafast and a context
  ring), so the first version of the per-chat model change conflicted twice and never arrived. Before installing a
  change to a view people customize, clone their app (`git clone "$HOME/Library/Application Support/Spaces/app"`
  into `~/Code/.worktrees/`), commit the new seed onto `original` there and merge it into `main`; move inserted lines
  away from where their copy changed until it merges, and run `check-views` on the result.
- A stranger's first ten minutes again (2026-12-11, stranger-first-run; 0.1.39's seed and brain under `env -i` with a
  bare PATH, its own `HOME` and `SPACES_HOME`, an empty `PI_CODING_AGENT_DIR`, no Claude Code, `SPACES_DEV_MODEL=1`
  for the build). Walked: introduction, Claude sign-in (offers to install Claude Code, fine), a Gemini key, Skip for
  now (home says Connect a model, fine), a first space written and published (in the sidebar 3.4 s after Enter),
  Settings › Models. Cold start to the first picture: 3.5 s. The snags, worst first, and the three fixed:
  1. **A new Mac never saw the introduction** nor Connect a model: since the Shared space ships in `seed/spaces/`
     (0.1.39), every new home has a published space, and `used` (`brain.ts`) read that as a home someone had used,
     so `onboarded` was true from the first start. Now only the person's own spaces count (`ownSpaces` in `app.ts`
     leaves out those `seed/spaces/` ships). Test: `brain/test/stranger-first-run.test.ts`.
     [before](stranger-first-run/1-before-new-mac.jpg), [after](stranger-first-run/1-after-new-mac.jpg).
  2. **A refused key showed the provider's raw JSON** in red, three lines of escaped quotes (Gemini nests JSON in a
     JSON string; `tryKey` took the first line as it was). `tryKey` now says the provider's own words through
     `providerMessage` (split out of `plainError` in `chat.ts`): "The key was refused (API key not valid. Please pass a
     valid API key.)". Test: `brain/test/try-key.test.ts`, Gemini's real shape.
     [before](stranger-first-run/2-before-refused-key.jpg), [after](stranger-first-run/2-after-refused-key.jpg).
  3. **⌘V after "Add a key" went nowhere**: the key field did not take the keyboard, so a pasted key (and Enter) was
     lost until the field was clicked. `connect.js` now puts the keyboard in the field when a step asks for a key or
     a code, as the composer does (a zero-size lead before the field, then `focus_next`); only the Connect view that
     drew that field takes it, since the introduction, home and Settings each follow `login`. No script test can
     press keys in a field: tried in the scratch window (typed text and Enter without a click reach the field and the
     refusal, in the introduction and in Settings › Models).
     [before](stranger-first-run/3-before-key-field.jpg), [after](stranger-first-run/3-after-key-field.jpg).
  Left as they were: a pasted key is tried for up to 20 s with only the spinner; the example spaces
  (`examples/`) still do not reach a new home (undecided, see `spaces.md`); the introduction's Esc jumps straight to
  Connect a model, skipping the story. Pictures of the walk: [connect](stranger-first-run/walk-connect.jpg),
  [published](stranger-first-run/walk-published.jpg).

- 2026-12-11: `scripts/components.sh` stages distinct source installs. The client shares Session and the workspace view but never loads the authority or provider runtime. See `docs/components.md` for the scratch test.

2026-12-12 · Legacy desktop apps can still call `show` and `switchTo`; a personal kernel refuses to
leave home. Exercised both calls from a scratch interface with a paired computer and checked the home stayed
local. Existing kernels need a new build for native startup, pairing and notification behavior.

2026-12-19 · original.test.ts advances HEAD without promoting live; a post-promotion receipt lets startup distinguish that from an unpublished draft.

2026-12-19 · Root links are not directories to cpSync. Resolve only the source root before copying, not internal links. Exercise with an isolated linked seed.

2026-12-19 · SPACES_CALL points beside brain/src, not under the editable app or the tools bin. Check from an unrelated working directory against a scratch socket.

2026-12-21 · A paired native view proposal is reviewed before even checking it: check-views executes JavaScript.
publishView takes the source repository lock, stages only approved main.js bytes in a private index, verifies the
export, checks the view even when module discovery would miss it, rechecks local edits and authority, and updates
the ref against the full approved parent. Keep Git acceptance separate from live promotion. desktop.test.ts cuts
the link between dispatch and promotion, then reads the receipt from a second home.

2026-12-23 · Originals carry `Spaces-Version`: a newer version whose files equal an earlier original's is taken in, an older build opened again still is not. An original with no version is older than any build that writes one.

2026-12-23 · A publish during a hand-made merge records `MERGE_HEAD` as its second parent once everything the update brings is in, also when every conflict was settled for the app as it is. A part published first resets only its own paths, so the merge and its conflicts stay open. Before, `behind` came back at the next start.

2026-12-25 · An original older than the newest recorded is never taken in, also one this home skipped (it was known only by its files). The agent brings an update in with `git merge --no-commit --no-ff original`: a clean merge committed by itself went live at the next start without the check that had refused it.
