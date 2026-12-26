// A reply whose network goes away waits and goes on by itself, after the tools it already ran (connection-loss.ts, our
// patch of pi-durable's retry), and ChatGPT's bare 400 to a compressed request is sent again plain.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { chatStore, context, fauxAssistantMessage } from "./chat-store.fixture.ts";
import { fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, defineExtension, defineTool } from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import { plainError } from "../src/chat.ts";
import { plainResend } from "../src/codex-compaction.ts";
import { createServer } from "node:net";
import { connectionLoss, unreachable, waitForConnection, waitingWords, waitOrProbe } from "../src/connection-loss.ts";

const OFFLINE = "fetch failed: getaddrinfo ENOTFOUND chatgpt.com";
const lost = (errorMessage: string) => fauxAssistantMessage([], { stopReason: "error", errorMessage });
/** The brain's policy with its waits shortened. */
const quick = (ms: number) => ({ retry: { baseDelayMs: 5, wait: (...args: Parameters<typeof waitForConnection>) => { const said = waitForConnection(...args); return said && { ...said, ms }; } } });
const counting = () => {
	const ran = { times: 0 };
	const registry = createRegistry();
	registry.install(defineExtension({ name: "test", tools: [defineTool({ name: "work", description: "Works.", parameters: obj({}), execute: async () => ((ran.times += 1), { output: [{ type: "text" as const, text: "worked" }] }) })] }));
	return { ran, registry };
};
const entries = async (at: Awaited<ReturnType<typeof chatStore>>, id: number) =>
	(await (await at.harness.conversation(id as never, context))!.entries({ order: "ascending" }, 100, undefined, context)).items.flatMap((entry) => entry.model ?? []) as { role: string; stopReason?: string }[];

test("offline for longer than the ordinary tries, a reply goes on where it was and runs no tool again", { timeout: 20_000 }, async () => {
	const { ran, registry } = counting();
	const at = await chatStore([fauxAssistantMessage([fauxToolCall("work", {})], { stopReason: "toolUse" }), ...Array.from({ length: 9 }, () => lost(OFFLINE)), fauxAssistantMessage("Done.")], registry, quick(40));
	try {
		const id = await at.store.send(undefined, "Work.");
		const waiting = await at.view(id, (view) => view.turns.at(-1)?.waiting !== undefined);
		assert.match(waiting.turns.at(-1).waiting, /^Waiting for the connection to chatgpt\.com\./);
		assert.equal(waiting.turns.at(-1).error, undefined);
		const done = await at.view(id, (view) => view.busy === false && view.turns.at(-1)?.answer !== undefined);
		assert.equal(done.turns.at(-1).answer.text, "Done.");
		assert.equal(done.turns.at(-1).waiting, undefined);
		assert.equal(done.turns.at(-1).error, undefined);
		assert.equal(ran.times, 1);
		assert.equal((await entries(at, id)).filter((message) => message.stopReason === "error").length, 0, "nine tries left no entries");
	} finally {
		await at.done();
	}
});

test("a reply waiting for the network can be stopped", { timeout: 20_000 }, async () => {
	const at = await chatStore(Array.from({ length: 5 }, () => lost(OFFLINE)), undefined, quick(60_000));
	try {
		const id = await at.store.send(undefined, "Hello.");
		await at.view(id, (view) => view.turns.at(-1)?.waiting !== undefined);
		await at.store.stop(id);
		assert.equal((await at.view(id, (view) => view.busy === false)).turns.at(-1).waiting, undefined);
	} finally {
		await at.done();
	}
});

test("other failures keep the ordinary three tries, and a dropped connection has a limit", { timeout: 20_000 }, async () => {
	for (const [error, tries] of [["503 overloaded", 4], ["fetch failed: write EPIPE", 8]] as const) {
		const at = await chatStore(Array.from({ length: 12 }, () => lost(error)), undefined, quick(5));
		try {
			const id = await at.store.send(undefined, "Hello.");
			await at.view(id, (view) => view.busy === false && view.turns.at(-1)?.error !== undefined);
			assert.equal(at.faux.state.callCount, tries, error);
		} finally {
			await at.done();
		}
	}
});

test("what counts as the network", () => {
	assert.equal(connectionLoss("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"), "offline");
	assert.equal(connectionLoss("Connection error.: connect ENETUNREACH 104.18.32.47:443"), "offline");
	assert.equal(connectionLoss("Connection error.: read ECONNRESET"), "dropped");
	assert.equal(connectionLoss("fetch failed: connect ECONNREFUSED 127.0.0.1:11434"), undefined);
	assert.equal(connectionLoss("502 upstream: getaddrinfo ENOTFOUND inner.example"), undefined);
	assert.equal(connectionLoss('{"detail":"Bad Request"}'), undefined);
	assert.match(waitingWords(OFFLINE), /goes on by itself/);
	assert.match(plainError(OFFLINE), /^The connection to chatgpt\.com was lost/);
	assert.equal(plainError('{"detail":"Bad Request"}'), "The model request failed: Bad Request");
	assert.match(plainError("API Error: rejected zero-turn history replay"), /Claude Code is too old/);
});

test("ChatGPT's bare 400 to a compressed request is sent once more, plain; no other answer is", async () => {
	const text = JSON.stringify({ input: "hello" });
	const run = async (status: number, said: string, encoding: string | undefined, always = false) => {
		const sent: { body: unknown; encoding: string | null }[] = [];
		const send = plainResend((async (_url: unknown, init: RequestInit) => {
			sent.push({ body: init.body, encoding: new Headers(init.headers).get("content-encoding") });
			return sent.length === 1 || always ? new Response(said, { status }) : new Response("fine");
		}) as typeof fetch);
		const body = encoding === "zstd" ? new Uint8Array(zstdCompressSync(text)) : text;
		const response = await send("https://chatgpt.com/", { method: "POST", body, headers: encoding === undefined ? {} : { "content-encoding": encoding } });
		return { sent, answer: await response.text() };
	};
	const again = await run(400, '{"detail":"Bad Request"}', "zstd");
	assert.equal(again.sent.length, 2);
	assert.equal(again.sent[1]!.encoding, null);
	assert.equal(Buffer.from(again.sent[1]!.body as Uint8Array).toString(), text);
	assert.equal(again.answer, "fine");
	assert.equal((await run(400, '{"detail":"Bad Request"}', "zstd", true)).sent.length, 2, "once only");
	const other = await run(400, '{"detail":"Unsupported model"}', "zstd");
	assert.deepEqual([other.sent.length, other.answer], [1, '{"detail":"Unsupported model"}']);
	assert.equal((await run(400, '{"detail":"Bad Request"}', undefined)).sent.length, 1);
	assert.equal((await run(500, '{"detail":"Bad Request"}', "zstd")).sent.length, 1);
});

const SILENT = "Claude Code stream timed out";
test("a silent Claude is waited for while its address cannot be reached, and goes on by itself", { timeout: 20_000 }, async () => {
	const { ran, registry } = counting();
	const probing = { retry: { baseDelayMs: 5, wait: async (...args: Parameters<typeof waitOrProbe>) => { const said = await waitOrProbe(args[0], args[1], async () => "connect ETIMEDOUT api.anthropic.com"); return said && { ...said, ms: 40 }; } } };
	const at = await chatStore([fauxAssistantMessage([fauxToolCall("work", {})], { stopReason: "toolUse" }), ...Array.from({ length: 9 }, () => lost(SILENT)), fauxAssistantMessage("Done.")], registry, probing);
	try {
		const id = await at.store.send(undefined, "Work.");
		const waiting = await at.view(id, (view) => view.turns.at(-1)?.waiting !== undefined);
		assert.match(waiting.turns.at(-1).waiting, /^Waiting for the connection\. This goes on by itself/);
		const done = await at.view(id, (view) => view.busy === false && view.turns.at(-1)?.answer !== undefined);
		assert.equal(done.turns.at(-1).answer.text, "Done.");
		assert.equal(ran.times, 1);
	} finally {
		await at.done();
	}
});

test("a silent Claude that can be reached keeps the ordinary tries, then says it was not finished", { timeout: 20_000 }, async () => {
	const at = await chatStore(Array.from({ length: 12 }, () => lost(SILENT)), undefined, { retry: { baseDelayMs: 5, wait: (...args: Parameters<typeof waitOrProbe>) => waitOrProbe(args[0], args[1], async () => undefined) } });
	try {
		const id = await at.store.send(undefined, "Hello.");
		const ended = await at.view(id, (view) => view.busy === false && view.turns.at(-1)?.error !== undefined);
		assert.equal(at.faux.state.callCount, 4);
		assert.match(ended.turns.at(-1).error, /stopped answering before this was finished/);
	} finally {
		await at.done();
	}
});

test("only Claude's address is tried, and only for a failure that leaves it open", async () => {
	let probes = 0;
	const down = async () => ((probes += 1), "connect ETIMEDOUT");
	const failed = (errorMessage: string, provider: string) => ({ stopReason: "error" as const, errorMessage, provider });
	assert.equal((await waitOrProbe(failed("write EPIPE", "claude-code-2"), 1, down))?.free, true);
	assert.equal(probes, 1);
	assert.equal((await waitOrProbe(failed("write EPIPE", "openai-codex"), 1, down))?.free, false);
	assert.equal((await waitOrProbe(failed(OFFLINE, "claude-code"), 1, down))?.free, true);
	assert.equal(await waitOrProbe(failed("503 overloaded", "claude-code"), 1, down), undefined);
	assert.equal(probes, 1);
});

test("an address that takes no connection is not reached; one that answers, even wrongly, is", async () => {
	const server = createServer((socket) => socket.end("no")).listen(0, "127.0.0.1");
	await new Promise((resolve) => server.once("listening", resolve));
	const port = (server.address() as { port: number }).port;
	const answered = await unreachable("127.0.0.1", port, 2000);
	server.close();
	assert.equal(answered, undefined);
	assert.match((await unreachable("nowhere.invalid", 443, 3000)) ?? "", /ENOTFOUND|EAI_AGAIN/);
	assert.match((await unreachable("192.0.2.1", 443, 300)) ?? "", /ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/);
});
