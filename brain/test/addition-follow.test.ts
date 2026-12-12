// After restart the list is stored but its topic has not been read in this brain yet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { addition } from "../src/additions.ts";
import { getData, loadData } from "../src/data.ts";
import { follow, provideStore } from "../src/topics.ts";

test("an addition following a stored list first must not leave fresh views with null", async (t) => {
	const key = "basket/items";
	const topic = `data/${key}`;
	const rows = [{ id: "one" }, { id: "two" }];
	const harness = { snapshot: async () => ({ value: rows }) } as unknown as Parameters<typeof getData>[0];
	provideStore(async (name) => {
		assert.equal(name, topic);
		await loadData(harness, key, context);
	});
	const { brain, stops } = addition("basket", true);
	t.after(() => { for (const stop of stops) stop(); });
	const first = await new Promise((resolve) => brain.follow(topic, resolve));
	const stored = await getData(harness, key, context);
	assert.deepEqual((await follow(topic, 0)).value, stored);
	assert.deepEqual(first, stored);
});
