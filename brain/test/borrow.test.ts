import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { TLSSocket } from 'node:tls';
import { McpSessionExpiredError } from '@earendil-works/pi-mcp';
import { Client } from '../src/connections/client.ts';
import { request, Challenge } from '../src/connections/wire.ts';
import { connectionChoice, connectionInference } from '../src/connections/provider.ts';
import { answer, type Choose } from '../src/connections/turn.ts';
import type { Infer } from '../src/connections/protocol.ts';

const model = 'fixture/model', input = 'selected input';
const choices = [{name:'measure',description:'Read the published value'}];
const native = {type:'toolCall',id:'untrusted',name:'measure',arguments:{}};
const o = {operation:'op',input,choices};
async function homes(t:TestContext, choose?:Choose, credits=4) {
	const root = mkdtempSync('/tmp/borrow-test-'), seen:unknown[] = [];
	const infer:Infer = async () => { throw Error('Wrong inference adapter'); };
	infer.choose = async (id,params,authorize,signal) => {
		assert.equal(id,model);
		seen.push(structuredClone(params));
		if (choose) return choose(id,params,authorize,signal);
		await authorize(); await authorize(); return {choice:'measure'};
	};
	const host = new Client(join(root,'host'),infer,()=>{});
	const make = (name:string) => new Client(join(root,name),async()=>{ throw Error('No local provider'); },()=>{});
	const local = make('local'), other = make('other');
	t.after(() => {
		for (const h of [host,local,other]) { h.stop(); h.db?.db.close(); }
		rmSync(root,{recursive:true});
	});
	const room = await host.act({op:'new',title:'Desk',name:'Source'}) as string;
	const admin = (op:string,p={}) => host.act({room,op,...p}) as Promise<any>;
	await admin('listen',{host:'127.0.0.1'});
	await admin('model',{model});
	for (const [c,name] of [[local,'Local'],[other,'Other']] as const)
		await c.act({op:'join',name,invite:await admin('invite',{role:'reader'})});
	const link = local.state.links[0],member = link.id;
	await admin('budget',{member,credits});
	await local.refresh(link);
	const owner = (action:string,p={}) => admin('borrow',{action,member,anchor:host.state.links[0].anchor,...p});
	const until = Date.now()+120000;
	const {grant} = await owner('allow',{model,until});
	const route = {room,anchor:link.anchor,grant,model};
	const ask = (p={}) => local.act({op:'borrow',action:'turn',...route,...o,...p});
	const left = async () => (await admin('read')).room.members.find((m:any)=>m.id === member).credits;
	const receipt = () => local.act({op:'receipt',room,anchor:link.anchor,operation:o.operation});
	return {host,local,other,link,route,member,admin,owner,seen,ask,left,receipt,until};
}

test('one authorized selection, no personal fields, durable debit and no ordinary text path',async t => {
	const h = await homes(t);
	assert.deepEqual(await h.ask(),{choice:'measure'});
	assert.deepEqual(h.seen,[{input,choices}]);
	assert.equal(await h.left(),3); assert.equal(await h.receipt(),'complete');
	assert(!JSON.stringify(await h.admin('read')).includes(input));
	await assert.rejects(h.ask()); await assert.rejects(h.ask({input:'changed'}));
	assert.equal(h.seen.length,1);
	assert.equal(await h.left(),3);
});
test('reject implicit, forged or widened routes on both peers',async t => {
	const h = await homes(t);
	const base = {op:'borrow',action:'turn',model,grant:h.route.grant,...o};
	for (const p of [{actor:h.member},{operation:''},{model:'fixture/other'},{grant:'bad'},
		{input:' '},{choices:[...choices,...choices]},{choices:[{...choices[0],args:{}}]},
		{choices:[{name:'bad key',description:'value'}]},{transcript:[]},{proof:'bad'},{screenshot:'not sent'}]) {
		await assert.rejects(h.ask(p)); await assert.rejects(request(h.link,{...base,...p}));
	}
	await assert.rejects(h.ask({anchor:undefined})); await assert.rejects(h.ask({anchor:'ambiguous'}));
	await assert.rejects(request(h.other.state.links[0],base));
	await assert.rejects(request(h.link,{op:'borrow',action:'allow',member:h.member,model,until:h.until}));
	await assert.rejects(h.owner('withdraw',{grant:'different'}));
	assert.equal(h.seen.length,0); assert.equal(await h.left(),4);
});
for (const mode of ['unavailable','invalid response','uncertain','no dispatch']) test('no retry: '+mode,async t => {
	const h = await homes(t,async (_id,_input,check) => {
		if (mode === 'unavailable') throw Error('No account');
		if (mode === 'no dispatch') return {choice:'measure'};
		await check();
		if (mode === 'uncertain') throw Error('Lost acknowledgement');
		return {choice:'unlisted'};
	});
	await assert.rejects(h.ask()); await assert.rejects(h.ask());
	assert.equal(h.seen.length,1); assert.equal(await h.receipt(),'unconfirmed');
	assert.equal(await h.left(),['unavailable','no dispatch'].includes(mode)?4:3);
});
test('two concurrent turns compete for a single shared credit',async t => {
	const h = await homes(t,undefined,1);
	const both = await Promise.allSettled([h.ask(),h.ask({operation:'b'})]);
	assert.equal(both.filter(r=>r.status==='fulfilled').length,1); assert.equal(await h.left(),0);
});
for (const mode of ['budget','model','withdraw','revoke','expiry','pause','stop','cancel'])
test('held model reply is fenced on '+mode,{timeout:8000},async t => {
	const held = Promise.withResolvers<void>(), started = Promise.withResolvers<AbortSignal>();
	const h = await homes(t,async (_id,_input,check,signal) => {
		await check(); started.resolve(signal); await held.promise; return {choice:'measure'};
	});
	const control = new AbortController();
	const failed = assert.rejects(h.local.borrow(h.route).turn(o,control.signal));
	const signal = await started.promise;
	if (mode==='budget') await h.admin('budget',{member:h.member,credits:4});
	if (mode==='model') await h.admin('model',{model});
	if (mode==='withdraw') await h.owner('withdraw',{grant:h.route.grant});
	if (mode==='revoke') await h.admin('revoke',{member:h.member});
	if (mode==='expiry') h.host.store().clock = () => h.until;
	if (mode==='pause') for (const op of ['pause','resume']) await h.local.act({room:h.route.room,op});
	if (mode==='stop') { await h.admin('stop'); assert(signal.aborted); }
	if (mode==='cancel') control.abort();
	held.resolve(); await failed; assert.equal(h.seen.length,1);
});
test('invalidation after TLS setup but before writing cannot disclose input',{timeout:8000},async t => {
	const h = await homes(t);
	let received = false;
	const write = TLSSocket.prototype.write;
	t.mock.method(TLSSocket.prototype,'write',function(this:TLSSocket,...args:unknown[]) {
		if (String(args[0]).includes(input)) received = true;
		return Reflect.apply(write,this,args);
	});
	await assert.rejects(request(h.link,{op:'borrow',action:'turn',model,grant:h.route.grant,...o},undefined,()=>{throw Error('Paused');}));
	assert(!received); assert.equal(await h.left(),4);
});
test('withdrawal after host disclosure but before delivery fences the received choice',{timeout:8000},async t => {
	const h = await homes(t);
	const held = Promise.withResolvers<()=>void>();
	const end = TLSSocket.prototype.end;
	t.mock.method(TLSSocket.prototype,'end',function(this:TLSSocket,...args:unknown[]) {
		if (String(args[0]).includes('"choice":"measure"')) {
			held.resolve(()=>{Reflect.apply(end,this,args);}); return this;
		}
		return Reflect.apply(end,this,args);
	});
	const failed = assert.rejects(h.ask()); const send = await held.promise;
	await h.owner('withdraw',{grant:h.route.grant}); send(); await failed;
});
test('verification resumes the same check, denies dispatch before spend and denies disclosure after spend',async t => {
	const dir = mkdtempSync('/tmp/borrow-proof-'), path = join(dir,'v.sock');
	let pending = true, denied = '', ref = '', dispatches = 0;
	const server = createServer(socket => {
		let line = '';
		socket.on('data',data => {
			line += data; if (!line.includes('\n')) return;
			const v = JSON.parse(line); assert(!line.includes(input));
			let decision = 'allow';
			if (v.purpose === 'borrow') {
				if (v.phase === 'dispatch') dispatches++;
				if (pending) {pending = false; ref = v.ref; decision = 'pending';}
				else if (ref) { assert.equal(v.ref,ref); ref = ''; }
				if (v.phase===denied && dispatches) decision = 'deny';
			}
			socket.end(JSON.stringify({version:2,ref:v.ref,digest:v.digest,decision,type:'test',issuer:'issuer',subject:'person',session:'session'}));
		});
	});
	const old = process.env.SPACES_VERIFIER_SOCKET;
	await new Promise<void>(ok=>server.listen(path,ok)); process.env.SPACES_VERIFIER_SOCKET = path;
	t.after(()=>{server.close(); rmSync(dir,{recursive:true}); if(old===undefined) delete process.env.SPACES_VERIFIER_SOCKET; else process.env.SPACES_VERIFIER_SOCKET=old;});
	const h = await homes(t);
	// Abandoned, expired verification requests cannot crowd out a fresh check.
	const cache = (h.local as any).turnProofs;
	for (let n=0;n<1024;n++) cache.set(String(n),{proof:'old',until:Date.now()-1});
	await assert.rejects(h.ask(),Challenge); assert.equal(cache.size,1); assert.equal(await h.left(),4);
	denied = 'dispatch'; await assert.rejects(h.ask()); assert.equal(await h.left(),4);
	dispatches = 0; denied = 'disclose'; await assert.rejects(h.ask({operation:'other'})); assert.equal(await h.left(),3);
	denied = ''; assert.deepEqual(await h.ask({operation:'final'}),{choice:'measure'}); assert.equal(await h.left(),2);
});

test('native provider sees only an explicit turn; model metadata and arguments cannot select authority',async () => {
	let result:any = {stopReason:'toolUse',content:[native]}; let calls=0;
	const models = {
		getAvailable:async()=>[{id:'model',provider:'fixture'}],
		completeSimple:async (_:unknown,ctx:any,opts:any) => {
			calls++;
			assert.deepEqual(Object.keys(ctx).sort(),['messages','systemPrompt','tools']);
			assert.deepEqual(ctx.messages,[{role:'user',content:input,timestamp:ctx.messages[0].timestamp}]);
			assert.deepEqual(ctx.tools,[{...choices[0],parameters:{type:'object',properties:{},additionalProperties:false}}]);
			assert.equal(opts.maxRetries,0); await opts.onPayload(); return result;
		},
	} as any;
	const choose = connectionChoice(models);
	const invoke = (name=model) => choose(name,{input,choices},async()=>{},AbortSignal.timeout(2000));
	await assert.rejects(invoke('other')); assert.equal(calls,0);
	assert.deepEqual(await invoke(),{choice:'measure'});
	for (const extra of [{argumentsError:'bad'},{arguments:{pid:123}},{arguments:[]},{name:'unknown'},{namespace:'other'}]) {
		result.content = [{...native,...extra}]; await assert.rejects(invoke());
	}
	const text = {type:'text',text:'words'};
	for (const content of [[native,native],[text,native],[],[text]]) { result.content=content; await assert.rejects(invoke()); }
	result = {stopReason:'stop',content:[native]}; await assert.rejects(invoke());
	result.content=[text]; assert.deepEqual(await invoke(),{text:'words'});
	for (const v of [{choice:'other'},{choice:'measure',text:'data'},{choice:'measure',args:{}},null]) assert.throws(()=>answer(v,choices));
	await assert.rejects(connectionInference({...models,completeSimple:async()=>({stopReason:'toolUse',content:[native]})} as any)(model,input,()=>{}),/No complete answer/);
});

test('a local host decision cannot be supplied by an agent, updater or paired caller',async () => {
	const {requireLocal} = await import('../src/borrowed-agent.ts');
	for (const by of ['agent:5','update:thing','addition:other','device']) assert.throws(()=>requireLocal(by));
	requireLocal('host');
});
for (const retry of [false,true]) test('MCP rechecks after '+(retry?'session renewal':'connection'),async () => {
	const {McpServer} = await import('../src/mcp.ts');
	const m = new McpServer('fixture',{kind:'stdio',command:'not-used',env:{},args:[]});
	let attempts=0, issued=0;
	m.connect=async()=>{
		attempts++;
		return {callTool:async()=>{issued++; throw new McpSessionExpiredError();}} as any;
	};
	const guard = {authorize:async()=>{},valid:()=>{if(attempts>(retry?1:0)) throw Error('Changed provider');}};
	await assert.rejects(m.call('select',{},undefined,undefined,guard),/Changed provider/);
	assert.equal(issued,retry?1:0);
});

test('no dynamic resource, loader or excluded tool can inherit a selection',async t => {
	const h = await homes(t);
	const {startBorrowed} = await import('../src/borrowed-agent.ts');
	const local = {thinkingLevel:'off' as const,cwd:'.',instructions:null,tools:{remove:[{name:'read'}]},modelTools:{remove:[{name:'edit'}]}};
	let launches = 0;
	for (const tool of ['read_mcp_resource','list_mcp_resources','list_mcp_resource_templates','tool_search','use_computer','read','edit']) {
		const params = {action:'start',...h.route,input,operation:'test',bindings:[{...choices[0],tool,args:{}}]};
		assert.throws(()=>startBorrowed(h.local,params,local,async()=>{launches++;return 'error';}));
	}
	assert.equal(launches,0); assert.equal(await h.left(),4);
});

test('a source can withdraw released text while the destination is checking spend',{timeout:8000},async t=>{
	const {local,other,route,member,until,seen,left} = await homes(t);
	const room = await other.act({op:'new',title:'Design',name:'Source'}) as string;
	const anchor = other.state.links.find(l=>l.room===room)!.anchor;
	const act = (op:string,fields={})=>other.act({op,room,anchor,...fields}) as Promise<any>;
	await act('listen',{host:'127.0.0.1'});
	await local.act({op:'join',name:'Recipient',invite:await act('invite',{access:'scoped'})});
	const source = local.state.links.find(l=>l.room===room)!;
	const target = {kind:'model',room:route.room,actor:member,grant:route.grant,model,operation:'cross'};
	const {condition} = await act('condition',{action:'issue',holder:source.id,subject:source.id,until,target,text:'selected',discloseToHolder:true});
	const held = Promise.withResolvers<()=>void>();
	const end = TLSSocket.prototype.end;
	let checks = 0;
	t.mock.method(TLSSocket.prototype,'end',function(this:TLSSocket,...args:unknown[]) {
		if (String(args[0]).startsWith('{"value":{"binding":') && ++checks === 2) {
			held.resolve(()=>{Reflect.apply(end,this,args);});
			return this;
		}
		return Reflect.apply(end,this,args);
	});
	const pending = local.act({op:'forward',room,anchor:source.anchor,action:'send',condition,destination:route.anchor,target});
	const proceed = await held.promise;
	await act('condition',{action:'withdraw',condition});
	proceed();
	await assert.rejects(pending);
	assert.equal(checks,2);
	assert.deepEqual(seen,[]);
	assert.equal(await left(),4);
});
