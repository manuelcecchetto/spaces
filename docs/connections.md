# Connecting independent Spaces homes

An origin is not a navigation destination. The combined app publishes a normal, editable local view referencing a connection anchor and a source ID. The client stores references, names and order locally. A local alias is chosen by the reader, never taken from remote text. A new membership gets a new random anchor. Reusing an old room ID cannot revive old references. No new sidebar, required parent or replacement home. Compare [the combined home](connections/dispatch.jpg) and [the client](connections/direct.jpg), showing the same data with different local names.

See [composing access across homes](relationships.md) for scoped membership without shared history, dependent grants, exact forwarding and a six-home reproduction. Each home keeps its own agents, sessions and navigation.

## An original, a whole brain or a publication

In **Connections**, the person sharing chooses one live original or the whole brain. A one-use invitation
expires after ten minutes. Send it privately: the first holder can accept. After acceptance the original
can withdraw access. There is no implied relationship, membership or reciprocal grant. A recipient can
open a connection without placing it, name it locally, put it under a space in the sidebar, or show it
inside an existing space. Removing the pin leaves access intact. For a shared publication use its own
connection and rules; no additional grant to a personal brain is needed.

| What was offered | What ordinary reads can reach |
| --- | --- |
| One original | Its current data and notes. No sibling spaces or conversations. |
| Whole brain | Current and future original spaces, visible conversations and completed agent answers. Not other connections, raw tool logs, hidden reasoning, account storage or arbitrary files. |
| Shared material | Published common document sections. Private collections and drafts are not searched. Existing shared tools still govern proposals and publication. |

Both ends must opt in before a direct connection can feed New Chat. A human reader can still see private
information. Text filters catch some credentials, not every sensitive passage. Only offer the whole brain
to someone trusted with that history. Model disclosure does not grant writes. Querying the originals can
send recall terms to each opted-in brain; keep sensitive searches local. Missing access, truncated results
and outages must not be reported as absence. No disconnected replica is used.

The original sets **Deny** (initial), **Review each** or **Allow** separately for record changes, declared
commands and updaters, and conversation messages. The recipient can also review outgoing agent requests
(default) or allow direct submission. A manual edit still asks before sending. Updating a rule retires its
pending approvals. Only existing keys can be changed. Commands run under the original computer’s permissions
and may have side effects. An eligible conversation continues in place on its existing model without general
agent tools; prior context can affect the answer and the original account may be charged. Conversation access
requires a whole-brain grant with model use. No scope grants a general shell or arbitrary RPC.

**Review** is local and unsent. **Pending** awaits an original-side decision. **Submitted** confirms dispatch,
not the final outcome. Check the original or the same receipt on uncertainty. Receipts expire after 30 minutes;
never replay an uncertain effect. Revocation does not recall earlier disclosures or undo dispatched work.
Direct invitations are unavailable on hosts requiring the membership verifier or admission adapter below.

## Network and identity

Direct LAN, private tunnel and a forwarded endpoint use the same authenticated protocol. LAN presence is not a grant. No sign-in service is required. To require an additional sign-in check, set `SPACES_ADMISSION_SOCKET` to an absolute Unix socket path **before starting the hosting brain**. Keep the socket in a directory controlled by the operator. First listener setup pins this path in the authority database. Missing or changed configuration prevents the listener restarting; do not enable on an existing installation without a backup and a stable socket path.

After mutual authentication, the host checks admission for each request and repeats the check after asynchronous verification and at protected handoffs. Each check opens a new local connection. The adapter receives one JSON line `{version:1, room, id, kind}` where kind is `invitation`, `member` or `feed`. Match the opaque handle in that room to an independently verified external session, never a display name. Unknown bindings should be denied. Reply with exactly `allow\n` and close within 1.5 seconds. Any other reply, timeout or outage denies admission. Grant checks still run. The adapter receives neither keys nor payloads. This is an extra admission check, not an OIDC client, session provisioning or replacement for membership. It does not cancel in-flight calls, control local host operations or recall previous disclosures. Tested with a synthetic Unix socket service over loopback, not a production directory.

## Record ownership

A workspace has one authority for its common record, individually addressed entries and private collections. It belongs to the home that created it until a [planned succession](succession.md). This is a per-workspace authority, not a central service. Two people can host different workspaces for each other. Losing the host makes that record unavailable; a different member can take over a task, not the database.

## What travels

| Object | Authority | What the other home receives |
| --- | --- | --- |
| Shared dashboard | Workspace | Versioned sections, their order, a default layout and the common data |
| Theme, local layout, chat and drafts not submitted | Personal home | Nothing |
| Work item | Workspace | Claim, entries, requests and result |
| Collection | Workspace | Only its readers can fetch its versioned records |
| Model account | Provider's home | Bounded text answer; no provider credentials |
| Comparison or TAP report (optional starter) | Executing home | Counts and optionally a row number |
| Numeric source | Workspace | A raw event or the output of a separately approved local rule |

See the [native walkthrough](../seed/guide/connections.md). Access and editing controls live in connection management. The owner's grant is specific to the member, dashboard, action, lifetime and remaining uses. Even the owner has no initial edit grant. A proposed version is immutable. Publishing requires a current grant and an exact version match. The host checks both inside the same transaction. The old document goes into history (last 12). Restoring proposes a new version, not a rollback of the data. A local layout is saved separately and never suppresses newly published sections.

To propose a selection use `connections` with `op: "recompose"`, the current `room`, `anchor`, `space`, `base`, source `draft`, complete selected `document` and boolean `takeProgram`. The host selects the entire source program when true or keeps the published one when false. It never accepts replacement modules here. A selection spends one proposal credit. The document is the reviewer’s own proposal, not a certified subset: inspect the whole result. The returned `proposed` ID names a new immutable draft with `derivedFrom`. Only a new publishDraft approval for this ID permits publication, even with blanket permission. The original remains independently reviewable. Older hosts need an update, not a retry as an ordinary proposal.

Example: two agents propose against v0. One publishes v1 with naming rules. Publishing the other draft fails. Its author reads v1, moves failed uploads to the top and adds completion rates without deleting the rules. Both see v2. The reader who chose Compact still sees all three sections. Dashboard sections and layouts use inert identifiers. The editable renderer decides which have a live data source. Unknown section types retain their text. Portable programs are a separate, isolated execution path.

## Asking for a missing edit right

Use the local **Request access** control on a connected space. A placement is optional. The
request goes only to that source, not to the common record or an agent. The host can inspect
requests under the same space. The requester can refresh to recover the decision. Compare
[reader](connections/edit-reader.jpg), [owner review](connections/edit-owner.jpg),
[accepted edit](connections/edit-active.jpg) and [after expiry](connections/edit-ended.jpg).

All four actions use `connections` with `op: "editRequest"`, the exact `room`, **local**
`anchor` and source `space`. Neither peer takes a member name as authority.

* **ask** (member): current document version `base`, `right` (`write` for all selected records
  of a portable space or `propose` for drafts), one-line `reason` (1–240 characters), integer
  `minutes` (1–60). Supply a stable `operation` to retry exactly; otherwise the local session
  generates one. There is one current request per member per space, reviewable for 24 hours.
  No blanket or exact publication, private collection or discovery grant can be requested here.
* **list**: latest request per member for the owner; only your own otherwise. Includes request
  `id`, source `revision` at review and whether a pending request is stale. After a lost reply,
  list before acting again. Ordinary `receipt` with the original operation returns `pending`,
  `approved` or `cancelled` (declined). Approval is a historical decision, not a live permission.
* **approve** (local owner): reviewed `id`, `revision` and integer `minutes` no greater than
  requested. The source checks membership, document version and missing right again. It issues
  an ordinary space grant for up to ten uses from approval, capped at membership expiry. The
  decision, audit entry and grant commit together. **decline** takes the same id and revision,
  without minutes, and changes no grant.

The source retains reasons with local receipts. They do not travel with common-record backups
or succession. Normal grants, including the member and right, remain visible to common readers.
Scoped memberships have no common space discovery. Home placement and names are not permissions.

Run `node --test brain/test/edit-requests.test.ts` with Node 24. The test reopens two independent
homes on loopback, advances the source clock to 599,999 and 600,000 ms and uses a real bound
press. It also checks private collections, restricted memberships, decline, request replay and
a forced receipt write failure. The native screenshots use synthetic homes and wall time.
In the local trial the reader asked for 60 minutes and the owner selected 10. A click changed
3 to 4, leaving nine uses. Both homes restarted. After the ten minutes the old action returned
“No write permission for this window”; a new tap left both at revision 1, count 4. In a separate
[narrow document review](connections/edit-document.jpg) the owner declined a 30-minute request.

## Narrowing a grant

These are local owner commands on `connections`. The listener cannot act as the owner. The host checks the same rules without the optional editor. Approval means an authenticated action by the authority, not proof of a human gesture, a second reviewer or a particular organization.

* **One draft.** Set `publicationRule` with `room`, `space`, `exact: true` to withdraw and disallow blanket publication on this space. Setting it to false does not restore withdrawn permissions. Either way, `spaceGrant` with `right: "publishDraft"`, `room`, `space`, `member`, `draft`, `base`, `days` and `credits: 1` replaces that member’s publication grant with permission for only this immutable draft. `publish` still checks the current revision, author, publisher and grant expiry. Withdraw with zero credits. Renewing proposal rights cannot extend an existing draft. Drafts created before the host recorded the original deadline remain readable but must be proposed again. Inspect portable modules before authorizing them. This grant does not govern data mutations.
* **One input, distinct from call credits.** For a claimed task, `contextInput` with `room` and `task` returns the exact input and workspace revision. Review the title and selected entries before setting `contextGrant` with `room`, `task`, `version` (claim generation), `member` (holder), `model`, `revision` and `allow: true`. A new input, model, changed input limit, expiry, loss of the claim, or `allow: false` ends permission. Renewal cannot prolong it. A delegate cannot mark a reply for input. This authorization covers repeated uses of exactly that input under the separate call limit, not a private collection, a personal model or a general agent. It does not prevent someone copying text they can already read.

Updated clients send `reviewInput` with the disclosure ID; old hosts cannot execute that request. A current host enforces authorization even on older `infer` and `hostReview` requests. Do not rely on new restrictions at a previous host. The trusted model adapter checks authorization after selection and again when the provider supports the outgoing payload hook. SDK retries are disabled where supported. The boundary is handoff to that trusted adapter, not individual network packets. A withdrawal cannot recall input already dispatched. Late results must still pass authorization inside the completion transaction.

## Scoped actions and individual records

For one request, choose one connection. `connections` accepts `room`, `anchor` (the local reference in this home's `connections` topic), `op` and `action`. A matching name is insufficient. Neither the anchor nor local settings travel to the other home. There is no discovery, automatic provider selection, remote shell or generic agent RPC. These operations do not require a published space or a workflow. A raw wire client binds its request to the chosen membership instead of sending a local anchor.

### Private entries

`op: "record"` works within a room, independently of any tool. The authority always has access. Everyone else needs an active membership and must be named on that specific record. A private entry, its readership and its existence do not enter the common snapshot, audit, revision, recovery copy or model input. The original shared tasks and drafts remain common. This does not recall previously delivered content or hide network timing.

* `create` (owner): `text` (up to 8,000 characters) and `readers` (up to 32 member IDs). For selected progress from another home, also supply one `writer` among those readers, `until` (absolute Unix milliseconds on the source clock), and `credits` (1–16). The writer is authorized for this record only.
* `report` (writer): `record` ID, `sequence` starting at 1 and exact `text` (1–400 printable characters without outer whitespace). Duplicate acknowledgements survive restart. A changed or skipped sequence fails. An entry is an assertion, not an execution receipt. Only submit material approved for this audience. No automatic scraping of another agent's context.
* `read` takes `record`; `list` returns up to 20 visible rows in creation order, with optional `after` set to the last visible ID. Read again for changes to older entries. Serialize reads: a newer private record request can supersede an outstanding read. `restrict` (owner) takes `record` and a subset of its current `readers`. Removal also stops a writer. Adding a reader requires a new record. An expired membership is not renewed by joining again.

### Delegation and approval

`op: "capability"` is for an operator-provisioned tool. A provider and a room are separate trust decisions. Use a stable operation ID (1–80 letters, digits, `_` or `-`) per member and room across tool and model calls. Grants and request IDs identify decisions; possessing an ID does not authorize anything.

1. `issue` (local owner) fixes `member`, `tool`, `resource`, `verbs`, `delegates` (eligible member IDs), `depth` (0–8), `until` (source clock, at most a year), `credits` (1–100 calls) and optionally `slots` (1–128 lifetime storage units, default 128). Use explicit empty arrays for no delegates. Tool, resource, verbs and revision are opaque identifiers starting with a letter. The adapter resolves them, not the client. A call allowance is not a monetary limit.
2. `delegate` (holder): same fields except `tool` and `resource` are inherited, `parent` is required and `slots` is explicit. Choose a permitted recipient, a subset of verbs and future delegates, less depth and no longer lifetime. The parent assigns slots once: one for a child plus its allocation; one per new proposal. No refunds. Siblings cannot spend each other's reserved slots. Executions debit every ancestor, so one remaining use can fund only one child. `grant` reads a `grant` ID. `withdraw` permanently ends it and its descendants. Reissuing creates a different ID. This is authority over this channel, not a way to constrain unrelated software on a member's machine.
3. `propose` (holder) fixes `grant`, `operation`, `verb`, `revision`, `input` (an exact, untrimmed string up to 8,000 characters) and `readers` of **status only**. This discloses the proposal to the host. A different source requires a different grant. The authority stores the exact proposal, including input, but not tool output. Protect the host and backups. Records are not compacted automatically.
4. `inspect` with `operation` (owner adds `member`). Check the full proposal and resolve its immutable grant lineage. `approve` (local owner) takes `member`, `operation` and the inspected `digest`. This authorizes one particular action until its original deadline. Even another verb on the same target needs its own approval. This is not proof of human presence. A requester or owner can `cancel` using the same references. Before reservation this blocks execution; afterward it withholds delivery but cannot undo the effect.
5. `execute` (requester) takes only `operation` and `digest` besides the routing fields. An independent provider can refuse even an approved action. Once reserved there is no second dispatch. The host writes status transitions in the same transactions as approval, cancellation, reservation and confirmation. Readers pull the returned `record` through `op: "record"`; it contains timestamps and phases only. Removal persists across future transitions. The requester can separately check their own `op: "receipt"` with `room`, `anchor` and `operation`. Responses include `absent`, `pending`, `approved`, `cancelled`, `unconfirmed` and `complete`. A recorded approval is not proof of current permission. Only a matching provider confirmation means complete. Invalid output or disconnection can prevent delivery even after confirmation. Never repeat an uncertain effect with a new ID.

A root can require an [independent key](endorsement.md) or an [upstream condition](relationships.md#one-authority-depending-on-another). See [effect reconciliation](reconcile.md) for the optional `effectNamespace` (one reservation per immutable resource in this authority store) and authenticated confirmation without a second execution.

### Provider contract (Unix trial)

Configure the host before startup with `SPACES_TOOL_CONFIG` pointing to an absolute, owner-only regular JSON file in a protected directory: `path` is an absolute private Unix socket path and `key` is a fresh random 32-byte PSK in lowercase hex. Use a different key per host and provider, never the invitation or membership key. No credentials in agent prompts, environment values or RPC. The adapter fingerprint binds the socket and key to each grant; changing either requires new grants. No provider is configured by default. Local operation and configuration are trusted.

Use the workspace TLS cipher with PSK identity `spaces-tool-v1`. One exchange per connection, ten seconds total for exchange, JSON lines, replies bounded to 32,000 characters. `authorize` sends `{version:1,phase,digest,route}` without the input. The exact ordered route is `{version,room,actor,operation,lineage,adapter,until,tool,resource,verb,revision,inputHash,audienceHash}`; lineage is leaf first. Hashes are lowercase SHA-256 over UTF-8 `JSON.stringify` of the value. The input hash covers the exact string; audience hash covers `[record,sortedReaders]`; digest covers the route. No credentials or reader list go to the provider. Hashes are not encryption. A provider must authenticate the host, validate its own authorization for this room, actor, resource and operation and reply `{version:1,digest,status:"ready"}` without acting. Never use a client-supplied path, shell or method name.

Only after rechecking authorization and committing the reservation may the host send `execute` on that connection with the same fields plus `input`. The provider must verify the digest and input, enforce current permission, expiry, input semantics, resource preconditions and durable deduplication at the actual effect. Return `{version:1,digest,status:"complete",output}` for a confirmed effect only; output must be a string up to 8,000 characters. Otherwise close without confirmation. A mismatch or loss leaves the host uncertain. The host records confirmation independently of whether it is still authorized to deliver output. No automatic downstream reconciliation or promise of exactly-once behavior from arbitrary providers.

Run `node --test brain/test/scoped.test.ts` and `node scripts/connections-acceptance.mjs --actions`. The latter runs four headless homes and two synthetic counter services. It stops one authority between the independent write and its reply. No real accounts, postings or deployments are involved.

## Borrowing a model for a personal agent

The requester runs the agent. The other brain answers individual model requests. Neither the conversation nor the computer changes hands. For example, the model can request `measure`. Only the requester knows that this means pressing a particular button in a particular window. The requester can return the number, withhold it or stop. A paired phone is not a computer-use runner.

### Authorize inference

1. The source owner sets the room’s `model` to an available `provider/model` without a coding harness and assigns `budget` in calls to a current `member`. This alone does **not** permit arbitrary prompts.
2. On the source, call `connections({op:"borrow", action:"allow", room, anchor, member, model, until})`. Use the source’s local anchor. `until` is source time in milliseconds, at most 30 days and within membership. Give the requester the returned `grant` ID and model name, never a provider credential.
3. The requester chooses its **own** `anchor` for that room. Its route is `{room, anchor, grant, model}`. `connections({op:"borrow", action:"check", ...route})` checks access without inference or charge. `action:"turn"` adds `operation, input, choices:[{name, description}]`. It gives `{text}` or `{choice}` and cannot execute anything. A verifier may require a repeat of an identical pending check. A lost or charged turn is not a pending check.
4. On the source, `connections({op:"borrow", action:"withdraw", room, anchor, member, grant})` ends the grant. Resetting that member’s budget or the room model, losing membership or reaching the deadline also ends access. Revocation cannot recall earlier input or undo an action already handed off.

Optional [fixed-price limits](meter.md) attach at `allow` using `meter`. They apply in addition to call credits, not instead of them. `check` with `spend:true` is a preflight, not a reservation.

### Use the local agent

Use the host-only `agent.borrow` RPC, or `agent.borrow(request)` in the local app. These are decisions by trusted local software, not proof of a human click. Do not expose them as tools to the model. The personal home needs no provider credential of its own.

```js
// The caller chooses the exact action and public description before asking the model.
const first = await agent.borrow({ ...route, action: "start", operation: firstID,
  input: "Measure the current value.", bindings: [{ name: "measure",
    description: "Read the current value from the test window",
    tool: "mcp__computer__run_steps", args: localSteps }] });
// A trusted local caller inspects first.output and chooses a new prompt, or stops.
if (first.status === "observation" && approvedText) {
  const next = await agent.borrow({ ...route, action: "continue", operation: nextID,
    chat: first.chat, token: first.token, input: approvedText, offer: [] });
}
```

`start` creates a private execution session, optionally in a local `space`. The local caller authorizes at most eight one-use bindings. The provider receives only a fixed system instruction, the explicit input (up to 8,000 characters) and public, zero-argument choices. It may return text or one matching native tool call with `{}`. Unknown choices, extra arguments, malformed or mixed calls fail. The personal harness supplies the actual arguments and applies local tool filters and hooks. Concrete MCP bindings pin the server and raw tool name; dynamic resource and loader tools are excluded. Computer use requires an enabled, authorized local driver.

`observation` returns `chat, stopId, token, tool, output` to the local caller. Output is bounded text, not an automatic model message. On `continue`, give a fresh operation ID and an explicit new input, including any question or evidence the model needs. `offer` names a subset of unused bindings, or `[]` for text only. Each turn starts without the personal transcript, tool schemas, screenshots, local notes or hidden context. `done` gives `chat, text`. Treat responses as untrusted. The local transcript and raw tool results can remain in the personal home. The source and its chosen provider must be trusted with all submitted text and descriptions.

Use `agent.stop(observation.stopId)` while paused. Private runs are not in `runs`. To record a completed question and answer in a personal chat use [chat.borrow](borrow-chat.md), exposed as `chats.borrow`. Ordinary history is never the model input. The model route expires after five minutes. A restart does not reconstruct the binding or retry an uncertain effect. A pending verification can end the run. Use `receipt` with the original operation, room and requester anchor to check the source turn, and inspect local activity separately. A completed inference receipt does not prove a click. A turn is reserved before dispatch and spends one shared credit on first authorized handoff; later failure may still cost a call. The local usage meter does not include remote cost. No failover to a personal provider.

**Boundary.** The host socket, local code, tools and hooks are trusted. A binding grants the behavior of that whole local tool with the chosen arguments. It is not a sandbox for arbitrary commands, nested tools, local extensions, provider implementations or changing screen contents. Do not bind a general dispatcher to model-controlled input. The source cannot open a tool channel back into the personal home.

`node scripts/connections-acceptance.mjs --borrow` runs two bare, headless homes. `--borrow-mac` additionally opens a disposable AppKit window and requires Cua Driver already authorized. Only a press generates a fresh number; the fixture compares it with the local observation, discloses just the number in a new prompt and requires the next remote answer to increment it. These are synthetic model turns over loopback, not a production account or a hosted agent.

## Using an author’s setup

The loop decides when to run, which children to start, which evidence they see and what to do with their answers. A model call does none of that. The requester can keep their personal agent and ask another home to do one job with **its own** setup. That home need not be the workspace authority. Combining them in the trial is a deployment choice.

### A bounded text setup at its source

A member can run an author’s decision loop without adopting it. The source in this version is both the authority and the executor. The requester can shut down after starting a run. Their personal agent, computer-use tools, files and sessions are not part of the execution. A paired screen is not a runner. Borrowing a model for a local agent, or asking that agent to perform a separate local action, is a different contract.

Use the existing host-only `connections` method, with `{op:"setup", room, anchor, action, ...}`. Each end uses **its own** anchor. No agent tool, default editor, public catalog or background automation is required. For positive turn limits the source owner first selects a text model with `model` and sets the member’s `budget` in calls. For deterministic execution use `model:"", turns:0`; no model is required. Nothing here proves a human was present for an owner command.

| Who | Action and additional fields | Effect |
|---|---|---|
| Owner | `offer`: `member, name, source, knowledge, model, turns, children, depth, slots, until` | One private grant for that name and member. `until` is source time in milliseconds, at most 30 days and within membership. Store the returned grant ID. |
| Member | `describe`: `name` | Returns the grant, revision, model, limits and expiry, not the source. No network discovery. |
| Member | `request`: `name, grant, revision, model, operation, input` | Sends the exact selected text to the source. Repeating the same request recovers its digest. Changed input or an operation already used for another purpose is refused. |
| Owner | `inspect`: `member, operation` | Read the exact input, authored source, knowledge and limits before approving. Text is untrusted. |
| Owner | `approve`: `member, name, grant, operation, digest, model` | Authorize **derived prompts** to this one model under that program and budget. This is not advance inspection of every future prompt. |
| Member | `start`, `status`, `cancel`: `name, grant, operation, digest` | One durable start. Poll for state and cumulative child and turn counts. Either party can cancel before completion (owner adds `member`). |
| Owner | `inspect`, then `release` with `member, name, grant, operation, digest, outputHash` | Review the actual final text and allow only this answer back to the original requester. Completion alone never grants delivery. |
| Member | `result`: `name, grant, operation, digest` | Fresh authorized read after release. No raw child transcripts or intermediate prompts in progress. |
| Owner | `withdraw`: `member, name, grant` | Ends use and retrieval, including previously released answers. To publish a changed setup withdraw and offer again. Changing the room model or resetting this member’s budget also invalidates old grants. |

Use the same operation ID rules as for tools. The ordinary `receipt` command cannot read setup progress. Observe `pending → approved → running → complete` with `status`. `failed`, `cancelled` and `interrupted` are terminal. An interrupted or unconfirmed model call may have cost money. Never repeat a start to discover the outcome. A source restart marks an unfinished execution interrupted on access; it does not resume it. A stopped requester is different from a stopped source.

**Authoring.** Supply a self-contained synchronous function expression as `source` (up to 16,000 characters) and selected `knowledge` (up to 8,000 characters, or the empty string). This is executable policy for the run, not installed code. Each decision uses a fresh QuickJS/WASM guest with no host tool channel. Its input is `{id,role,text,knowledge,depth,remaining,history}`. The root is `0`, role `root`. History contains only this frame’s completed `{kind,role,text,answer}` steps. Return one instruction:

```js
({role, text, history, knowledge}) => {
  if (role === "root" && !history.length)
    return {kind:"child", role:"check", text, turns:1};
  if (!history.length) return {kind:"ask", text:knowledge + "\n" + text};
  return {kind:"finish", text:history[0].answer === "yes" ? "yes" : "uncertain"};
}
```

Each `ask` is a fresh text request, not a persistent model session. The function can veto a call or transform an answer before the parent sees it. A child starts with only the assigned text, the same knowledge and program, and a fresh history. Children run sequentially. Across the tree: at most 16 calls, eight children, depth four, 90 seconds, and 8,000 characters per text. Each child’s turn ceiling also covers its descendants. Up to four runs are active per authority. Grant slots (1–100) are spent on distinct requests; shared model credits are debited before handing a turn to the adapter, even if it fails. These are not cash or provider-side spending guarantees. Cancellation signals the provider and fences later work; it cannot recall data already sent.

The revision pins the dialect, function, knowledge, model identifier and tree limits, **not** model weights or the operator’s provider implementation. The grant binds the member and expiry. Treat the author and provider as trusted for what you send: code can deliberately include its own source or knowledge in a prompt or answer. Do not embed secrets. The authority retains private inputs, final text and receipts in its local store outside shared snapshots and recovery. No automatic erasure or recall of an earlier disclosure is promised.

`node --test brain/test/hosted.test.ts` exercises the boundaries. `node scripts/connections-acceptance.mjs --hosted` runs two different programs in three bare headless homes on loopback. A synthetic model request for computer use failed and no personal runs were created. This is not verification on a desktop or against a production provider.

### Earlier stock experiment, not a remote agent API

Run `node scripts/connections-acceptance.mjs --setup` from the repository root with Node 24 on a Mac. Three disposable headless homes use loopback and a synthetic model. None has the starter editor or default additions. Only the source gets a trusted test addition. The real scheduler here is a process-local interval; the inventory counts are synthetic.

| What changed | What the run checked |
|---|---|
| Same model and prompt, no setup | The requester reported that the stock tool was unavailable. It started no child. |
| Requester submitted a fixed two-count request and shut down | The source operator separately admitted the queued ticket. After a source restart, two timer ticks ran a parent and a child each. The child’s hook compared 9, then 3, with the local reorder threshold of 5. The parent saw “enough”, then “reorder”. |
| Requester returned | It read one fixed restock message. The other member’s list, direct read, common snapshot and recovery copy revealed no report. No agent session or setup was installed on the requester. |
| Source changed the threshold from 5 to 2 after admission | The old ticket started no run. A newly authorized request with the same input produced “enough” twice. The caller got a different recommendation with no local update. |
| Authority ended | Cancellation before handoff prevented enqueue. Withdrawal prevented pickup. Revoking membership between ticks prevented a second count and a report. A new membership did not inherit the previous reports. |

`complete` on the scoped tool means **enqueued**, not “the agent finished”. The fixture separately checks the stored digest, membership, grant, operator allowlist and installed revision (hash of this single module plus its rule). The fixture author chooses constant prompts and restricts parent and child tools separately. Only two predefined answers may leave the setup. The hook changes behavior; it is not a permission check. The addition itself has ordinary trusted local privileges. The test does not provide hard containment, atomic cancellation of a running agent, reliable scheduling or an attestation of remote behavior. Interruption after consuming a ticket can strand work. No real provider or untrusted code is involved.

### Adoption and triggers

[Local adoption](adoption.md) requires a separate disclosure grant. The chosen revision is inert until local activation. [Local triggers](trigger.md) can then bind an event or interval to that activation ID. Neither operation copies the author’s credentials, native integrations, hooks, scheduled jobs or active conversations.

### Wider setups not covered by the text loop

* **Use at source.** Identify an offered operation and immutable behavior revision on an authenticated connection. The requester authorizes only the selected inputs and result audience. The executing home independently binds resources, grants and cost limits. A queue receipt, run outcome and permission to deliver are separate. Check descendants against the remaining authority of their whole chain. Do not expose a personal `agent.run` endpoint.
* **Trigger at source.** Bind the event origin, operation, revision and expiry. Record an identity per occurrence, who can stop future work and what happens to missed or interrupted work. A timer or a hook can implement a choice of workflow; neither can issue itself permission.
* **Adopt locally, only by choice.** Inspect an explicitly offered revision, including behavior, dependencies and requested capabilities, before any code runs. Select what to enable, bind new local privileges, and allow disable or rollback. Nothing in an invitation installs hooks, transfers private memory or grants access to the author’s accounts. A new version needs a new decision.

## Execution and failure

* Only the workspace protocol is exposed. Device pairing, personal data RPC, general agent execution, file access and shell tools are not network capabilities. The software on the personal home and its OS account are trusted. This is not a sandbox for malicious code already installed on that home.
* The direct link uses TLS 1.2 with a DHE-PSK cipher and random 256-bit secrets. The host has no network owner credential. Exchange invitations privately: possession allows joining once for ten minutes. The random membership key replaces the invitation. Revocation removes the key. Local keys are in a SQLite file under a private directory, not a separate hardware vault. Keep that home and its backups private.
* The common record has one audience, including shared drafts and the common audit log. Use individual entries, private collections or separate workspaces for independent audiences. Revocation cannot recall copies or undo an already dispatched provider request. The audit log is not tamper-proof against the host. There is no public relay, quorum, offline write queue or automatic failover.
* The host uses its own clock for membership, grants and configurable task claims (two minutes initially). Every write checks the current holder and generation. Handoff starts from the common record only. Closing the personal client does not cancel a host review. An expired claim fences even late model results. Re-read state after a dropped response; do not blindly retry a paid action.
* Work inference receives the title and only entries marked as input. The limit starts at zero and the host can choose 0–32. Collection inference receives exactly one separately authorized record. No personal session or tool definitions. A call allowance is reserved before dispatch, not a dollar cap. Changing the allowance or model invalidates outstanding results. A delegate receives one request; they can decline or post a result, not use the request to finish the task or delegate again. A personal model may still send that limited context to its configured provider.
* Polling is every 2.5 seconds, not a push stream. The common record is a single SQLite JSON document with an ordinary write limit of 1.8 MB and up to 256 members. Recovery actions such as revocation have headroom. There is no compactor or migration to distributed storage. Use a private test network, not an Internet-facing listener. There are no provider-specific service connectors or unattended shell jobs.

## Running separately

Use Node 24 and a fresh home. Never point a second process at a running home. With `SPACES_HOME`, `PI_CODING_AGENT_DIR` and `SPACES_HEADLESS=1` set, run `node brain/src/main.ts`. Stop with SIGTERM. The local private socket accepts `node brain/bin/call.ts connections '{"op":"new","title":"Intake","name":"Studio"}'`. Use the returned room id for `listen` (host `127.0.0.1` for the same machine), then `invite` (role `reader` or `worker`). Keep invitations out of command history. A headless source home needs `SPACES_HOST_EXE` pointing at a matching executable to check changes to its seed on update.

A client without a personal brain can pipe an invitation into `node brain/bin/connections.ts <new-private-file> join Reader` and use `node brain/bin/connections.ts <private-file> read`. For `command`, pipe a JSON operation on stdin. The [standalone native client](components.md) uses the same workspace controls as the combined installation. The CLI is an alternative. The regular paired phone is not a new team identity.

## Repeat the checks

From the repository root with brain dependencies installed:

```
node --test brain/test/{connections,connections-live,portable}.test.ts
node scripts/connections-acceptance.mjs --dashboard
node scripts/connections-acceptance.mjs
```

The last run starts three isolated brains on loopback. It uses synthetic providers, two agent sessions, one real lease expiry and fresh processes after shutdown. It checks the dashboard conflict above, budgeted inference, automatic reporting, refusal of early takeover, the late writer, convergence on one completion and loss of access. The shorter run covers restart of a personal layout. No production service or provider account is needed. Native acceptance additionally used two scratch windows and a third headless brain, plus an independent thin reader. No cross-network, iPhone, Windows or live provider claim is made by these checks.

Native captures from the same version on separate scratch homes: [team default](connections/shared.jpg) and [personal Compact layout](connections/compact.jpg). Both show identical sections and live results. The example uses invented data.

## Portable views

In a hosted workspace, open Spaces → Copy an existing space. Select the published modules and individual data keys to disclose. Check the source for secrets first: every member can read the entire copy. It is not a two-way subscription. Future edits and clicks change only the team record. Headless owners can use `catalog` and `importSpace` with `room`, `title`, `owner`, `modules` and `keys`.

Each render runs in a disposable QuickJS WASM worker against the shipped view library, without Node imports or personal APIs. The native window reconstructs a restricted tree of text, boxes and clicks. This supports simple data-driven GPUI views, not arbitrary Spaces: no updaters, web pages, file access, subviews, native inputs or persistent view state. Unsupported layout calls can be omitted. A press reproduces its original draw. Keep the module deterministic and return the promise from an asynchronous handler. [Native client after a write](connections/portable.jpg).

Manage → Change records grants **write access to every selected key**. A click is a client interaction, not proof of intent at the authority: a custom client with that permission can replace those values directly. Every accepted change consumes a grant and checks both data and program revisions. Proposal and publication are separately granted. Program changes and restores cannot replace the data or expand its scope. The native draft preview shows output, not proof of what handlers will do; review the source before publishing.

### Publish one design for different windows

The author supplies ordinary GPUI boxes, text and optional click handlers. The personal brain evaluates a restricted copy of the modules. Each window lays out the result at its own width. An authored row can wrap into columns on a narrow phone without the guest learning the device size. The window owns contrast correction, hit areas, pressed feedback, local layout preferences and the surrounding navigation. See the [authoring guide](../seed/guide/connections.md#portable-layout). A shared program cannot register a native widget or ask for credential input. Its text is still untrusted. Keep sign-in and consent out of authored content.

`connections.view` takes exactly `{room, anchor, space, base, revision, dark}`. A draw returns `{tree, writable}`. For one authorized click include `action` from that node’s `layout.action` with the original fields. A confirmed press returns null. A lost response can mean a committed change: read back, do not automatically repeat. On the host, `connections` with `op:"render"` returns the tree; `op:"press"` takes its **string** `click` at the same anchor and revisions. Numeric indices are retired. Drafts are read-only. Screen actions, command actions and inspection selections are not interchangeable.

A paired device acts as another window of its personal home, not a separate member. It cannot call the administrative dispatcher. The narrow route requires the exact published local reference. A paired window cannot spend owner grants, including a self-grant on a locally hosted space. A remote membership can spend the same explicit write allowance as on the member's desktop. Pair only devices trusted with that home; this does not add a restricted-device role or filter the existing common snapshot.

The personal session checks two fresh reads around evaluation. An opaque action binds the current audience, connection, member generation, program, document, records, grant, appearance, draw and handler. The guest replays the original clock and identifiers. The source checks the last room revision, program and data revisions and write permission in the write transaction. An intervening change can require a refresh. This is not a permanent receipt or a guarantee of harmless guest behavior. Older authorities without `boundViews` and grants without an identity are read-only on this path. Use matching builds and explicitly reissue old write permissions if still intended.

### Inspect a portable interaction

`connections` with `{op:"inspect", room, anchor, space}` returns `{base, revision, asOf, tree}`. The caller chooses a membership and space, not modules, job, records or a command to execute. The optional `draft` selects a proposal on the current base; `dark` defaults to false. A second request with those same fields, both revisions and one node’s `preview` string simulates a click. A personal agent allowed only `inspect_shared` can do this by local placement ID, without the publication, native stage or workflow tools. The tree is shared content; granting inspection to an agent discloses what it returns to that agent. Use only a permitted provider.

The local session reads from the source before evaluation and again before returning the result. Losing access, changing the binding, publishing, discarding the chosen draft or changing the data invalidates the response. A selection identifies the originating membership, program, document, records, view settings and node in the original draw. It is not a grant. The inspection path passes only reads to the source, not a trial mutation followed by rollback. Normal read effects such as admission checks and refreshing a configured local copy still apply. Nothing can recall a previous disclosure.

A disposable worker reconstructs the draw using the first source time (`asOf`, UTC), reproducible random numbers and temporary IDs. Only the guest clock is frozen. A new draw must match before the handler runs. The worker checks the returned promise, drains pending jobs, delivers one batch of data changes and redraws in the same VM. There is no live action index or follow-up command on the result. No guarantee about native pixels, arbitrary asynchronous work, later live handler behavior or truthful output from an untrusted program. Native `look` is **not** this operation: it runs trusted personal code and its clicks can spend real grants.

Run `node --test brain/test/portable.test.ts` and `SPACES_KERNEL="$PWD/target/debug/spaces" node scripts/connections-acceptance.mjs --inspect` on matching sources. The latter runs an inspection-only agent, compares the full originating room and then separately spends a write on a live press.

## Delegation and reporting

A `job` request contains a pure function of `{question,evidence}` returning up to 1,800 characters. It runs in the same disposable VM as a portable view. No nested delegation or provider access. The requester spends an allowance. The executor accepts once or chooses one requester in Access for one or ten attempts over the next day. Polling reserves a local attempt before dispatch. The authority records acceptance and rechecks the request, holder, generation and lifetime on reply. Withdrawal prevents publication, not computation already in progress. A finding is a member's assertion, not attested computation.

Access → Event sources issues a private write-only key bound to a numeric vector length (1–32), lifetime and report count. A trusted sender saves it in a private file and pipes `{"op":"report","sequence":1,"values":[90,100,75,100]}` into `node brain/bin/connections.ts <file> command`. Increase sequence by one each report. The only success response is the accepted number. **Raw events post every submitted number to the common record.** A transformed source uses an isolated function pinned privately at issuance. Opening work from a rule requires separate approval. Disconnect a key to retire its rule. Old keys without a field count must be replaced.

## Removing the starter

No workflow is selected by default. Access → Workflow on this home opts one connection into an installed recipe. The `workflow` operation accepts a local `name` (`starter`, another installed name or the empty string). `spaces/shared/workflow.json` in the published app is optional. Add other recipes under `spaces/shared/workflows/<name>.json`. Restart the process to reload. These are local files, not part of an invitation or workspace. Removing the file removes the option without destroying common records. Previously issued transformed source keys pin their rule until revoked. Their source never enters the common snapshot.

The starter implements the four-count comparison, decline and small-sample heuristic, investigation labels, attention marker, TAP and row comparison. `checks` lists locally reviewed functions of the user's chosen text; their returned string is posted to the workspace. A delegated check ID grants no access to the recipient's files or tools. `events` names append buttons; `attention` names the event that surfaces an item. `feed` maps `{title,values}` to `{text,open}` in an isolated VM. The optional `open` string suggests a title. No workflow can grant itself permission. The native app still offers general Work, Events, Memory and Access views without a recipe.

## Protocol for unrelated data

Ordinary membership reads the common record. An `access:"scoped"` invitation does not. The local creator administers it. `rights` assigns any subset of `create`, `claim`, `receive`; old invitation names are convenience presets. `grant` scopes `memory`, `events`, `storage` and `request-<id>` are distinct. `configure` sets `leaseMs` (1 second to 1 day) and `contextLimit`. `append` adds a named text entry to claimed work, `input:true` marks it for possible disclosure. `emit` appends an event, `resolve` opens one work item against it. Names do not authorize any action.

Collections need no work item, recipe or dashboard. Call `connections` with `room`, `anchor`, `op:"collection"`, `action` and the fields below. Example: `{"op":"collection","room":"…","anchor":"…","action":"put","collection":"inventory","key":"paper","version":0,"value":{"packs":4}}`.

* `define` (owner): name the `collection` and optionally `leaseMs`. `list` returns only visible names. `get` returns a collection or one `key`. Refresh explicitly. The native controls cover basic text edits; structured values and locks use the protocol.
* `permit` (owner): `member`, `right` (`read`, `write`, `infer`), `days`, `credits`. Read is a switch (0/1). Write and infer require active read, have separate use limits and cannot outlive it. Replacing read cancels dependent permissions. `project` additionally needs the current `model`, a workspace model credit and exact `key` and `version`; the bounded answer returns to the caller, not the common record.
* `put` and `remove` require the observed `version`, starting at 0. Deletion retains a version. When leasing is enabled, `lock` returns a `token` for that key. Commit or `unlock` with the token before expiry. Other keys stay independent. The collection, including its last 500 audit entries, has a 1 MB ordinary write limit. Neither content nor audit entries enter common copies. Back up the host separately.

See [conditional offline writes](outbox.md) for explicit prepare, queue and flush, and [reviewed releases](derivation.md) for a separate, revocable audience. Use exact keys without outer whitespace.

## Recovery and routing

A host permits one member to keep a recovery copy for a specified number of days (`backup`, `member`, `days`). The other brain must opt in (`copy`). Successful reads refresh its private SQLite copy at a newer revision. It retains published spaces, common records, evidence, historical attribution and the audit log. Private collections are excluded. It discards pending drafts and requests, grants, leases, model configuration and feeds. No membership secrets come over the wire in a snapshot. Setting days to zero stops updates, not access to earlier copies. This is a workflow policy, not copy protection: readers can retain anything they receive.

If the original is lost, agree on one recovery home. Disconnect, confirm the saved revision and use `recover` with `revision`, `name` and `title`. This creates **a new private workspace**. Issue new invitations and permissions. No concurrent writers are reconciled. A disconnected replica may be stale. `eraseCopy` and forgetting the connection remove the local copy. Stop other hosts before directing teammates to the recovered workspace.

The listener binds one local interface. To advertise a different address for all future invitations and reporting keys, set `route` with `host` and numeric `port` on the hosting brain. Use a private VPN or existing TCP tunnel that passes encrypted bytes unchanged. The forwarding host does not need a workspace key. Reset with `clear:true`. Existing connections keep their original endpoint. No automatic NAT traversal, public broker or tunnel provisioning is included. The forwarding test uses a loopback proxy with a different port and a DNS name; it is not an Internet deployment test.

## Connection conditions (pre-release)

Reachability is not authority. There is no discovery service. A routed TCP endpoint can be on another network, but the checks here used loopback. Do not treat this as approval to operate an Internet-facing listener. Protect the invitation like a password: anyone with it can impersonate either peer until redemption. Deliver it privately. Use matching builds on both ends.

**Request and receipt.** Before joining, Session saves a random 256-bit seed locally. The invitation-authenticated TLS request includes the seed. Both peers derive the member ID and PSK by separate HMAC labels over the invite identity, room and secret. The host atomically installs that key, records any verified identity and consumes the invitation. A lost reply needs no public lookup: repeat the join from the same home with the same invitation. First try an authenticated read as the candidate member. No link becomes visible before that read succeeds. A spent invite alone cannot recover the key. Losing local state requires a fresh invitation. Legacy direct calls without a seed have no recovery; verified joins require it.

**Challenge and evidence.** Optional `SPACES_VERIFIER_SOCKET` is an absolute path to a trusted, operator-managed Unix socket in a private directory. The host pins the path and refuses to start without it thereafter. It is separate from the optional v1 admission gate. Turning verification on requires fresh invitations for unbound members. No bundled identity system, password form, browser action, callback URL or paired-device API. The verifier alone must authenticate the out-of-band claimant, bind them to this exact holder and transaction, enforce its own session generation and expiry, and protect the socket. Do not approve on presentation of a reference alone.

One JSON line per connection: `{version:2,room,id,kind,purpose,digest,ref,until,phase,binding?}`. `kind` distinguishes invitation/member/feed; `purpose` is the operation. SHA-256 covers the room, credential ID, kind and exact serialized request including a private attempt nonce (join: seed). The verifier receives no command body, PSK or nonce. A random reference lives at most two minutes in that listener and is consumed on allowance. A restart loses pending challenges, not memberships. Repeat the same request with the same nonce to poll; a new request is not a continuation. A custom wire client supplies `proof` as 32 random bytes in lowercase hex, retained privately for that attempt. Never expose it to a handler.

**Decision and grant.** Reply with JSON and close within 1.5 s, echoing `version`, `ref`, `digest`. `decision` is `deny`, `pending` with opaque `type`, or `allow` with opaque `issuer`, `subject`, `session` (1–128 ASCII letters, digits, dot, underscore, colon or dash). Only phase `request` accepts pending. For shared inference, `dispatch` and `disclose` must reconfirm the same session; feeds recheck `commit`. Approval does not grant writes, compute or personal access. An approved read authorizes one disclosure, not a cache lease. If the verifier wants a session it must continue authorizing polls. A pending, denied or failed refresh hides the view. Polling has its own nonce and cannot redeem a separate explicit read.

**Retrying work.** For host reviews, shared runs and collection projections, choose a stable `operation` (1–80 letters, digits, `_` or `-`) before sending. Without an explicit ID, hosted task calls use one operation per disclosure. The client records it before dispatch. Reauthorizing input creates a new disclosure: check the old receipt before requesting anything new. Collection projections still generate a fresh ID if omitted. The authority reserves the ID and digest with the debit, once per member and room. `receipt` with that ID and the connection’s `anchor` returns `absent`, `unconfirmed` or `complete`. Do not repeat an uncertain external action. A host review commits output and completion together even if disconnected after dispatch. Read the record for the output. Private responses are not stored for replay. This is not exactly-once execution at an external provider. Cancellation addresses a request ID, not just its task. Delegated jobs, checks and reviews reserve their request before execution. No guarantee can recall work already dispatched.

## Private lists from a connected space

A recipient can ask for “requests assigned to me in Morning, including deadline changes” or set it up without a model in Shared → Private lists. [Fields and controls](../seed/guide/connections.md#private-lists-on-the-recipients-computer). This is an opt-in projection of one published portable array, not a local execution of its view, a task lease, a private collection reader, or an automation service. Rules do not add read authority.

The host-only local method `connections.personal` accepts these actions:

- `suggest`: save just `list, when: mine|dated|all, deadline: boolean` for review. Returns no content. `dismiss` clears the suggestion.
- `preview`: those options plus `room, anchor, space, key`, and the local rule’s `id, version` if editing. Returns prospective items, room revision and a short-lived token. No new rule runs. `enable` requires the exact same options and source, the last preview token on this brain (two minutes), and explicit `authorize: true`. A fresh source read must still agree. A newer room revision, even unrelated, requires another preview. Only use the trusted editor for approval.
- `lists`: local rules with items, proposal and blocked IDs. `pause` and `remove` require local rule ID and version. `done` uses the current list revision as well. A numeric invalidation topic carries no content. Local app code and the home’s user are trusted; this is not protection against someone who controls the recipient’s computer.

One list per connection anchor, space and key, at most 12 rules, 500 rows per array. Stable IDs (up to 120 characters), titles (240), deadlines (80) and list names (48) are text. The database holds only selected output fields plus matching IDs, local checkmarks and rule metadata. The ordinary workspace snapshot still includes the full common record. Rule state is not in replicated data, recovery copies or automatic agent context. No new remote action or endpoint. The team can observe the usual read traffic, including preview and activation.

Only a successful settled read drives reconciliation. A single SQLite write saves the source revision with the replacement projection. Malformed input, a regressed revision or failed save keeps the previous list and retries on polling. The next accepted read after a restart or reconnect catches up. This tracks current state, not transitions missed between polls. It does not recall data already delivered. A forgotten connection cannot resume via a new anchor. The list persists locally until removed.

Run `node --test brain/test/personal.test.ts` with Node 24 for the two-home TLS check, including a failed write, reopen, duplicate delivery, pause, edit, revocation and new membership.

### Two local windows: read-only recipient

Native Mac build, two independent scratch homes over loopback. A synthetic tool call proposed Morning without choosing a source or reading records. The recipient selected Requests and previewed zero matches. The owner assigned one record, then moved its deadline. The private checkmark survived; pressing it left the entire team record unchanged.

| Studio (owner) | Sam (reader) |
| --- | --- |
| [Proposal on Sam’s computer](connections/lists/proposal.jpg) | [Before activation](connections/lists/preview.jpg) |
| ![Assigned on Tuesday](connections/lists/team-tuesday.jpg) | ![One item](connections/lists/private-tuesday.jpg) |
| ![Moved to Friday](connections/lists/team-friday.jpg) | ![Same item, private checkmark](connections/lists/private-friday.jpg) |
| [Rule editor with a matching row](connections/lists/review.jpg) | [One item after reconnect and application restart](connections/lists/reconnected.jpg) |
| ![After revocation, moved to Saturday](connections/lists/team-revoked.jpg) | ![Disconnected, still Friday](connections/lists/private-revoked.jpg) |

The trial checked the reader’s list against an extra field that must not be copied. The owner had zero private rules and no Morning name in the connections topic. The synthetic model exercised tool routing, not language understanding.
