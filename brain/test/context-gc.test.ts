// The agent's `compact_context` (`context-gc.ts`): what the summarizer is told, and that it asks
// the conversation for a manual compaction. Run: `node --test brain/test/*.test.ts`. The whole loop, with Durable
// summarizing and placing the summary while the run goes on, is the dev model's "synthetic compact 12 60000".
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";

import { type Checkpoint, contextGc, instructions, TOOL } from "../src/context-gc.ts";

const checkpoint: Checkpoint = {
	completed_phase: "Read the failing CI log and found the flaky test",
	next_focus: "Fix tests/login.spec.ts and push",
	keep: ["branch fix/login", "the flake is a race in waitForSession"],
	open_loops: ["review thread on auth.ts"],
	ruled_out: ["not the cache layer"],
	verification: ["npm test -- login passes 20/20 locally"],
};

test("the summarizer is told every part of the checkpoint", () => {
	const told = instructions(checkpoint);
	assert.match(told, /^This compaction was requested at a semantic phase boundary/);
	assert.ok(told.includes(`Completed phase: ${checkpoint.completed_phase}`));
	assert.ok(told.includes(`Next focus: ${checkpoint.next_focus}`));
	for (const line of [...checkpoint.keep, ...(checkpoint.open_loops ?? []), ...(checkpoint.ruled_out ?? []), ...checkpoint.verification])
		assert.ok(told.includes(`- ${line}`), line);
});

test("parts left out are said to be none, not dropped silently", () => {
	const told = instructions({ ...checkpoint, open_loops: undefined, ruled_out: [] });
	assert.ok(told.includes("Open loops: none recorded"));
	assert.ok(told.includes("Investigated or ruled out: none recorded"));
});

/** The tool with a harness and a call that record what it was asked. */
function setup(options: { compacting?: boolean; open?: boolean } = {}) {
	const asked: string[] = [];
	const harness = {
		conversation: async () =>
			options.open === false ? undefined : { compact: async (told: string) => (asked.push(told), 1) },
	} as unknown as Harness;
	const tool = contextGc(() => harness).tools?.find((one) => one.name === TOOL);
	assert.ok(tool?.execute);
	const api = {
		conversationId: 7,
		snapshot: async () => (options.compacting ? { compactions: [{ taskId: 3 }] } : {}),
	};
	const run = async () => {
		const result = (await tool.execute(checkpoint as never, api as never, {} as Context)) as { output: { text: string }[] };
		return result.output[0]?.text ?? "";
	};
	return { asked, run };
}

test("a call asks the conversation to compact, with the checkpoint as instructions, and says to go on", async () => {
	const { asked, run } = setup();
	const said = await run();
	assert.deepEqual(asked, [instructions(checkpoint)]);
	assert.match(said, /Go on with next_focus/);
});

test("a call while a compaction is under way asks for no second one", async () => {
	const { asked, run } = setup({ compacting: true });
	assert.match(await run(), /already under way/);
	assert.deepEqual(asked, []);
});

test("a closed conversation compacts nothing", async () => {
	for (const options of [{ open: false }]) {
		const { asked, run } = setup(options);
		await run();
		assert.deepEqual(asked, [], JSON.stringify(options));
	}
});
