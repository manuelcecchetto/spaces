// What the brain hands the window for the kernel's native capabilities: a look's steps of input and its phone stage
// (`host/stage`, played by `src/kernel.rs`), a notification's sound, thread, buttons and reply (`host/notify`, posted by
// `src/notify.rs`), and the answers that come back. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SPACES_HOME = mkdtempSync(join(tmpdir(), "kernel-native-"));
const { checkSteps, look, looked, MOST_STEPS, PHONE } = await import("../src/look.ts");
const { extraOf, notificationAnswered, notify } = await import("../src/updates.ts");
const { current, publish } = await import("../src/topics.ts");

test("a look's steps and phone go to the stage, and a wrong step is refused before anything is drawn", async () => {
	assert.equal(checkSteps([{ type: "click", x: 10, y: 20 }, { type: "wait", ms: 200 }, { type: "text", text: "milk" }]), undefined);
	assert.match(checkSteps([{ type: "click" }, { type: "launch" }]) ?? "", /Step 2/);
	assert.match(checkSteps([null]) ?? "", /Step 1/);
	assert.match(checkSteps(Array.from({ length: MOST_STEPS + 1 }, () => ({ type: "move" }))) ?? "", /at most/);

	publish("window", { width: 1280, height: 800 });
	const steps = [{ type: "move", x: 40, y: 60 }, { type: "click", x: 40, y: 60 }];
	const taking = look("diet", undefined, undefined, false, { steps, phone: true });
	// The host is asked on the next turn of the queue.
	await new Promise((resolve) => setTimeout(resolve, 10));
	const asked = current("host/stage").value as { n: number; width: number; height: number; phone?: boolean; steps?: unknown[] };
	assert.equal(asked.phone, true);
	assert.deepEqual(asked.steps, steps);
	assert.equal(asked.width, PHONE.width, "a phone stage is an iPhone wide");
	assert.equal(asked.height, PHONE.height);
	looked(asked.n, { error: "stopped by the test" });
	await assert.rejects(taking, /stopped by the test/);

	// A look with neither, as before: nothing more is asked of the stage.
	const plain = look("diet");
	await new Promise((resolve) => setTimeout(resolve, 10));
	const before = current("host/stage").value as { n: number; phone?: boolean; steps?: unknown[]; width: number };
	assert.equal("phone" in before || "steps" in before, false);
	assert.equal(before.width, 1280 - 264 - 8, "as wide as the person's sheet");
	looked(before.n, { error: "done" });
	await assert.rejects(plain);
});

test("a notification carries a sound, a thread, a level, buttons and a tag only when asked, and answers come back", () => {
	assert.deepEqual(extraOf({ title: "x" }), {}, "nothing extra unless given");
	const extra = extraOf({
		sound: "Glass",
		thread: "diet",
		level: "passive",
		tag: "q-7",
		actions: [{ id: "yes", title: "Approve" }, { id: "say", title: "Reply", reply: true }, { id: "", title: "no id" }, { id: "x" }, 7],
	});
	assert.deepEqual(extra, { sound: "Glass", thread: "diet", level: "passive", tag: "q-7", actions: [{ id: "yes", title: "Approve" }, { id: "say", title: "Reply", reply: true }] });
	assert.equal(extraOf({ sound: "../../evil.aiff" }).sound, undefined, "a sound is a name, never a path");
	assert.equal(extraOf({ level: "critical" }).level, undefined, "only the levels the app may use");
	assert.equal(extraOf({ actions: Array.from({ length: 9 }, (_, i) => ({ id: `a${i}`, title: "A" })) }).actions?.length, 4);

	notify("diet", "Lunch logged", "640 kcal", undefined, undefined, {}, extra);
	notify("diet", "Plain", "as before");
	const items = (current("host/notify").value as { items: Record<string, unknown>[] }).items;
	const [asked, plain] = items.slice(-2);
	assert.equal(asked.sound, "Glass");
	assert.deepEqual(asked.actions, extra.actions);
	assert.equal(asked.tag, "q-7");
	for (const key of ["sound", "thread", "level", "actions", "tag"]) assert.equal(key in plain, false, `a plain one has no ${key}`);

	notificationAnswered({ space: "diet", action: "say", reply: "make it 600", tag: "q-7" });
	notificationAnswered({ space: "diet", action: "" });
	const answered = current("notifications/answered").value as { n: number; items: { action: string; reply?: string; tag?: string }[] };
	assert.equal(answered.n, 1, "an answer without an action is not one");
	assert.deepEqual({ action: answered.items[0].action, reply: answered.items[0].reply, tag: answered.items[0].tag }, { action: "say", reply: "make it 600", tag: "q-7" });
});

test("synthetic homes retain chat alerts for inspection without desktop banners", () => {
	const before = current("host/notify").rev;
	const all = current("notifications/all").rev;
	const old = process.env.SPACES_DEV_MODEL;
	try {
		process.env.SPACES_DEV_MODEL = "1";
		notify("", "Finished", "Test", 42);
		assert.equal(current("host/notify").rev, before);
		assert.notEqual(current("notifications/all").rev, all);
	} finally {
		if (old === undefined) delete process.env.SPACES_DEV_MODEL;
		else process.env.SPACES_DEV_MODEL = old;
	}
});
