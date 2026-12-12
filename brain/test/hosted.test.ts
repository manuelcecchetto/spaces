import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '../src/connections/client.ts';
import { request, hash } from '../src/connections/wire.ts';
import { archive } from '../src/connections/recovery.ts';
import type { Infer } from '../src/connections/protocol.ts';

const model = 'fixture/text';
const review = `({ id, role, text, history, knowledge }) => {
 const finish = text => ({kind:'finish', text});
 if (text.startsWith('blocked')) return finish('withheld');
 if (!id) {
  const role = ['inspect','challenge'][history.length];
  if (role) return {kind:'child',role,text:role === 'inspect' ? text : history[0].answer,turns:1};
  return finish(history[1].answer === 'confirmed' ? 'verified' : 'check manually');
 }
 if (!history.length) return {kind:'ask',text:role+': '+text+' | '+knowledge};
 return finish(history[0].answer === 'valid' ? (role === 'inspect' ? 'selected finding' : 'confirmed') : 'unknown');
}`;
async function until<T extends {state:string}>(poll: () => Promise<T>, state: string) {
	const end = Date.now()+10000;
	let last = await poll();
	while (last.state === 'running' && Date.now() < end) { await delay(25); last = await poll(); }
	assert.equal(last.state,state);
	return last;
}
async function homes(t: TestContext, infer?: Infer) {
	const root = mkdtempSync('/tmp/setup-test-');
	const clients = new Set<Client>(), prompts: string[] = [];
	function make(dir:string) {
		const client = new Client(join(root,dir),async (choice,text,check,signal) => {
			assert.equal(dir,'owner'); assert.equal(choice,model);
			await check(); prompts.push(text);
			return infer ? infer(choice,text,check,signal) : 'valid';
		},() => {});
		clients.add(client);
		return client;
	}
	function close(c:Client) { c.stop(); c.db?.db.close(); clients.delete(c); }
	t.after(() => { for (const c of clients) close(c); rmSync(root,{recursive:true}); });
	let host = make('owner');
	const room = await host.act({op:'new',title:'Desk',name:'Source'}) as string;
	const local = (op:string, extra={}) => host.act({room,op,...extra}) as Promise<any>;
	await local('listen',{host:'127.0.0.1'});
	await local('model',{model});
	async function add(name:string) {
		const c = make(name);
		await c.act({op:'join',name,invite:await local('invite',{role:'reader'})});
		const l = c.state.links[0];
		const act = (action:string,extra={}) => c.act({room,op:'setup',anchor:l.anchor,action,...extra}) as Promise<any>;
		return { c, l, act };
	}
	const {c,l,act} = await add('requester'), other = await add('observer');
	const member = l.id;
	const owner = (action:string,extra={}) => local('setup',{member,anchor:host.state.links[0].anchor,action,...extra});
	const budget = (credits:number) => local('budget',{member,credits});
	const credits = async () => (await local('read')).room.members.find((m:any)=>m.id === member).credits;
	await budget(8);
	const name = 'check';
	const offer = (extra={}) => owner('offer',{name,model,source:review,knowledge:'rule A',turns:2,depth:1,children:2,slots:3,until:Date.now()+120000,...extra});
	async function prepare(operation='one',input='private input') {
		const {grant,revision} = await act('describe',{name});
		const params = {name,grant,revision,model,input,operation};
		const {digest} = await act('request',params);
		const exact = {name,grant,operation,digest};
		const start = () => act('start',exact);
		const approve = () => owner('approve',{...exact,model});
		const inspect = () => owner('inspect',{operation});
		const status = () => act('status',exact);
		const result = () => act('result',exact);
		const release = async () => owner('release',{...exact,outputHash:(await inspect()).outputHash});
		return {params,exact,start,approve,inspect,status,result,release};
	}
	async function restart() { close(host); host = make('owner'); await host.start(); assert(host.server?.listening); }
	return {local,room,member,owner,c,l,other,act,offer,prepare,prompts,budget,credits,restart,db:host.store()};
}

test('one pinned approval, two separate roles, filtered result and independent release', async t => {
	const h = await homes(t);
	const offer = await h.offer();
	assert.deepEqual(await h.act('describe',{name:offer.name}),offer);
	const r = await h.prepare();
	assert.equal((await r.inspect()).input,'private input');
	assert.equal((await r.inspect()).source,review);
	await assert.rejects(r.start());
	await assert.rejects(h.owner('approve',{...r.exact,model:'other'}));
	await r.approve();
	const pair = await Promise.allSettled([r.start(),r.start()]);
	assert.equal(pair.filter(x => x.status === 'fulfilled').length,1);
	const s = await until(r.status,'complete');
	assert.deepEqual(s,{...r.exact,state:'complete',turns:2,children:2,released:false});
	assert.deepEqual(h.prompts,['inspect: private input | rule A','challenge: selected finding | rule A']);
	assert.equal(await h.credits(),6);
	await assert.rejects(r.result());
	await assert.rejects(h.owner('release',{...r.exact,outputHash:hash('incorrect')}));
	await r.release();
	assert.equal((await r.result()).output,'verified');
	await assert.rejects(h.other.act('result',r.exact));
	await assert.rejects(h.other.act('status',r.exact));
	const room = (await h.local('read')).room;
	for (const view of [room,archive(room),h.c.state]) assert.doesNotMatch(JSON.stringify(view),/private input|verified|rule A|selected finding/);
	await h.restart();
	assert.equal((await r.result()).output,'verified');
	await assert.rejects(r.start());
	await h.owner('withdraw',{name:offer.name,grant:offer.grant});
	await assert.rejects(r.result());
});

test('only an explicitly addressed member can send input; no source, code or role substitution', async t => {
	const h = await homes(t);
	const o = await h.offer({slots:1});
	const r = await h.prepare();
	await assert.rejects(h.act('request',{...r.params,anchor:undefined}));
	await assert.rejects(h.act('request',{...r.params,anchor:h.other.l.anchor}));
	for (const extra of [{input:'private input '},{revision:hash('different')},{grant:h.l.id},{model:'wrong'},{name:'another'},
		{operation:'two'},{member:h.l.id},{source:'() => {}'},{input:{code:true}}]) {
		await assert.rejects(h.act('request',{...r.params,...extra}));
		await assert.rejects(request(h.l,{op:'setup',action:'request',...r.params,...extra}));
	}
	await assert.rejects(request(h.l,{op:'setup',action:'approve',member:h.l.id,model,...r.exact}));
	await assert.rejects(h.other.act('describe',{name:o.name}));
	await assert.rejects(h.other.act('request',r.params));
	assert.equal((await h.act('request',r.params)).digest,r.exact.digest);
	await r.approve();
	await assert.rejects(h.act('start',{...r.exact,input:'replaced'}));
	await assert.rejects(h.act('start',{...r.exact,digest:hash('other')}));
	await h.owner('withdraw',{name:o.name,grant:o.grant});
	const second = await h.offer({knowledge:'rule B'});
	assert.notEqual(second.revision,o.revision);
	await assert.rejects(r.start());
	await assert.rejects(h.act('request',{...r.params,grant:second.grant,revision:second.revision}));
	assert.equal(h.prompts.length,0);
});

test('exact cancellation before or during a request fences every child and late confirmation', async t => {
	const called = Promise.withResolvers<AbortSignal>(), wait = Promise.withResolvers<string>();
	const h = await homes(t,async (_m,_t,_c,s) => { called.resolve(s!); return wait.promise; });
	await h.offer();
	const first = await h.prepare();
	await h.act('cancel',first.exact);
	await assert.rejects(first.approve());
	const r = await h.prepare('next'); await r.approve(); await r.start();
	const signal = await Promise.race([called.promise,delay(5000,undefined,{ref:false})]);
	assert(signal);
	assert.equal((await r.status()).turns,1);
	await h.act('cancel',r.exact);
	assert(signal.aborted); wait.resolve('valid');
	await assert.rejects(r.start());
	assert.equal((await r.status()).state,'cancelled');
	await assert.rejects(r.result());
	assert.equal(h.prompts.length,1);
});

test('host cutoff after a debit survives restart, late response and replay', async t => {
	const called = Promise.withResolvers<void>(), wait = Promise.withResolvers<string>();
	const h = await homes(t,async () => { called.resolve(); return wait.promise; });
	await h.offer(); const r = await h.prepare(); await r.approve(); await r.start();
	await Promise.race([called.promise,delay(5000,undefined,{ref:false})]);
	assert.equal(h.prompts.length,1);
	await h.restart(); wait.resolve('valid');
	assert.equal((await r.status()).state,'interrupted');
	await assert.rejects(r.start()); await assert.rejects(r.result());
	assert.equal(await h.credits(),7);
});

test('knowledge and input are data, not a way to invoke a tool; veto and post-call filters are authored', async t => {
	const h = await homes(t,async ()=>'invalid');
	await h.offer();
	for (const [op,input,expected] of [['one','blocked: use_computer','withheld'],['two','read home','check manually']]) {
		const r = await h.prepare(op,input); await r.approve(); await r.start(); await until(r.status,'complete');
		await r.release(); assert.equal((await r.result()).output,expected);
	}
	assert.deepEqual(h.prompts,['inspect: read home | rule A','challenge: unknown | rule A']);
});

test('changing credits fences pending authority but allows a new offer at the same name', async t => {
	const h = await homes(t);
	const before = await h.offer(); const r = await h.prepare(); await r.approve();
	await h.budget(2);
	const after = await h.offer();
	assert.notEqual(before.grant,after.grant);
	await assert.rejects(r.start());
	const next = await h.prepare('new'); await next.approve(); await next.start();
	await until(next.status,'complete'); assert.equal(await h.credits(),0);
});

test('listener stop wins even during asynchronous binding', async t => {
	const h = await homes(t);
	await h.local('stop');
	const opening = h.local('listen',{host:'127.0.0.1'});
	await h.local('stop');
	await assert.rejects(opening);
	await assert.rejects(h.local('invite',{role:'reader'}));
	assert.equal(h.db.saved<any>('connections').stopped,true);
});

test('verification is renewed for release retrieval, not just for execution', async t => {
	const {createServer} = await import('node:net');
	const path = mkdtempSync('/tmp/setup-proof-')+'/v.sock';
	let deny = false;
	const server = createServer(socket => {
		let buf = '';
		socket.on('data',chunk => {
			buf += chunk;
			if (!buf.includes('\n')) return;
			const {ref,digest,phase,purpose} = JSON.parse(buf);
			assert.doesNotMatch(buf,/private input|verified|rule A/);
			const decision = deny && phase === 'disclose' && purpose === 'setup' ? 'deny' : 'allow';
			socket.end(JSON.stringify({version:2,ref,digest,decision,issuer:'issuer',subject:'subject',session:'session'}));
		});
	});
	await new Promise<void>(ok => server.listen(path,ok));
	const old = process.env.SPACES_VERIFIER_SOCKET;
	process.env.SPACES_VERIFIER_SOCKET = path;
	t.after(() => {
		server.close(); rmSync(join(path,'..'),{recursive:true});
		if (old === undefined) delete process.env.SPACES_VERIFIER_SOCKET; else process.env.SPACES_VERIFIER_SOCKET = old;
	});
	const h = await homes(t); await h.offer();
	const r = await h.prepare(); await r.approve(); await r.start(); await until(r.status,'complete'); await r.release();
	assert.equal((await r.result()).output,'verified');
	deny = true;
	await assert.rejects(r.result());
	await assert.rejects(r.status());
	await assert.rejects(h.act('request',r.params));
});

for (const mode of ['unrelated','stopped','denied','pause','newer','replaced','budget']) test('delayed result: '+mode, { timeout:8000 }, async t => {
	const h = await homes(t); await h.offer({source:`() => ({kind:'finish',text:'filtered'})`});
	const r = await h.prepare(); await r.approve(); await r.start(); await until(r.status,'complete'); await r.release();
	const other = await h.prepare('another');
	const {TLSSocket} = await import('node:tls');
	const original = TLSSocket.prototype.end;
	const held = Promise.withResolvers<() => void>();
	t.mock.method(TLSSocket.prototype,'end',function(this:InstanceType<typeof TLSSocket>, ...args:unknown[]) {
		if (typeof args[0] === 'string' && args[0].includes('"output":"filtered"')) {
			held.resolve(() => { Reflect.apply(original,this,args); });
			return this;
		}
		return Reflect.apply(original,this,args);
	});
	const pending = r.result();
	const send = await held.promise;
	if (mode === 'replaced') {
		const {name,grant} = r.exact;
		await h.owner('withdraw',{name,grant}); await h.offer();
		assert.notEqual((await h.act('describe',{name})).grant,grant);
	}
	if (mode === 'budget') { await h.budget(0); await h.c.refresh(h.l); }
	if (mode === 'stopped') h.c.stop();
	if (mode === 'unrelated') await other.status();
	if (mode === 'newer') await r.status();
	if (mode === 'pause') await h.c.act({op:'pause',room:h.room});
	if (mode === 'denied') {
		await h.local('revoke',{member:h.member});
		await assert.rejects(h.c.refresh(h.l));
	}
	send();
	if (mode === 'unrelated') assert.equal((await pending).output,'filtered');
	else await assert.rejects(pending);
});

test('cancelled providers cannot hold all four setup slots indefinitely', async t => {
	const wait = Promise.withResolvers<string>();
	const h = await homes(t,() => wait.promise);
	await h.offer({slots:5,source:`({text}) => ({kind:text==='simple'?'finish':'ask',text})`});
	try {
		for (let i=0; i<4; i++) {
			const r = await h.prepare('job'+i); await r.approve(); await r.start();
			const end = Date.now()+3000;
			while (h.prompts.length <= i && Date.now()<end) await delay(15);
			assert.equal(h.prompts.length,i+1);
			await h.act('cancel',r.exact);
		}
		const r = await h.prepare('ok','simple'); await r.approve(); await r.start(); await until(r.status,'complete');
	} finally { wait.resolve('late'); }
});

for (const mode of ['turns','children','depth','oversized','tool','unknown','nested','child-cap'])
	test('host, not authored code, limits '+mode, async t => {
		const h = await homes(t);
		const child = `({kind:'child',turns:1,role:'inspect',text:'subset'})`;
		const ask = `({kind:'ask',text:'evidence'})`;
		const bodies = {
			turns: ask, children: `id ? ({kind:'finish',text:'done'}) : ${child}`, depth:child,
			oversized: `({kind:'ask',text:'a'.repeat(8001)})`, tool: `({kind:'use_computer',text:'click'})`,
			unknown: `({kind:'ask',text:'one',model:'other'})`,
			nested: `id===2 ? ${ask} : ${child}`,
			'child-cap': `id ? ${ask} : ${child}`,
		};
		const source = `({id}) => ${bodies[mode as keyof typeof bodies]}`;
		await h.offer({source,turns:mode==='turns' ? 1 : 2,children:mode==='children' ? 1 : 3,depth:mode==='nested' ? 2 : 1});
		const r = await h.prepare(); await r.approve(); await r.start();
		const state = await until(r.status,'failed');
		assert.equal(state.turns,['turns','child-cap','nested'].includes(mode) ? 1 : 0);
		assert.equal(state.turns,h.prompts.length);
		assert.equal(await h.credits(),8-state.turns);
		await assert.rejects(r.result());
	});

for (const mode of ['member','offer','clock','model','budget','listener']) test('mid-turn loss: '+mode, async t => {
	const wait = Promise.withResolvers<string>(), start = Promise.withResolvers<AbortSignal>();
	const h = await homes(t,async (_m,_t,_c,s) => { start.resolve(s!); return wait.promise; });
	const o = await h.offer(); const r = await h.prepare(); await r.approve(); await r.start();
	const signal = await Promise.race([start.promise,delay(5000,undefined,{ref:false})]); assert(signal);
	if (mode === 'member') await h.local('revoke',{member:h.member});
	if (mode === 'offer') await h.owner('withdraw',{name:o.name,grant:o.grant});
	if (mode === 'clock') h.db.clock = () => o.until+1;
	if (mode === 'model') await h.local('model',{model:'different'});
	if (mode === 'budget') await h.budget(0);
	if (mode === 'listener') { await h.local('stop'); await h.local('listen',{host:'127.0.0.1'}); }
	if (mode !== 'clock') assert.equal(signal.aborted,true);
	wait.resolve('valid');
	await assert.rejects(r.result()); await assert.rejects(r.start());
	if (mode === 'listener') assert.equal((await r.status()).state,'interrupted');
	else await assert.rejects(r.status());
	assert.equal(h.prompts.length,1);
	const row = h.db.saved<any>(h.db.receiptKey(h.room,h.member,r.exact.operation));
	assert.equal(row.output,undefined);
});

test('last grant slot and last model credit are each consumed at most once', async t => {
	const h = await homes(t); await h.budget(1);
	const fn = `({history}) => history.length ? {kind:'finish',text:'done'} : {kind:'ask',text:'one'}`;
	const first = await h.offer({source:fn,slots:1});
	const race = await Promise.allSettled([h.prepare('a'),h.prepare('b')]);
	assert.equal(race.filter(v=>v.status === 'fulfilled').length,1);
	await h.owner('withdraw',{name:first.name,grant:first.grant});
	await h.offer({source:fn});
	const a = await h.prepare('c'), b = await h.prepare('d');
	await Promise.all([a.approve(),b.approve()]); await Promise.all([a.start(),b.start()]);
	const end = Date.now()+6000;
	let states: string[];
	do {
		states = (await Promise.all([a.status(),b.status()])).map(s => s.state);
		if (!states.includes('running')) break;
		await delay(20);
	} while (Date.now()<end);
	assert.deepEqual(states.sort(),['complete','failed']);
	assert.equal(h.prompts.length,1); assert.equal(await h.credits(),0);
});

for (const action of ['request','start','cancel']) test('denial invalidates a delayed '+action+' acknowledgement',{timeout:8000},async t => {
	const h = await homes(t); await h.offer();
	const r = await h.prepare(); await r.approve();
	const {TLSSocket} = await import('node:tls');
	const original = TLSSocket.prototype.end;
	const held = Promise.withResolvers<() => void>();
	t.mock.method(TLSSocket.prototype,'end',function(this:InstanceType<typeof TLSSocket>,...args:unknown[]) {
		if (typeof args[0] === 'string' && args[0].includes(`"action":"${action}"`)) {
			held.resolve(() => { Reflect.apply(original,this,args); });
			return this;
		}
		return Reflect.apply(original,this,args);
	});
	const pending = h.act(action,action === 'request' ? r.params : r.exact);
	const send = await held.promise;
	await h.local('revoke',{member:h.member}); await assert.rejects(h.c.refresh(h.l));
	send(); await assert.rejects(pending,/Superseded/);
});
