import assert from "node:assert/strict";
import { test } from "node:test";
import finish from "../../seed/brain/finish.mjs";

test("only the chat writing the working task is asked to continue", async () => {
	let yieldChat!: (args: { chat: number; space: string }) => Promise<string | undefined>;
	finish({
		onYield(fn: typeof yieldChat) { yieldChat = fn; },
		call(method: string) { return method === "data.get" ? { status: "working" } : { by: "agent:7" }; },
	});
	assert.equal(await yieldChat({ chat: 8, space: "sample" }), undefined);
	assert.match(await yieldChat({ chat: 7, space: "sample" }) ?? "", /working/);
});
