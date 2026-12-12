# One borrowed send in Spaces

`chat.borrow` is a host-only RPC, not a model setting. Specify an active personal `chat` ID or explicitly `null` to create a personal chat only on success. Never pass an agent run as the destination. The host is trusted local software, not proof of human presence. It approves each input and binds each offered action to a local implementation and exact arguments. Use only trusted bindings; this is not a sandbox for local tools or extensions.

Run from the repository root with Node 24:

```sh
node --test brain/test/borrow-chat.test.ts       # SQLite, simulated authority, no sockets
node scripts/connections-acceptance.mjs --borrow # disposable headless homes, loopback TLS, synthetic source
```

The second command includes this RPC sequence (`rpc` is the acceptance client's request function; `route` contains the exact `room`, `anchor`, `grant`, `model` authorized for this connection). Operation IDs below are single-use in the disposable fixture.

```js
const send = params => rpc('personal', 'chat.borrow', {...route, ...params});
const {chat} = await send({chat:null, action:'start', operation:'chat-init',
  input:'synthetic increment 1', bindings:[]}); // done, chat, entry, text: "Next: 2"
const first = await send({chat, action:'start', operation:'chat-measure',
  input:'synthetic tool measure {}', bindings:[{name:'measure', description:'Read the test value',
    tool:'data_get', args:{key:'private/number'}}]});
// observation: {status, chat, run, stopId, token, tool, output}. Stop here for a local decision.
// sample is the separately approved number in this fixture, NOT first.output.
const last = await send({chat, action:'continue', run:first.run, token:first.token,
  operation:'chat-release', input:`synthetic increment ${sample}`, offer:[]});
const history = await rpc('personal', 'chat.entries', {chat, around:last.entry});
```

Repeat `continue` only on a fresh observation, naming any remaining public choices in `offer`. The same `agent.borrow` engine checks the route, authority, token, operation and tools. Neither RPC can take over the other's run. Restarts lose pending decisions; the five-minute run deadline still applies. Never retry a possibly spent operation with a fresh ID without checking receipts and local effects.

For no history destination, use `agent.borrow` with the same start fields except `chat` (optional local `space` instead). Continue with `chat:first.chat` and no `run`. Neither execution appears in `runs`. To cancel either while paused, use `await rpc('personal','agent.stop',{id:first.stopId})` instead of continuing. Only the local host can use this in-memory ID. Before the first observation there is no stop handle.

The five minutes start at run admission, not at each continuation. Expiry rejects the outstanding request, releases admission and aborts the private conversation, including a running tool, without waiting for a stuck provider. Late provider replies cannot authorize another action or start a history write. A trusted tool must honor its execution context’s abort signal. Cancellation cannot preempt blocking code, undo earlier effects or retract a confirmed history write already submitted. Check local activity and the operation receipt before retrying.

The target chat ID participates in local tool filtering, not provider selection. A space or chooser can exclude a tool. Duplicate names, wrappers, caller filter overrides and replacement of a pinned implementation are refused. Local software and tools remain trusted.

`chat.borrow` records just the original question, confirmed answer and recording time in `app.borrowed` (`{input,text,at}`). `chat.watch` projects a completed turn, not model context. It has normal chat readership. The private sessions can remain in local storage and the search index, but are not readable through chat history, watch or search, even with `runs:true`. This is not deletion or protection from code with direct database access. A missing reply does not roll back a charge or action. No provider fallback, account selection or home switch.

During recording the deadline covers lookup and submission. A timeout before the write prevents submission. An already-submitted write may finish even if the caller times out; inspect history rather than resending. The authorized `--borrow-mac` trial checks both private execution and a personal transcript with separate disposable windows. An issuer-defined tariff blocks the next call while call credits remain.
