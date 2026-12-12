// The wire protocol and the provider as the conversation engine sees it. No Apple hardware or credentials needed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { LOCAL, onDevice } from "../src/on-device.ts";

const dir = mkdtempSync(join(tmpdir(), "local-model-"));
after(() => rmSync(dir, { recursive: true, force: true }));
function helper(name: string, program: string) {
	const path = join(dir, name);
	writeFileSync(path, `#!/usr/bin/env node\n${program}`, { mode: 0o755 });
	return path;
}
const native = helper("foundation", `
if (process.argv[2] === "--check") console.log('{"available":true,"window":4096}');
else {
  const r = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  const send = x => console.log(JSON.stringify(x));
  if (r.prompt === 'refuse') send({error:'Not available now'});
  else if (r.prompt === 'bad') console.log('{');
  else if (r.prompt === 'short') send({delta:'unfinished'});
  else if (r.prompt === 'wait') {send({delta:'started'}); setTimeout(() => {}, 8000)}
  else {
    send({delta: r.prompt === 'echo' ? JSON.stringify(r) : 'Rain'});
    send({delta:'bow 🌈'});
    send({input:10,output:4});
  }
}`);
const user = (content: string) => ({ role: "user" as const, content, timestamp: 0 });
const unix = { skip: process.platform === "win32" };

test("no provider without an affirmative availability check", async () => {
	for (const path of [join(dir, "missing"), helper("ineligible", `console.log('{"available":false}')`), helper("invalid", `console.log('no')`)])
		assert.equal(await onDevice(path), undefined);
});

test("ambient, free, text only; streamed deltas match the final answer and usage", unix, async () => {
	const provider = await onDevice(native);
	assert.ok(provider);
	assert.equal(provider.id, LOCAL);
	assert.equal(provider.name, "On this Mac");
	assert.equal(provider.auth.apiKey?.login, undefined);
	const [model] = provider.getModels();
	assert.equal(model.contextWindow, 4096);
	assert.deepEqual(model.input, ["text"]);
	const stream = provider.streamSimple(model, normalizeContext({ messages: [user("colour")] }));
	const types = [];
	let text = "";
	for await (const event of stream) {
		types.push(event.type);
		if (event.type === "text_delta") text += event.delta;
	}
	assert.deepEqual(types, ["start", "text_start", "text_delta", "text_delta", "text_end", "done"]);
	assert.equal(text, "Rainbow 🌈");
	const reply = await stream.result();
	assert.deepEqual(reply.content, [{ type: "text", text }]);
	assert.equal(reply.usage.cost.total, 0);
	assert.equal(reply.usage.totalTokens, 14);
});

test("follow-up carries recent text and task instructions, not coding prompts, thought or tool data", unix, async () => {
	const provider = (await onDevice(native))!;
	const [model] = provider.getModels();
	const first = await provider.stream(model, normalizeContext({ messages: [user("first")] })).result();
	first.content.push({ type: "thinking", thinking: "private" });
	const reply = await provider.streamSimple(model, normalizeContext({ messages: [
		{ role: "system", content: "", sections: { app: "private", instructions: "classify" }, timestamp: 0 },
		user("very old".repeat(2000)), first, user("What do you see?"), first,
		{ role: "toolResult", toolName: "read", toolCallId: "1", content: [{ type: "text", text: "private" }], isError: false, timestamp: 0 },
		user("echo"),
	] }), { maxTokens: 50 }).result();
	const part = reply.content[0];
	assert.ok(part.type === "text");
	assert.doesNotMatch(part.text, /private|very old/);
	const payload = JSON.parse(part.text.replace(/bow 🌈$/, ""));
	assert.deepEqual(payload.history, [{ question: "What do you see?", answer: "Rainbow 🌈" }]);
	assert.match(payload.instructions, /classify/);
	assert.equal(payload.limit, 50);
});

test("bad, incomplete, refused and oversized requests never finish as answers; Stop interrupts a live reply", unix, async () => {
	const provider = (await onDevice(native))!;
	const [model] = provider.getModels();
	const ask = (text: string, signal?: AbortSignal) => provider.streamSimple(model, normalizeContext({ messages: [user(text)] }), { signal });
	for (const text of ["refuse", "bad", "short", "x".repeat(12000)]) {
		const answer = await ask(text).result();
		assert.equal(answer.stopReason, "error");
		if (text === "refuse") assert.equal(answer.errorMessage, "Not available now");
	}
	const controller = new AbortController();
	const stream = ask("wait", controller.signal);
	for await (const event of stream) if (event.type === "text_delta") controller.abort();
	assert.equal((await stream.result()).stopReason, "aborted");
	assert.equal((await ask("wait", controller.signal).result()).stopReason, "aborted");
});
