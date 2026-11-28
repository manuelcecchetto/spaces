# Launch sweep: the "words" workstream

What a stranger reads when something fails, and the first-run findings. Each: what was wrong, what changed where, how
it was tried.

### words-no-model-pi
A run with no usable model ended on 'Log in to a provider with pi, or set "model" in config.json.'. `failed()` in
brain/src/chat.ts now writes pi-durable's detail ("Model x/y is not available.") then "Connect a model in Settings ›
Models, or pick another model in the message field." Test in brain/test/tool-output.test.ts.

### words-mcp-signin-silent
Sign in… on an MCP server swallowed `mcp.signIn`'s refusal. seed/settings/agent.js keeps the reason by server
(`signInFailed`) and the row's state line says "Sign-in did not start: <reason>" until the next press. Read and
check-views only (no OAuth server in a scratch home).

### words-update-raw-error / firstrun-update-raw-error
A failed update check put Node's text ("getaddrinfo ENOTFOUND…", "the download answered 404") on the version line.
`failing()` in brain/src/update.ts turns a network failure into "Could not reach usespaces.app. Check the connection;
Spaces tries again by itself every few hours." and anything else into "The new version could not be checked (…)".
Test in brain/test/update.test.ts.

### firstrun-update-ready-lost
A failed later check set "failed" while a version stayed staged, so Restart to update went away and `install` refused.
`failing()` keeps a staged version "ready"; a newer version found clears `staged` before its download (which empties
the stage). Same test.

### words-output-loading-forever
An opened step whose whole output could not be fetched said "Loading all N characters…" for ever. seed/chat.js marks
it "missing" and the footer says "The first N of M characters; the rest could not be loaded."; opening it again asks
again. check-views; `chat.output` for an unknown call answers null in a scratch window.

### words-toast-error-prefix
Toasts read "Answer not sent: Error: …". seed/lib/chat-actions.js `said()` drops the prefix and the words say what
happened: "The message was not sent; it is back in the field. …", "Could not stop the work. …", "The answer was not
sent. …". Tests in brain/test/chat-actions.test.ts.

### words-model-pick-silent
The pill went back without a word, and the brain did not even refuse: `chat.configure` kept an unusable model as the
pick and the chat quietly ran on another. brain/src/brain.ts now refuses it ("the model "x" cannot be used now"), and
seed/composer.js shows the reason as a toast, with "Connect it in Settings › Models, or pick another." for that case.
Scratch window: `chat.configure` with "nope/gone" is refused, a real model still accepted.

### words-raw-load-failure
A space, page or space's settings section that throws on load showed "Error: …" and no way on. seed/main.js
`level()` and seed/settings.js now print the reason without the prefix and offer "Ask to fix", which starts a
conversation naming the file and its error (as Settings › Agent does for additions). Scratch window: a space throwing at
the top showed it, and the button opened a conversation "spaces/broken/main.js could not be opened: …".

### firstrun-claude-path-stale
After installing Claude Code, Sign in kept saying it was not installed until a restart: the login shell's PATH is read
once. `reloadLoginEnv()` in brain/src/shell.ts reads it again; brain/src/providers.ts calls it when `claude` is not
found at sign-in (then tries once more) and in `providers.check` for Claude Code. Test brain/test/login-env.test.ts (a
fake shell whose profile changes). Decided: no hard-coded `~/.local/bin` fallback; the shell's profile is the truth.

### firstrun-home-before-settings
Until `settings` arrived, home drew its field and Build pills. seed/home.js draws the app's ring while the model is
still unknown, then the welcome or the home. check-views; seen in a scratch window after the change.

### firstrun-api-key-unchecked
Any pasted key showed Connected. `tryKey()` in brain/src/providers.ts asks the provider's cheapest model for one
short answer after a key is added; only a refusal of the key (401/403, "invalid api key", …) signs it out again, with
"The key was refused (…). Copy it again from the provider's site, whole, and add it again." Offline or another failure
keeps the key as before. Test brain/test/try-key.test.ts; not tried with a real provider.

### firstrun-intro-no-skip
Quitting during the introduction meant every scene again. seed/onboarding.js: Esc on the splash or the scenes goes to
connecting a model, and once a model can be used `onboarded` is written, so a quit after connecting does not bring the
introduction back. Scratch window: Esc from the splash showed "Connect a model".
