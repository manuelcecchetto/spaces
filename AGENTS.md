# Spaces

A GPUI app whose whole interface is scripts that the app's own agent edits while it runs. Read
[README.md](README.md) for what it is and why. This file holds what you cannot read off the code: the rules, the
commands, and the traps. The history behind them (what was built, what broke, how it was tried) is in
[docs/notes/](docs/notes/), one file per part: read the note for the files you touch before you change them.

## The three parts

| Part | Where | Rule |
| --- | --- | --- |
| Kernel | `src/` (Rust) | Stays small. It owns the window, the runtime, the brain process and recovery. Anything a person could want to change belongs in the app, not here. |
| Brain | `brain/src/` (TypeScript on Node, no build step) | Owns state. Everything that changes over time is a topic (`topics.ts`) a client follows with `watch`; nothing is pushed. |
| App | `seed/` (JavaScript on gpui-shell) | The default interface. It must stay readable by the agent that will edit it: small files, a comment on why, no cleverness. |

- **Capabilities, not features.** The brain gives primitives (a method, a topic, a hook, a parameter) whose default
  is the behaviour before; every decision a person might want otherwise is an app file they can change by asking.
  The brain's own opinions live in `seed/brain/*.mjs` (`finish`, `project-notes`, `alerts`, `moves`), not in
  `brain/src/`. A new capability is a `handle(...)` in `brain/src/main.ts` with an `about`, a wrapper in
  `seed/lib/brain.js`, and a line in `seed/prompts/app.md`; the kernel does not change.
- **Everything the brain knows is passed on**: whatever the window cannot see, the person cannot have the agent
  show or change.
- **Each computer has its own Spaces; a phone is one chosen computer's Spaces in the hand.** The window a person
  presses in does the act (opens the file, shows the dialog, plays the sound), keeps its own place and never moves
  another's. A phone never switches computers by itself. Passing on other computers' spaces is a grant of its own,
  never implied by sharing everything. See `brain/src/device.ts` and [docs/notes/phone.md](docs/notes/phone.md).
- **A home is the person's system, built over months.** Every new `seed/` must reach every copy by merging into
  their `app/`; "Start over" is never the answer to an update. A copy that cannot take a new original is a bug in how
  originals are recorded or shipped (`recordOriginal` in `brain/src/app.ts`).
- The agent's instructions are app files too: `seed/prompts/role.md`, `seed/prompts/app.md`, `seed/DESIGN.md`, and
  the skills in `seed/skills/`. Keep `app.md` true to what the code does in the same change.
- Nothing a person sees says pi. Claude and Claude Code are one provider, "Claude".

## Where things are

- Kernel: `kernel.rs` (mount, menus, stage, tray), `module.rs` (the one script-to-brain call), `theme.rs` (the
  `host` module), `look.rs` (pictures), `remote.rs` and `sides.rs` (other computers), `native.rs`, `crash.rs`.
- Brain: `main.ts` (starts fast, then imports `brain.ts`), `app.ts` (the publish gate: check, commit, export),
  `agent.ts` (tools and prompt sections), `chats.ts`/`chat.ts`/`patches.ts` (conversations as the window draws them),
  `data.ts`, `additions.ts`, `hints.ts` (SPACE.md), `updates.ts`/`updater.ts`, `providers.ts`, `remote.ts`.
- App: one file per part, because the agent edits by part: `main.js` (the window: the sheet, the trail, keys, zoom),
  `sidebar.js`, `row-menus.js` and `phone.js` (its parts, added to its class: `this` is the window), `home.js`, `chat.js`,
  `composer.js`, `notch.js`, `question.js`, `theme.js`, `motion.js`, `ui.js`, `parts.js`, `connect.js`,
  `onboarding.js`, `settings/`.
- Vendored crates (`vendor/`) each have a `PATCH.md` saying what was changed and when to drop it. Read it before
  touching the crate.
- `site/` is usespaces.app ([docs/notes/site.md](docs/notes/site.md)). `ios/` and `scripts/ipa.sh` are the phone.
- `sweep-notes/<part>.md`: the pre-launch bug sweep's fixes (2026-11-28) and what it left open.

## Commands

```sh
cargo build                                        # Rust; never two builds at once
cargo test --bin spaces
npm --prefix brain run typecheck                   # tsc-ts
node --test brain/test/*.test.ts                   # every brain test; `node --test brain/test/` finds none
cargo run -- check-views seed $(cd seed && rg -l '^export default class \w+ extends' -g '*.js')
# each line must say "error":null; `check -d seed` alone checks only the window, not nested views
cd seed && npx -y tsc-ts --allowJs --checkJs --noEmit --skipLibCheck --target es2022 --module esnext \
  --moduleResolution bundler $(rg --files -g '*.js' -g '!spaces/**') | rg 'TS2393|TS2300'
# must print nothing: a class method defined twice silently replaces the first
```

- See a change in a scratch window with its own home, never the person's: `~/.pi/agent/skills/spaces-dev`
  (`scratch.sh`). Seed and brain are read at run time, so a seed- or brain-only change needs no Rust build.
- Play input: `node brain/bin/call.ts dev.input '{"type":"click","x":120,"y":141}'` (window points; `key` takes
  `keystroke`; also `text`, `drop`, `down`/`drag`/`up`). Synthetic clicks from a shell do not reach the window.
- Picture it: `node brain/bin/call.ts app.look` (works covered, no permission). It queues behind the agent's own
  `look`, so anything brief after a publish is missed; record the screen for that.
- A model with no account: `SPACES_DEV_MODEL=1` gives `spaces-dev/synthetic` ("synthetic 200 3000", "synthetic tool
  <name> {json}", "synthetic pictures", "synthetic blocks", "synthetic math", "synthetic fail <error>").
- A stranger's Mac: a new `SPACES_HOME`, an empty `PI_CODING_AGENT_DIR`, and a PATH without `~/.local/bin`.

## Boundaries

- Never run the app's executable on the person's home, never start a second brain on a home, never point a
  computer-use tool at "Spaces" by name: two brains on one home corrupt its storage.
- Sign in and out only with scratch accounts and a scratch `PI_CODING_AGENT_DIR`; providers share pi's `auth.json`
  with the terminal.
- No personal paths, emails, IPs or device ids in commits or release builds; fixtures are invented.
- Releases, installs, the website and anything public need the owner's yes each time
  ([docs/notes/release.md](docs/notes/release.md)). The site is a draft unless told otherwise.
- A store written by pi 1.7 cannot be opened by 1.5.2: never ship a home an older engine.
- Inspect `brain.sqlite` read-only and in place; edit it only with the app quit, one saved row at a time.

## Traps

Each cost real time once; the story is in the note named.

Scripts and the runtime ([runtime.md](docs/notes/runtime.md)):
- `.line_height(22)` is 22 times the font size: write `"22px"` or a multiplier.
- A "gpui-component" element accepts only some style methods; an unknown one throws when the view renders.
- `cx.new` only in `init` or a handler, never in `render`. A state for a dialog is made in `init`.
- A `cx` kept past a dialog's handler is dead; a promise woken by another view runs in that view's turn.
- A style for hover, press or focus never changes display (`hidden`, `flex`): publish refuses it, it crashed once.
- Two pressable elements with the same id take each other's clicks; ids in lists carry the item's id.
- No locale data: use `number()` and `dayName()` from `seed/lib/format.js`, not `toLocaleString()`.
- Scripts are not told of a resize and may not `set_props` another view while rendering (`arrange()` in `main.js`).
- An icon name the build lacks draws nothing; publish refuses it (`brain/src/icons.txt`).
- `with_animation` redraws every view around it at the display's rate.
- A box shadow is drawn under the fill and shows through a translucent one.

The brain ([brain.md](docs/notes/brain.md), [conversations.md](docs/notes/conversations.md)):
- `main.ts` and what it imports must not import pi: the brain answers before pi loads.
- A value read inside `harness.commit` is a view that ends with the commit: copy it out as plain JSON.
- Unsent prompts are private, never data or chat entries. Keep their watch content-free ([conversations](docs/notes/conversations.md)).
- Cut strings with `cut()`, never `slice`: a split surrogate pair blanks a whole `chat.watch` answer.
- Nothing that moves (times, counts, "minutes ago") goes in the agent's prompt sections: each change is a patch in
  every conversation.
- Read and write lines with `readLines`/`line` in `rpc.ts`, never Node's readline.
- Read `caller()` before the first await of anything resumed by other work. It identifies the writer, not the device
  granting access (`device()`; see [multiplayer](docs/notes/brain.md#native-multiplayer-2026-12-21)).

The window and looks ([window.md](docs/notes/window.md), [look.md](docs/notes/look.md)):
- A space lays out by the sheet's width (`sheetWidth()`, `narrow()`), never the window's.
- Every trail step stays drawn (`invisible()` under the last): an element taken out of the tree loses its scroll.
  Never wrap levels in an element whose id changes.
- A WebView moves only in its prepaint: a `fill` view out of sight is drawn at zero size (`parking`).
- An occluded window draws nothing; the look stage is never shown and cannot be resized.

Homes and installs ([installed-app.md](docs/notes/installed-app.md)):
- A seed change reaches a person only if it merges into their `app/`; homes whose agent restyled `main.js`,
  `chat.js`, `parts.js`, `motion.js` or `DESIGN.md` conflict first. Check with
  `git merge-tree --write-tree --name-only HEAD original` in `<home>/app`.
- `git merge-file` needs the base as a real file; with `<(git show …)` it reports conflicts that are not there.
- "The agent cannot ask me anything" means the home is `behind` its original: `watch` the `app` topic.

Checking ([testing.md](docs/notes/testing.md)):
- The publish gate renders each view once with no props and no data: click through what only a click reaches.
- Start a scratch window with `exec` so its pid is the window's own; before handing back, no scratch window runs.
- If Cargo says no version of a crate matches one crates.io has, delete that crate's cached index entry.

## Notes by part

| Note | Read it before touching |
| --- | --- |
| [architecture](docs/notes/architecture.md) | how the parts connect, the publish gate, where prompts come from |
| [brain](docs/notes/brain.md) | brain start-up, the data store and its history, who-did-it, storage failures, the engine |
| [additions](docs/notes/additions.md) | `brain/src/additions.ts`, hooks, `seed/brain/*.mjs`, `agent.run`, compaction |
| [conversations](docs/notes/conversations.md) | `chats.ts`, `chat.ts`, `patches.ts`, `seed/chat.js`, steps, steers, answer blocks, diagrams, maths |
| [models-and-tools](docs/notes/models-and-tools.md) | providers, accounts, pi patches, web search, code mode, MCP, Settings › Agent |
| [window](docs/notes/window.md) | `seed/main.js`, `notch.js`, sidebar, keys, menus, zoom, introduction, motion, looks, settings |
| [spaces](docs/notes/spaces.md) | SPACE.md, updaters, web pages, uploads, commands, publish references |
| [runtime](docs/notes/runtime.md) | vendored gpui-shell, gpui-fast, gpui-base; memory, JIT, presses, focus |
| [look](docs/notes/look.md) | `look.ts`, `src/look.rs`, the stage, `app.look` |
| [installed-app](docs/notes/installed-app.md) | bundles, homes, originals and merges, a stranger's first start, the rename |
| [release](docs/notes/release.md) | self-update, GitHub builds, signing, the Windows PC, the DMG, the icon |
| [site](docs/notes/site.md) | `site/` |
| [phone](docs/notes/phone.md) | iOS, pairing, remote, clients, sides, gestures, photos, TestFlight |
| [platforms](docs/notes/platforms.md) | Windows, Linux, the menu bar notch |
| [testing](docs/notes/testing.md) | checks, scratch windows, `dev.input`, profiling, crash logs, speed |

## Keeping this file useful

Every line here is read by every agent on every task, so it stays under about 200 lines. When a change teaches
something, add a dated entry to its part's note (what was wrong, what changed where, how it was tried). Add a line
here only for a rule that holds every time, a command, or a trap someone would fall into again, and point it at the
note. Delete a line here when the code or a check now enforces it.
