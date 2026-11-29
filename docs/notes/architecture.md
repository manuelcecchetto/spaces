# How the parts fit

The kernel, brain and app as files: what lives where and why.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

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
- The agent's instructions are the app's: `agent.ts` reads `prompts/role.md` and `prompts/app.md` from the published
  copy (`LIVE`), so the agent changes how it works by publishing them and Undo takes that back; a file missing there
  is read from `seed/` as the bundle ships it (`SEED` in `app.ts`), which also covers a home whose merge of a new
  original is waiting.
- The app is one file per part, because the agent edits it by part: `main.js` (the chrome and the sheet),
  `home.js`, `chat.js`, `composer.js`, `notch.js`, `question.js`, `theme.js`, `motion.js`, `ui.js`,
  `parts.js`. `connect.js` is signing in to a provider, shared by Settings › Models and the welcome `home.js`
  shows while no model is connected.
- A new brain capability is a `handle(...)` in `brain/src/main.ts` plus a wrapper in `seed/lib/brain.js`. The
  kernel does not change.
- The repository's `seed/` is the original, kept thin; each home holds the person's own copy, changed as they like
  and merged with each new original. The installed app's home is `~/Library/Application Support/Spaces`, a run
  from the repository's is `Spaces-dev` (`home()` in `src/kernel.rs`), so they never share a copy.
- gpui-shell and Pi Durable are experimental and pinned (`=0.9.1`, `^1.5.2`). The script API is in the generated
  `gpui-kit.d.ts` (about 1 MB: search it, do not read it); `cargo run -- types -d <dir>` writes it.
