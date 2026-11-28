// How a message meets work under way (`chat.send`'s whenBusy, whenIdle and onAbort, `ChatStore.send` in chats.ts),
// over a real Harness with the faux model: a steer is read by the work, a follow-up is a turn of its own after it,
// reject refuses, and Stop gives back only what it should. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai";

import { chatStore } from "./chat-store.fixture.ts";

/** A reply that waits until `release` is called, so the conversation stays busy meanwhile. */
function held(text: string): { step: FauxResponseStep; release: () => void } {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	return { step: async () => (await gate, fauxAssistantMessage(text)), release };
}

test("a follow-up waits for the work, then is a turn of its own, answered by the next run", { timeout: 20_000 }, async () => {
	const first = held("first answer");
	const { store, view, done } = await chatStore([first.step, fauxAssistantMessage("second answer")]);
	try {
		const id = await store.send(undefined, "start");
		await view(id, (value) => value.busy);
		await store.send(id, "after that", undefined, [], undefined, {}, "ui:next", { whenBusy: "followUp" });
		const waiting = await view(id, (value) => value.turns.length === 2);
		assert.equal(waiting.turns[1].id, "said:ui:next");
		assert.equal(waiting.turns[1].queued, true);
		assert.equal(waiting.turns[0].steps.some((step: { kind: string }) => step.kind === "note"), false, "not a steer of the first turn");
		first.release();
		const answered = await view(id, (value) => !value.busy && value.turns.length === 2 && value.turns[1].answer !== undefined);
		assert.equal(answered.turns[0].answer.text, "first answer");
		assert.equal(answered.turns[1].text, "after that");
		assert.equal(answered.turns[1].answer.text, "second answer");
		assert.equal(answered.turns[1].queued, undefined);
	} finally {
		await done();
	}
});

test("the default still steers: the message is a note of the work under way", { timeout: 20_000 }, async () => {
	const first = held("first answer");
	const { store, view, done } = await chatStore([first.step, fauxAssistantMessage("steered answer")]);
	try {
		const id = await store.send(undefined, "start");
		await view(id, (value) => value.busy);
		await store.send(id, "also this", undefined, [], undefined, {}, "ui:steer");
		const steering = await view(id, (value) => value.turns[0].steps.some((step: { id: string }) => step.id === "note:ui:steer"));
		assert.equal(steering.turns.length, 1);
		first.release();
		await view(id, (value) => !value.busy);
	} finally {
		await done();
	}
});

test("reject refuses while busy, whenIdle reject refuses while idle", { timeout: 20_000 }, async () => {
	const first = held("first answer");
	const { store, view, done } = await chatStore([first.step]);
	try {
		await assert.rejects(store.send(undefined, "nothing works", undefined, [], undefined, {}, undefined, { whenIdle: "reject" }));
		const id = await store.send(undefined, "start");
		await view(id, (value) => value.busy);
		await assert.rejects(store.send(id, "not now", undefined, [], undefined, {}, "ui:no", { whenBusy: "reject" }));
		first.release();
		const idle = await view(id, (value) => !value.busy);
		assert.equal(idle.turns.length, 1, "nothing was placed for the refused message");
		await assert.rejects(store.send(id, "only while busy", undefined, [], undefined, {}, "ui:idle", { whenIdle: "reject" }));
	} finally {
		await done();
	}
});

test("Stop gives back a queued follow-up, and keeps one sent with onAbort keep for the next run", { timeout: 20_000 }, async () => {
	const first = held("never");
	const { store, view, done } = await chatStore([first.step, fauxAssistantMessage("kept answer")]);
	try {
		const id = await store.send(undefined, "start");
		await view(id, (value) => value.busy);
		await store.send(id, "give me back", undefined, [], undefined, {}, "ui:back", { whenBusy: "followUp" });
		await store.send(id, "from another agent", undefined, [], undefined, {}, "ui:kept", { whenBusy: "followUp", onAbort: "keep" });
		// The held reply does not hear the abort: it is let go while Stop waits for the run to end.
		const stopping = store.stop(id);
		setTimeout(first.release, 50);
		const back = await stopping;
		assert.equal(back.text, "give me back", "only the withdrawable message comes back");
		const stopped = await view(id, (value) => !value.busy);
		assert.ok(stopped.turns.some((turn: { id: string }) => turn.id === "said:ui:kept"), "the kept message still shows");
		assert.ok(!stopped.turns.some((turn: { id: string }) => turn.id === "said:ui:back"));
		// The next message places the kept one, and that run answers it.
		await store.send(id, "next", undefined, [], undefined, {}, "ui:after");
		const answered = await view(id, (value) => !value.busy && value.turns.some((turn: { id: string; answer?: unknown }) => turn.id === "said:ui:kept"  && !(turn as { queued?: boolean }).queued));
		assert.ok(answered.turns.some((turn: { id: string }) => turn.id === "said:ui:kept"));
	} finally {
		await done();
	}
});
