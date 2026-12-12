import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { revision } from "../src/connections/setup-contract.ts";
import { hash } from "../src/connections/wire.ts";
import { Client } from "../src/connections/client.ts";
import { trigger, tick, type Run } from "../src/connections/trigger.ts";
import { as } from "../src/rpc.ts";
import { fromDevice } from "../src/device.ts";

const event = { kind: "event", authorize: true, target: "activation-1", input: "  exact 🗓\n", until: 10000, automatic: false };
const interval = { ...event, kind: "interval", first: 110, every: 10, missed: "catchUp" };
function fixture(t: TestContext, lease = 50) {
	const dir = mkdtempSync(join(process.cwd(), ".trigger-test-"));
	let now = 100;
	function open() {
		const client = new Client(dir, async () => { throw Error("No model"); }, () => {});
		client.store().clock = () => now;
		client.store().lease = lease;
		return client;
	}
	let client = open();
	// The synthetic runner uses real local pins but does not spend them.
	for (const id of [event.target,"exhausted","healthy"]) {
		const source = `() => ({kind:'finish',text:'ok'})`, anchor = randomUUID();
		const program = { room:randomUUID(), member:randomUUID(), name:"example", grant:randomUUID(), permit:randomUUID(),
			source, knowledge:"", revision:revision(source,"","",0,0,0), model:"", turns:0, children:0, depth:0, until:event.until };
		const copy = hash({anchor,program}), key = `adopt:head:${hash([anchor,program.room,program.member,program.name])}`;
		client.store().save(`adopt:copy:${copy}`,{anchor,program});
		client.store().save(`adopt:id:${id}`,key);
		client.store().save(key,{id,copy,revision:program.revision,enabled:true,knowledge:false,model:"",turns:0,
			children:0,depth:0,credits:0,slots:1,until:event.until});
	}
	t.after(() => { client.store().db.close(); rmSync(dir,{ recursive: true }); });
	const calls: string[] = [];
	const run: Run = async (target,input,operation,check) => {
		check(); calls.push(operation);
		assert.equal(target,event.target); assert.equal(input,event.input);
		check(); return "private result";
	};
	function act(action: string, extra = {}, callback = run) {
		return trigger(client,{ op: "trigger", id: "one", action, ...extra },callback);
	}
	async function status(id = "one") {
		const r = await act("inspect",{id});
		assert.ok(r && "occurrences" in r);
		return r;
	}
	return { calls, act, status, at(n: number) { now = n; }, wake: (callback = run) => tick(client,callback),
		restart() { client.store().db.close(); client = open(); } };
}

test("host-only, exact fields, explicit authority, valid integer timing and immutable id", async t => {
	const f = fixture(t);
	await assert.rejects(as("agent:test",() => f.act("create",event)),/Local host/);
	await assert.rejects(fromDevice("paired",() => f.act("create",event)),/Local host/);
	await assert.rejects(as("addition:test",() => f.wake()),/Local host/);
	for (const bad of [{ authorize: 1 }, { authorize: false }, { target: "" }, { room: "room" }, { method: "run" },
		{ input: "\ud800" }, { first: 99 }, { first: 10000 }, { until: 100 }, { until: Infinity }, { every: 0 },
		{ every: 1.5 }, { every: -1 }, { every: "10" }, { missed: undefined }, { automatic: "true" }])
		await assert.rejects(f.act("create",{...interval,...bad}));
	await f.act("create",event);
	await assert.rejects(f.act("create",{...event,target:"other"}));
	await assert.rejects(f.act("signal",{signal:"e1",input:"substitute"}));
	await assert.rejects(f.act("dispatch",{target:"other"}));
	await assert.rejects(f.act("scan"));
	assert.equal((await f.status()).input,event.input);
	assert.deepEqual(f.calls,[]);
});

test("manual bounded catch-up survives restart; skip retains only the current interval", async t => {
	const f = fixture(t);
	await f.act("create",interval);
	await f.act("create",{...interval,id:"two",missed:"skip",automatic:true});
	await f.act("scan");
	assert.equal(await f.act("dispatch"),null);
	f.at(215); f.restart(); await f.wake();
	assert.equal((await f.status()).next,110);
	assert.deepEqual((await f.status("two")).occurrences.map(o=>[o.due,o.state]),[[210,"done"]]);
	await f.act("scan");
	assert.equal((await f.status()).next,190);
	await f.act("scan"); await f.act("scan"); f.restart();
	assert.equal((await f.status()).occurrences.length,11);
	for (let i=0;i<11;i++) assert.equal((await f.act("dispatch"))?.state,"done");
	assert.equal(new Set(f.calls).size,12);
	assert.equal(await f.act("dispatch"),null);
});

test("wake is opt-in and bounded; cancellation before wake survives restart", async t => {
	const f = fixture(t);
	for (let i=0;i<7;i++) await f.act("create",{...interval,id:String(i),automatic:true});
	f.at(9000); f.restart(); await f.act("cancel",{id:"0"}); f.restart();
	await f.wake(); assert.equal(f.calls.length,4);
	await f.wake(); assert.equal(f.calls.length,8);
	assert.deepEqual((await f.status("0")).occurrences,[]);
	await assert.rejects(f.act("resume",{id:"0"}));
	f.at(10000); await f.wake(); assert.equal(f.calls.length,8);
});

test("event dedup across restarts, including a failed committed dispatch", async t => {
	const f = fixture(t);
	await f.act("create",{...event,automatic:true});
	await f.act("signal",{signal:"same"}); f.restart();
	await f.act("signal",{signal:"same"});
	let attempts = 0;
	await f.wake(async () => { attempts++; throw Error("outcome unclear"); });
	f.restart(); await f.act("signal",{signal:"same"}); await f.wake();
	assert.equal(attempts,1); assert.deepEqual(f.calls,[]);
	assert.deepEqual((await f.status()).occurrences.map(o=>o.state),["unknown"]);
});

for (const fence of ["pause","cancel","lease","deadline"] as const) test(`${fence} fences late spends and delivery`,async t => {
	const f = fixture(t);
	await f.act("create",{...event,until:fence === "deadline" ? 110 : event.until});
	for (const signal of ["a","b"]) await f.act("signal",{signal});
	const hold = Promise.withResolvers<string>();
	let guard!: () => void;
	const pending = f.act("dispatch",{},async (_,__,___,check) => { guard = check; check(); return hold.promise; });
	assert.equal(await f.act("dispatch"),null);
	if (fence === "lease") f.at(150);
	else if (fence === "deadline") f.at(110);
	else await f.act(fence);
	if (fence === "pause") {
		await f.act("resume"); await f.act("signal",{signal:"b"});
		assert.equal(await f.act("dispatch"),null);
		await f.act("signal",{signal:"c"});
	}
	const next = await f.act("dispatch");
	assert.equal(next?.state,fence === "pause" || fence === "lease" ? "done" : undefined);
	assert.throws(guard,/authority changed/);
	hold.resolve("must not escape");
	const result = await pending;
	assert.equal(result?.state,"unknown");
	assert.ok(!JSON.stringify(result).includes("escape"));
	const history = (await f.status()).occurrences;
	assert.equal(history.find(o=>o.signal === "a")?.state,"unknown");
	if (next) assert.ok(Number(history.find(o=>o.state === "done")?.generation) > 1);
});

test("restart during committed execution is unknown even before lease expiry; never replay", async t => {
	const f = fixture(t);
	await f.act("create",{...interval,automatic:true});
	f.at(110);
	const hold = Promise.withResolvers<string>();
	const pending = f.wake(async () => hold.promise);
	assert.equal((await f.status()).occurrences[0].state,"running");
	f.restart(); await f.wake();
	assert.deepEqual((await f.status()).occurrences.map(o=>o.state),["unknown"]);
	assert.deepEqual(f.calls,[]);
	hold.resolve("late"); await assert.rejects(pending,/closed|not open/i);
	f.at(120); await f.wake(); assert.equal(f.calls.length,1);
});

test("pause discards timer backlog including elapsed time before resume", async t => {
	const f = fixture(t);
	await f.act("create",interval); f.at(110); await f.act("scan");
	await f.act("pause"); f.restart(); f.at(200); await f.act("resume");
	await f.act("scan"); assert.equal(await f.act("dispatch"),null);
	assert.equal((await f.status()).next,210);
});

test("withdraw is scoped to the trigger and occurrence; a replacement cannot revive an old guard", async t => {
	const f = fixture(t);
	await f.act("create",event);
	await f.act("create",{...event,id:"two"});
	for (const signal of ["a","b","c"]) await f.act("signal",{signal});
	const hold = Promise.withResolvers<string>();
	let guard!: () => void;
	const pending = f.act("dispatch",{},async (_,__,___,check) => { guard = check; return hold.promise; });
	const [,,a] = (await f.status()).occurrences;
	await assert.rejects(f.act("withdraw",{id:"two",operation:a.operation}));
	guard();
	await f.act("withdraw",{operation:a.operation});
	const b = (await f.status()).occurrences.find(o=>o.signal === "b")!;
	await f.act("withdraw",{operation:b.operation});
	assert.equal((await f.act("dispatch"))?.state,"done");
	assert.throws(guard,/authority changed/);
	hold.resolve("denied"); assert.equal((await pending)?.state,"unknown");
	assert.deepEqual((await f.status()).occurrences.map(o=>o.state),["done","cancelled","unknown"]);
});

test("the runner can compose the synchronous fence with live activation checks before each spend", async t => {
	const f = fixture(t);
	await f.act("create",event); await f.act("signal",{signal:"once"});
	let activation = event.target, spends = 0;
	const result = await f.act("dispatch",{},async (target,_,__,check) => {
		function spend() {
			check();
			if (activation !== target) throw Error("withdrawn");
			spends++;
		}
		spend(); activation = "replacement"; spend(); return "unreachable";
	});
	assert.equal(spends,1); assert.equal(result?.state,"unknown");
});

for (const queued of [false,true]) test(`automatic ${queued ? "dispatch" : "scan"} rotates past failed catch-up work across restarts`,async t => {
	const f = fixture(t);
	for (const id of ["a","b","c","d"]) await f.act("create",{...interval,id,automatic:true,target:"exhausted"});
	await f.act("create",{...(queued ? event : interval),id:"e",automatic:true,target:"healthy",...(queued ? {} : {first:8000})});
	f.at(9000);
	if (queued) {
		for (const id of ["a","b","c","d"]) await f.act("scan",{id});
		await f.act("signal",{id:"e",signal:"ready"});
	}
	const seen: string[] = [];
	const run: Run = async target => {
		seen.push(target);
		if (target === "exhausted") throw Error("No slots");
		return "ok";
	};
	await f.wake(run);
	assert.deepEqual(seen,Array(4).fill("exhausted"));
	f.restart();
	await f.wake(run);
	assert.equal(seen.length,8);
	assert.equal(seen[4],"healthy");
	assert.equal((await f.status("e")).occurrences[0].state,"done");
});

test("history keysets cross equal timestamps, new receipts and restart without leaking another trigger's result", async t => {
	const f = fixture(t);
	await f.act("create",event);
	await f.act("create",{...event,id:"two"});
	for (let i=0;i<33;i++) await f.act("signal",{signal:`s${i}`});
	await f.act("dispatch");
	const first = await f.status();
	assert.equal(first.occurrences.length,32);
	assert.equal(first.before,first.occurrences[31].operation);
	await f.act("signal",{signal:"later"});
	f.restart();
	const before = first.before;
	await assert.rejects(f.act("inspect",{id:"two",before}));
	await assert.rejects(f.act("inspect",{before:null}));
	const last = await f.act("inspect",{before});
	assert.ok(last && "occurrences" in last);
	assert.equal(last.before,null);
	assert.deepEqual(last.occurrences.map(o=>o.signal),["s0"]);
	const operation = last.occurrences[0].operation;
	await assert.rejects(f.act("result",{id:"two",operation}));
	await assert.rejects(f.act("result",{operation:before}));
	const result = await f.act("result",{operation});
	assert.ok(result && "output" in result);
	assert.equal(result.output,"private result");
});

test("withdraw frees a hung dispatch without aborting a sibling or waiting for the runner",{timeout:3000},async t => {
	const f = fixture(t,10000);
	const signals = new Map<string,AbortSignal>();
	const hung: Run = async (_,__,op,check,signal) => {
		check(); signals.set(op,signal!); return new Promise<string>(()=>{});
	};
	const jobs = [];
	for (const id of ["one","two"]) {
		await f.act("create",{...event,id,until:100000});
		await f.act("signal",{id,signal:"ready"});
		jobs.push(f.act("dispatch",{id},hung));
	}
	const [one,two] = [...signals.keys()];
	await assert.rejects(f.act("withdraw",{operation:two}));
	assert.equal(signals.get(two)?.aborted,false);
	await f.act("withdraw",{operation:one});
	assert.equal(signals.get(one)?.aborted,true);
	assert.equal(signals.get(two)?.aborted,false);
	assert.equal((await jobs[0])?.state,"unknown");
	await f.act("cancel",{id:"two"});
	assert.equal((await jobs[1])?.state,"unknown");
});

test("a missing activation cannot be claimed even by manual dispatch",async t => {
	const f = fixture(t);
	await f.act("create",{...event,target:"missing"});
	await f.act("signal",{signal:"pending"});
	assert.equal(await f.act("dispatch"),null);
	f.restart();
	const s = await f.status();
	assert.equal(s.state,"blocked");
	assert.equal(s.generation,0);
	assert.deepEqual(s.occurrences.map(o=>[o.state,o.generation]),[["cancelled",null]]);
	await assert.rejects(f.act("resume"));
	assert.deepEqual(f.calls,[]);
});
