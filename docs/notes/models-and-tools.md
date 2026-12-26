# Models, providers and tools

Providers and accounts, pi patches, model names and catalogue, web search, code mode, MCP, Settings › Agent, the person's own instructions.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- **2026-12-14 · Offline lists**. With Apple Intelligence selected on the Mac, Home → Build a list and a
  list’s Change layout call the host-only `space.design`, not the chat agent. A normal local chat still has
  no tools. The Swift helper generates typed labels and field kinds, then a layout only if requested: asking
  for a layout unconditionally made the model group ordinary lists by their first field. The compiler checks
  labels and references, generates a new id and installs a normal main.js through the publish gate. The
  follow-up receives field labels, types and current layout, not records. It can only change grouping, a sum
  or the unfinished filter. Refuse custom source edits (including sidebar renames) rather than overwriting
  them. Up to six fields, one two-state status, numbers to two decimal places. No account fallback.

  On-device check, arm64 macOS 27.0.1, fresh scratch home past the introduction, empty auth store, clean
  environment and sandbox denying IP networking (local socket allowed). Times from initiating simulated
  submit to changed live view file, sampled every 50 ms, one trial each, not a latency benchmark:
  “Build a reading tracker with book, author and status” 3.78 s. Entered two books via the form, then
  “Group unfinished books by author” 1.64 s. “Build an expense tracker with category totals” 2.72 s.
  Entered 12.40 and 3.25 for Food and 7.80 for Train. Compared all five records including ids across
  restart: identical. [Reading after restart](on-device/reading.jpg) · [Expenses after restart](on-device/expenses.jpg).
  Separately, `node --test brain/test/{local-design,on-device,checks}.test.ts` covers validation, helper
  errors and rollback with synthetic inputs. Keep scratch paths short: macOS rejects long Unix socket names.

- **2026-12-11 · On this Mac** (`apple-local/foundation`). In a new home, [Use offline](on-device/choose.jpg)
  selects Apple Intelligence. Skipping the introduction leaves that choice on home. Availability is not a choice:
  the local provider is never an automatic fallback. A local chat stays local if the default changes. If Apple
  Intelligence becomes unavailable the request fails rather than falling back to another provider. In a scratch
  restart with the helper absent and a synthetic provider present, an offline default, existing offline chat after
  changing the default, and explicit local pick were all refused before submission. No new turn was stored.

  - Build `sh scripts/on-device.sh` before `cargo run` for a development window. `scripts/bundle.sh` builds the same
    arm64 helper into `Resources/bin` for the bundle's normal signing pass. Only the helper links FoundationModels
    (macOS 26 SDK or newer), not the window. `brain/src/providers.ts` probes after the other providers load: a cold
    startup under load missed the model when the timed probe overlapped compilation. Await the local-only refresh
    too, or the first settings snapshot can miss it. Availability is checked again for each request; reopen Spaces
    after enabling Apple Intelligence or completing its model download.
  - `brain/src/on-device.ts` sends one JSON line per process, just instructions, recent paired text turns and the
    new prompt. `scripts/on-device.swift` converts cumulative snapshots into deltas. Stop terminates that helper.
    On macOS 26.4+ with Swift 6.3+ the tokenizer measures the transcript, dropping old pairs to fit, and reports
    usage. Without it counts are zero and the framework enforces the final limit. The limit here was 4,096 tokens;
    Spaces allows up to 1,024 for the reply. The title is the first line until `seed/brain/titles.mjs` names the
    chat locally after its first answer. A failed or stopped turn, fork or intervening rename keeps the old title.
  - **Scratch proof**, Apple silicon, macOS 27.0.1, debug build. New home, empty credentials and environment apart
    from scratch paths, executable paths and dev flags. The window, brain and helper ran with outbound IP denied
    by `sandbox-exec` (loopback connection control: `EPERM`), not with the host's network changed. No provider
    selected initially; only the Apple model available. Both the introduction and the skipped-introduction welcome
    worked. [Mid-answer](on-device/stream.jpg) → [finished and renamed](on-device/answer.jpg): 27 output tokens,
    zero API cost, then a 5-token title, “Seasonal leaf transformation”. No credentials added. This checks our
    processes, not the network activity of unrelated system services.
  - **Timing, not a speed guarantee.** On a heavily loaded Mac, Return to first nonempty text on `chat/<id>` took
    12.00 s in that window (14.49 s to finish; 1.86 output tokens/s overall). Another first chat took 9.04 s to
    first text. Three sequential `ModelRuntime.streamSimple` requests with the leaf question, no window, same IP
    restriction, measured 4.06 / 2.37 / 1.65 s to the first nonempty delta and 5.32 / 7.97 / 9.21 tokens/s
    (33 / 38 / 39 output tokens divided by total request time including startup). Deltas can contain several tokens.
  - **Text only.** A scratch `agent.run` on this model correctly classified November 12, December 4 and November 18
    against a December 1 cutoff as stale IDs `A, C` (171 in, 4 out, zero cost). This was a triage fixture, not a
    live updater. The model can still make factual errors: it put the fainter rainbow below the primary one. In a
    mock rename it repeatedly put a whole declaration where a replacement word belonged. The role and app prompts
    alone used about 2,220 tokens, 8,641 with design rules, before tools. Do not offer editing. A paired iPhone is
    still a window on the Mac; no independent phone model, paired-device test or distribution signing test here.
  - **Checks:** debug build, helper signature, brain typecheck and all 24 `check-views` renders passed. Brain tests:
    353 passed; the icon inventory check skipped in the clean home. Three Unix socket tests ran separately with a
    shorter relative `TMPDIR` in the same checkout because their absolute socket paths exceeded the macOS limit.

- Code mode (`brain/src/codemode.ts`): pi-durable's `codemode` tool, so the agent writes one JavaScript script that
  calls its other tools (`tools.bash`, `tools.read`, `tools.data_get`, MCP tools) as nested calls and only the script's
  output reaches the model. QuickJS in a worker thread (`CodemodeSandbox`, 256 MB), `models: false` (no classifier or
  image models in scripts). The other tools stay offered directly. On unless config.json has `codeMode: false`
  (Settings › Agent › Tools › Scripts); `applyCodeMode` installs or uninstalls the extension at start and in
  `applyConfig`. Tried 2026-11-22 in a scratch window on Haiku 5.5: one step ran four `bash` calls and answered
  right; off, the model said it had no such tool, on again it had. The Nov 17 debug binary showed "could not start"
  (`connect` missing in `host`): use the release `spaces` of the same Rust for a scratch window.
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
- MCP (bt-mcp): OAuth for an http server with no Authorization header of its own (pi-mcp's `createMcpAuthProvider`,
  state in the secret `mcp-oauth-<server>`, `mcp.signIn`/`finishSignIn`/`signOut`), resources (three tools offered once
  a server has the capability, and `mcp.resources`/`templates`/`read`), `toMcpModelContent`, structured results for
  scripts (`createMcpResultSchema`, any JSON when the server's schema does not compile), one code mode namespace per
  server (`mcp-<server>`, and an addition's tools under its file's name), progress and `list_changed`, the
  `mcp-notifications` topic, config.json `codeModeLimits` (a deadline written into the script's options line, the only
  place pi-durable reads one). Sampling and elicitation stay unadvertised (`mcp.test.ts` reads what `initialize` sent).
- The agent searches and reads the web with `web_search` and `web_fetch` (`brain/src/web.ts`): `mcp.ts`'s MCP
  client over streamable HTTP to Exa's hosted server (`https://mcp.exa.ai/mcp`, tools `web_search_exa` and
  `web_fetch_exa`), which works without an account at a rate limit. The secret `EXA_API_KEY` (asked with
  `ask_question` as a secret) is sent as `x-api-key`; requests carry a generic client name and nothing about the
  person. `webSearch: false` in config.json leaves the tools out. Chosen 2026-11-15 from
  the independent boards (openbenchmarks, Artificial Analysis): the top group is within a few points, and Exa is the
  only one of it that needs no key.
- Settings › Agent (`seed/settings/agent.js`) shows and changes what the agent reaches beyond the app: `webSearch`
  and the `EXA_API_KEY` secret, `computerUse` with Cua Driver's state (`computerStatus()` runs `cua-driver --version`
  and `permissions status --json`, which never start its daemon; without the daemon both grants are `null`, unknown),
  `mcpServers` (each one's `enabled`, tool count or problem; the rest is edited in config.json, opened with `open -t`),
  and `instructions` and `skills`, chosen with `settings.choose`: the host's file dialog with `directories`, which
  returns paths and copies nothing, unlike `files.pick`. config.json applies as soon as it is saved, from Settings or
  by hand: the brain watches the home folder (editors replace the file), then `applyConfig` installs the `app`
  extension again (web tools), calls `mcp.reload()` (a server whose entry did not change keeps running) and
  publishes `settings`.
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

- 2026-12-09, agent TTFT: the agent's prompt was ~108k tokens (app.md alone ~44k) and every new conversation wrote
  ~100k to the cache before its first word (4 s on Opus at 110k uncached, 1.1 s at ~1k). pi-durable's own step
  between a tool result and the next request is ~30 ms: it was never the cause. `seed/prompts/app.md` is now a
  ~2k-token core and the reference is `seed/guide/<topic>.md`, read on demand; `seed/brain/prompt-diet.mjs` points
  `design`, `runtime_guide` (written to `<home>/runtime-guide.md`), the person's AGENTS.md and code mode at files,
  and shortens space lines and skill descriptions. Measured on the owner's copy: 108.5k → 25.0k tokens (10.4k of it
  Claude Code's own), a new chat's answer in 1.3–1.7 s. The pi-claude-code patch also starts a spare `claude` process
  while tools run (a reply with tool calls cannot continue its process): first token after a tool 0.48–0.83 s
  against 0.81–0.92 s (Haiku, 3 runs each, `~/Code/.worktrees/_scratch/ttft/spare.ts`).

2026-12-12 · `inspect_shared` reads one placed portable view or simulates one click. It is separate from the proposal and publication tools. A `look` stage may write, so it no longer offers automatic replay. `parked-calls.test.ts` checks the tool metadata and `scripts/connections-acceptance.mjs --inspect` checks an agent with only the inspection tool.

2026-12-12 · `agent.borrow` routes one private harness model reference, never a provider in the catalogue. Send only the explicit input and public choices. A remote selection names no tool implementation and supplies no arguments. Bind MCP actions to both the server object and original raw tool name: normalization collisions change order on a list refresh. Check again after connection or renewal immediately before `callTool`. `--borrow-mac` checks a real disposable window, not a synthetic MCP response.

2026-12-12 · A borrowed turn may spend a fixed issuer price in addition to a call credit. Check capacity before sending and reserve at handoff; do not treat an uncertain response as a refund. `meter.test.ts` covers shared ceilings and late answers. A deterministic setup needs no provider. Local activation, hosted use and scheduled execution are separate decisions. See [the contracts](../relationships.md).

### 2026-12-21 · Native ChatGPT checkpoints

Codex [streamed compaction](https://github.com/openai/codex/pull/44255) ends the selected prefix with
`compaction_trigger` on the normal Responses stream. The standalone compact route returned 404 here. Keep this
separate from public API output windows. `codex-compaction.ts` accepts one terminal compaction item only; otherwise
Durable still summarizes. Manual focus goes to the provider too. The authenticated request's ChatGPT account header
is fingerprinted at dispatch. The wrapper only replaces the matching head on the exact Codex endpoint, after body
hooks, using SSE so it can check the final account. Reset, omit and replace invalidate the head. Other providers or
accounts get bounded dialogue excerpts plus the focus, not a second model-generated summary.

The 1.7.0 pi-durable patch gives the compaction hook its resolved model and signal, commits usage and the private
item with the normal head placement and passes only the active unedited head to generation. No storage format change.
Remove it when upstream supports provider checkpoint storage and replay. Run `npm --prefix brain run postinstall`
for an existing checkout before testing or bundling: the bundler copies the installed packages. The regression test
uses SQLite, scripted responses and a recording transport. A separate live check with a synthetic book project
reopened SQLite twice. Each continuation and the second trigger carried just one item and no plain title; the final
answer recovered the title, publisher and editor.

### 2026-12-22 · Prompt changes on Claude Opus 5.6

Claude Code offered Opus 5.6 before the bundled Anthropic catalogue listed it, so `supportsNativeToolChanges` was false
and every changed prompt section was folded into the leading prompt. In stored conversations 46 of 56 such changes
cached the whole conversation again, against 6 of 65 on Opus 5.5. The pi-claude-code patch now names 5.6 in
`NATIVE_CHANGES_BEFORE_CATALOGUE`. Live on a 22k-token conversation: a changed section cost 59 new tokens instead of
22,459, an added tool 157 instead of 22,601, a removed section 224 instead of 22,625, and the model answered from the
new text. Check a new model the same way before naming it, and drop the entry once the catalogue lists it. Run
`npm --prefix brain run postinstall` in an existing checkout before bundling.

### 2026-12-22 · Sizes and prices of Claude models the catalogue lacks

For a model the bundled Anthropic catalogue does not list, the Claude provider guessed 200k tokens of context, 64k of
output and no price, so Opus 5.6 and Sonnet 5.6 filled the context meter five times too fast and were compacted early.
`FACTS_BEFORE_CATALOGUE` in the pi-claude-code patch now gives both 1M and 128k with Anthropic's list prices
(platform.claude.com, models and pricing); Claude Code 2.1.354 reported the same sizes for each in `modelUsage`. An
unknown model keeps the careful guess. Drop an entry once the catalogue lists its model.

### 2026-12-23 · A Claude code that was not whole

`claude auth login` (2.1.354) answers a code without its `#` part on stderr and waits for another; stderr was read only
at its exit, so the window said "Signing in…" for good. `claudeSignIn` now shows that line and asks again, with the page
still at hand, joins a code copied over two lines, and ends after a minute without an answer. Tried with a stand-in and
with the real command and invented codes: not with a real account's code. Test: `brain/test/claude-sign-in.test.ts`.

### 2026-12-23 · A model list an older version saved

pi keeps each provider's list in `models-store.json` and shows it until the provider answers. `models.refresh` does not
throw when one fails or is late: it says so in its result, which `refreshCatalogue` dropped, so a list saved by 0.2.4
kept 200k for Opus 5.6 with nothing logged and no new try for six hours. The Claude provider now puts the known sizes
on a saved list as it is read, and `refreshCatalogue` logs a failure and asks again after 1, 5 and 15 minutes. Why the
refresh failed on the Mac where it was seen is not known. Tried with a Claude that answers, fails and hangs, and in a
scratch window. Test: `brain/test/claude-model-sizes.test.ts`.

2026-12-23 · ChatGPT answers some zstd-compressed requests with 400 `{"detail":"Bad Request"}` and takes the same one plain (earendil-works/pi#12060). `plainResend` in `codex-compaction.ts` sends exactly that answer's request once more, uncompressed. A conversation goes to compressed HTTP after its first WebSocket failure, so a network drop led there. Tested with an invented server answer, not against ChatGPT. Remove it when pi-ai has its own.

2026-12-23 · `modelOverrides` in models.json make the runtime list a provider with no models: that id is still free for an extra account (`accounts` in `providers.ts`). Before, the account was gone after a restart.

2026-12-23 · Waiting on Claude Code's full stdin left an `error` listener each time (`writeFrame`): "11 error listeners added to [Socket]" was half of brain.log. `drained` in our pi-claude-code patch takes both off.

2026-12-26 · The multiplayer tool stamps the chat, retaining the asking device’s rights even for a resumed run. A paired agent uses `multiplayer.agent`, not a window edit. `multiplayer.test.ts` exercises the registered tool locally and over loopback.
