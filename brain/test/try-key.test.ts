// A pasted key is tried before it shows as connected (`tryKey` in providers.ts): a refused key is signed out again
// with words that say what to do; any other failure (offline) keeps it. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

const { tryKey } = await import("../src/providers.ts");

const host = (reply: { stopReason: string; errorMessage?: string } | Error) => {
	const seen = { loggedOut: false, model: "" };
	const models = {
		refresh: async () => undefined,
		getAvailable: async () => [
			{ id: "big", cost: { input: 15, output: 75 } },
			{ id: "small", cost: { input: 0.25, output: 1 } },
		],
		completeSimple: async (model: { id: string }) => {
			seen.model = model.id;
			if (reply instanceof Error) throw reply;
			return reply;
		},
		logout: async () => void (seen.loggedOut = true),
	};
	return { host: { models } as never, seen };
};

test("a key the provider refuses is signed out, and the person is told what to do", async () => {
	const { host: h, seen } = host({ stopReason: "error", errorMessage: '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}' });
	await assert.rejects(tryKey(h, "anthropic"), /^Error: The key was refused \(401 .*\)\. Copy it again from the provider's site, whole, and add it again\.$/);
	assert.equal(seen.loggedOut, true);
	assert.equal(seen.model, "small", "the cheapest model is asked");
});

test("a good key, or a failure that is not about the key, keeps it", async () => {
	for (const reply of [{ stopReason: "stop" }, { stopReason: "length" }, { stopReason: "error", errorMessage: "fetch failed: getaddrinfo ENOTFOUND api.anthropic.com" }, new Error("socket hang up")]) {
		const { host: h, seen } = host(reply);
		await tryKey(h, "anthropic");
		assert.equal(seen.loggedOut, false, JSON.stringify(reply));
	}
});
