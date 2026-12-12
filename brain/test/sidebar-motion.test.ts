// Thousands of rows sharing a render need just one wakeup per interval, never one per row.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hooks = registerHooks({ resolve(name, context, next) {
	if (name === "host") return { url: "data:text/javascript,export const reducedMotion = () => false", shortCircuit: true };
	return next(name, context);
} });
const motion = await import(new URL("../../seed/motion.js", import.meta.url).href);
hooks.deregister();

function view() {
	const pending: ((cx: any) => void)[] = [];
	const cx = {
		calls: 0,
		notify() { cx.calls++; },
		timer: { after(_ms: number, wake: (cx: any) => void) { pending.push(wake); } },
	};
	return { cx, pending, tick() { for (const fn of pending.splice(0)) fn(cx); } };
}

test("row entrances share a timer within a render, not across views", () => {
	const a = view(), b = view();
	for (let i = 0; i < 5000; i++) motion.arrived(`row-${i}`, a.cx);
	motion.arrived("label", b.cx);
	assert.equal(a.pending.length, 1);
	assert.equal(b.pending.length, 1);
	a.tick();
	assert.equal(a.cx.calls, 1);
	assert.equal(b.cx.calls, 0);
	motion.arrived("next", a.cx);
	assert.equal(a.pending.length, 1);
});

test("tweening marks share a tick but each still reaches its target", () => {
	const a = view();
	let now = Date.now();
	const clock = Date.now;
	Date.now = () => now;
	try {
		for (let i = 1; i <= 5000; i++) assert.equal(motion.tween(`bar-${i}`, i, a.cx), 0);
		assert.equal(a.pending.length, 1);
		a.tick();
		now += 24;
		assert.ok(motion.tween("bar-1", 1, a.cx) > 0);
		assert.equal(a.pending.length, 1);
		a.tick();
		now += 500;
		assert.equal(motion.tween("bar-1", 1, a.cx), 1);
		assert.equal(a.pending.length, 0);
	} finally { Date.now = clock; }
});
