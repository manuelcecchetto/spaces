# Spaces

<img src="assets/icon.png" width="128" alt="The icon: a white circle painted on a city pavement">

A desktop app that its owner shapes by talking to it. It starts as a chat. Everything the window draws, the chat
included, is a script the agent can edit while the app runs, so asking for a shopping list, another font, a
focus timer, a trip brochure with a map, or a different home screen changes the app itself. What the agent
builds to come back to is a space, listed in the sidebar.

![Home](docs/home.png)

| | |
| --- | --- |
| ![A conversation that changed the app's look, with the way back](docs/published.png) | ![A space the agent built, looked at, and laid out again](docs/rome.jpg) |
| ![A space drawn directly, with no list or form](docs/focus.png) | ![A space in light, with a button that starts agent work](docs/light.jpg) |

Spaces share one data store, so they work together: asked from To-dos to plan the day into the calendar, the
agent read both spaces' data and wrote the blocks the Calendar space draws.

![A day planned from the to-do space, drawn by the calendar space](docs/calendar.jpg)

Status: an early working slice on two experimental runtimes ([gpui-shell](https://gpui-kit.com/shell) and
[Pi Durable](https://earendil.com/posts/pi-durable/)). It runs on a Mac with Apple silicon, on Windows and on Linux
(x86_64; built and tried on KDE Plasma under Wayland, `scripts/linux/README.md`); an iPhone, or another computer,
connects to it as a window of its own.

Open source under the [Apache License 2.0](LICENSE). Built in public by one person: [CONTRIBUTING.md](CONTRIBUTING.md)
says how to help, [SECURITY.md](SECURITY.md) how to report a flaw.

## How it is built

```text
kernel   src/      Rust, GPUI. The glass window, the script runtime, the link to the brain,
                   and the way back when a script breaks. The only part scripts cannot change.
brain    brain/    Node, Pi Durable. Conversations, the app's data, the agent and its tools.
                   Uses pi's own models and logins (~/.pi/agent).
app      seed/     JavaScript on gpui-shell: real GPUI elements, no web view. The window, the
                   chat, the theme and every space. Copied into the app's home on first start;
                   from then on the copy there is the app, and the agent edits it.
```

The agent never edits what the window is running. It works in a git repository (`<home>/app`); `publish` renders
every view of the staged tree with the runtime, and only a tree that passes is committed and exported to
`<home>/live`, which the window then loads. A change that fails to load leaves the previous one running. The
sidebar marks what a publish changed: the row of each space it touched eases into green for a few seconds. The
answer that published ends with a quiet **Undo**, and the mark is drawn in the theme's own colour for things that
are done, so each design shows it its own way (below: the default, pink, paper and ink, comic), and **Undo Last Change** in the app menu (⌥⌘Z) reverts the last
commit from anywhere. `<home>` is `~/Library/Application Support/Spaces` for the installed app, and
`Spaces-dev` beside it for a run from the repository, so trying a change never touches the app you use.

![What a publish changed, marked in four designs the agent made: the default, pink, paper and ink, comic](docs/mark-themes.jpg)

The app in a home is copied from `seed/` once and is the person's from then on, but the brain ships with the
program, so a new version can offer something only a new app file draws. The original app is therefore kept on
a branch (`original`) of that repository, and each start merges what changed in it: what the person and the
agent changed stays, what shipped arrives. A merge that conflicts or fails the check is taken back, the app
keeps running as it was, and the agent is told so it can merge by hand when asked.

The agent's tools are the coding tools in that repository, `publish`, `show` (open a space or a page of one), `look` (a picture of one space or page, whole and drawn in a window the person never sees, so their window is not moved; or of their window as it is), `ask_question` (a card with answers to pick
from, pinned to the bottom of the window), `app_errors`, `run_update`, and the app's data (`data_get`,
`data_set`, `data_keys`), which the spaces read and write too.

A button in a space can start agent work without leaving the space. Every space has an assistant, a
conversation of its own that the sidebar does not list: `agent.here("<space>", prompt)` runs the work there.
It shows in the column beside the space, or while that is closed in a panel at the bottom of the window: what
the agent is doing, then its answer, with a field to reply or to ask for a change to the space. When the agent needs a choice it asks with `ask_question`; the card
appears in the same place wherever the person is, and takes the prompt field's place in a conversation.

Photos and files reach the agent from the + of a prompt field, a drop anywhere on the window, or a button of a
space; the app keeps a copy and nobody types a path. A message sent while the agent works steers that work and
shows inside it as a step, "You steered".

A space can keep itself up to date. Beside its view it has an updater, `spaces/<id>/update.js`: a function the
agent writes once, which fetches from outside and writes the space's data. The brain runs it at the cadence the
file names (`every = "15m"`, `at = "08:00"`) while the app is open, and once at start when its time passed while
the app was closed; nothing runs while the app is closed. An update is plain code in a process of its own and
never asks a model, so it costs nothing. The top strip says when the open
space was last updated and has the button that updates it now, or says why it is failing and offers to have it
fixed. A space whose data changed out of sight gets a dot in the sidebar, and the updater can `notify`. The key
of a service is typed into a card that hides it and kept in `<home>/secrets.json`, outside the repository and
the conversation.

![A space the agent built from one sentence, which fetches prices every five minutes; the dots mark spaces updated out of sight](docs/updates.jpg)

A space can also have a web page of its own, for what the app's views cannot draw: a photo editor's pixels,
video, brush strokes, WebGL. The page lives in `spaces/<id>/web/`, is served by the brain on this Mac only, loads
nothing from the internet, and reaches the app's data and the person's files through a small bridge
(`lib/spaces.js`). It takes the app's colours and fonts, and the notch stays above it.

A space can go deeper. What has more to it than a row (a day of a trip, a recipe, a room) gets a page,
`spaces/<id>/pages/<page>.js`, and a link opens it: `go({ page, id, title })`, or `opens` on a row or a card's
heading. A link can lead to another space or a page of it too, so an overview space can open the spaces behind
it. The window keeps the way the person came as a trail in the top strip, with the way back (⌘[); going back
finds each page as it was left, scrolled where it was, and a publish keeps the person where they were. The agent
can `show` and `look` at a page, and work sent from a page is told which one it is.

![An overview's card opened Rome, and a day of Rome its page: the trail at the top leads back](docs/pages.jpg)

There are no projects to pick: the app is the person's computer organised as spaces, and a space says where its
things are. `spaces/<id>/SPACE.md` holds a one-line `description`, the `folder` its files are in, the space it is
`within`, and notes on how work is done there. Work started from a space runs in its folder and keeps to the
notes of every space it is within, the most general first, then its own, then the `AGENTS.md` files of the
folder: a Work space holds the job's conventions, an iOS app space within it the build commands. Every
conversation is told each space's line and folder, so a question asked anywhere reaches the right place. The
sidebar shows a space under the one it is within, and folds them away. A folder is set only by a publish, which
checks that it exists.

![A Work space with the iOS app space within it: the sidebar nests it, and Work opens it](docs/within.jpg)

The way to the agent from a space is the Ask button at the end of the top strip. It opens the space's assistant
in a column: beside the space in a wide window, over its edge in a narrow one. When the agent of a conversation
shows a space, that conversation comes along in the same column, so the person is not taken away from it.

| | |
| --- | --- |
| ![The example space the skill carries](docs/example.jpg) | ![What the agent built from one sentence, after reading it](docs/built.jpg) |
| ![Files dropped on the window, as tiles in the prompt field](docs/attachments.jpg) | ![A question the agent asks, pinned to the bottom of the window](docs/ask.png) |

![A space opening, a tenth of a second between frames: the cards come in, the figures count up, the bars grow](docs/motion.jpg)

How to build a space well is a skill the app carries (`seed/skills/space-design/`: the rules, a whole example,
and the reference for its look, [Bencho](https://bencho.dev), with ten of its MIT blocks as source). It is
listed to the agent, which reads it before building a space and may improve it.

The look is the person's to change, all of it, by asking. Each of these is the same app after one sentence to
its agent ("I want it girly", "like a serious newspaper", "playful and loud, like a comic"), which rewrote the
theme, the parts and the design rules, so the spaces built afterwards follow:

| | | |
| --- | --- | --- |
| ![Pink, soft and rounded, in a font the agent fetched](docs/look-girly.jpg) | ![Paper and ink: serif type, hairlines, square edges](docs/look-paper.jpg) | ![Thick outlines, hard shadows and candy colours](docs/look-comic.jpg) |

## What is whose

The look is one file: `seed/theme.js` holds every colour, shadow, font, size and corner for light and dark, and
`seed/DESIGN.md` the rules, which the agent is given and may change with the design. `seed/ui.js` holds the
blocks the app repeats (a sidebar row, a pill, a menu, a dialog, a page). They are defaults, not a fence: a
space is a view of its own and draws whatever it needs. Home, the conversation and the prompt field are a file
each (`home.js`, `chat.js`, `composer.js`), as are the question card and the notch over a space (`question.js`,
`notch.js`), and `parts.js` holds what spaces are built from (cards, figures, a ring, a date picker), so "make home a dashboard" or "put the model menu elsewhere" is an
edit to one of them. How it all moves is `motion.js`: what comes into sight fades and rises, bars and rings
grow to their values, figures count up, and every timing is in one object the agent can change.

## Install

Building needs Rust and Node 24. The app carries its own copy of that Node, so once installed it needs neither.

```sh
npm --prefix brain install
scripts/install.sh       # builds Spaces.app and puts it in /Applications
```

Run it again to update: at its next start the app merges the new original into your copy, keeping what the agent
changed. `scripts/dmg.sh` packs the same app in a disk image, for another Mac of the same kind. With a Developer ID
(`SPACES_SIGN_IDENTITY`, see `scripts/sign.sh`) it is signed, notarized by Apple and stapled, and opens at once;
without, it is signed ad hoc, and that Mac lets it in once from System Settings › Privacy & Security › Open Anyway.

On a Mac with no model connected it opens on a welcome. Sign in there with ChatGPT, Claude, GitHub Copilot or any
provider pi knows, with an account or an API key. Claude Code signs in with `claude auth login` in a terminal.
The sign-ins are pi's own (`~/.pi/agent`), so where pi in the terminal is signed in, the app already is.

![The welcome of a new Mac: the providers to connect, signed in to without leaving the window](docs/welcome.jpg)

Opened from the Dock, the app reads your login shell's environment as a terminal would, so the agent finds your
tools, Claude Code finds `claude`, and the keys your profile exports count. The agent sees what it built by having
the app draw it into a picture, so it asks for no permission to record the screen.

## Run from the source

Requirements: Rust, Node 24, and [pi](https://pi.dev) logged in to a model provider, or
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) logged in to a Claude subscription. Without one,
the app opens on the welcome above.

```sh
npm --prefix brain install
cargo run
```

The model is the first one pi is logged in to from a short list, or `"model": "provider/model-id"` in
`<home>/config.json`; the prompt field's menu and Settings change it.

Settings (the last row of the sidebar, ⌘,) has the model, the providers (pi's own sign-ins, with an account or
an API key, shared with pi in the terminal), the spaces that update themselves, the keys they use, and the app's
folder with undo and start over. Each section is a view in `seed/settings/`, and a space adds its own with a
`settings.js`, so the agent adds a setting where it adds a feature. Claude models also run through the Claude
Code CLI and its subscription, with Earendil's
[pi-claude-code](https://github.com/earendil-works/pi-claude-code) provider, which ships with the brain.

![Settings: the providers, with a key just added](docs/settings.jpg)

## Develop

```sh
SPACES_DEV_APP=seed cargo run          # run seed/ straight from the repository, remounting on every save
cargo run -- check -d seed            # load and render the window once, without showing it
cargo run -- check-views seed home.js chat.js   # each view as the entry, in one process, as a publish checks
npm --prefix brain run typecheck
node brain/bin/call.ts chat.send '{"text":"hello"}'   # talk to the running brain
node brain/bin/call.ts app.look                       # { jpeg }: the window as it is drawn now
node brain/bin/call.ts dev.input '{"type":"click","x":120,"y":141}'   # with SPACES_DEV_APP: play input
scripts/bundle.sh                     # target/release/Spaces.app, without installing it
python3 scripts/icon.py               # draws the icon (needs Pillow)
python3 site/build.py                 # builds the website into site/dist (a draft unless --live)
```

`SPACES_HOME=<dir>` moves the app's home, for a second instance or a test. [AGENTS.md](AGENTS.md) has the
map of the code and what to check before calling a change done.

## Licence

Spaces is under the [Apache License 2.0](LICENSE). The libraries under `vendor/` are patched copies under their own
licences, each with a `PATCH.md` that says what was changed; [NOTICE](NOTICE) lists what else is not ours. A built
app carries the licences of everything inside it in `THIRD-PARTY-LICENSES.txt` (`scripts/licenses.mjs`). The name
and the ring icon are not part of the licence: [TRADEMARKS.md](TRADEMARKS.md).
