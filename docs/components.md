# Installing Spaces by role

The desktop bundle is still the default. For a source installation on macOS or Linux with Node 24, Git and rsync, choose **one** command per destination. Run from the repository root. Build the kernel (`cargo build --release`) for client or both. Run `npm --prefix brain ci` before staging any role. The standalone client takes only the QuickJS WASM dependency.

```
scripts/components.sh client "$HOME/apps/spaces-client"
scripts/components.sh brain  "$HOME/apps/spaces-brain"
scripts/components.sh both   "$HOME/apps/spaces"
```

Create the parent folder first. Run `spaces` inside the chosen directory. Each installation is relocatable; each role defaults to a separate private home under `~/.spaces/`. Set `SPACES_HOME` to an absolute path for another instance. Never start two processes on the same home. To upgrade, build into a fresh directory, stop the old instance, and launch the new one against the same role's home. Keep a backup. This is not a self-updater or a signed download.

* **Client:** native window plus a Node transport, no workspace authority, local agent, model accounts or general-purpose brain. Join by invitation. Its private connections file contains membership keys, not a local copy of team records. The same content view runs in the full app. Connections are separate from the local list. [Native client](connections/direct.jpg).
* **Brain:** headless service and local management socket. No desktop binary. Use the private socket with `SPACES_HOME="$HOME/.spaces/brain" node "$HOME/apps/spaces-brain/brain/bin/call.ts" connections '{"op":"new","title":"Intake","name":"Host"}'`. See [hosting](connections.md). No incoming team connections until listening is enabled. Stop with SIGTERM. Personal app publishes that require native view checks need a matching `SPACES_HOST_EXE`; hosting team records does not.
* **Both:** the ordinary Spaces desktop with its own brain. It can host and join at the same time.

For a local smoke test build into `client`, `brain` and `both` under one private scratch directory. Launch each with `SPACES_HOME` set to the sibling `<role>-home`, `PI_CODING_AGENT_DIR` to an empty folder in that home, `SPACES_DEV_MODEL=1` and `SPACES_DEV_INPUT=1`. With all three running, `SPACES_DEV_INPUT=1 node scripts/components-check.mjs /absolute/scratch-directory` exercises them over loopback. Do not enable development input for normal use.

For a content-only client, stage from a disposable source copy without `seed/spaces/shared`. The window loads management pages only if present. Joining and placing a reference can be handled via the local socket or a different interface; an empty client without management pages has no built-in setup screen. To compare behavior, stage a second copy with the pages present. Use separate homes.

To test the bare platform, move `seed/spaces/shared/workflow.json` outside **each staged installation** before first launch, use fresh scratch homes, then pass `--bare` to `components-check.mjs`. It checks that no example is present, edits inventory across installations, checks a separate collection stays private and recovers only the common record. Add `--placements` to exercise local navigation with two origins publishing the same title.

### Moving an earlier source preview

Only the unreleased connection prototype used a different directory and token prefix. Stop both ends and back up the homes first. On the brain or combined installation, rename the old dedicated directory containing `record.sqlite` to `connections` inside the same home **before first launch**. Do not move `brain.sqlite`, merge two stores or overwrite a destination. The standalone client's `connections.json` is unchanged. For a private CLI connection file, replace only the prefix through the first colon with `spaces-invite:`; keep the encoded payload private and unchanged. Request fresh invitations for unused tokens. Use matching builds on both ends. Update custom integrations to the `connections` RPC and topic and `connected_space` agent tool. The token is not an OS deep link.
