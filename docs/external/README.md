# Let a local agent work with selected records

The agent speaks [MCP tools over stdio, revision 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools).
The existing brain owns the records and decisions. No running window, model account, pairing, invitation, or network listener is required.
A personal space opts in by publishing an external.json file, for example
`{"boats":"name","ports":"label"}` in spaces/harbor. Each entry maps an existing
array under that space to its one visible text field. Use unique string IDs and
a list that accepts a new record containing only an ID and that field. Use inert
text, not an automation queue. A declaration gives no permissions.

## Set up once

On macOS or Linux, install the [brain or combined role](../components.md) with Node 24, or use a source checkout with brain dependencies installed.
Use the same home for the adapter and the brain. Keep paths short enough for the OS socket limit. In the installation root:

```sh
export SPACES_HOME="$HOME/.spaces/brain"
# Only if no process is serving this home. Omit for a running desktop.
SPACES_HEADLESS=1 node brain/src/main.ts
```

In a second trusted shell, with the same SPACES_HOME, register one client. Use a fresh private path for each one:

```sh
mkdir -p -m 700 "$HOME/.spaces/keys"
node brain/bin/space-tools.ts "$HOME/.spaces/keys/planner" --register Planner
```

The launcher creates a mode-0600 random key file **before** registering its hash. It prints only the client ID.
If interrupted, check the owner list before retrying with a fresh file; revoke unused registrations. Do not copy the file
into a project, prompt or MCP arguments. In the external harness, use [this configuration](example.json), replacing
the three absolute paths with the installed script, key **path**, and home. No registration arguments at runtime.

**Trust boundary.** Only give an untrusted agent the stdio streams. The launcher, its environment and the operating
system account running it are trusted. A process with shell or filesystem access as the owner can already read
the home or open its management socket. This protocol does not sandbox such a process. For an untrusted harness,
run the launcher on the owner side and pass only its pipes across the isolation boundary. Do not forward the socket.
The client name in initialize is not an identity. A copied bearer confers the same rights until revoked.

## Select and decide

In Shared → Agent access, check the client ID, choose a list and field, select individual values
and optionally allow suggestions. Review the list and field names too: they are visible to the client.
Only select public-safe values. The filter for sensitive names and credential-like text is not exhaustive.
A read matches the exact list, field, row ID and text. New and renamed records stay private.

* `list_collections {}` returns only granted targets and operation flags.
* `read_records {"list":"harbor/boats:name"}` returns selected text, never row IDs or other fields.
* `propose_record {"list":"harbor/ports:label","operation":"port-1","text":"North"}` returns a pending receipt.
  The owner can decline or approve one append. Retry identical arguments to check its status.
  The operation ID is unique per client. Text must be trimmed, one line, up to 120 UTF-16 units.

Revoke disables the client and declines pending requests, not completed writes or past disclosures.
For different access use a fresh registration. Removing the declaration suspends access;
reinstating the exact declaration can reactivate it. Revoke for permanent removal.
Pre-release task grants are not converted. Review and reauthorize explicitly.

For a headless owner use `node brain/bin/call.ts external.manage '{"op":"inspect"}'` privately.
Grant with `{"op":"grant","client":"CLIENT_ID","list":"harbor/boats:name","records":["REF"],"propose":false}`.
Approve with `{"op":"approve","id":"REQUEST_ID"}`, decline with `{"op":"decline","id":"REQUEST_ID","client":"CLIENT_ID"}`,
or revoke with `{"op":"revoke","client":"CLIENT_ID"}`. Never pass inspection results to a client.

Run `node --test brain/test/external.test.ts` for two isolated homes, or
`python3 docs/external/client.py CONFIG harbor/ports:label port-1 North` with a trusted launcher configuration.
