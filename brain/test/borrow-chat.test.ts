// Real personal harness and SQLite, no provider account or transport.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, after } from 'node:test';
import type { Json } from '../src/rpc.ts';
import type { Client } from '../src/connections/client.ts';

const dir = mkdtempSync(join(tmpdir(), 'borrow-chat-'));
process.env.SPACES_HOME = dir;
after(() => rmSync(dir, {recursive:true, force:true}));
const { BACKGROUND_CONTEXT: context } = await import('@earendil-works/chord/context');
const { createModels, fauxProvider, fauxAssistantMessage } = await import('@earendil-works/pi-ai');
const { Harness, createRegistry, defineExtension, defineTool } = await import('@earendil-works/pi-durable');
const { openNodeSqliteStorage } = await import('@earendil-works/pi-durable/storage/sqlite/node');
const { obj } = await import('@earendil-works/pi-schema');
const { Recall } = await import('../src/recall.ts');
const { RunStore } = await import('../src/runs.ts');
const { borrowAgent, borrowChat } = await import('../src/borrow-chat.ts');
const { borrowedGate, borrowedMcp, borrowedModels, continueBorrowed, stopBorrowed } = await import('../src/borrowed-agent.ts');
const { ChatStore } = await import('../src/chats.ts');
const { reduce } = await import('../src/chat.ts');
const { as } = await import('../src/rpc.ts');

const route = {room:'room', anchor:'anchor', grant:'00000000-0000-0000-0000-000000000001', model:'explicit/test'};
const bindings = [{name:'measure', description:'Read one value', tool:'probe', args:{}}];
const start = (chat:number|null, operation:string) => ({...route, chat, operation, action:'start', input:'selected', bindings});
const page = {order:'ascending' as const, limit:100};

test('one chat note after confirmation; private tool results stay in the isolated harness', {timeout:20000}, async () => {
	const spent = new Set<string>(), turns:unknown[] = [];
	let calls = 0, authorized = true, epoch = 0;
	let restricted: number | undefined, prepared: number | undefined;
	let preflight: (() => Promise<void>) | undefined, onCheck: (() => void) | undefined;
	let blockedSpace: string | undefined;
	const mcpName = 'mcp__test__probe', server = {};
	let checks = 0, dispatched = 0;
	const client = {
		store: () => ({saved:(key:string) => spent.has(key), save:(key:string) => spent.add(key)}),
		borrow: () => {
			const pinned = epoch;
			return {
				valid() { assert.equal(epoch,pinned); },
				async check() { assert(authorized); checks++; onCheck?.(); },
				async turn(request:{choices:{name:string}[]}, _signal:AbortSignal, fence?:()=>void) {
					assert(authorized);
					await preflight?.();
					fence?.();
					turns.push(request);
					return request.choices.length ? {choice:request.choices[0].name} : {text:'confirmed'};
				},
			};
		},
	} as unknown as Client;
	const ordinary = Promise.withResolvers<string>();
	async function open(withProvider = false) {
		const models = createModels();
		if (withProvider) {
			const faux = fauxProvider({provider:'faux',models:[{id:'one'}],tokensPerSecond:100000});
			models.setProvider(faux.provider);
			faux.setResponses([request => {
				ordinary.resolve(JSON.stringify(request.messages));
				return fauxAssistantMessage('ordinary reply');
			}]);
		}
		const registry = createRegistry();
		registry.install(defineExtension({name:'test', tools:[defineTool({name:'probe',description:'Local only',parameters:obj({}),
			execute:async () => { calls++; return {output:[{type:'text' as const,text:'LOCAL_ONLY 7'}]}; },
		})]}));
		registry.install(defineExtension({name:'test-mcp',tools:[defineTool({name:mcpName,description:'Local only',parameters:obj({}),
			execute:async (args,api) => {
				const guard = borrowedMcp(api.callId,mcpName,args,server);
				assert(guard);
				await guard.authorize(); guard.valid();
				dispatched++;
				return {output:[{type:'text' as const,text:'ok'}]};
			},
		})]}));
		registry.install(borrowedGate());
		const harness = await Harness.open(await openNodeSqliteStorage(join(dir,'brain.sqlite')), {
			registry, models:borrowedModels(models), env:()=>undefined,
		},context);
		const chats = new ChatStore(harness, async () => {
			assert(withProvider,'unexpected ordinary agent selection');
			return {model:{provider:'faux', modelId:'one'},thinkingLevel:'off',cwd:dir,instructions:null,tools:null};
		}, context);
		await chats.load();
		const runs = new RunStore(harness, context);
		await runs.load();
		chats.runs = () => runs.records();
		chats.isRun = id => runs.has(id);
		const recall = chats.recall = new Recall();
		const host = {chats,harness,context,registry,
			mcp:{prepareComputer:async () => assert.fail(), bindings:()=>new Map([[mcpName,server]])},
			prepare:async (space?:string, chat?:number) => {
				prepared = chat;
				const blocked = restricted !== undefined && chat === restricted;
				return {client,local:{thinkingLevel:'off' as const,cwd:dir,instructions:null,
					tools:blockedSpace !== undefined && space === blockedSpace ? [] : null,
					modelTools:blocked ? {remove:[{name:'probe'}]} : undefined}};
			},
		};
		const ask = (p:Record<string,Json>) => borrowChat(p,host) as Promise<Record<string,Json>>;
		const agent = (p:Record<string,Json>) => borrowAgent(p,host) as Promise<Record<string,Json>>;
		async function hidden(id:number) {
			assert(!runs.has(id));
			await assert.rejects(chats.open(id),/no chat/);
			await assert.rejects(chats.entries(id,page),/no chat/);
			await assert.rejects(chats.output(id,'probe'),/no chat/);
			await assert.rejects(chats.usage(id),/no chat/);
			await assert.rejects(chats.send(id,'pivot'),/agent.borrow/);
			await assert.rejects(chats.goOn(id),/agent.borrow/);
			// Prove the index really contains this tool result before testing the public reader.
			const query = 'LOCAL_ONLY';
			const indexed = await recall.search({query,chats:[id],limit:10,passages:1,order:'newest'});
			assert.equal(indexed.found[0]?.chat,id);
			assert.deepEqual(await chats.search(query,{runs:true,archived:true}),[]);
			assert.deepEqual(await chats.search(query,{runs:true,chats:[id]}),[]);
		}
		return {chats,ask,agent,hidden,registry,close:async()=>{await recall.stop();await harness.close(context);}};
	}
	let h = await open();
	try {
		const initial = {...start(null,'init'),bindings:[]};
		for (const by of ['agent:1','addition:other','device']) await assert.rejects(as(by,()=>h.ask(initial)),/local host/);
		const {chat:_, ...missing} = initial;
		await assert.rejects(h.ask(missing));
		const invalid: Record<string,Json>[] = [{chat:999},{space:'other'},{history:true},{run:1},{action:'other'},{tools:['probe']},{modelTools:['probe']}];
		for (const bad of invalid) await assert.rejects(h.ask({...initial,...bad}));
		assert.equal(turns.length,0);
		const first = await h.ask(initial);
		assert.equal(first.status,'done');
		const chat = Number(first.chat);
		await h.chats.note(chat,'test.private',{text:'AMBIENT'});
		await assert.rejects(h.chats.note(chat,'app.borrowed',{text:'forged'}));
		const before = await h.chats.entries(chat,page);
		restricted = chat;
		await assert.rejects(h.ask(start(chat,'restricted')));
		assert.equal(prepared,chat); assert.equal(turns.length,1);
		restricted = undefined;
		const wrapper = defineExtension({name:'override',wraps:[{kind:'tool',tool:'probe',wrap:tool=>tool}]});
		h.registry.install(wrapper);
		await assert.rejects(h.ask(start(chat,'wrapped')));
		h.registry.uninstall(wrapper);
		assert.equal(turns.length,1);
		const seen = await h.ask(start(chat,'one'));
		assert.equal(seen.status,'observation'); assert.equal(seen.chat,chat);
		assert.equal(seen.output,'LOCAL_ONLY 7'); assert.equal(calls,1);
		const run = Number(seen.run);
		assert.notEqual(chat,run);
		assert.deepEqual(await h.chats.entries(chat,page),before);
		await h.hidden(run);
		await assert.rejects(h.chats.fork(run));
		await assert.rejects(h.ask(start(run,'move')));
		const follow = {...route,action:'continue',run,chat,token:seen.token,operation:'two',input:'approved 7',offer:[]};
		assert.throws(()=>continueBorrowed({...route,action:'continue',chat:run,token:seen.token,operation:'two',input:'wrong',offer:[]}));
		for (const bad of [{chat:null},{chat:run},{run:chat},{token:'wrong'},{model:'other'},{grant:'other'},{anchor:'other'},{operation:'one'},{offer:['measure']}])
			await assert.rejects(h.ask({...follow,...bad}));
		assert.equal(turns.length,2);
		const done = await h.ask(follow);
		assert.equal(done.chat,chat); assert.equal(done.text,'confirmed');
		assert.deepEqual(turns,[{operation:'init',input:'selected',choices:[]},
			{operation:'one',input:'selected',choices:[{name:'measure',description:'Read one value'}]},
			{operation:'two',input:'approved 7',choices:[]}]);
		await assert.rejects(h.ask(follow));
		await h.close(); h = await open();
		await assert.rejects(h.ask(follow));
		await assert.rejects(h.ask(start(chat,'one')));
		await h.hidden(run);
		const history = await h.chats.entries(chat,page) as {items:Record<string,Json>[]};
		const note = history.items.find(e=>e.id===done.entry)!;
		assert.equal(note.kind,'app.borrowed');
		const at = (note.data as Record<string,Json>).at;
		assert(typeof at === 'number' && at > 0);
		assert.deepEqual(note.data,{input:'selected',text:'confirmed',at});
		await h.chats.open(chat);
		const projection = h.chats.patch(chat,0,undefined);
		assert.equal(projection.length,2);
		const id = `borrowed:${done.entry}`;
		assert.deepEqual(projection.turns[1].head,{id,text:'selected',files:[],at,endedAt:at,live:false,answer:{id:`${id}.0`,text:'confirmed'}});
		assert.doesNotMatch(JSON.stringify(projection),/LOCAL_ONLY|AMBIENT|approved 7|measure/);
		assert.equal(note.model,undefined);
		assert.doesNotMatch(JSON.stringify(history),/LOCAL_ONLY|approved 7|measure/);
		const held = await h.ask(start(chat,'three'));
		authorized = false;
		await assert.rejects(h.ask({...follow,token:held.token,run:held.run,operation:'four'}));
		assert.equal(turns.length,4); assert.deepEqual(await h.chats.entries(chat,page),history);
		authorized = true;
		const changed = await h.ask(start(chat,'five'));
		epoch++;
		await assert.rejects(h.ask({...follow,token:changed.token,run:changed.run,operation:'six'}));
		assert.equal(turns.length,5); assert.deepEqual(await h.chats.entries(chat,page),history);
		const agentStart = {...route,action:'start',operation:'agent',input:'selected',bindings};
		await assert.rejects(as('device',()=>h.agent(agentStart)),/local host/);
		const obs = await h.agent(agentStart);
		assert.equal(obs.status,'observation'); assert.equal(obs.output,'LOCAL_ONLY 7');
		const privateId = Number(obs.chat);
		await h.hidden(privateId);
		const resume = {...route,action:'continue',chat:obs.chat,token:obs.token,operation:'finish',input:'chosen',offer:[]};
		assert.deepEqual(await h.agent(resume),{status:'done',chat:privateId,text:'confirmed'});
		await h.hidden(privateId);
		const paused = await h.agent({...agentStart,operation:'pause'});
		assert.equal(typeof paused.stopId,'string');
		assert.throws(()=>stopBorrowed(String(paused.stopId),'device'),/local host/);
		assert.equal(stopBorrowed(String(paused.stopId),'host'),paused.chat);
		await assert.rejects(h.agent({...resume,chat:paused.chat,token:paused.token,operation:'stopped'}));
		const pending = await h.ask(start(chat,'pause-chat'));
		assert.equal(stopBorrowed(String(pending.stopId),'host'),pending.run);
		await assert.rejects(h.ask({...follow,token:pending.token,run:pending.run,operation:'cancelled-chat'}));
		assert.deepEqual(await h.chats.entries(chat,page),history);
		const count = turns.length;
		await h.close(); h = await open(true);
		await h.hidden(privateId);
		await assert.rejects(h.agent(resume)); await assert.rejects(h.agent(agentStart));
		assert.equal(turns.length,count);
		await assert.rejects(h.ask({...follow,token:changed.token,run:changed.run,operation:'six'}));
		// Simulate the asynchronous grant check between starting a turn and writing its payload.
		preflight = () => h.chats.archive(chat);
		await assert.rejects(h.ask({...start(chat,'archive-in-flight'),bindings:[]}));
		assert.equal(turns.length,count);
		await h.chats.restore(chat);
		preflight = () => h.chats.place(chat,'project');
		await assert.rejects(h.ask(start(chat,'move-in-flight')));
		assert.equal(turns.length,count);
		preflight = undefined;

		// The chooser sees the destination, never the isolated execution chat. The
		// implementation stays identical throughout both kinds of policy change.
		const pair = [...bindings,{...bindings[0],name:'repeat'}];
		for (const filter of ['chooser','space']) {
			const block = () => { if (filter === 'chooser') restricted = chat; else blockedSpace = 'project'; };
			const reset = () => { restricted = undefined; blockedSpace = undefined; };
			const observation = await h.ask({...start(chat,`first-${filter}`),bindings:pair});
			assert.equal(observation.status,'observation');
			const sentBefore:number = turns.length, ranBefore:number = calls;
			block();
			await assert.rejects(h.ask({...follow,token:observation.token,run:observation.run,operation:`again-${filter}`,offer:['repeat']}));
			assert.equal(turns.length,sentBefore);
			assert.equal(calls,ranBefore);
			reset();
			onCheck = block;
			await assert.rejects(h.ask(start(chat,`dispatch-${filter}`)));
			assert.equal(turns.length,sentBefore+1);
			assert.equal(calls,ranBefore);
			onCheck = undefined;
			reset();
		}
		// A connected tool can await another authorization after the harness gate.
		const remoteTool = {...start(chat,'mcp-denied'),bindings:[{...bindings[0],tool:mcpName}]};
		checks = 0;
		onCheck = () => { if (checks === 2) blockedSpace = 'project'; };
		await assert.rejects(h.ask(remoteTool));
		assert.equal(checks,2); assert.equal(dispatched,0);
		blockedSpace = undefined; onCheck = undefined;
		const allowed = await h.ask({...remoteTool,operation:'mcp-allowed'});
		assert.equal(allowed.status,'observation'); assert.equal(dispatched,1);
		assert.equal(stopBorrowed(String(allowed.stopId),'host'),allowed.run);
		await h.chats.place(chat,null);
		await h.chats.archive(chat);
		await assert.rejects(h.ask(start(chat,'archived')));
		await h.chats.restore(chat);
		assert.equal(await h.chats.send(chat,'ordinary question'),chat);
		const sent = await ordinary.promise;
		assert.match(sent,/ordinary question/);
		assert.doesNotMatch(sent,/selected|confirmed|LOCAL_ONLY|AMBIENT|approved 7/);
	} finally { await h.close(); }
});

test('a borrowed answer between ordinary steps never acquires the ordinary reply or live state', () => {
	const entries = [
		{id:1,kind:'app.said',data:{text:'ordinary'},model:[{role:'user',timestamp:1,content:'ordinary'}]},
		{id:2,kind:'app.borrowed',data:{input:'selected',text:'confirmed',at:2}},
		{id:3,kind:'pi.assistant',model:[{role:'assistant',timestamp:3,content:[{type:'text',text:'ordinary reply'}],stopReason:'stop'}]},
	];
	const view = reduce({entries:entries as never,docs:{'pi.live':{run:{taskId:1}}}});
	assert.equal(view.turns[0].answer?.text,'ordinary reply');
	assert.equal(view.turns[0].live,true);
	assert.equal(view.turns[1].answer?.text,'confirmed');
	assert.equal(view.turns[1].live,false);
	assert.deepEqual(view.turns[1].steps,[]);
});

test('deadline aborts a running local tool and frees all slots even with stuck inference', {timeout:5000}, async t => {
	// Advance just the run deadline, once every run is in flight. No timing race
	// with SQLite startup or the harness scheduler.
	let deadline = new AbortController();
	const timeout = AbortSignal.timeout;
	t.mock.method(AbortSignal,'timeout',(ms:number) => ms === 300000 && !deadline.signal.aborted
		? deadline.signal : timeout(ms));
	const started = Promise.withResolvers<void>(), stopped = Promise.withResolvers<void>();
	const blocked = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	const registry = createRegistry();
	let calls = 0, waiting = 0, entries = 0;
	registry.install(defineExtension({name:'local',tools:[defineTool({name:'probe',description:'Cancellable',parameters:obj({}),
		execute:async (_args,_api,ctx) => {
			calls++;
			const signal = ctx.abortSignal;
			assert(signal);
			signal.addEventListener('abort',() => stopped.resolve(),{once:true});
			started.resolve();
			await stopped.promise;
			return {output:[{type:'text' as const,text:'too late'}]};
		},
	})]}));
	registry.install(borrowedGate());
	const harness = await Harness.open(await openNodeSqliteStorage(join(dir,'deadline.sqlite')), {
		registry, models:borrowedModels(createModels()), env:()=>undefined,
	},context);
	const spent = new Set<string>();
	const client = {
		store:()=>({saved:(key:string)=>spent.has(key), save:(key:string)=>spent.add(key)}),
		borrow:()=>({valid(){},async check(){},async turn({operation}:{operation:string}) {
			if (operation.startsWith('stuck')) {
				if (++waiting === 7) blocked.resolve();
				await release.promise; // ignores abort and returns both kinds of late response
			}
			return operation.endsWith('text') ? {text:'answer'} : {choice:'measure'};
		}}),
	} as unknown as Client;
	const chats = {borrowTarget:()=>({chat:null,valid(){},commit:async()=>{entries++;return {status:'done'};}})} as unknown as InstanceType<typeof ChatStore>;
	const ask = (op:string) => borrowChat(start(null,op),{chats,harness,context,registry,
		mcp:{prepareComputer:async()=>assert.fail(),bindings:()=>new Map()},
		prepare:async()=>({client,local:{thinkingLevel:'off',cwd:dir,instructions:null,tools:null}}),
	});
	try {
		const results = Promise.allSettled([ask('local'),...Array.from({length:7},(_,i)=>ask(`stuck-${i}${i%2 ? '-text' : ''}`))]);
		await Promise.all([started.promise,blocked.promise]);
		await assert.rejects(ask('full-text'));
		deadline.abort(new DOMException('Deadline','TimeoutError'));
		await stopped.promise;
		for (const result of await results) {
			assert.equal(result.status,'rejected');
			assert.equal(result.reason,deadline.signal.reason);
		}
		await harness.waitForIdle(context); // providers are still blocked
		assert.equal(entries,0);
		await assert.rejects(ask('local')); // no replay after cancellation
		await Promise.all(Array.from({length:8},(_,i)=>ask(`fresh-${i}-text`)));
		release.resolve();
		await harness.waitForIdle(context);
		assert.equal(calls,1);
		assert.equal(entries,8);
		for (const stage of ['lookup','write']) {
			deadline = new AbortController();
			const reached = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
			let writes = 0;
			const suspend = async () => { reached.resolve(); await finish.promise; };
			const history = Object.assign(Object.create(ChatStore.prototype),{
				metas:[],save:async()=>{},harness:{createConversation:async()=>{
					if (stage === 'lookup') await suspend();
					return {id:123,submit:async()=>{
						writes++;
						if (stage === 'write') await suspend();
						return {wait:async()=>({entry:1})};
					}};
				}},
			});
			const ordinaryTarget = chats.borrowTarget;
			chats.borrowTarget = history.borrowTarget.bind(history);
			const pending = ask(`${stage}-text`);
			await reached.promise;
			deadline.abort(new DOMException('Deadline','TimeoutError'));
			await assert.rejects(pending,/Deadline/);
			chats.borrowTarget = ordinaryTarget;
			await Promise.all(Array.from({length:8},(_,i)=>ask(`${stage}-${i}-text`)));
			finish.resolve();
			await new Promise<void>(resolve=>setImmediate(resolve));
			assert.equal(writes,stage==='lookup'?0:1);
		}
	} finally {
		stopped.resolve(); release.resolve();
		await harness.close(context);
	}
});
