import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '../src/connections/client.ts';
import { Workspace } from '../src/connections/workspace.ts';
import { as } from '../src/rpc.ts';
import { fromDevice } from '../src/device.ts';
import { isolate } from '../src/connections/isolate.ts';
import { trigger, tick, type Run } from '../src/connections/trigger.ts';
import { adoption, pinAdoption, runActivation, stopAdoptions } from '../src/connections/adoption.ts';
import { setupFields, setupResponse } from '../src/connections/setup-contract.ts';
import type { Command, Infer } from '../src/connections/protocol.ts';

const source = `({text,history,role,knowledge}) => {
 if (text === 'deny') return {kind:'finish',text:typeof process};
 if (history.length) return {kind:'finish',text:history[0].answer};
 if (role === 'root') return {kind:'child',role:'check',turns:1,text};
 return {kind:'ask',text:knowledge+'|'+text};
}`;
function homes(t: TestContext, infer?: Infer, configured = true) {
	const root = mkdtempSync(join(process.cwd(),'.adoption-test-'));
	let now = Date.now();
	const clock = () => now;
	let db = new Workspace(join(root,'source'),clock);
	const { room, id } = db.create('room','source');
	const invite = () => db.join(room,db.invite(room,id,'reader').id,randomUUID());
	const ticket = invite(), member = ticket.id, other = invite().id;
	const model = 'source/model', name = 'example', anchor = randomUUID();
	const select = (model:string) => db.apply(room,id,{ op:'model',model });
	if (configured) select(model);
	const prompts: string[] = [];
	const until = now+120000;
	const owner = (action:string,extra:Command) => db.setups.command(db,room,id,{ op:'setup',room,member,action,...extra }) as Command;
	function offer(program=source) {
		const {grant,revision} = owner('offer',{ name,model,turns:1,depth:1,children:1,source:program,knowledge:'rule',until,slots:1 });
		return {name,grant,revision};
	}
	const share = (o:Command) => owner('share',{...o,until});
	const hosted: string[] = [];
	const remote = { infer:async (choice:string) => { hosted.push(choice); throw Error('No hosted inference'); }, verify:async () => {} };
	const call = (c:Command,actor=member) => db.setups.command(db,room,actor,c,remote);
	const fetch = (o:Command) => ({ op:'setup',room,action:'fetch',...o });
	function make() {
		const client = new Client(join(root,'local'),infer ?? (async (choice,text,check) => {
			assert.equal(choice,'local/model'); await check(); prompts.push(text); return 'checked';
		}),() => {});
		client.store().clock = clock;
		// In-process transport substitute. No listener or provider account.
		client.state.links.push({ ...ticket,anchor,host:'',port:0,name:'test' });
		client.act = async ({anchor:chosen,...c}) => {
			assert.equal(chosen,anchor);
			setupFields(c,false);
			return setupResponse(c,call(c),member);
		};
		return client;
	}
	let client = make();
	function close() { client.stop(); client.store().db.close(); db.db.close(); }
	t.after(() => { close(); rmSync(root,{recursive:true}); });
	function restart() { close(); db = new Workspace(join(root,'source'),clock); client = make(); }
	const local = (action:string,extra:Command) => adoption(client,{ op:'adoption',action,...extra }) as Promise<any>;
	const receive = async (o:Command) => (await local('receive',{room,anchor,...o})).copy as string;
	async function options(copy:string) {
		const {program,previous} = await local('review',{copy});
		return { copy,previous,revision:program.revision,knowledge:true,model:'local/model',slots:4,credits:2,turns:1,depth:1,children:1,until };
	}
	const run = (id:string,operation:string,input='task') => local('run',{id,operation,input});
	const pin = (id:string) => pinAdoption(client,id);
	const change = (op:string) => db.apply(room,id,{op,member,credits:1});
	return { get client() { return client; },room,select,hosted,offer,share,owner,receive,run,pin,local,options,restart,change,prompts,call,fetch,member,other,until,advance:(ms:number) => now+=ms };
}

const deterministic = `({text,knowledge}) => ({kind:text==='ask'?'ask':'finish',text:knowledge+text})`;

test('no model at either end: a reviewed zero-turn copy cannot acquire inference after restart or reconfiguration',async t => {
	const h = homes(t,undefined,false);
	const terms = {name:'plain',source:deterministic,knowledge:'checked:',model:'',turns:0,depth:0,children:0,until:h.until,slots:1};
	for (const patch of [{turns:1},{model:' '},{model:'source/model'},{model:'source/model',turns:1},{model:undefined}])
		assert.throws(() => h.owner('offer',{...terms,...patch}));
	const {name,grant,revision} = h.owner('offer',terms);
	const permit = h.share({name,grant,revision});
	h.restart();
	const copy = await h.receive(permit);
	const {program,previous} = await h.local('review',{copy});
	assert.equal(program.model,'');
	assert.equal(program.turns,0);
	assert.equal(program.source,deterministic);
	const params = {copy,previous,revision,knowledge:true,model:'',turns:0,credits:0,depth:0,children:0,slots:3,until:h.until};
	const {id} = await h.local('activate',params);
	assert.equal((await h.run(id,'first')).output,'checked:task');
	h.select('source/model');
	h.change('budget');
	h.restart();
	await assert.rejects(h.receive(permit));
	for (const patch of [{model:'local/model'},{credits:1},{turns:1,model:'local/model',credits:1}])
		await assert.rejects(h.local('activate',{...params,previous:id,...patch}));
	await assert.rejects(h.run(id,'deny','ask'));
	assert.equal((await h.run(id,'again')).output,'checked:task');
	assert.deepEqual(h.prompts,[]);
	assert.equal(h.pin(id).credits,0);
	// A new grant at the same name cannot change the old copy or accept an empty model.
	const next = h.owner('offer',{...terms,model:'source/model',turns:1});
	const ref = {name,grant:next.grant,revision:next.revision};
	assert.throws(() => h.call({op:'setup',room:h.room,action:'request',...ref,model:'',operation:'empty',input:'ask'}));
	const ready = h.share(ref);
	h.restart();
	const fresh = await h.receive(ready);
	assert.equal((await h.local('review',{copy:fresh})).program.model,'source/model');
	assert.equal(h.pin(id).turns,0);
	assert.equal(h.pin(id).model,'');
	h.select('');
	h.select('source/model');
	await assert.rejects(h.receive(ready));
	await assert.rejects(h.receive(permit));
});

test('even with a funded room model, zero-turn hosted requests cannot substitute it or dispatch an ask',async t => {
	const h = homes(t);
	h.change('budget');
	const terms = {name:'plain',source:deterministic,knowledge:'',model:'',turns:0,depth:0,children:0,until:h.until,slots:1};
	assert.throws(() => h.owner('offer',{...terms,model:'source/model'}));
	const offer = h.owner('offer',terms), {name,grant,revision} = offer;
	const describe = {op:'setup',room:h.room,action:'describe',name};
	assert.deepEqual(setupResponse(describe,h.call(describe),h.member),offer);
	for (const patch of [{model:'source/model'},{turns:1}])
		assert.throws(() => setupResponse(describe,{...offer,action:'describe',...patch},h.member));
	const operation = 'deny', request = {...describe,action:'request',grant,revision,model:'',input:'ask',operation};
	assert.throws(() => h.call({...request,model:'source/model'}));
	const {digest} = setupResponse(request,h.call(request),h.member) as Command;
	const run = {name,grant,operation,digest};
	assert.throws(() => h.owner('approve',{...run,model:'source/model'}));
	h.owner('approve',{...run,model:''});
	h.call({...describe,...run,action:'start'});
	await t.waitFor(() => {
		const status = h.call({...describe,...run,action:'status'}) as Command;
		assert.equal(status.state,'failed');
		assert.equal(status.turnsUsed,0);
	},{timeout:5000});
	assert.deepEqual(h.hosted,[]);
});

test('inspection is a separate, revocable member and revision disclosure',async t => {
	const h = homes(t), o = h.offer();
	await assert.rejects(h.receive({...o,permit:randomUUID()}));
	assert.throws(() => h.share({...o,revision:'0'.repeat(64)}));
	const released = h.share(o), request = h.fetch(released);
	assert.throws(() => h.call(request,h.other));
	assert.throws(() => h.call({...request,action:'share'}));
	assert.throws(() => h.call({...request,revision:'0'.repeat(64)}));
	const body = h.call(request);
	for (const patch of [{member:h.other},{knowledge:'different'},{source:'() => 5'},{hooks:[]},{permit:randomUUID()}])
		assert.throws(() => setupResponse(request,{...body,...patch},h.member));
	h.restart();
	const copy = await h.receive(released);
	assert.equal((await h.local('review',{copy})).program.source,source);
	assert.throws(() => h.pin(copy));
	h.owner('unshare',released);
	await assert.rejects(h.receive(released));
	const fresh = h.share(o);
	await assert.rejects(h.receive(released));
	await h.receive(fresh);
	h.change('budget');
	await assert.rejects(h.receive(fresh));
	const next = h.share(h.offer());
	h.change('revoke');
	await assert.rejects(h.receive(next));
	assert.deepEqual(h.prompts,[]);
	const a = await h.local('activate',await h.options(copy));
	assert.equal((await h.run(a.id,'offline')).output,'checked');
	assert.deepEqual(h.prompts,['rule|task']);
});

test('activation, upgrade and rollback are separate local decisions; old pins never follow',async t => {
	const h = homes(t), o = h.offer(), released = h.share(o), first = await h.receive(released);
	const params = await h.options(first);
	for (const patch of [{model:''},{knowledge:1},{turns:2},{children:2},{depth:2},{tools:['read']},{revision:'0'.repeat(64)}])
		await assert.rejects(h.local('activate',{...params,...patch}));
	const a = await h.local('activate',{...params,knowledge:false,credits:1});
	h.owner('withdraw',{name:o.name,grant:o.grant});
	await assert.rejects(h.receive(released));
	const second = await h.receive(h.share(h.offer(`() => ({kind:'finish',text:'new'})`)));
	assert.equal((await h.run(a.id,'one')).output,'checked');
	assert.deepEqual(h.prompts,['|task']);
	h.restart();
	assert.equal(h.pin(a.id).credits,0);
	await assert.rejects(h.run(a.id,'one'));
	await assert.rejects(h.run(a.id,'two'));
	assert.equal(h.pin(a.id).slots,2);
	const b = await h.local('activate',{...await h.options(second),model:'',turns:0,credits:0,slots:1});
	assert.throws(() => h.pin(a.id));
	await assert.rejects(h.run(a.id,'old'));
	await assert.rejects(h.local('activate',params));
	assert.equal((await h.run(b.id,'new')).output,'new');
	await assert.rejects(h.run(b.id,'empty'));
	const back = await h.local('activate',await h.options(first));
	assert.notEqual(back.id,a.id);
	assert.throws(() => h.pin(b.id));
	await assert.rejects(h.run(back.id,'one'));
	assert.equal((await h.run(back.id,'veto','deny')).output,'undefined');
	assert.equal(h.pin(back.id).credits,2);
	assert.equal((await h.run(back.id,'back')).output,'checked');
	h.advance(120000);
	assert.throws(() => h.pin(back.id));
});

test('deactivation fences pending selection, late answers and concurrent replay', {timeout:10000}, async t => {
	const waiting = Promise.withResolvers<() => void | Promise<void>>(), late = Promise.withResolvers<string>();
	const h = homes(t, async (_,text,check) => { waiting.resolve(check); return late.promise; });
	const copy = await h.receive(h.share(h.offer()));
	const a = await h.local('activate',await h.options(copy));
	const pending = assert.rejects(h.run(a.id,'hold'));
	const check = await waiting.promise;
	await assert.rejects(h.run(a.id,'hold'));
	assert.equal(h.pin(a.id).credits,1);
	const stale = await h.options(copy);
	await h.local('deactivate',{id:a.id});
	await assert.rejects(h.local('activate',stale));
	await pending;
	assert.throws(() => check());
	late.resolve('late');
	h.restart();
	assert.throws(() => h.pin(a.id));
});

test('expiry during inference fences the next step; a guest cannot request host actions',async t => {
	const h = homes(t,async (_,text,check) => { await check(); h.advance(5000); return 'late'; });
	const o = h.offer(), copy = await h.receive(h.share(o));
	const a = await h.local('activate',{...await h.options(copy),until:h.until-115000});
	await assert.rejects(h.run(a.id,'late'));
	h.owner('withdraw',{name:o.name,grant:o.grant});
	const bad = await h.receive(h.share(h.offer(`() => ({kind:'tool',text:'run'})`)));
	const b = await h.local('activate',await h.options(bad));
	await assert.rejects(h.run(b.id,'tool'));
	assert.equal(h.pin(b.id).credits,2);
});

test('inspection deadline and local authority are independent; concurrent runs share one debit pool',async t => {
	const h = homes(t), o = h.offer();
	const released = h.owner('share',{...o,until:h.until-110000});
	const copy = await h.receive(released);
	h.advance(10000);
	await assert.rejects(h.receive(released));
	const a = await h.local('activate',{...await h.options(copy),credits:1});
	const results = await Promise.allSettled([h.run(a.id,'a'),h.run(a.id,'b')]);
	assert.equal(results.filter(r => r.status === 'fulfilled').length,1);
	assert.equal(h.pin(a.id).credits,0);
	assert.equal(h.pin(a.id).slots,2);
	assert.deepEqual(h.prompts,['rule|task']);
});

test('direct adoption entry points reject non-host callers before reserving a slot',async t => {
	const h = homes(t), copy = await h.receive(h.share(h.offer()));
	const {id} = await h.local('activate',await h.options(copy));
	await assert.rejects(as('agent:test',() => h.run(id,'test')),/Local host/);
	await assert.rejects(fromDevice('paired',() => h.local('review',{copy})),/Local host/);
	assert.throws(() => as('addition:test',() => h.pin(id)),/Local host/);
	await assert.rejects(fromDevice('paired',() => runActivation(h.client,{id,input:'task',operation:'test'})),/Local host/);
	await assert.rejects(runActivation(h.client,{id,input:'task',operation:'test'},()=>{},AbortSignal.abort()));
	assert.equal(h.pin(id).slots,4);
	assert.equal((await h.run(id,'test')).output,'checked');
});

test('withdraw, pause and cancel each release a full activation pool; stop fences direct and scheduled inference', {timeout:15000},async t => {
	const waiting = new Map<string,{signal:AbortSignal;check:()=>void|Promise<void>}>();
	let started = Promise.withResolvers<void>();
	const late = Promise.withResolvers<string>();
	const h = homes(t,async (_,text,check,signal) => {
		await check();
		waiting.set(text,{signal:signal!,check});
		started.resolve();
		return late.promise; // intentionally ignores abort
	});
	const copy = await h.receive(h.share(h.offer(`({text,history}) => history.length ? {kind:'finish',text:history[0].answer} : {kind:'ask',text}`)));
	const {id} = await h.local('activate',{...await h.options(copy),slots:9,credits:9});
	const run: Run = async (target,input,operation,check,signal) =>
		(await runActivation(h.client,{id:target,input,operation},check,signal)).output;
	const act = (key:string,action:string,extra={}) => trigger(h.client,{op:'trigger',id:key,action,...extra},run);
	const direct = [];
	for (const name of ['a','b','c']) {
		started = Promise.withResolvers<void>();
		direct.push(assert.rejects(h.run(id,name,name)));
		await started.promise;
	}
	for (const key of ['withdraw','pause','cancel','stop']) {
		await act(key,'create',{kind:'event',authorize:true,target:id,input:key,until:h.until,automatic:false});
		const queued = await act(key,'signal',{signal:'ready'});
		assert.ok(queued && 'occurrences' in queued);
		const operation = queued.occurrences[0].operation;
		started = Promise.withResolvers<void>();
		const pending = act(key,'dispatch');
		await started.promise;
		await assert.rejects(h.run(id,'overflow'));
		if (key === 'stop') stopAdoptions(h.client.store());
		else {
			await act(key,key,key === 'withdraw' ? {operation} : {});
			assert.equal(waiting.get('a')!.signal.aborted,false);
		}
		assert.equal(waiting.get(key)!.signal.aborted,true);
		assert.throws(waiting.get(key)!.check);
		assert.equal((await pending)?.state,'unknown');
		await assert.rejects(act(key,'result',{operation}));
	}
	await Promise.all(direct);
	for (const {signal,check} of waiting.values()) {
		assert.equal(signal.aborted,true);
		assert.throws(check);
	}
	h.restart();
	late.resolve('discard');
	await assert.rejects(h.run(id,'a'));
	assert.equal(h.pin(id).slots,2);
	assert.equal(h.pin(id).credits,2);
	assert.equal((await h.run(id,'fresh')).output,'discard');
});

test('a busy adoption pool defers automatic work without committing an occurrence', {timeout:15000},async t => {
	const wait = Promise.withResolvers<string>();
	const h = homes(t,async (_,input,check) => { await check(); return input === 'one' ? wait.promise : 'ok'; });
	const copy = await h.receive(h.share(h.offer(`({text,history}) => history.length ? {kind:'finish',text:history[0].answer} : {kind:'ask',text}`)));
	const {id} = await h.local('activate',{...await h.options(copy),slots:5,credits:5});
	const run: Run = async (target,input,operation,check,signal) => (await runActivation(h.client,{id:target,input,operation},check,signal)).output;
	const job = (action:string,extra={}) => trigger(h.client,{op:'trigger',id:'later',action,...extra},run);
	await job('create',{kind:'event',authorize:true,target:id,input:'event',until:h.until,automatic:true});
	await job('signal',{signal:'event'});
	const direct = ['a','b','c','d'].map(name=>h.run(id,name,'one'));
	assert.deepEqual(await tick(h.client,run),[null,null,null,null]);
	const queued = await job('inspect');
	assert.ok(queued && 'occurrences' in queued && queued.occurrences[0].state === 'queued');
	assert.equal(h.pin(id).slots,1);
	wait.resolve('ready');
	await Promise.all(direct);
	const answers = await tick(h.client,run);
	assert.deepEqual(answers.filter(x=>x).map(x=>x!.state),['done']);
	assert.equal(h.pin(id).slots,0);
	assert.deepEqual(await tick(h.client,run),[null,null,null,null]);
});

async function scheduled(t: TestContext, slots=1) {
	const h = homes(t);
	const copy = await h.receive(h.share(h.offer()));
	const options = {...await h.options(copy),slots,credits:1};
	const {id} = await h.local('activate',options);
	const run: Run = async (target,input,operation,check,signal) =>
		(await runActivation(h.client,{id:target,input,operation},check,signal)).output;
	const job = (action:string) => trigger(h.client,{op:'trigger',id:'timer',action},run);
	await trigger(h.client,{op:'trigger',id:'timer',action:'create',kind:'interval',target:id,authorize:true,
		input:'task',automatic:true,first:h.until-120000,every:100,missed:'catchUp',until:h.until},run);
	async function status() {
		const s = await job('inspect');
		assert.ok(s && 'occurrences' in s);
		return s;
	}
	return {h,id,options,job,status,run,wake:()=>tick(h.client,run)};
}

test('four other evaluations defer a tick without consuming the queued operation or activation',async t => {
	const {h,id,status,wake} = await scheduled(t);
	// Worker messages cannot settle until this turn yields. No timing assumptions or sleeps.
	const workers = Array.from({length:4},()=>isolate({job:'() => 1',input:{},files:{}}));
	const deferred = wake();
	assert.deepEqual(await Promise.all(workers),['1','1','1','1']);
	assert.deepEqual(await deferred,[null,null,null,null]);
	const queued = await status();
	assert.equal(queued.generation,0);
	assert.equal(queued.occurrences[0].state,'queued');
	const operation = queued.occurrences[0].operation;
	assert.equal(h.client.store().saved(`adopt:run:${operation}`),undefined);
	assert.equal(h.pin(id).slots,1);
	assert.equal(h.pin(id).credits,1);
	h.restart();
	assert.deepEqual((await wake()).filter(Boolean),[{operation,state:'done'}]);
	assert.equal(h.pin(id).slots,0);
	assert.equal((await status()).state,'blocked');
	assert.deepEqual(h.prompts,['rule|task']);
});

for (const reason of ['disabled','replaced','slots','credits'] as const)
test(`automatic timer blocks before claim on ${reason} and never follows a replacement`,async t => {
	const {h,id,options,job,status,wake} = await scheduled(t,reason === 'credits' ? 2 : 1);
	h.advance(200);
	await job('scan');
	if (reason === 'disabled') await h.local('deactivate',{id});
	if (reason === 'slots' || reason === 'credits') await h.run(id,'direct',reason === 'slots' ? 'deny' : 'task');
	let next = reason === 'replaced' ? await h.local('activate',{...options,previous:id}) : undefined;
	h.restart();
	assert.deepEqual(await wake(),[null,null,null,null]);
	const blocked = await status();
	assert.equal(blocked.state,'blocked');
	assert.equal(blocked.generation,0);
	assert.deepEqual(blocked.occurrences.map(o=>[o.state,o.generation]),Array(3).fill(['cancelled',null]));
	if (!next) next = await h.local('activate',await h.options(options.copy));
	h.restart(); h.advance(500);
	await wake(); await wake();
	assert.deepEqual(await status(),blocked);
	assert.equal(h.pin(next.id).slots,next.slots);
	await assert.rejects(job('resume'));
});

test('a disabled pin blocks a due automatic timer before the first enqueue',async t => {
	const {h,id,status,wake} = await scheduled(t);
	await h.local('deactivate',{id});
	h.restart();
	await wake();
	const s = await status();
	assert.equal(s.state,'blocked');
	assert.equal(s.next,null);
	assert.deepEqual(s.occurrences,[]);
});

test('sibling timers sharing the last slot admit only one run in the same tick',async t => {
	const {h,id,status,run,wake} = await scheduled(t);
	const act = (action:string,extra={}) => trigger(h.client,{op:'trigger',id:'second',action,...extra},run);
	await act('create',{target:id,input:'task',kind:'event',authorize:true,automatic:true,until:h.until});
	await act('signal',{signal:'ready'});
	assert.deepEqual((await wake()).filter(Boolean).map(r=>r!.state),['done']);
	assert.deepEqual((await status()).occurrences.map(o=>[o.state,o.generation]),[['cancelled',null]]);
	assert.equal((await status()).state,'blocked');
	assert.equal(h.pin(id).slots,0);
	assert.deepEqual(h.prompts,['rule|task']);
});

test('one free evaluator rotates four recurring schedules before admitting a second run',async t=>{
	const h = homes(t);
	const copy = await h.receive(h.share(h.offer(`({text})=>({kind:'finish',text})`)));
	const {id:target} = await h.local('activate',{...await h.options(copy),model:'',turns:0,credits:0,slots:8});
	const seen:string[] = [];
	const run:Run = async (id,input,operation,check,signal) => {
		seen.push(input);
		return (await runActivation(h.client,{id,input,operation},check,signal)).output;
	};
	const keys = ['a','b','c','d'];
	for (const id of keys) await trigger(h.client,{op:'trigger',id,action:'create',kind:'interval',target,authorize:true,
		input:id,automatic:true,first:h.until-120000,every:100,missed:'catchUp',until:h.until},run);
	const first = new Map<string,unknown>();
	for (const id of keys) {
		const others = Array.from({length:3},()=>isolate({job:'() => 1',input:{},files:{}}));
		const jobs = tick(h.client,run);
		await Promise.all(others);
		const ran = (await jobs).filter(v=>v);
		assert.equal(ran.length,1);
		assert.equal(ran[0]?.state,'done');
		if (!first.size) for (const key of keys) {
			const snapshot = await trigger(h.client,{op:'trigger',id:key,action:'inspect'},run);
			assert.ok(snapshot && 'occurrences' in snapshot);
			first.set(key,snapshot.occurrences[0].operation);
		}
		assert.equal(ran[0]?.operation,first.get(id));
		assert.equal(h.pin(target).slots,8-seen.length);
		h.advance(100);
	}
	assert.deepEqual(seen,keys);
});
