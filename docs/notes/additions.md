# Additions and the brain's own opinions

`<app>/brain/*.mjs`: the hooks, tools and the default files (finish, project notes, alerts, moves), runs, context compaction.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- 2026-12-12, [connected decisions](../connections/decisions.md). An unplaced original has no local page.
  The role now starts with the person's work; `prompts/app.md` puts ordinary discovery before navigation and
  `guide/connections.md` keeps examples and the less common protocols. The space filter on recall deliberately
  means local, as does `localOnly`. An unqualified data read with just a local hit used to drop unavailable
  originals. Preserve gaps, including partial listings, beside the hit. Test `brain/test/source-lookup.test.ts`.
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
- The agent notifies too (`seed/brain/alerts.mjs` on `brain.afterRun` and the `questions` and `here` topics, through
  `notifications.post`; until 2026-11-26 `brain/src/alerts.ts`, called from `ChatStore`): when a run ends (its answer, or why it
  stopped; not a Stop of the person's) and when it waits on `ask_question`, only while the person is not watching
  that conversation: the window is not in front (`host.active`, sent by `kernel.rs` at start and on every activation
  change), or it shows neither the conversation in full nor its space (`here` now carries `chat`). It goes through
  the same `host/notify` with a `chat`; a click sends `ui.emit visit {chat}`, which `main.js` opens with `visit`.
  Switch: Settings › Notifications › Agent (`agentNotifications`), under the main switch and `quietSpaces`. The
  phone gets none while its app is closed: that needs APNs and a relay. Tested 2026-11-20 with the synthetic model in
  a scratch window: away notified, watching and Stop did not, the switch silenced it.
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
- Runs (bt-runs): SPACE.md `tools:` and `thinking:`, `agent.run`'s `tools`, `modelTools`, `thinkingLevel`, `files`,
  `instructions`, `maxTurns`, `cwd`, `details` (`RunAsk` into `agent()`; a filter is the engine's enabled tools, so
  code mode is held to it too, stored by name only: `asChange` casts). The `runs` topic and `app.runs` document
  (`runs.ts`, newest 100), which survive a restart because the submission id is kept and waited on again
  (`RunStore.load`). `brain.wrapTool`, `brain.wrapSection`, `brain.shell` (`createBashTool({ prepare })`),
  `brain.secret` (additions read secrets), `afterResponse`'s `response` (the brain wraps the harness's models to add
  `onResponse`, keyed by the engine's provider session id), config.json `fallbackModels` and `engine`
  (`engineSettings` in `engine.ts`, only known fields of the right type), `modelsError` on `settings`. Tests: `runs`,
  `agent-config` (fails if a file but brain.ts reaches `agent.run`, or a subagent tool ships).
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
- Visible runs (2026-11-29, visible-runs). The `runs` topic was followed by nothing in the window, and a run said its
  space but not who started it, so a fleet started from a chat could be seen nowhere (64 runs in a day on the owner's
  Mac, none in sight). A run now records `parent` (the conversation that started it), `by` (`caller()`, read before the
  first await) and `title` (the first line of its prompt, `cut` to 80). The parent is the asking agent's chat when the
  caller is `agent:<chat>`, else the `parent` the call names. A fleet started from the agent's shell reaches the brain
  as "host": `bash` now sets `SPACES_CHAT` on every command and `bin/call.ts` sends it as `parent` of `agent.run`.
  A tool's own run (`call.run`) was not recorded at all: `startAdditions` takes `childStarted`, called once the child is
  submitted, and the brain records and settles it as it does `agent.run`'s (so `chat.watch` reads it too). Records from
  before have no parent and read `null`. The window's side is `seed/runs.js` (`family`) and `runRows`/`gone`/`run` in
  `seed/main.js`, with `runBar` in `seed/chat.js` in the composer's place; all of it is app, to be changed by asking.
  Tried in a scratch window with the synthetic model: five runs under one chat (one from a shell with only
  `SPACES_CHAT`), one failing, one stopped with the bar's Stop, two with no parent under Background.
  Not done: a run nested under a conversation that lives in a space's notch shows only in the Chats list, not under
  the space's row.

### 2026-12-11 · Shared dashboard edits

The seed `connected_space` tool lists, reads, proposes, publishes and sets a local layout. It cannot grant permissions. `brain/src/connections/spaces.ts` checks membership and per-space proposal/publication grants at the authority, even when requests arrive directly. `node scripts/connections-acceptance.mjs --dashboard` exercises the tool through two synthetic `agent.run` sessions and a third home as the authority.

2026-12-12 · The phone pairing ID travels inside the sealed push payload, not in plaintext gateway
metadata. The extension forwards it for matching against the current pairing rather than a slot number.
Checked by decrypting a synthetic payload in the brain suite and type-checking the extension, not APNs.

2026-12-12 · A model choice and prompt do not reproduce the loop. `connections-acceptance.mjs --setup`
uses an isolated source-only addition, two real timer callbacks, a separate `call.run` child per parent and an
`afterTool` rule. The same prompt without that addition has no such tool. A changed rule needs a new ticket.
This is a trusted test fixture, not an extension loader for other homes or a sandbox. See [trial and limits](../connections.md#using-an-authors-setup).

2026-12-12 · A failed borrowed turn must not follow an `afterResponse` suggestion onto a personal account. Continue to run the local tool hooks; the last gate checks that their result still matches the exact local action. See [borrowed inference](../connections.md#borrowing-a-model-for-a-personal-agent).

### 2026-12-12 · Ordinary tools include unplaced originals

The directory in `published_spaces` names opaque anchors only. Rendering a prompt never asks the other
computers for content. `sources.mjs` wraps `data_keys`, `data_get`, the three data writes, `run_update`,
`recall_search` and `recall_open`. `sources_command` takes only declared inputs. `recall_continue` targets
one existing thread. A broken or stale `@anchor/…` is an error, never a local key. Try the collision,
revocation and offline cases in `node --test brain/test/source-*.test.ts`.

`connected_space` list used to make an unavailable connection look empty. It now distinguishes a snapshot,
pause, lost access and withheld material. For common documents, resolve the exact room and anchor again and
match published sections locally. Do not feed draft history, private collections, programs or stored portable
values to the model. A short recall query can travel to multiple direct originals; choose `localOnly` for
private terms. Results are bounded, may be filtered, and are not an atomic snapshot across homes.

2026-12-13 · Use sources_connection_impact with a known anchor or exact name for a disconnect question.
Unlike data_keys this query never needs live catalogue reads. The agent sees counts and local space IDs;
only the local host may request the named report, change a reference or disconnect.

2026-12-19 · finish.test.ts checks a support conversation and the writer. data.about is last-writer evidence: a subsequent non-agent write relinquishes the reminder.

2026-12-21 · A beforeCompact policy can opt in to provider-native compaction by model. The file chooses; the
provider request runs outside the file's 30-second budget, under task cancellation and a 90-second deadline.
No seed policy opts in. See [the transport and regression checks](models-and-tools.md#2026-12-21--native-chatgpt-checkpoints).

2026-12-23 · A file that fails while running (a rejected promise of its background work) keeps `beforeTool`, `model`, `shell`, `beforeRequest` and `beforeProviderRequest` in force (`GUARDS`); its other hooks stop as before. An allow-list was lifted by an unrelated rejection. A `beforeTool` that itself throws or takes too long is still passed over.

2026-12-23 · Files are loaded as this computer, whoever published (`asThisComputer` in `device.ts`): one loaded by a phone's publish kept the phone's identity in every timer.

2026-12-23 · A long chat could end its reply with "Compaction failed: Summarization hit the token limit". pi-durable gave a summary 80% of `reserveTokens` (13,107 tokens), passed the conversation's thinking level, which Claude counts in the same limit, and never tried a cut-off summary again. The pi-durable patch now gives 32,000 tokens, at most an eighth of the window and what fits beside the text with a 15% margin, never less than before; thinks at most "low"; and after a cut-off asks once more with up to twice the room and a size in words. Cut off twice, it still fails and says so. A summary under way across the update keeps its old limit but gets the low thinking and the second try. Live on Opus 5.6 with invented text: a first call forced to 300 tokens was cut off, the second finished. Test: `brain/test/summary-room.test.ts`. Run `npm --prefix brain run postinstall` in an existing checkout before bundling.

2026-12-25 · A run's name is taken before `agent.run`'s first await, so two starts at once are not both let in. The record of runs drops only runs that ended: a long one was dropped after 100 newer starts and could no longer be stopped or settled.

2026-12-26 · `brain.call` accepts a visitor connection ID under the addition’s own name. `shares.mjs` passes the relay’s `message.by` on multiplayer reads and edits. It can change on reconnect. A window’s gesture relayed through a method keeps its window author only for the lifetime of that invocation. Async context alone outlives the reply: expire it on return, and exclude follows and timers. Test: `multiplayer.test.ts` checks local and paired presence, receipts, a follow and a detached callback.
