import assert from "node:assert/strict";
import { test } from "node:test";
import { REFRESH_PULL, RefreshPull } from "../../seed/lib/pull-refresh.js";

type Event = Parameters<RefreshPull["step"]>[0];

function drag() {
	const pull = new RefreshPull();
	// The content gets every packet first. The outer handler only gets what the scroller didn't use.
	const step = (phase: Event["touch_phase"], y: number, { x = 0, scrolled = false, wheel = false } = {}) => {
		const event = { touch_phase: phase, delta: { x, y }, position: { x: 0, y: 0 }, delta_lines: wheel ? { x, y } : undefined };
		return pull.step(event, false) ?? (scrolled ? undefined : pull.step(event, true));
	};
	return { pull, step };
}

test("top pull runs once, on release, and ignores coasting", () => {
	const { pull, step } = drag();
	assert.equal(step("started", REFRESH_PULL - 1), "hold");
	assert.equal(step("moved", 1), "hold");
	assert.equal(pull.distance, REFRESH_PULL);
	assert.equal(step("ended", 0), "refresh");
	assert.equal(step("moved", REFRESH_PULL * 2), undefined);
	assert.equal(step("ended", 0), undefined);
	assert.equal(pull.distance, 0);
});

test("counts only the drag past the top even when the gesture started in the list", () => {
	const { pull, step } = drag();
	assert.equal(step("started", 40, { scrolled: true }), undefined);
	assert.equal(step("moved", REFRESH_PULL * 2, { scrolled: true }), undefined);
	assert.equal(pull.distance, 0);
	assert.equal(step("moved", 12), "hold");
	assert.equal(pull.distance, 12);
	assert.equal(step("ended", 1), "hold");
	assert.equal(pull.distance, 0);
});

test("a reversal below the threshold, an interrupted pull, or a page change never refreshes", () => {
	const { pull, step } = drag();
	assert.equal(step("started", REFRESH_PULL + 10), "hold");
	assert.equal(step("moved", -12), "hold");
	assert.equal(step("ended", 0), "hold");
	assert.equal(step("started", REFRESH_PULL + 1), "hold");
	assert.equal(step("cancelled", 0), "hold");
	assert.equal(step("started", REFRESH_PULL + 1), "hold");
	pull.reset();
	assert.equal(step("ended", 0), undefined);
	assert.equal(pull.distance, 0);
});

test("horizontal and wheel packets never start a pull", () => {
	const { pull, step } = drag();
	for (const options of [{ x: 90 }, { wheel: true }]) {
		assert.equal(step("started", REFRESH_PULL * 2, options), undefined);
		assert.equal(step("moved", REFRESH_PULL * 2, options), undefined);
		assert.equal(step("ended", 0, options), undefined);
	}
	assert.equal(pull.distance, 0);
});
