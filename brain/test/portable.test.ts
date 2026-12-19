import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "../src/connections/client.ts";
import { collect } from "../src/connections/import.ts";
import { placedView } from "../src/connections/publish.ts";
import { placement } from "../src/connections/placement.ts";
import { tree } from "../src/connections/tree.ts";
import { render } from "../src/connections/render.ts";
import type { Snapshot } from "../src/connections/protocol.ts";
function action(view: unknown) {
	const match = /"action":"([a-f0-9]{32}\.\d{1,13}\.[a-f0-9]{64})"/.exec(JSON.stringify(view));
	assert.ok(match);
	return match[1];
}
const source = `import { View, div } from 'gpui-kit';
import { data } from '../../lib/brain.js';
import { page } from '../../ui.js';
export default class extends View {
 init(_,cx){data.follow(cx,'counter/n',n=>this.n=n)}
 render(cx){return page('Intake','Approved',cx).child(div().id('inc').child('Count: '+this.n).on_click(()=>data.set('counter/n',this.n+1)))}
}`;
test("published native view, scoped data, isolated interaction and independent behavior revision", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "counter-"));
	mkdirSync(join(dir, "spaces/counter"), { recursive: true });
	writeFileSync(join(dir, "spaces/counter/main.js"), source);
	const a = new Client(
			join(dir, "a"),
			async () => "",
			() => {},
		),
		b = new Client(
			join(dir, "b"),
			async () => "",
			() => {},
		);
	t.after(() => {
		for (const c of [a, b]) {
			c.stop();
			c.db?.db.close();
		}
		rmSync(dir, { recursive: true });
	});
	const owner = "counter";
	await assert.rejects(collect({ owner, keys: ["private/key"] }, dir, async () => assert.fail()));
	const pack = await collect({ owner, keys: ["counter/n"] }, dir, async () => 3);
	const room = await a.act({ op: "new", name: "A", title: "Team" });
	await a.act({ room, op: "listen", host: "127.0.0.1" });
	const invite = await a.act({ room, op: "invite", role: "worker" });
	await b.act({ op: "join", invite, name: "B" });
	await a.act({ op: "newSpace", room, title: "Counter", ...pack });
	const snap = (await b.act({ room, op: "read" })) as Snapshot;
	const s = snap.room.spaces![0],
		space = s.id;
	const cmd = { room, space, anchor: b.state.links[0].anchor, base: 0, revision: 0 };
	const view = JSON.stringify(await b.act({ ...cmd, op: "render" }));
	assert.match(view, /Count: 3/);
	await assert.rejects(b.act({ ...cmd, op: "press", click: 0 }));
	await assert.rejects(b.act({ ...cmd, op: "press", click: action(JSON.parse(view)) }), /write permission/);
	for (const right of ["write", "publish", "propose"])
		await a.act({ room, space, op: "spaceGrant", member: snap.me, right, days: 1, credits: 3 });
	const press = { ...cmd, op: "press", click: action(await b.act({ ...cmd, op: "render" })) };
	const next = (await b.act(press)) as Snapshot;
	assert.equal(next.room.spaces![0].data!.values["counter/n"], 4);
	await assert.rejects(b.act(press), /Refresh/);
	const program = { owner, files: { "main.js": source.replace("this.n+1", "this.n+5") } };
	const proposed = (await b.act({ ...cmd, op: "propose", program, document: s.document })) as Snapshot;
	await b.act({ ...cmd, op: "publish", draft: proposed.room.spaces![0].drafts[0].id });
	const click = action(await b.act({ ...cmd, op: "render", base: 1, revision: 1 }));
	const after = (await b.act({ ...press, base: 1, revision: 1, click })) as Snapshot;
	assert.equal(after.room.spaces![0].data!.values["counter/n"], 9);
	assert.equal(pack.data.values["counter/n"], 3);
});
test("no native imports or unbounded guest work", async () => {
	for (const src of ["import fs from 'node:fs';", "while(true){}"])
		await assert.rejects(render({ owner: "foo", files: { "main.js": src + source } }, { values: {}, revision: 0 }, false));
});

// Exercise the real read path, including a remote membership. No timers, editable workflows or GUI.
async function fixture(t: import("node:test").TestContext) {
	const path = mkdtempSync(join(tmpdir(), "inspection-"));
	const clients = ["a", "b"].map((name) => new Client(join(path, name), async () => assert.fail(), () => {}));
	const [host, member] = clients;
	t.after(() => {
		for (const c of clients) { c.stop(); c.db?.db.close(); }
		rmSync(path, { recursive: true });
	});
	const room = await host.act({ op: "new", name: "A", title: "Team" });
	const origin = (op: string, args = {}) => host.act({ room, op, ...args }) as Promise<Snapshot>;
	await origin("listen", { host: "127.0.0.1" });
	await member.act({ op: "join", name: "B", invite: await origin("invite", { role: "worker" }) });
	const add = async (js: string, initial: unknown = 3) => {
		const { room } = await origin("newSpace", {
			title: "Counter", program: { owner: "counter", files: { "main.js": js } },
			data: { revision: 0, values: { "counter/n": initial } },
		});
		return room.spaces!.at(-1)!;
	};
	const page = await add(source);
	const me = member.state.links[0].id;
	const target = { room, space: page.id, base: 0, revision: 0, anchor: member.state.links[0].anchor };
	const inspect = (params = {}, c = member) => c.act({ ...target, op: "inspect", ...params }) as Promise<any>;
	const sends: string[] = [];
	for (const c of clients) {
		const send = c.send.bind(c);
		c.send = async (link, cmd, valid) => { sends.push(String(cmd.op)); return send(link, cmd, valid); };
	}
	return { host, member, target, me, page, origin, add, inspect, sends };
}
function choice(view: unknown) {
	const text = JSON.stringify(view);
	assert.doesNotMatch(text, /"action":/);
	const match = /"preview":"(\d{1,13}\.[a-f0-9]{64})"/.exec(text);
	assert.ok(match, text);
	return match[1];
}
test("inspection is inert for both reader and writer, including draft behavior; a press still commits", async t => {
	const { host, member, target, me, page, origin, inspect, sends } = await fixture(t);
	const view = await inspect();
	assert.match(JSON.stringify(view), /Count: 3/);
	const preview = choice(view);
	const local = { anchor: host.state.links[0].anchor };
	const result = await inspect({ preview: choice(await inspect(local, host)), ...local }, host);
	assert.match(JSON.stringify(result), /Count: 4/);
	assert.doesNotMatch(JSON.stringify(result), /"(action|preview)":/);
	assert.match(JSON.stringify(await inspect({ preview })), /Count: 4/);
	await assert.rejects(inspect({ ...local, preview }, host));
	assert.deepEqual([...new Set(sends)], ["read"]);
	for (const right of ["write", "propose"]) await origin("spaceGrant", { member: me, space: page.id, right, days: 1, credits: 1 });
	const proposal = await member.act({ ...target, op: "propose", document: page.document,
		program: { owner: "counter", files: { "main.js": source.replace("this.n+1", "this.n+9") } } }) as Snapshot;
	const draft = proposal.room.spaces![0].drafts[0].id;
	const original = (await origin("read")).room;
	sends.length = 0;
	assert.match(JSON.stringify(await inspect({ preview })), /Count: 4/);
	await assert.rejects(inspect({ draft, preview }));
	const proposed = choice(await inspect({ draft }));
	assert.match(JSON.stringify(await inspect({ draft, preview: proposed })), /Count: 12/);
	assert.match(JSON.stringify(await inspect()), /Count: 3/);
	assert.deepEqual((await origin("read")).room, original);
	assert.deepEqual([...new Set(sends)], ["read"]);
	await origin("discard", { space: page.id, draft });
	await assert.rejects(inspect({ draft, preview: proposed }));
	sends.length = 0;
	const committed = await member.act({ ...target, op: "press", click: action(await member.act({ ...target, op: "render" })) }) as Snapshot;
	assert.equal(sends.filter(x => x === "mutate").length, 1);
	assert.equal(committed.room.spaces![0].data!.values["counter/n"], 4);
	await assert.rejects(inspect({ preview }));
	await assert.rejects(inspect({ preview, revision: 1 }));
});
test("inspection rejects malformed selections, stale connections, revoked reads and interrupted replies", async t => {
	const { target, member, origin, me, inspect, sends } = await fixture(t);
	const preview = choice(await inspect());
	for (const params of [{ anchor: undefined }, { anchor: "gone" }, { base: 4 }, { click: 0 }, { preview: 0 },
		{ program: {} }, { job: "none" }, { draft: null }, { preview: "0".repeat(64) }, { dark: true, preview }])
		await assert.rejects(inspect(params));
	const send = member.send.bind(member);
	let reads = 0;
	member.send = async (l, c) => {
		const s = await send(l, c);
		if (++reads === 2) await member.act({ room: target.room, op: "pause" });
		return s;
	};
	await assert.rejects(inspect({ preview }));
	assert.equal(reads, 2);
	await assert.rejects(inspect());
	await member.act({ room: target.room, op: "resume" });
	assert.ok(member.views.size);
	assert.deepEqual([...new Set(sends)], ["read"]);
	await origin("revoke", { member: me });
	sends.length = 0;
	await assert.rejects(inspect({ preview }));
	assert.deepEqual([...new Set(sends)], ["read"]);
});
test("one simulated press preserves local state and handles async completion within a bounded evaluation", async t => {
	const { add, inspect, sends, origin } = await fixture(t);
	const basic = (body: string) => `import { View, div } from 'gpui-kit'; export default class extends View {
		render(){div().on_click(()=>{throw Error()});return div().child(this.label??'Start').on_click(async()=>{${body}})} }`;
	for (const body of ["await Promise.resolve();this.label='End'", "throw Error()", "while(true){}", "globalThis.complete=true;await new Promise(()=>{})", "globalThis.complete=true;throw Error()"]) {
		const { id: space } = await add(basic(body));
		sends.length = 0;
		const before = (await origin("read")).room;
		const preview = choice(await inspect({ space }));
		if (body.includes("End")) {
			assert.match(JSON.stringify(await inspect({ space, preview })), /End/);
			assert.match(JSON.stringify(await inspect({ space })), /Start/);
		} else await assert.rejects(inspect({ space, preview }));
		assert.deepEqual([...new Set(sends)], ["read"]);
		assert.deepEqual((await origin("read")).room, before);
	}
});

test("inspection replays the same time and nonces even for visually identical handlers", async t => {
	const { add, inspect } = await fixture(t);
	const { id: space } = await add(`import { View, div } from 'gpui-kit'; import { randomUUID } from 'crypto';
		export default class extends View { render(){
			const sampled=Date.now()+':'+Math.random()+':'+randomUUID();
			return div().id(randomUUID()).child(this.label??'Sample').on_click(()=>{this.label=sampled});
		} }`);
	const initial = await inspect({ space });
	const preview = choice(initial);
	const first = await inspect({ space, preview });
	assert.ok(first.tree.children[0].startsWith(initial.asOf + ":0."));
	assert.deepEqual(first, await inspect({ space, preview }));
});
test("async list handlers receive add and edit counts and one watched redraw", async t => {
	const { add, inspect, origin } = await fixture(t);
	const { id: space } = await add(`import { View, div } from 'gpui-kit'; import { data } from '../../lib/brain.js';
		export default class extends View {
			init(_, cx){data.follow(cx,'counter/n',n=>this.list=n)}
			render(){return div().child(this.label??'Add').child(this.list.map(x=>x.title).join(',')).on_click(async()=>{
				const size=await data.add('counter/n',{id:'x',title:'Tea'});
				const edits=await data.edit('counter/n',[{id:'y', set:{title:'Cake'}},{id:'missing',remove:true},{id:'x',set:{title:'Tea'}}]);
				this.label=size+':'+edits;
			})}
		}`, [{ id: "y", title: "Toast" }]);
	const before = (await origin("read")).room;
	const { tree } = await inspect({ space, preview: choice(await inspect({ space })) });
	assert.deepEqual(tree.children, ["2:1", "Cake,Tea"]);
	assert.deepEqual((await origin("read")).room, before);
});

for (const change of ["revoke", "discard", "publish", "press", "rejoin"]) {
	test(`inspection withholds a simulated result after ${change} between source reads`, async t => {
		const { host, member, target, origin, inspect, me, page } = await fixture(t);
		const { room, space } = target;
		for (const right of ["propose", "publish", "write"])
			await origin("spaceGrant", { member: me, space, right, days: 1, credits: 2 });
		const proposal = await member.act({ ...target, op: "propose", document: page.document }) as Snapshot;
		const draft = proposal.room.spaces![0].drafts[0].id;
		const args = change === "discard" ? { draft } : {};
		const preview = choice(await inspect(args));
		const send = member.send.bind(member);
		let reads = 0;
		let afterChange: Snapshot | undefined;
		member.send = async (l, command) => {
			assert.equal(command.op, "read");
			if (++reads === 2) {
				// Independently perform a deliberate change before sending the final read.
				member.send = send;
				if (change === "revoke") await origin("revoke", { member: me });
				if (change === "discard") await origin("discard", { space, draft });
				if (change === "publish") await member.act({ ...target, op: "publish", draft });
				if (change === "press") await member.act({ ...target, op: "press", click: action(await member.act({ ...target, op: "render" })) });
				if (change === "rejoin") {
					await member.act({ room, op: "forget" });
					const invite = await host.act({ room, op: "invite", role: "reader" });
					await member.act({ op: "join", invite, name: "Replacement" });
					assert.notEqual(member.state.links[0].anchor, target.anchor);
				}
				afterChange = await origin("read");
			}
			return send(l, command);
		};
		await assert.rejects(inspect({ ...args, preview }));
		assert.equal(reads, 2);
		assert.ok(afterChange);
		assert.deepEqual((await origin("read")).room, afterChange.room);
	});
}

test("layout is finite, bounded and never forwards arbitrary methods or credential controls", async () => {
	const node = (layout: unknown[], children: unknown[] = []) => ({ layout, children });
	const layout = [["items_end"], ["justify_between"], ["flex_basis", 350], ["flex_grow", 99], ["text_size", 99],
		["border_l", 7], ["border_color", "#e2a99afa"], ["min_h", Infinity], ["p", -5], ["font_bold"], ["line_through"],
		["bg", "url:bad"], ["absolute"], ["top", -20], ["id", "ok"], ["action", 0.1], ["__proto__"], [["flex"]]];
	assert.deepEqual(tree(node(layout)), { layout: {
		items_end: 1, justify_between: 1, flex_basis: 350, flex_grow: 8, text_size: 56, border_l: 4,
		border_color: "#e2a99afa", p: 0, font_bold: 1, line_through: 1,
	}, children: [] });
	const block = node([["h", 240]]);
	assert.throws(() => tree(node([], Array(400).fill(block))), /too large/);
	const wrap = (child: unknown) => node([["px", 40]], [child]);
	assert.throws(() => tree(wrap(wrap(wrap(block)))), /too large/);
	const program = `import {View,Input,InputState} from 'gpui-kit';export default class extends View {
		render(){return Input.new(InputState.new({placeholder:'OTP'}))}}`;
	assert.doesNotMatch(JSON.stringify(await render({ owner: "counter", files: { "main.js": program } }, { revision: 0, values: {} }, false)), /OTP/);
});

async function windows(t: import("node:test").TestContext) {
	const f = await fixture(t);
	const { host, member, target, origin, me, page } = f;
	const root = mkdtempSync(join(tmpdir(), "window-"));
	t.after(() => rmSync(root, { recursive: true }));
	await member.act({ op: "read", room: target.room });
	const request = { ...target, dark: false };
	const install = (anchor = target.anchor!, icon = "ticket") => {
		const ref = placement(anchor, page.id, "My view", icon);
		const dir = join(root, "spaces", ref.id);
		mkdirSync(dir, { recursive: true });
		const path = join(dir, "main.js");
		writeFileSync(path, ref.files["main.js"]);
		return path;
	};
	const draw = (params = {}, audience = "device") => placedView(member, root, audience, { ...request, ...params }) as Promise<any>;
	const grant = (credits = 3, who = me) => origin("spaceGrant", { member: who, space: page.id, right: "write", days: 1, credits });
	const current = async () => (await origin("read")).room.spaces![0];
	const owner = host.state.links[0];
	return { ...f, root, request, install, draw, grant, current, owner };
}
function press(draw: any) {
	return { action: action(draw.tree) };
}
test("a paired view requires the installed reference, fresh read and a write grant, not an operation or draft", async t => {
	const { install, member, target, request, draw, grant, current, inspect, sends } = await windows(t);
	await assert.rejects(draw(), /Placement/);
	assert.throws(() => install(target.anchor, 'x";'), /icon/);
	install(target.anchor, "link"); // existing installations keep their local artwork
	const read = await draw();
	assert.equal(read.writable, false);
	assert.match(JSON.stringify(read.tree), /Count: 3/);
	await assert.rejects(draw(press(read)), /write/);
	for (const p of [{ op: "join" }, { op: "spaceGrant" }, { data: {} }, { draft: "none" }, { click: 0 }, { action: 0 },
		{ base: 1 }, { dark: "yes" }, { revision: 1 }, { space: target.room }, { room: target.space }, { anchor: target.room }])
		await assert.rejects(draw(p));
	await grant();
	install();
	const currentDraw = await draw();
	assert.equal(currentDraw.writable, true);
	const tap = press(currentDraw);
	await assert.rejects(draw(press(read)));
	await assert.rejects(draw({ action: tap.action.slice(0, 33) + choice(await inspect()) }));
	await assert.rejects(draw({ ...tap, dark: true }));
	await assert.rejects(draw(tap, "another-device"));
	await assert.rejects(member.view({ ...request, ...tap }, "host"));
	assert.equal(await draw(tap), null);
	await assert.rejects(draw(tap));
	await assert.rejects(draw({ ...tap, revision: 1 }));
	assert.deepEqual((await current()).data, { revision: 1, values: { "counter/n": 4 } });
	assert.equal((await current()).grants[0].remaining, 2);
	assert.equal(sends.filter(s => s === "mutate").length, 1);
});
test("paired to an issuer: published read only, including after explicit owner self-grant", async t => {
	const { host, root, request, owner, install, grant, current } = await windows(t);
	install(owner.anchor);
	await grant(2, owner.id);
	const args = { ...request, anchor: owner.anchor };
	const read = await placedView(host, root, "phone", args);
	assert.equal(read?.writable, false);
	await assert.rejects(placedView(host, root, "phone", { ...args, ...press(read) }), /write/);
	assert.equal((await current()).data?.revision, 0);
	const local = await host.view(args, "host");
	assert.equal(local?.writable, true);
	await host.view({ ...args, ...press(local) }, "host");
	assert.equal((await current()).data?.revision, 1);
});
test("a captured action cannot survive pause, renewal, superseding publication, or membership loss", async t => {
	const { target, member, origin, grant, install, draw, me, current, page } = await windows(t);
	install(); await grant();
	let tap = press(await draw());
	await member.act({ op: "pause", room: target.room });
	await member.act({ op: "resume", room: target.room });
	await assert.rejects(draw(tap));
	tap = press(await draw());
	await grant(0); await grant();
	await assert.rejects(draw(tap));
	tap = press(await draw());
	for (const right of ["propose", "publish"]) await origin("spaceGrant", { member: me, space: target.space, right, days: 1, credits: 1 });
	const next = await member.act({ ...target, op: "propose", document: page.document, program: page.program }) as Snapshot;
	await member.act({ ...target, op: "publish", draft: next.room.spaces![0].drafts[0].id });
	await assert.rejects(draw(tap));
	await assert.rejects(draw({ ...tap, base: 1 }));
	tap = press(await draw({ base: 1 }));
	await origin("revoke", { member: me });
	await assert.rejects(draw({ ...tap, base: 1 }));
	await assert.rejects(draw({ base: 1 }));
	assert.equal((await current()).data?.revision, 0);
});
for (const failure of ["placement", "grant", "reply"]) test(`a ${failure} change at dispatch never repeats a write`, async t => {
	const { install, grant, draw, current, member } = await windows(t);
	const path = install(); await grant();
	const tap = press(await draw());
	const send = member.send.bind(member);
	let attempts = 0;
	member.send = async (link, cmd, valid) => {
		if (cmd.op === "mutate") {
			attempts++;
			if (failure === "placement") writeFileSync(path, "// replaced");
			if (failure === "grant") { await grant(0); await grant(); }
			const result = await send(link, cmd, valid);
			if (failure === "reply") throw Error("No reply");
			return result;
		}
		return send(link, cmd, valid);
	};
	await assert.rejects(draw(tap));
	await assert.rejects(draw(tap));
	assert.equal(attempts, 1);
	assert.equal((await current()).data?.revision, failure === "reply" ? 1 : 0);
});

test("older authorities and legacy grants stay readable but never accept a window write", async t => {
	const { member, grant, install, draw, current } = await windows(t);
	install(); await grant();
	const tap = press(await draw());
	const send = member.send.bind(member);
	for (const missing of ["capability", "identity"]) {
		member.send = async (l, cmd) => {
			assert.equal(cmd.op, "read");
			const snap = await send(l, cmd);
			if (missing === "capability") delete snap.boundViews;
			else delete snap.room.spaces![0].grants[0].id;
			return snap;
		};
		assert.equal((await draw()).writable, false);
		await assert.rejects(draw(tap), /write/);
	}
	assert.equal((await current()).data?.revision, 0);
});
test("headless commands bind time-dependent handlers and concurrent presses spend at most one write", async t => {
	const { member, target, add, origin, me } = await fixture(t);
	const page = await add(`import { View, div } from 'gpui-kit'; import {data} from '../../lib/brain.js';
		export default class extends View { render(){
			const n = String(Date.now()) + '-' + Math.random();
			return div().child(n).on_click(()=>data.set('counter/n',n));
		} }`);
	const args = { ...target, space: page.id };
	await origin("spaceGrant", { member: me, space: page.id, right: "write", days: 1, credits: 3 });
	const view = await member.act({ ...args, op: "render" }) as any;
	const click = action(view);
	await assert.rejects(member.act({ ...args, op: "press", click: 0 }));
	await assert.rejects(member.act({ ...args, op: "press", click, draft: "stale" }));
	const results = await Promise.allSettled([1, 2].map(() => member.act({ ...args, op: "press", click })));
	assert.ok(results.filter(r => r.status === "fulfilled").length <= 1);
	const saved = (await origin("read")).room.spaces!.at(-1)!;
	assert.equal(saved.data?.values["counter/n"], view.children[0]);
	assert.equal(saved.data?.revision, 1);
	assert.equal(saved.grants[0].remaining, 2);
});

test("list batches are one bound write, preserving unrelated fields", async t => {
	const { member, origin, me, target, add } = await fixture(t);
	const page = await add(`import { View, div } from "gpui-kit";
		export const sharedList = {key:"counter/n", title:"name", flag:"closed", label:"Closed"};
		export default class extends View { render(){return div()} }`, [
		{id:"a", name:"Draft", count:3}, {id:"b", name:"Print"}, {id:"c", name:"File", assignee:"other"},
	]);
	const args = { ...target, space: page.id, dark: false };
	const view = (params = {}, audience = "host") => member.view({ ...args, ...params }, audience);
	const read = await view();
	assert.equal(read?.writable, false);
	await assert.rejects(view({action:read!.list!.actions.set, ids:["a"]}), /permission/);
	const grant = (credits:number) => origin("spaceGrant", {space:page.id,member:me,right:"write",days:1,credits});
	await grant(2);
	const { set } = (await view())!.list!.actions;
	for (const ids of [[], ["a","a"], ["a","missing"], ["missing"]]) await assert.rejects(view({action:set,ids}));
	await assert.rejects(view({action:set,ids:["a"]},"phone"));
	await assert.rejects(view({action:set,ids:["a"],member:"other"}));
	await view({action:set,ids:["a","b"]});
	await assert.rejects(view({action:set,ids:["a"]}));
	const current = (await origin("read")).room.spaces!.at(-1)!;
	assert.equal(current.grants[0].remaining,1);
	assert.deepEqual(current.data!.values["counter/n"], [
		{id:"a", name:"Draft", count:3, closed:true}, {id:"b", name:"Print",closed:true}, {id:"c", name:"File", assignee:"other"},
	]);
	assert.equal("assignee" in (await view({revision:1}))!.list!.items[2],false);
	const action = (await view({revision:1}))!.list!.actions.clear;
	await grant(0);
	await assert.rejects(view({revision:1,action,ids:["a"]}),/permission/);
	await grant(2);
	for (const [revision,verb] of [[1,"clear"],[2,"set"]] as const) {
		const fresh = (await view({revision}))!.list!;
		await view({revision,action:fresh.actions[verb],ids:["a","b"]});
		const rows = (await origin("read")).room.spaces!.at(-1)!.data!.values["counter/n"] as any[];
		assert.ok(rows.slice(0,2).every(row => row.closed === (verb === "set") && !("assignee" in row)));
	}
});
