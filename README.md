# Spaces

<img src="assets/icon.png" width="128" alt="The icon: a white circle painted on a city pavement">

**Your last software.** A desktop app that starts as an empty window and a chat, and becomes whatever you ask it to
be. Everything the window draws, the chat included, is a script the agent inside it can rewrite while it runs. Ask
for a budget from your bank exports, a training log, your team's pull requests or a darker sidebar, and the app
itself changes. What you come back to is a *space*, listed in the sidebar.

[usespaces.app](https://usespaces.app) · [Download](https://github.com/manuelcecchetto/spaces/releases/latest) ·
macOS (Apple silicon), Windows, Linux · an iPhone connects as a window of your computer

## Why

Software is made for the middle of a bell curve. A product team decides what most people need, ships it, and
everyone else lives with features they never touch while the one thing they need is missing. The only way back
is a feature request.

The order used to be *maker → opinions → features → user*. Now building costs a sentence, so it can be
*user → opinions → agent → software*. Good software is opinionated. Spaces asks whose opinions they should be,
and answers: yours.

What that means in practice:

- **Nothing is fixed.** The sidebar, the chat, the theme and every space are plain files in a git repository on
  your machine. The agent edits them, and so can you. There is no part that "the product" owns except a small
  kernel that keeps the window alive.
- **Taste is yours too.** "Make it look like a serious newspaper" rewrites the theme, the components and the design
  rules the agent follows, so everything built afterwards looks that way.
- **It learns how you work.** Tell it once ("never sample data", "tests need Docker") and it writes that into the
  notes it reads every time.
- **A life is a tree, not a list of apps.** A space can hold spaces: your job, a project in it, a release of that
  project. A space can point at a folder on your disk and at how work is done there, so a question asked anywhere
  reaches the right place.
- **Your account, your machine, your data.** Bring a ChatGPT, Claude or Copilot plan, or an API key. Spaces has no
  server and no account of its own. Your spaces and their data stay in a folder on your computer.
- **Capabilities, not features.** Spaces ships what a person can build on (data that spaces share, updaters,
  commands, web pages, hooks into the agent itself) and leaves the decisions to them. Even how the agent decides a
  long task is finished is an app file you can change by asking.

| | | |
| --- | --- | --- |
| ![Pink, soft and rounded](docs/look-girly.jpg) | ![Paper and ink: serif type, hairlines, square edges](docs/look-paper.jpg) | ![Thick outlines, hard shadows and candy colours](docs/look-comic.jpg) |

*The same app after one sentence each: "I want it girly", "like a serious newspaper", "playful and loud, like a comic".*

On desktop, **Point to change** in the sidebar (⇧⌘E on Mac, Ctrl+Shift+E elsewhere)
lets you point at a native control without pressing it. Move the pointer or use
←/→ to browse, ↑ for a larger group, ↓ to narrow it. Click or press Enter,
then describe the change. Esc cancels. The request starts a new chat, leaving
your current draft alone. The target is a source reference, not a screenshot.

## What a space can be

- **Something you keep:** a shopping list, a reading list, a diet log from photos of meals, habits.
- **Something that keeps itself current:** an updater (`update.js`) fetches on a schedule (prices, a calendar, CI,
  analytics) or follows a log file while a long command runs. It is plain code, so a run costs nothing. A dot marks
  what changed while you were away, and it can notify you.
- **Something that does work:** buttons that run your commands (tests, deploys, a commit with the message you typed),
  or that hand a job to the agent without leaving the space.
- **Something with depth:** pages for a record (a day of a trip, a recipe), and links between spaces, with a way back.
- **Something the views cannot draw:** a web page of its own for pixels, video, WebGL, a canvas or a slide deck.
- **The page of a long task:** when you hand the agent a fix, a research or a release, it makes a space for it and
  keeps it current (the steps, what it found, what it decided), so you follow the work there instead of in the chat.

Spaces share one data store, so they work together: a to-do space can plan your day into the calendar space, and
home can show numbers from all of them.

## How it is built

```text
kernel   src/      Rust on GPUI. The window, the script runtime, the link to the brain, and the way
                   back when a script breaks. The only part scripts cannot change.
brain    brain/    TypeScript on Node, on Pi Durable. Conversations, the app's data, the agent and its
                   tools, updaters, commands, pairing with other devices.
app      seed/     JavaScript on gpui-shell: real native elements, no web view. The window, the chat, the
                   theme and every space. Copied into your home at first start; from then on that copy
                   is the app, and the agent edits it.
```

**Every change is checked before you see it.** The agent never edits what the window is running. It works in a git
repository (`<home>/app`), and `publish` renders every view the change reaches with the same runtime, out of sight.
Only a tree that passes is committed and loaded into the window; a failure changes nothing, and the agent is told
why. Every change can be undone, one at a time or any older one, back to the empty window.

**The agent looks at its own work.** `look` draws a space in a window you never see and hands the agent the picture,
so it can catch text that is cut off or a card that is empty before it answers you.

**Updates keep your changes.** The app as shipped is kept on a branch (`original`) of your repository. A new version
merges what changed there into your copy: what you and the agent changed stays, what shipped arrives. A merge that
conflicts is taken back, and the agent can merge it by hand when asked.

**Every window is a Spaces of its own.** A phone, another computer or a PC paired with yours is a window served by
your computer's brain: the state is shared, and what you press happens on the device you pressed it on. The iPhone
connects directly over the local network or Tailscale, with no relay.

**Collaboration (beta).** An invitation connects two independent homes. It does not pair devices or replace
anyone’s home. Use a separate connection for each audience: ordinary members can read the entire common
record, including drafts, history and future additions. Showing one space in your sidebar does not limit
that access. Try non-sensitive material first. The host must be reachable, and revoking access cannot take
back anything already read. See the [walkthrough](seed/guide/connections.md) and [limits](docs/architecture-status.md).

**The agent is extensible from the app.** A file in `brain/` of your app can add methods, topics, tools, standing
instructions, and hooks before and after tool calls, model replies and runs: an approval gate for `git push`, a
fallback to another account when one runs out, a second model checking every answer. Nothing like that ships
built in; you build it by asking.

## Install

Download the latest build from the [releases](https://github.com/manuelcecchetto/spaces/releases/latest) or from
[usespaces.app](https://usespaces.app). The Mac build is signed and notarized.

On first start an introduction shows what Spaces is, then asks you to connect a model: ChatGPT, Claude, GitHub
Copilot, or an API key from any provider pi supports. Sign-ins are pi's own (`~/.pi/agent`), so if pi in your
terminal is signed in, Spaces already is.

On an Apple silicon Mac with macOS 26 or later and Apple Intelligence already available, choose **On this Mac**
for offline text answers and chat titles without an account or API key. On Home choose **Build a list** and describe
the fields. In the new space, **Change layout** accepts follow-ups about grouping, totals and unfinished items.
Local chat itself cannot use tools, read files or write code.

The iPhone app is a public beta: [join it in TestFlight](https://testflight.apple.com/join/6hcm8bTD), then pair it in
Settings › Devices on your computer.

## Build from source

Building needs Rust and Node 24. The built app carries its own Node, so once installed it needs neither.

```sh
npm --prefix brain install
sh scripts/on-device.sh      # optional for a dev window: Apple silicon, macOS 26 SDK or newer
cargo run                    # run from the repository, with its own home (Spaces-dev)
scripts/install.sh           # macOS: build Spaces.app and put it in /Applications
scripts/dmg.sh               # macOS: a disk image (signed and notarized with SPACES_SIGN_IDENTITY)
```

Linux: `scripts/linux/README.md`. Windows builds on GitHub Actions (`.github/workflows/release.yml`).

## Develop

```sh
SPACES_DEV_APP=seed cargo run                     # run seed/ straight from the repository, remounting on save
cargo run -- check-views seed home.js chat.js     # render views as a publish checks them
npm --prefix brain run typecheck
node --test brain/test/*.test.ts
node brain/bin/call.ts chat.send '{"text":"hello"}'                  # talk to the running brain
node brain/bin/call.ts app.look                                      # the window as it is drawn now
node brain/bin/call.ts dev.input '{"type":"click","x":120,"y":141}'  # with SPACES_DEV_APP: play input
python3 site/build.py                                                # the website, into site/dist
```

`SPACES_HOME=<dir>` moves the app's home, for a second instance or a test. [AGENTS.md](AGENTS.md) is the map of the
code, what was tried and why things are the way they are; `sweep-notes/` holds the fixes of the pre-launch bug sweep.

Status: early, built in public by one person, on two young runtimes
([gpui-shell](https://gpui-kit.com/shell) and [Pi Durable](https://earendil.com/posts/pi-durable/)).
[CONTRIBUTING.md](CONTRIBUTING.md) says how to help, [SECURITY.md](SECURITY.md) how to report a flaw.

## Licence

Spaces is under the [Apache License 2.0](LICENSE). The libraries under `vendor/` are patched copies under their own
licences, each with a `PATCH.md` that says what was changed; [NOTICE](NOTICE) lists what else is not ours. A built
app carries the licences of everything inside it in `THIRD-PARTY-LICENSES.txt` (`scripts/licenses.mjs`). The name
and the ring icon are not part of the licence: [TRADEMARKS.md](TRADEMARKS.md).

## Separate installations

[Install the native client, headless brain, or both](docs/components.md).

[Local agent access over MCP](docs/external/README.md) works with the headless brain or the desktop.
