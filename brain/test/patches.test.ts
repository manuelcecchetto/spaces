// The ledger (brain/src/patches.ts) and the window's `applyPatch` (seed/lib/turns.js) together, on synthetic
// conversations that change at random for thousands of revisions: windows that ask after every change, after
// several, or from another run of the brain always end with the brain's turns, and turns that did not change keep
// the window's objects. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { applyPatch } from "../../seed/lib/turns.js";
import { EPOCH, Ledger, type Patch, type Viewed } from "../src/patches.ts";

type Step = { id: string; kind: string; text?: string; output?: string; status?: string };
type Turn = { id: string; text: string; live: boolean; answer?: { id: string; text: string }; usage: { output: number }; steps: Step[] };
type View = { busy: boolean; context: { used: number } | null; question: null | { id: string }; turns: Turn[] };

/** A small seeded random source, so a failure can be run again. */
function random(seed: number) {
	let state = seed >>> 0 || 1;
	const next = () => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return (state >>> 0) / 2 ** 32;
	};
	return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T };
}

let made = 0;
const step = (r: ReturnType<typeof random>): Step => {
	const id = `s${++made}`;
	const kind = r.pick(["tool", "tool", "tool", "text", "thinking", "note"]);
	return kind === "tool"
		? { id, kind, status: "running", output: "" }
		: { id, kind, text: "x".repeat(r.int(40)) };
};
const turn = (r: ReturnType<typeof random>): Turn => ({
	id: `t${++made}`,
	text: "asked",
	live: true,
	usage: { output: 0 },
	steps: Array.from({ length: r.int(4) }, () => step(r)),
});

/** One change, as a run of the agent makes them: mostly the newest step of the newest turn. */
function change(view: View, r: ReturnType<typeof random>): View {
	const v = structuredClone(view);
	const last = v.turns.at(-1);
	const roll = r.next();
	if (last === undefined || roll < 0.04) v.turns.push(turn(r));
	else if (roll < 0.3) last.steps.push(step(r));
	else if (roll < 0.6 && last.steps.length > 0) {
		const s = last.steps.at(-1) as Step;
		if (s.kind === "tool") ((s.output = `${s.output ?? ""}${"o".repeat(r.int(200))}`), (s.status = r.pick(["running", "done", "failed"])));
		else s.text = `${s.text ?? ""}more`;
	} else if (roll < 0.66 && v.turns.length > 0) {
		// An older step changes: a tool call done long after it started.
		const t = r.pick(v.turns);
		if (t.steps.length > 0) (r.pick(t.steps) as Step).status = "done";
	} else if (roll < 0.72) last.answer = { id: `a${last.id}`, text: `${last.answer?.text ?? ""}word ` };
	else if (roll < 0.76) last.live = !last.live;
	else if (roll < 0.8) last.usage.output += r.int(100);
	else if (roll < 0.84 && last.steps.length > 0) last.steps.splice(r.int(last.steps.length) + 0, r.int(3));
	else if (roll < 0.86) v.turns.splice(r.int(v.turns.length + 1));
	else if (roll < 0.87) v.turns = [turn(r)];
	else if (roll < 0.92) v.busy = !v.busy;
	else if (roll < 0.96) v.context = r.next() < 0.2 ? null : { used: r.int(200_000) };
	else v.question = v.question === null ? { id: `q${++made}` } : null;
	return v;
}

/** What the brain would publish: the view as it changes, numbered as `topics.ts` numbers it. */
function run(seed: number, revisions: number, onRevision: (view: View, rev: number, ledger: Ledger) => void) {
	const r = random(seed);
	const ledger = new Ledger();
	let view: View = { busy: false, context: null, question: null, turns: [] };
	let rev = 1;
	ledger.update(view as unknown as Viewed, rev);
	onRevision(view, rev, ledger);
	for (let i = 0; i < revisions; i++) {
		const next = r.next() < 0.1 ? view : change(view, r);
		if (ledger.update(next as unknown as Viewed, rev + 1)) rev += 1;
		else assert.equal(JSON.stringify(next), JSON.stringify(view), "a change was not noticed");
		view = next;
		onRevision(view, rev, ledger);
	}
}

/** A window following the chat: asks with what it has, applies the answer, and asks again from scratch when it does not fit. */
class Window {
	turns: Turn[] = [];
	fields: Record<string, unknown> = {};
	rev = 0;
	epoch: string | undefined = undefined;
	bytes = 0;
	asked = 0;
	/** Times a patch did not fit and the whole conversation was asked for: never, while the window keeps up. */
	refetched = 0;
	ask(ledger: Ledger) {
		this.asked += 1;
		let patch: Patch = JSON.parse(JSON.stringify(ledger.since(this.rev, this.epoch)));
		this.bytes += JSON.stringify(patch).length;
		let applied = applyPatch(this.turns, patch);
		if (applied === undefined) {
			this.refetched += 1;
			patch = JSON.parse(JSON.stringify(ledger.since(0, undefined)));
			applied = applyPatch(this.turns, patch);
			assert.ok(applied, "a full patch always fits");
		}
		const before = this.turns;
		this.turns = applied.turns as Turn[];
		for (let i = 0; i < this.turns.length; i++)
			if (!applied.changed.includes(i) && !patch.full) assert.equal(this.turns[i], before[i], `turn ${i} was not changed and is a new object`);
		this.fields = patch.fields as Record<string, unknown>;
		this.rev = patch.rev;
		this.epoch = patch.epoch;
	}
}

const same = (window: Window, view: View, why: string) => {
	assert.deepEqual(window.turns, view.turns, why);
	const { turns: _turns, ...fields } = view;
	assert.deepEqual(window.fields, fields, why);
};

test("a window that asks after every revision has the brain's view", () => {
	for (let seed = 1; seed <= 40; seed++) {
		const window = new Window();
		run(seed, 500, (view, _rev, ledger) => {
			window.ask(ledger);
			same(window, view, `seed ${seed}`);
		});
		assert.equal(window.refetched, 0, `seed ${seed}`);
	}
});

test("a window that asks after several revisions, or every few hundred milliseconds, has the brain's view", () => {
	for (let seed = 1; seed <= 40; seed++) {
		const r = random(seed * 7919);
		const window = new Window();
		let wait = 0;
		let last: { view: View; ledger: Ledger } | undefined;
		run(seed, 800, (view, _rev, ledger) => {
			last = { view, ledger };
			if (wait-- > 0) return;
			wait = r.int(12);
			window.ask(ledger);
			same(window, view, `seed ${seed}`);
		});
		if (last !== undefined) {
			window.ask(last.ledger);
			same(window, last.view, `seed ${seed}, at the end`);
		}
		assert.equal(window.refetched, 0, `seed ${seed}`);
	}
});

test("a window of another run of the brain, or ahead of it, gets everything", () => {
	run(3, 200, (view, rev, ledger) => {
		for (const [since, epoch] of [
			[rev, "another run"],
			[rev + 5, EPOCH],
			[0, EPOCH],
			[rev, undefined],
		] as const) {
			const patch = ledger.since(since, epoch);
			assert.equal(patch.full, true);
			const applied = applyPatch([{ id: "stale", steps: [] }], JSON.parse(JSON.stringify(patch)));
			assert.ok(applied);
			assert.deepEqual(applied.turns, view.turns);
		}
	});
});

test("a window up to date is sent no turns", () => {
	run(5, 300, (_view, rev, ledger) => {
		const patch = ledger.since(rev, EPOCH);
		assert.equal(patch.full, false);
		assert.deepEqual(patch.turns, []);
	});
});

test("a patch that does not fit what the window has is refused, not applied", () => {
	const patch: Patch = { epoch: EPOCH, rev: 9, full: false, length: 2, fields: {}, turns: [{ at: 1, length: 3, steps: [[2, { id: "x" }]] }] };
	assert.equal(applyPatch([{ steps: [] }], patch as never), undefined, "a turn the window lacks, sent without its fields");
	const holes: Patch = { ...patch, turns: [{ at: 0, length: 3, steps: [[2, { id: "x" }]] }], length: 1 };
	assert.equal(applyPatch([{ steps: [] }], holes as never), undefined, "steps the window lacks");
});

test("while the agent works on a long turn, a window is sent its newest steps, not the conversation", () => {
	const r = random(11);
	const ledger = new Ledger();
	const output = "o".repeat(4000);
	const view: View = {
		busy: true,
		context: null,
		question: null,
		turns: Array.from({ length: 3 }, (_, t) => ({
			id: `t${t}`,
			text: "asked",
			live: t === 2,
			usage: { output: 0 },
			steps: Array.from({ length: 80 }, (_, s) => ({ id: `t${t}s${s}`, kind: "tool", status: "done", output })),
		})),
	};
	let rev = 1;
	ledger.update(view, rev);
	const window = new Window();
	window.ask(ledger);
	const whole = window.bytes;
	let current = view;
	for (let i = 0; i < 100; i++) {
		current = structuredClone(current);
		const live = current.turns[2] as Turn;
		if (i % 5 === 0) live.steps.push({ id: `n${i}`, kind: "tool", status: "running", output: "" });
		else (live.steps.at(-1) as Step).output += "o".repeat(r.int(300));
		ledger.update(current, ++rev);
		const before = window.bytes;
		window.ask(ledger);
		assert.ok(window.bytes - before < 6000, `revision ${rev} sent ${window.bytes - before} bytes`);
	}
	same(window, current, "after the work");
	assert.equal(window.refetched, 0);
	assert.ok(whole > 900_000, `the whole conversation is ${whole} bytes`);
});
