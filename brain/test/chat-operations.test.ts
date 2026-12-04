import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatOperations } from "../src/chats.ts";

test("same press shares in-flight work, its result and its refusal; other chats and operations stay independent", async () => {
  const ops = new ChatOperations();
  let calls = 0;
  const back = { text: "unread", files: [] };
  const work = async () => { calls++; return back; };
  const press = () => ops.run(7, "stop", "press", work);
  assert.deepEqual(await Promise.all([press(), press()]), [back, back]); assert.equal(await press(), back); assert.equal(calls, 1);
  await ops.run(8, "stop", "press", work); await ops.run(7, "answer", "press", work); assert.equal(calls, 3);
  const fail = () => ops.run(undefined, "send", "new-chat", () => { calls++; throw new Error("refused"); });
  await assert.rejects(fail(), /refused/); await assert.rejects(fail(), /refused/); assert.equal(calls, 4);
});

test("explicit photo Retry can repeat a failed upload but reuses an acknowledged selection, only for its sender", async () => {
  const { as } = await import("../src/rpc.ts");
  const ops = new ChatOperations(); let attempts = 0;
  const upload = () => ops.run(undefined, "files.receive", "selection", () => {
    if (++attempts === 1) throw new Error("disk full");
    return [{ name: "picture", src: `uploads/picture-${attempts}` }];
  }, { retryFailure: true });
  await assert.rejects(upload(), /disk full/);
  assert.deepEqual(await upload(), await upload()); assert.equal(attempts, 2);
  await as("second-window", upload); assert.equal(attempts, 3);
});
