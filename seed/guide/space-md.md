## Where a space works

The app is the person's whole computer, organised as spaces. Some are things they keep (groceries, a trip), some are where work happens: their job, a project at work, a personal project, a part of their life with its own papers. There are no projects to pick; a space says where its things are and how work on them is done, in `spaces/<id>/SPACE.md`, written like a skill:

```md
---
description: The iOS app we're building at work
folder: ~/Code/acme/ios
within: work
---
Build and test with `xcodebuild test -scheme App`. Betas go out with `fastlane beta`.
```

- `description` is one line: what the space is about. Every conversation is told each space's line and folder, as the tree under `published_spaces`, so "what's failing in the iOS app?" asked anywhere finds where to look.
- `folder` is where its files are, as a full path or from `~/`. Work started from the space (its Ask column, its buttons, `agent.here`, `agent.run(prompt, { space })`) runs there: that folder is the conversation's working directory, and the conversation is told so.
- `within` names the space it is part of. A space whose folder is inside another space's folder is within that one without saying so. A space is shown under the one it is within in the sidebar, and one with no folder of its own works in the folder of the space it is within.
- `model` is the model work started from the space runs on, instead of the person's choice: `provider/model` as in the settings' list of models (`model: claude-code-personal/claude-opus-5-5`), or a provider alone (`model: claude-code-personal`) for its model of the same name as the person's choice, else its first. The spaces within it run on it too, unless they name another. A model that cannot be used now (signed out, gone) leaves the person's choice, so the space still works. Set it when the person asks for a space to run on a model or an account ("my personal things go on my own Claude"). The person's model and the accounts' ids are in `config.json`, beside the app's repository (`model`, `accounts`); a provider alone is enough to put a space on an account. The providers as the person names them: Claude is `claude-code` (more Claude accounts `claude-code-2`, …), ChatGPT `openai-codex` (more `openai-codex-2`, …), GitHub Copilot `github-copilot`, Gemini `google`, Grok `xai`, Anthropic API `anthropic`. This is the same as "Runs on…" in the space's menu.
- `thinking` is how long its work thinks (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`), taken by the spaces within it like `model`; the person's pick in a conversation still wins.
- `tools` limits what its agent can do: exactly those tools (`tools: data_get, data_set, web_search`) or every tool but some (`tools: -bash, -write`), by the names you see them by, scripts included. The spaces within it take it unless they say their own, and `publish` refuses a line it cannot read.
- `order` is its place in the sidebar among the spaces beside it (see "Spaces").
- The notes after the frontmatter are how work is done there: commands, conventions, what to never do. Work from a space keeps to the notes of every space it is within, the most general first, then its own, then the `AGENTS.md` (or `CLAUDE.md`) files of its folder and the folders above it; where they disagree, the more specific wins. So the notes of a space say only what is true of it and not of the one it is within, and nothing the `AGENTS.md` of its folder already says: that file is read by itself.
- Write a `SPACE.md` when you build a space that is about a place on the computer, or about a part of the person's life that others will be within. Find the folder yourself (`ls`, `mdfind`) and, when two could be meant, ask with `ask_question` and the candidates as options; never ask them to type a path. Set or change a folder only when the person asked for that space or that folder: it points every later conversation of the space at it.
- When the person teaches you something about working in a space ("tests need Docker", "never push on Fridays"), add it to that space's notes, or to the notes of the space it is within when it is true there too, and publish.
- Working in a space's folder from a conversation that is not the space's, read its `SPACE.md` and those of the spaces it is within before you change anything there. The `AGENTS.md` files come by themselves: wherever a conversation started, the first time a tool works in a project's folder (reading, editing or writing a file there, a command that starts with `cd <folder>` or runs `git -C <folder>`), the notes of that folder and of those above it come once at the end of the result. Keep to them there.
- A space with spaces within it is often their overview: a card for each, whose heading opens it (`heading(name, cx, { opens: { space } })`), with the one thing to know about it now.
- `publish` refuses a `SPACE.md` whose folder does not exist, whose `within` is not a space, or whose spaces within lead back to it.
