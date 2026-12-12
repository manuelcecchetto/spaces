# Spaces · local triggers

Run `node --test brain/test/trigger.test.ts brain/test/adoption.test.ts` from the checkout. The tests use isolated SQLite stores and synthetic callbacks. The brain checks due work at startup and every 2.5 seconds while running. The host can run manual checks as well.

Use the local `connections` method with a pinned [activation](adoption.md) ID `target`:

```js
const act = (id, action, fields = {}) => connections({ op:'trigger', id, action, ...fields });
const now = Date.now();
const grant = { authorize:true, target, input:'Report changes', until:now+3600000, automatic:false };
await act('a','create',{ ...grant, kind:'interval', first:now+60000, every:60000, missed:'skip' });
await act('a','scan');                     // enqueue due slots only
await act('a','dispatch');                 // oldest queued, or null
await act('b','create',{ ...grant, kind:'event', automatic:true });
await act('b','signal',{ signal:'event-1' }); // repeat safely; no payload
// The automatic job runs on a later tick. Inspect again to observe completion.
let page = await act('b','inspect');        // newest 32 receipts, not model output
for (;;) {
  for (const {operation,state} of page.occurrences)
    if (state === 'done') await act('b','result',{operation}); // local {operation,state,target,output}
  if (!page.before) break;
  page = await act('b','inspect',{before:page.before});
}
await act('a','cancel');
```

- IDs are permanent, 1–80 ASCII letters, digits, `_` or `-`. Use a fresh trigger ID for a different authorization. Times are integer source-clock milliseconds. `first` cannot precede creation. `until` is exclusive. `skip` drops older unscanned slots but keeps the latest due slot; `catchUp` queues oldest first (up to eight per scan). Tick admits one slot each for up to four automatic timers without pending work, and starts up to four automatic jobs, at most one live lease per trigger. Scanning and dispatch rotate independently by trigger ID across restarts. Within a trigger, oldest due first. This bounds jobs per tick, not SQL rows examined. With a fixed set of eligible triggers and available capacity, even repeated failures cannot monopolize either rotation. No retry of committed operations.
- A busy store (four local runs) or evaluator (four workers shared with hosted work) leaves the same occurrence queued without spending a slot or credit. This is admission for the first evaluation, not a reservation across later steps. The host must enter `runActivation` synchronously, without yielding or invoking other work first.
- Automatic scans, all dispatches and settlement check the exact activation. A missing, disabled, superseded, expired or spent pin makes the schedule `blocked` and cancels queued work without claiming it. A new activation needs a new trigger ID. Scheduled runs require a slot and, for positive-turn programs, at least one credit. Zero-turn programs need no credit. A last admitted run can finish and its result remains readable. Idle schedules are checked when work comes due, not by a global sweep.
- `pause` discards pending work; `resume` skips through the current time. `cancel` is permanent. `withdraw` with `operation` fences just that occurrence. A committed dispatch that fails, expires, is interrupted or loses authority becomes `unknown`, never requeued. Earlier effects cannot be undone. Receipts, exact input and successful outputs remain local; no automatic pruning. `before` is an exclusive operation cursor scoped to this trigger, ordered by due time then insertion. Each page reads current state, not a frozen snapshot.
- Trust one brain writer, its clock and local host software, not proof of human presence. `Run(target,input,operation,check,signal)` must resolve only immutable, non-reusable local activation IDs, independently enforce current activation authority and budgets, and synchronously call `check()` immediately before **each** spend and delivery. The client pins at creation; scan and dispatch do not rely on that earlier decision. Forward `signal` to `runActivation` alongside the fence. Withdrawal, pause, cancellation and lease expiry abort affected runs. Dispatch stops waiting even if the runner ignores abort. Only a final fenced transaction stores returned text and marks the receipt done. No distributed exactly-once guarantee.
