// What draws a view again: a message of its own, and a topic whose change it draws. Nothing else.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { setImmediate as turn } from "node:timers/promises";
import { test } from "node:test";

const stubs: Record<string, string> = {
	brain: "export const call = (...args) => globalThis.redrawCall(...args)",
	bus: "export const after = (n) => globalThis.redrawAfter(n), post = () => {}",
	host: "export const phone = () => null, photos = () => {}, menu = () => {}, share = () => {}, save = () => {}, open = () => {}",
};
const hooks = registerHooks({ resolve(specifier, context, next) {
	const stub = stubs[specifier];
	return stub ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true } : next(specifier, context);
} });
const bus = await import(new URL("../../seed/lib/bus.js?redraws", import.meta.url).href);
const seed = await import(new URL("../../seed/lib/brain.js?redraws", import.meta.url).href);
hooks.deregister();
const host = globalThis as any;
function context() {
	const cx = { draws: 0, notify() { cx.draws++; }, spawn(fn: (cx: any) => Promise<void>) { void fn(cx); return { cancel() {} }; }, sleep: () => turn() };
	return cx;
}

test("a listener draws its view again for its own messages only", async () => {
	const waits: ((value: any) => void)[] = [];
	host.redrawAfter = () => new Promise((resolve) => waits.push(resolve));
	const cx = context();
	const heard: unknown[] = [];
	bus.on(cx, "open", (value: unknown) => heard.push(value));
	waits.shift()!({ n: 1, recent: [] });
	await turn();
	waits.shift()!({ n: 2, recent: [{ n: 2, name: "typing", value: true }] });
	await turn();
	assert.deepEqual([heard, cx.draws], [[], 0]);
	waits.shift()!({ n: 4, recent: [{ n: 2, name: "typing" }, { n: 3, name: "open", value: "garden" }, { n: 4, name: "typing" }] });
	await turn();
	assert.deepEqual([heard, cx.draws], [["garden"], 1]);
});

test("a follower that answers SAME is not drawn, and goes on following", async () => {
	const calls: { args: any; resolve(value: any): void }[] = [];
	host.redrawCall = (_method: string, args: any) => new Promise((resolve) => calls.push({ args, resolve }));
	const cx = context();
	let shown = "";
	const stop = seed.follow(cx, "remote/devices", (value: { name: string }) => {
		if (value.name === shown) return seed.SAME;
		shown = value.name;
	});
	calls[0].resolve({ value: { name: "Phone", seen: 1 }, rev: 1 });
	await turn();
	calls[1].resolve({ value: { name: "Phone", seen: 2 }, rev: 2 });
	await turn();
	assert.equal(cx.draws, 1);
	calls[2].resolve({ value: { name: "Tablet", seen: 3 }, rev: 3 });
	await turn();
	assert.deepEqual([shown, cx.draws, calls[3].args.rev], ["Tablet", 2, 3]);
	stop.cancel();
});
