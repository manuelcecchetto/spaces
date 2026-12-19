// Real connected view; hold draw replies to inspect the frame between a write and the replacement ticket.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { runInNewContext } from "node:vm";

function windowUnderTest() {
	const source = ["edit-requests", "connected"].map(file =>
		readFileSync(new URL(`../../seed/lib/${file}.js`, import.meta.url), "utf8")).join("\n");
	const calls: { action?: string; resolve: (value: unknown) => void; reject: () => void }[] = [];
	let changed: Function;
	let online = true;
	const cx = { spawn: (fn: Function) => fn(cx), notify() {}, theme: () => ({ is_dark: true }) };
	const Space = runInNewContext(source.replace(/^import .*;$/gm, "").replace(/^export /gm, "") + "\nConnectedSpace", {
		View: class {}, linked: () => online, away: () => false,
		InputState: { new: () => ({ set_value() {} }) }, button: (options: object) => options,
		settingsGroup: (_: unknown, rows: object[]) => ({ rows }),
		follow: (_: unknown, _topic: string, fn: Function) => { changed = fn; },
		connectionView: ({ action }: { action?: string }) => new Promise((resolve, reject) => calls.push({ action, resolve, reject })),
		page: () => ({ children: [] as any[], child(item: unknown) { this.children.push(item); return this; } }),
		setting: ({ title, control }: { title: string; control?: object }) => ({ title, control, id() { return this; }, cursor_pointer() { return this; }, on_click() { return this; } }),
		publishedView: ({tree}: {tree:string}, _link: unknown, _layout: string, press: Function | null) => ({ tree, press }),
	});
	const view = new Space();
	view.init({ anchor: "local", space: "ticket" }, cx);
	function update(revision: number, { grant = "one", generation = 1, version = 1, remaining = 4, member = "me" } = {}) {
		const page = { id: "ticket", version, program: {}, document: { sections: [] }, data: { revision, values: {} },
			grants: grant ? [{ member, right: "write", id: grant, remaining }] : [] };
		changed([{ anchor: "local", id: "source", me: member, room: { members: [{ id: member, generation }], spaces: [page] } }], cx);
	}
	const render = () => view.render(cx).children;
	return { cx, update, render, calls, revoke: () => changed([], cx), disconnect: () => { online = false; } };
}

test("a ticket stays on screen without live actions until the new selection is ready", async () => {
	const { update, render, calls, cx } = windowUnderTest();
	update(0);
	assert.equal(render()[0].title, "Opening…");
	calls[0].resolve({ tree: "10:15", writable: true });
	await tick();
	const old = render()[0].press;
	old(cx, "first");
	old(cx, "second");
	assert.equal(calls.length, 2);
	assert.equal(calls[1].action, "first");
	update(1, { remaining: 3 });
	calls[1].resolve(null);
	await tick();
	assert.deepEqual(render(), [{ tree: "10:15", press: null }]);
	old(cx, "late");
	assert.equal(calls.length, 3);
	update(2, { remaining: 0 });
	assert.deepEqual(render(), [{ tree: "10:15", press: null }]);
	calls[3].resolve({ tree: "09:30", writable: false });
	calls[2].resolve({ tree: "obsolete", writable: true });
	await tick();
	assert.deepEqual(render()[0], { tree: "09:30", press: null });
	assert.equal(render()[1].title, "Read only");
	assert.equal(render()[2].rows[0].control.label, "Request access");
});

test("no retained ticket across a different grant, membership, version or removal", async () => {
	for (const change of [{ grant: "other" }, { grant: "" }, { generation: 2 }, { version: 2 }, { member: "other" }]) {
		const { update, render, calls, revoke } = windowUnderTest();
		update(0);
		calls[0].resolve({ tree: "old", writable: true });
		await tick();
		update(1);
		update(2, change);
		assert.equal(render()[0].title, "Opening…");
		revoke();
		calls[2].resolve({ tree: "revoked", writable: true });
		calls[1].resolve({ tree: "late", writable: true });
		await tick();
		assert.equal(render()[0].title, "Source unavailable");
		assert.equal(render().length, 1);
	}
});

test("failed replacement or loss of the link cannot leave a retained ticket actionable", async () => {
	for (const lost of [false, true]) {
		const { update, render, calls, disconnect } = windowUnderTest();
		update(0);
		calls[0].resolve({ tree: "old", writable: true });
		await tick();
		update(1);
		if (lost) disconnect();
		else calls[1].reject();
		await tick();
		assert.equal(render().some((item: any) => item.tree), false);
		assert.equal(render().length, 1);
		assert.equal(calls.length, 2);
	}
});
