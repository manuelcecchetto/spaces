# Local copies of a bounded text loop

Run `node --test brain/test/adoption.test.ts` from the repository root (Node 24). The test uses two temporary stores, a simulated transport and text adapter, and the real isolated guest. It needs no account or listener.

With `author` and `recipient` as local Client instances, `room`, their respective anchors and the target `member`, create a [hosted offer](connections.md#a-bounded-text-setup-at-its-source). This does **not** release its code. For a deterministic loop neither end needs a configured model:

```js
const offer = await author.act({op:'setup', action:'offer', room, anchor:sourceAnchor,
  member, name:'check', source:`({text}) => ({kind:'finish',text:text.trim()})`, knowledge:'',
  model:'', turns:0, children:0, depth:0, slots:1, until:Date.now()+60000});
```

Only `model:''` pairs with `turns:0`. It never selects a default, even in a funded room. Hosted request and approval repeat `model:''`. An `ask` fails before dispatch, including in children. A room model or member budget reset invalidates existing source grants; it cannot upgrade a received copy. Positive turns still require the exact configured source model and hosted calls spend the member's allowance.

Release the program separately:

```js
import { adoption, pinAdoption } from './brain/src/connections/adoption.ts';
const {name, grant, revision} = offer;
const release = await author.act({op:'setup', action:'share', room, anchor:sourceAnchor,
  member, name, grant, revision, until:offer.until});
// Hand the four returned identifiers to that member; they are not credentials.
const local = (action, fields) => adoption(recipient, {op:'adoption', action, ...fields});
const {copy} = await local('receive', {room, anchor:localAnchor, ...release});
const {program, previous} = await local('review', {copy});
console.log(program); // inspect locally as untrusted text; no evaluation
await author.act({op:'setup', action:'unshare', room, anchor:sourceAnchor, member, ...release});
```

Each `receive` requests `setup/fetch` via the authenticated session. The source checks disclosure verification, membership, generation, current offer, revision, permit and deadline. `unshare` ends future fetches, not hosted use. Withdrawal, member revocation or offer invalidation also ends fetches. Nothing recalls bytes already disclosed. Review and execution use only the immutable local copy.

After reviewing the **whole** program, activate the deterministic copy locally:

```js
const {id} = await local('activate', {copy, previous, revision:program.revision,
  knowledge:false, model:'', turns:0, children:0, depth:0,
  credits:0, slots:3, until:Date.now()+60000});
const pin = pinAdoption(recipient, id); // throws if superseded, disabled or expired
const answer = await local('run', {id:pin.id, operation:crypto.randomUUID(), input:'selected text'});
await local('deactivate', {id});
```

For a positive-turn copy, explicitly authorize derived prompts with a local model and credits (for example `model:localModel, turns:1, credits:2` with three slots). Use limits within the reviewed tree ceilings. `knowledge:false` supplies empty knowledge, not redaction of literals in code. `turns:0` requires `model:''` and `credits:0`. No other dependencies, native hooks, sessions, tools or schedules transfer. Decisions run only in the existing isolated guest. A model name pins the local adapter choice, not weights. Never embed secrets in code, knowledge or inputs.

To upgrade or roll back, review the desired copy again and activate with its revision, current `previous` token and **all** new limits. One active ID per local anchor, room, member and name. Deactivation changes the token too. Pin the ID, not the name, for scheduled work. `pin` checks authority, not remaining budget. Runs spend a slot (1–100) and consume a unique local operation before starting; each model call spends one credit before dispatch. No retry or response recovery after interruption. Copies and spent IDs persist locally. Maximum activation 30 days, four concurrent runs per store, 90 seconds per run. Cancellation cannot recall dispatched calls. Assumes trusted local administration, clock, store and text adapter. Never route `adoption` through the network listener.

Only local host callers (not paired devices, agents or additions) can inspect, pin or run. For [scheduled work](trigger.md), pass `runActivation(client, {id,input,operation}, check, signal)`; a pre-aborted signal spends nothing. Call `stopAdoptions(db)` synchronously on client shutdown with the existing Workspace, before closing storage. This aborts outstanding direct and scheduled runs in that store, not future authorizations. It releases concurrency even if inference hangs and fences late answers; it never refunds spent slots or credits. Provider cancellation remains cooperative.
