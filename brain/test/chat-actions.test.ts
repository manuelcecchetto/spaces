import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatActions } from "../../seed/lib/chat-actions.js";
import { reduce } from "../src/chat.ts";

function deferred() {
  let resolve!: (value?: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const raw = (busy = false, turns: any[] = [], question: any = null) => ({ busy, turns, context: null, question });
const turn = (id = "old", live = true) => ({ id, text: "earlier", files: [], at: 1, steps: [], live });
function fixture(place: () => unknown = () => undefined, linked = () => false) {
  const calls: { method: string; args: any; wait: ReturnType<typeof deferred> }[] = [];
  const events: { name: string; value: any }[] = [];
  let changes = 0;
  const actions = new ChatActions((method: string, args: any) => {
    const wait = deferred(); calls.push({ method, args, wait }); return wait.promise;
  }, () => changes++, (name: string, value: any) => events.push({ name, value }), place, linked);
  return { actions, calls, events, changed: () => changes };
}

test("new send is visible synchronously, before any RPC; receipt replaces it without a duplicate", async () => {
  const { actions: a, calls, events, changed } = fixture();
  const sent = a.send(undefined, "hello", { model: "synthetic/a", thinkingLevel: "high" });
  assert.ok(sent.chat < 0);
  assert.equal(calls.length, 0);
  assert.ok(changed() > 0);
  const local = a.view(sent.chat);
  assert.equal(local.turns[0].text, "hello");
  assert.equal(local.busy, true);
  await tick();
  assert.equal(calls[0].args.model, "synthetic/a");
  assert.equal(calls[0].args.thinkingLevel, "high");
  calls[0].wait.resolve(7);
  assert.equal(await sent, 7);
  assert.deepEqual(events[0], { name: "chat-resolved", value: { before: sent.chat, chat: 7 } });
  assert.equal(a.view(7).turns.length, 1); // RPC before watch: still here
  a.receive(7, raw(true, [{ ...turn(local.turns[0].id), text: "hello" }]));
  assert.equal(a.view(7).turns.length, 1);
  assert.equal(a.view(7).turns[0].pending, undefined);
});

test("identical messages have different receipts, watch may arrive before RPC", async () => {
  const { actions: a, calls } = fixture();
  a.receive(7, raw());
  const one = a.send(7, "same"); const two = a.send(7, "same");
  const local = a.view(7).turns;
  assert.notEqual(local[0].id.replace("said:", ""), local[0].steps[0].id.replace("note:", ""));
  await tick();
  a.receive(7, raw(true, [turn(local[0].id)]));
  assert.equal(a.view(7).turns.length, 1);
  assert.equal(a.view(7).turns[0].steps.length, 1);
  calls[1].wait.resolve(7); calls[0].wait.resolve(7);
  await Promise.all([one, two]);
  assert.equal(a.view(7).turns.length, 1);
  assert.equal(a.view(7).turns[0].steps.length, 1);
});

test("a new chat's second send waits for the real id, never creates a second conversation", async () => {
  const { actions: a, calls } = fixture();
  const one = a.send(undefined, "first");
  const two = a.send(one.chat, "second");
  await tick(); assert.equal(calls.length, 1);
  calls[0].wait.resolve(8); await one; await tick();
  assert.equal(calls.length, 2); assert.equal(calls[1].args.chat, 8);
  calls[1].wait.resolve(8); await two;
});

test("send failure restores exact text and attachments, notifies once and allows retry", async () => {
  const { actions: a, calls, events } = fixture();
  const files = [{ src: "uploads/test.png", name: "test.png", image: true }];
  const sent = a.send(undefined, "draft", { files, space: "groceries", returnTo: "notch" });
  await tick(); calls[0].wait.reject(new Error("rejected")); await assert.rejects(sent);
  assert.deepEqual(events.find((e) => e.name === "unsent")?.value, { chat: sent.chat, text: "draft", files, place: "notch" });
  assert.equal(a.view(sent.chat).busy, false); assert.equal(a.view(sent.chat).turns.length, 0);
  // No row is left in the sidebar, nor a conversation in use by the space, for a chat that was never made.
  assert.equal(a.topic("chats", []).some((row: any) => row.id === sent.chat), false);
  assert.equal(a.topic("assistants", {}).groceries, undefined);
  const retry = a.send(sent.chat, "draft", { files });
  assert.equal(a.topic("chats", []).some((row: any) => row.id === sent.chat), true);
  await tick(); assert.equal(calls[1].args.chat, undefined); assert.equal(calls[1].args.space, "groceries");
  calls[1].wait.resolve(9); await retry;
});

test("steering appears inside work, matches its note receipt, and does not mutate confirmed objects", async () => {
  const { actions: a, calls } = fixture();
  const confirmed = raw(true, [turn()]);
  a.receive(7, confirmed);
  const sent = a.send(7, "steer");
  const v = a.view(7);
  assert.equal(v.turns.length, 1); assert.equal(v.turns[0].steps[0].queued, true);
  assert.equal(confirmed.turns[0].steps.length, 0);
  const note = { ...v.turns[0].steps[0], pending: undefined };
  a.receive(7, raw(true, [{ ...turn(), steps: [note] }]));
  assert.equal(a.view(7).turns[0].steps.length, 1);
  await tick(); calls[0].wait.resolve(7); await sent;
});

test("stop responds immediately, deduplicates presses, masks stale busy patches; failure rolls back", async () => {
  const { actions: a, calls, events } = fixture();
  a.receive(7, raw(true, [turn()]));
  const stop = a.stop(7);
  assert.equal(a.stop(7), stop);
  assert.equal(a.view(7).busy, false); assert.equal(a.view(7).stopping, true);
  assert.equal(a.view(7).turns[0].live, false);
  a.receive(7, raw(true, [turn()])); assert.equal(a.view(7).busy, false);
  await tick(); calls[0].wait.reject(new Error("offline")); await assert.rejects(stop);
  assert.equal(a.view(7).busy, true); assert.equal(a.view(7).stopping, false);
  assert.equal(events.filter((e) => e.name === "action-error").length, 1);
  assert.equal(events.find((e) => e.name === "action-error")?.value.text, "Could not stop the work. offline.");
});

test("a failed answer says why without the 'Error: ' prefix", async () => {
  const { actions: a, calls, events } = fixture();
  const sent = a.answer(7, "q1", "yes");
  await tick(); calls[0].wait.reject(new Error("That question is no longer waiting.")); await assert.rejects(sent);
  assert.equal(events.find((e) => e.name === "action-error")?.value.text, "The answer was not sent. That question is no longer waiting.");
});

test("stop keeps stale activity masked after RPC, restores only confirmed unread steers", async () => {
  const { actions: a, calls, events } = fixture();
  a.receive(7, raw(true, [turn()])); const stop = a.stop(7);
  await tick(); calls[0].wait.resolve({ text: "unread", files: [] }); await stop;
  assert.equal(a.view(7).stopping, false); assert.equal(a.view(7).busy, false);
  a.receive(7, raw(true, [turn()])); assert.equal(a.view(7).busy, false);
  assert.deepEqual(events.find((e) => e.name === "unsent")?.value, { chat: 7, text: "unread", files: [] });
  a.receive(7, raw(false, [turn("old", false)])); assert.equal(a.stops.size, 0);
});

test("send after Stop waits for cancellation and then starts normally", async () => {
  const { actions: a, calls } = fixture();
  a.receive(7, raw(true, [turn()])); const stop = a.stop(7);
  const sent = a.send(7, "next");
  await tick(); assert.deepEqual(calls.map((c) => c.method), ["chat.stop"]);
  calls[0].wait.resolve({}); await stop; await tick();
  assert.deepEqual(calls.map((c) => c.method), ["chat.stop", "chat.send"]);
  assert.equal(a.view(7).busy, true);
  calls[1].wait.resolve(7); await sent;
});

test("stop during first send resolves its id before aborting, never sends a negative id to the brain", async () => {
  const { actions: a, calls } = fixture();
  const sent = a.send(undefined, "first"); const stop = a.stop(sent.chat);
  assert.equal(a.view(sent.chat).stopping, true);
  await tick(); assert.equal(calls.length, 1);
  calls[0].wait.resolve(12); await sent; await tick();
  assert.equal(calls[1].method, "chat.stop"); assert.equal(calls[1].args.chat, 12);
  calls[1].wait.resolve({}); await stop;
  assert.equal(a.view(12).busy, false);
});

test("answers disappear immediately across question surfaces; repeated clicks send once, failure restores", async () => {
  const { actions: a, calls } = fixture();
  const question = { chat: 7, id: "q", question: "Choose?", options: ["A", "B"] };
  a.receive(7, raw(true, [turn()], question));
  const sent = a.answer(7, "q", "A");
  assert.equal(a.answer(7, "q", "B"), sent);
  assert.equal(a.view(7).question, null);
  assert.deepEqual(a.topic("questions", [question]), []);
  await tick(); assert.equal(calls.length, 1);
  calls[0].wait.reject(new Error("offline")); await assert.rejects(sent);
  assert.equal(a.view(7).question, question);
  assert.deepEqual(a.topic("questions", [question]), [question]);
});

test("a local space conversation is exposed through assistants without touching other windows' data", async () => {
  const { actions: a, calls } = fixture();
  const base = { other: 10 };
  const sent = a.send(undefined, "hello", { space: "groceries" });
  assert.deepEqual(a.topic("assistants", base), { other: 10, groceries: sent.chat });
  assert.deepEqual(base, { other: 10 });
  await tick(); assert.equal(calls[0].args.space, "groceries");
  calls[0].wait.resolve(11); await sent;
});

test("brain turns and steering notes echo the send reference (including legacy entries)", () => {
  const entry = (id: number, data: object) => ({ id, kind: "app.said", data, model: [{ role: "user", content: "same", timestamp: id }] });
  const view = reduce({ entries: [entry(1, { text: "same", ref: "ui:first" }), entry(2, { text: "same", ref: "second", steer: true })] as never, docs: {} });
  assert.equal(view.turns[0]?.id, "said:ui:first");
  assert.equal(view.turns[0]?.steps[0]?.id, "note:second");
  const legacy = reduce({ entries: [entry(10, { text: "same", ref: "abcdef" })] as never, docs: {} });
  assert.equal(legacy.turns[0]?.id, "10");
});


test("an older second follower cannot overwrite the newest server view", () => {
  const { actions: a } = fixture();
  a.receive(7, raw(false, [turn("new", false)]), { rev: 8, epoch: "a" });
  a.receive(7, raw(true, [turn("old")]), { rev: 7, epoch: "a" });
  assert.equal(a.view(7).turns[0].id, "new");
  a.receive(7, raw(false, [turn("restart", false)]), { rev: 1, epoch: "b" });
  assert.equal(a.view(7).turns[0].id, "restart");
});

test("a real-id watcher can see the receipt before creation RPC returns", async () => {
  const { actions: a, calls } = fixture();
  const sent = a.send(undefined, "hello");
  const local = a.view(sent.chat).turns[0];
  a.receive(7, raw(true, [turn(local.id)]));
  await tick(); calls[0].wait.resolve(7); await sent;
  assert.equal(a.view(7).turns.length, 1);
  assert.equal(a.pending.size, 0);
});

test("leaving the final follower releases a large transcript, not while another still reads it", () => {
  const { actions: a } = fixture();
  a.retain(7); a.retain(7); a.receive(7, raw(false, [turn()]));
  a.release(7); assert.equal(a.views.size, 1);
  a.release(7); assert.equal(a.views.size, 0);
});

test("stopping after a rejected first send does not abort an unknown conversation", async () => {
  const { actions: a, calls } = fixture();
  const sent = a.send(undefined, "hello"); const stop = a.stop(sent.chat);
  await tick(); calls[0].wait.reject(new Error("rejected"));
  await assert.rejects(sent); await stop;
  assert.equal(calls.length, 1);
  assert.equal(a.view(sent.chat).busy, false);
});

test("a follow-up shows as a queued turn of its own and passes its mode on; the default stays a steer", async () => {
  const { actions: a, calls } = fixture();
  a.receive(7, raw(true, [turn()]));
  a.send(7, "later", { whenBusy: "followUp", onAbort: "keep" });
  a.send(7, "now");
  const local = a.view(7).turns;
  assert.equal(local.length, 2);
  assert.equal(local[1].queued, true);
  assert.equal(local[0].steps.length, 1, "the plain send steers the work");
  await tick();
  assert.equal(calls[0].args.whenBusy, "followUp");
  assert.equal(calls[0].args.onAbort, "keep");
  assert.equal(calls[1].args.whenBusy, undefined);
});

for (const action of ["send", "stop", "answer"]) test(`${action}: lost reply remains pending and reuses the same press on reconnect`, async () => {
  const { actions: a, calls, events } = fixture();
  a.receive(7, raw(true, [turn("run-A")]));
  const result = action === "send" ? a.send(undefined, "hello") : action === "stop" ? a.stop(7) : a.answer(7, "q", "yes");
  await tick();
  assert.ok(calls[0].args.op);
  if (action === "stop") assert.equal(calls[0].args.run, "run-A");
  calls[0].wait.reject(new Error("the connection was lost")); await tick();
  assert.equal(events.length, 0); assert.equal(calls.length, 1);
  a.link(true); await tick(); assert.deepEqual(calls[1].args, calls[0].args);
  calls[1].wait.resolve(action === "stop" ? { text: "unread", files: [] } : 8);
  await result; assert.equal(events.length, 1);
  assert.equal(events[0].name, action === "stop" ? "unsent" : action === "send" ? "chat-resolved" : "answer-confirmed");
});

test("list and questions do not inherit stale transcript activity", async () => {
  const { actions: a, calls } = fixture();
  a.receive(7, raw(true, [turn("A")], { id: "old" }));
  assert.equal(a.topic("chats", [{ id: 7, busy: false }])[0].busy, false);
  const stop = a.stop(7); await tick(); calls[0].wait.resolve({}); await stop;
  const question = { chat: 7, id: "new", run: "B" };
  assert.deepEqual(a.topic("questions", [question]), [question]);
  a.receive(7, raw(true, [turn("B")], question));
  assert.equal(a.view(7).busy, true); assert.deepEqual(a.view(7).question, question);
});

test("send snapshots the place on press, not on dispatch", async () => {
  let page = "a";
  const { actions: a, calls } = fixture(() => ({ space: "trip", chat: null, trail: [{ page }] }));
  const sent = a.send(7, "this"); page = "b"; await tick();
  assert.equal(calls[0].args.here.trail[0].page, "a"); calls[0].wait.resolve(7); await sent;
});

test("a placed send receipt proves acceptance even if its RPC reply is lost", async () => {
  const { actions: a, calls, events } = fixture();
  const sent = a.send(undefined, "first"); await tick();
  const receipt = turn(`said:${calls[0].args.reference}`);
  a.receive(9, raw(true, [receipt])); calls[0].wait.reject(new Error("the connection was lost"));
  await tick(); a.link(true); await tick();
  assert.equal(calls.length, 1); assert.equal(await sent, 9);
  assert.deepEqual(events.map(e => e.name), ["chat-resolved"]);
});

test("reconnect before the rejection wakes the window still retries exactly once", async () => {
  const { actions: a, calls, events } = fixture(undefined, () => true);
  const answer = a.answer(7, "q", "answer"); await tick();
  a.link(true); calls[0].wait.reject(new Error("the brain stopped")); await tick();
  assert.deepEqual(calls[1].args, calls[0].args);
  calls[1].wait.resolve(null); await answer; assert.deepEqual(events.map(e => e.name), ["answer-confirmed"]);
});

test("list accepts idle after a send acknowledgement even without a transcript reader", async () => {
  const { actions: a, calls } = fixture();
  const sent = a.send(7, "hello"); await tick();
  assert.equal(a.topic("chats", [{ id: 7, busy: false }])[0].busy, true);
  calls[0].wait.resolve(7); await sent;
  assert.equal(a.topic("chats", [{ id: 7, busy: false }])[0].busy, false);
});
