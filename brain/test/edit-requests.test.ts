import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "../src/connections/client.ts";
import { request } from "../src/connections/wire.ts";
import type { Snapshot, Command } from "../src/connections/protocol.ts";

const program = { owner: "counter", files: { "main.js": `import { View, div } from 'gpui-kit';
import { data } from '../../lib/brain.js';
export default class extends View {
 init(_,cx){data.follow(cx,'counter/n',n=>this.n=n)}
 render(){return div().child('Count: '+this.n).on_click(()=>data.set('counter/n',this.n+1))}
}` } };
const data = { revision: 0, values: { "counter/n": 3 } };
const ask = { action: "ask", base: 0, right: "write", minutes: 60, reason: "Correct the count", operation: "correct" };
async function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "requests-"));
	const clients = new Set<Client>();
	const open = (key: string) => {
		const c = new Client(join(dir,key), async () => assert.fail(), () => {});
		clients.add(c);
		return c;
	};
	const close = (c: Client) => { c.stop(); c.db?.db.close(); clients.delete(c); };
	t.after(() => {
		for (const c of clients) close(c);
		rmSync(dir, { recursive: true });
	});
	const owner = open("owner"), reader = open("reader");
	const room = await owner.act({ op: "new", title: "Inventory", name: "Sam" });
	const add = async (c: Client, args: Command) => {
		const invite = await owner.act({ room, op: "invite", ...args });
		await c.act({ op: "join", invite, name: "Lou " + clients.size });
	};
	await owner.act({ room, op: "listen", host: "127.0.0.1" });
	await add(reader, { role: "reader" });
	const space = (await owner.act({ room, op: "newSpace", title: "Stock", program, data }) as Snapshot).room.spaces![0].id;
	const act = (c: Client, extra: Command = {}) =>
		c.act({ op: "editRequest", action: "list", room, space, anchor: c.state.links[0].anchor, ...extra });
	const read = (c: Client) => c.act({ room, op: "read" }) as Promise<Snapshot>;
	const review = async (c: Client) => {
		const [{id, revision}] = await act(c) as {id:string; revision:number}[];
		return {id, revision, action: "approve", minutes: 10};
	};
	return { open, close, owner, reader, add, room, space, act, read, review };
}

test("reader asks for 60 minutes; owner allows 10; the published control stops at the deadline", async t => {
	const {open,close,owner,reader,room,space,act,read,review} = await setup(t);
	const initial = await read(reader);
	assert.deepEqual(initial.room.members.find(m => m.id === initial.me)?.rights, []);
	await act(reader, ask); // lose the reply
	assert.deepEqual(await read(reader).then(s => s.room), initial.room);
	assert.equal(await act(reader,{op:"receipt",operation:ask.operation}), "pending");
	assert.deepEqual(await act(reader), [ { ...await act(reader,ask) as object, stale:false, revision:initial.room.revision } ]);
	await assert.rejects(act(reader, {...ask, minutes:30}));
	await assert.rejects(act(reader, {...ask, operation:"again"}));
	close(reader); close(owner);
	const host = open("owner"), guest = open("reader");
	await host.start();
	const pending = await review(host);
	const details = (await act(host) as Command[])[0];
	assert.equal(details.member, initial.me);
	assert.equal(details.reason, ask.reason);
	assert.equal(details.minutes,60);
	const view = (revision:number, action?:string) => guest.view({room,space,anchor:guest.state.links[0].anchor,base:0,revision,dark:false,action},"host");
	const click = async (revision:number) => {
		const draw = await view(revision);
		const match = /"action":"([^"]+)"/.exec(JSON.stringify(draw));
		assert.ok(match);
		return match[1];
	};
	await assert.rejects(view(0, await click(0)), /write permission/);
	await assert.rejects(act(host,{...pending,minutes:61}));
	await assert.rejects(request(guest.state.links[0],{op:"editRequest",space,...pending}));
	let now = Date.now();
	host.store().clock = () => now;
	const result = await act(host,pending) as Command;
	assert.equal(result.until,now+600000);
	assert.equal(await act(guest,{op:"receipt",operation:ask.operation}),"approved");
	await assert.rejects(act(host,pending));
	assert.equal((await read(guest)).room.spaces![0].grants.length,1);
	now += 599999;
	await view(0,await click(0));
	const stale = await click(1);
	assert.equal((await read(host)).room.spaces![0].data!.values["counter/n"],4);
	now++;
	await assert.rejects(view(1,stale),/write permission/);
	assert.equal((await view(1))?.writable,false);
	assert.match(JSON.stringify(await view(1)),/Count: 4/);
	assert.doesNotMatch(JSON.stringify(await read(guest)),/Correct the count/);
	console.log("Reader: 60 min pending, write denied → approved → 3 to 4 at 599999 ms → read 4 only at 600000 ms. Owner: private reason recovered after both homes restarted; one 10 min grant.");
});

test("inbox is private, scoped homes cannot probe, and decline survives retries", async t => {
	const {open,owner,reader,add,space,act,read,review} = await setup(t);
	const other = open("other"), limited = open("limited");
	await add(other,{role:"reader"});
	await add(limited,{access:"scoped"});
	await act(reader,ask);
	assert.deepEqual(await act(other),[]);
	assert.doesNotMatch(JSON.stringify(await read(other)),/Correct the count/);
	assert.doesNotMatch(JSON.stringify(await read(limited)),/Stock/);
	for (const target of [space,"missing"]) {
		await assert.rejects(request(limited.state.links[0],{op:"editRequest",action:"list",space:target}),/Space unavailable/);
		await assert.rejects(request(limited.state.links[0],{op:"editRequest",...ask,space:target}),/Space unavailable/);
	}
	const decision = await review(owner);
	await act(owner,{...decision,action:"decline"});
	assert.equal(await act(reader,{op:"receipt",operation:ask.operation}),"cancelled");
	await assert.rejects(act(owner,decision));
	assert.equal((await act(reader,ask) as Command).status,"cancelled");
	assert.deepEqual((await read(owner)).room.spaces![0].grants,[]);
	await assert.rejects(act(reader,{...ask,anchor:"different"}));
	await assert.rejects(act(reader,{...ask,right:"publish"}));
	await act(reader,{...ask,operation:"new"});
	const stale = await review(owner);
	await act(owner,{op:"revoke",member:reader.state.links[0].id});
	await assert.rejects(act(owner,stale));
	await assert.rejects(act(owner,await review(owner)));
	await assert.rejects(act(reader));
});

test("an ordinary document gets proposal permission only, never publication", async t => {
	const {owner,reader,room,act,read} = await setup(t);
	const doc = (await owner.act({room,op:"newSpace",title:"Notes"}) as Snapshot).room.spaces![1];
	const space = doc.id;
	await assert.rejects(act(reader,{...ask,space}));
	await act(reader,{...ask,space,right:"propose"});
	const [entry] = await act(owner,{space}) as Command[];
	await act(owner,{space,id:entry.id,revision:entry.revision,action:"approve",minutes:60});
	const draft = await reader.act({room,space,op:"propose",base:0,document:doc.document}) as Snapshot;
	await assert.rejects(reader.act({room,space,op:"publish",base:0,draft:draft.room.spaces![1].drafts[0].id}));
	assert.deepEqual((await read(reader)).room.spaces![0].grants,[]);
	assert.equal((await read(reader)).room.spaces![1].version,0);
});

test("requests neither enumerate private collections nor enter a recovery copy; rollback never leaves a grant", async t => {
	const {owner,reader,room,act,read,review} = await setup(t);
	await act(owner,{op:"collection",action:"define",collection:"payroll"});
	assert.deepEqual(await act(reader,{op:"collection",action:"list"}),[]);
	for (const space of ["payroll","invented"]) {
		await assert.rejects(request(reader.state.links[0],{op:"editRequest",space,...ask}),/Space unavailable/);
		await assert.rejects(request(reader.state.links[0],{op:"editRequest",space,action:"list"}),/Space unavailable/);
	}
	const member = reader.state.links[0].id;
	await owner.act({room,op:"backup",member,days:1});
	await reader.act({room,op:"copy"});
	await act(reader,ask);
	const decision = await review(owner);
	const db = owner.store();
	db.db.exec(`CREATE TEMP TRIGGER fail_decision BEFORE INSERT ON local
		WHEN NEW.id LIKE 'effect:%' BEGIN SELECT RAISE(ABORT,'Write failed'); END;`);
	await assert.rejects(act(owner,decision),/Write failed/);
	db.db.exec("DROP TRIGGER fail_decision");
	assert.deepEqual((await read(reader)).room.spaces![0].grants,[]);
	assert.equal(await act(reader,{op:"receipt",operation:ask.operation}),"pending");
	await act(owner,decision);
	const snapshot = await read(reader);
	assert.equal(snapshot.room.spaces![0].grants.length,1);
	const copy = reader.store().saved("copy:"+room);
	assert.ok(copy);
	assert.doesNotMatch(JSON.stringify([snapshot,copy]),/payroll|Correct the count/);
	assert.deepEqual(await act(reader,{op:"collection",action:"list"}),[]);
});

test("a request cannot replace a newer grant or outlive the review window", async t => {
	const {owner,reader,act,review,read} = await setup(t);
	await act(reader,ask);
	const prior = await review(owner);
	await act(owner,{op:"spaceGrant",member:reader.state.links[0].id,right:"write",days:1,credits:1});
	await assert.rejects(act(owner,prior));
	await assert.rejects(act(owner,await review(owner)));
	assert.equal((await read(owner)).room.spaces![0].grants[0].remaining,1);
	const later = Date.now()+86400001;
	owner.store().clock = () => later;
	await assert.rejects(act(owner,await review(owner)));
	await act(reader,{...ask,operation:"next"});
	await assert.rejects(act(owner,prior));
});
