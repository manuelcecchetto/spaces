// A private model reference for one personal harness run. Not in Settings, the account
// catalogue, or a fallback list. No provider receives the harness transcript or local bindings.
import { awaitWithContext, BACKGROUND_CONTEXT, withAbortSignal } from '@earendil-works/chord/context';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createAssistantMessageEventStream, type AssistantMessage, type Model, type Models, type Message, type ToolCall } from '@earendil-works/pi-ai';
import { defineExtension, hook, ToolTask, type RegistryReader, type JsonObject } from '@earendil-works/pi-durable';
import type { Client } from './connections/client.ts';
import { operationID, type Command } from './connections/protocol.ts';
import { exact, fields, options, requireTurn as check, route, type Choice } from './connections/turn.ts';
import type { Json } from './rpc.ts';
import type { AgentChoice } from './chats.ts';
import { readConfig } from './home.ts';

const PROVIDER = 'spaces-borrowed';
const cost = {input:0,output:0,cacheRead:0,cacheWrite:0};
const computer = (tool:string) => tool.startsWith('mcp__computer__');
const active = new Map<string, PersonalRun>();
const actions = new Map<string, PersonalRun>();
type Binding = Choice & { tool:string; args: JsonObject };
type Submission = { operation:string; input:string; choices:Choice[] };
type Pending = { token:string; release:(s:Submission)=>void };
function permitted(filter:AgentChoice['tools'] | AgentChoice['modelTools'], name:string) {
	if (!filter) return true;
	if (Array.isArray(filter)) return filter.some(t => t.name === name);
	return !('remove' in filter && filter.remove?.some(t => t.name === name));
}
function requireTool(local:AgentChoice, name:string) {
	check(permitted(local.tools,name) && permitted(local.modelTools,name));
}
function bindings(list:unknown, local:AgentChoice): Binding[] {
	check(Array.isArray(list));
	const publicNames = options(list.map(({name,description}) => ({name,description})));
	return list.map((c,i) => {
		fields(c,'tool args name description');
		check(typeof c.tool === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,119}$/.test(c.tool));
		// These resolve resources or expand the registry dynamically; they have no
		// single implementation we can pin. Bind a concrete tool instead.
		check(!['read_mcp_resource','list_mcp_resources','list_mcp_resource_templates','tool_search','use_computer'].includes(c.tool));
		requireTool(local,c.tool);
		check(c.args && typeof c.args === 'object' && !Array.isArray(c.args) && JSON.stringify(c.args).length <= 32000);
		return {...publicNames[i],tool:c.tool,args:structuredClone(c.args)};
	});
}

// An optional destination is a local capability, never part of a provider request.
type BorrowTarget = { chat:number|null; valid:()=>void; commit:(text:string,fence:()=>void)=>Promise<Json> };
// A name alone is ambiguous when an extension shadows or wraps a tool. Reject
// both, and check the same implementation again after asynchronous authorization.
function implementation(registry:RegistryReader, name:string) {
	const view = registry.snapshot();
	const matches = view.tools().filter(({tool}) => tool.name === name);
	check(matches.length === 1 && !view.installed().some(ext => ext.wraps?.some(w => w.kind === 'tool' && w.tool === name)));
	return matches[0].tool;
}
type CurrentChoice = () => Promise<AgentChoice>;
type Attach = (chat:number,servers:Map<string,object>,registry:RegistryReader,current:CurrentChoice,space?:string)=>void;
class PersonalRun {
	private current?:CurrentChoice;
	readonly stopId = randomUUID() as string;
	space?:string;
	private verifyTool?: (name:string) => void;
	readonly target?:BorrowTarget;
	readonly id = randomUUID() as string;
	readonly remote:ReturnType<Client['borrow']>;
	readonly targets:Binding[];
	readonly route:Command;
	readonly controller = new AbortController();
	readonly signal = AbortSignal.any([this.controller.signal,AbortSignal.timeout(300000)]);
	chat = 0;
	private next?:Submission;
	private proposed?:ToolCall;
	private ran?:string;
	private final?:string;
	private pending?:Pending;
	private reply = Promise.withResolvers<Json>();
	private client:Client;
	private servers = new Map<string,object>();
	pin(servers:Map<string,object>, registry:RegistryReader) {
		const pinned = new Map(this.targets.map(({tool}) => [tool, implementation(registry,tool)]));
		this.verifyTool = name => check(pinned.get(name) === implementation(registry,name));
		for (const {tool} of this.targets) if (tool.startsWith('mcp__')) {
			const server = servers.get(tool); check(server); this.servers.set(tool,server);
		}
	}
	private dispatching = false;
	constructor(client:Client, params:Command, local:AgentChoice, target?:BorrowTarget) {
		this.target = target;
		fields(params,'action room anchor grant model operation input bindings space');
		this.client = client;
		this.route = {room:params.room,anchor:params.anchor,...route(params)};
		this.remote = client.borrow(this.route);
		this.targets = bindings(params.bindings,local);
		this.next = this.submission(params,this.targets.map(({name,description}) => ({name,description})));
	}
	private submission(params:Command, choices:Choice[]) {
		this.live();
		const operation = operationID(params.operation), input = exact(params.input,8000);
		// Consume locally as well as at the source. Never replay a possibly executed
		// choice, even after restart, a lost response or a dishonest provider.
		const key = `personal-turn:${this.route.anchor}:${operation}`, db = this.client.store();
		check(!db.saved(key)); db.save(key,true);
		return {operation,input,choices};
	}
	live() { this.signal.throwIfAborted(); this.remote.valid(); this.target?.valid(); }
	async start(run:(id:string,names:string[],attach:Attach,signal:AbortSignal)=>Promise<string>) {
		active.set(this.id,this);
		const response = this.reply.promise;
		const names = [...new Set(this.targets.map(c => c.tool))];
		// Admission and the outstanding RPC must not depend on a provider or
		// harness cooperating with cancellation. Fence abandoned work separately.
		const release = () => {
			active.delete(this.id);
			if (this.proposed) actions.delete(this.proposed.id);
		};
		const cancel = () => { release(); this.reply.reject(this.signal.reason); };
		this.signal.addEventListener('abort',cancel,{once:true});
		void run(this.id,names,(chat,servers,registry,current,space) => {
			this.live();
			this.pin(servers,registry); this.chat = chat; this.space = space; this.current = current;
		},this.signal).then(async text => {
			if (!this.final || this.final !== text) throw Error('No confirmed model answer');
			this.live();
			// Keep cancellation wired until recording settles. A submitted write
			// may still commit after timeout; a lookup alone must never start it.
			const answer = this.target ? await this.target.commit(text,()=>this.live()) : {status:'done',chat:this.chat,text};
			this.live();
			this.reply.resolve(answer);
		}).catch(error => this.reply.reject(error)).finally(() => {
			this.signal.removeEventListener('abort',cancel);
			release();
			this.controller.abort();
		});
		return response;
	}
	continue(params:Command) {
		fields(params,'action chat token room anchor grant model operation input offer');
		check(this.pending && this.pending.token === params.token && params.chat === this.chat);
		check(Object.entries(this.route).every(([k,v]) => params[k] === v));
		const names = params.offer;
		check(Array.isArray(names) && names.length <= this.targets.length);
		const choices = this.targets.filter(t => names.includes(t.name)).map(({name,description}) => ({name,description}));
		check(choices.length === names.length);
		const next = this.submission(params,choices);
		this.reply = Promise.withResolvers<Json>();
		this.pending.release(next); this.pending = undefined;
		return this.reply.promise;
	}
	private async observation(messages:Message[],signal:AbortSignal) {
		const call = this.proposed;
		check(call && this.ran === call.id);
		const result = messages.findLast(m => m.role === 'toolResult' && m.toolCallId === call.id);
		check(result?.role === 'toolResult' && result.toolName === call.name && !result.isError);
		actions.delete(call.id); this.proposed = undefined; this.ran = undefined;
		const token = randomUUID();
		const wait = Promise.withResolvers<Submission>();
		this.pending = {token, release:wait.resolve};
		const stop = () => {this.pending = undefined; wait.reject(Error('Stopped'));};
		signal.addEventListener('abort',stop,{once:true});
		// Only the trusted local caller receives this observation. Do not copy it
		// to the next model input, even if it is only a single text block.
		const output = result.content.flatMap(c => c.type === 'text' ? [c.text] : []).join('\n').slice(0,32000).toWellFormed();
		const destination:Record<string,Json> = this.target ? {chat:this.target.chat,run:this.chat} : {chat:this.chat};
		this.reply.resolve({status:'observation',...destination,stopId:this.stopId,token,tool:call.name,output});
		try { return await wait.promise; } finally { signal.removeEventListener('abort',stop); }
	}
	// A new selection can veto a pinned binding, never supply a new one.
	private async allowed(names:string[],signal:AbortSignal) {
		this.live(); signal.throwIfAborted();
		check(this.current && this.verifyTool);
		const local = await this.current();
		this.live(); signal.throwIfAborted();
		for (const name of names) {
			requireTool(local,name);
			this.verifyTool(name);
			if (computer(name)) check(readConfig().computerUse !== false);
		}
	}
	async generate(messages:Message[],signal:AbortSignal) {
		check(!this.dispatching); this.dispatching = true;
		signal.throwIfAborted(); this.live();
		const current = this.next ?? await this.observation(messages,signal);
		this.next = undefined;
		await this.allowed(current.choices.map(choice => {
			const target = this.targets.find(t => t.name === choice.name);
			check(target); return target.tool;
		}),signal);
		// The transport preflights authority asynchronously before writing the input.
		const answer = await this.remote.turn(current,signal,() => this.live());
		signal.throwIfAborted(); this.live();
		if ('text' in answer) { this.final = answer.text; return {type:'text' as const,text:answer.text}; }
		const index = this.targets.findIndex(t => t.name === answer.choice);
		check(index >= 0 && current.choices.some(c => c.name === answer.choice));
		const [target] = this.targets.splice(index,1);
		const id = 'borrow-'+randomUUID();
		this.proposed = {id,type:'toolCall',name:target.tool,arguments:target.args};
		actions.set(id,this); this.dispatching = false;
		return structuredClone(this.proposed);
	}
	async authorize(chat:number, call:ToolCall, signal?:AbortSignal) {
		const c = this.proposed;
		check(c && !this.ran && chat === this.chat && c.id === call.id && c.name === call.name && isDeepStrictEqual(c.arguments,call.arguments));
		this.ran = c.id;
		await this.authorizeDispatch(call.name,signal ? AbortSignal.any([this.signal,signal]) : this.signal);
	}
	async authorizeDispatch(name:string, signal:AbortSignal) {
		await this.remote.check(signal);
		await this.allowed([name],signal);
	}
	atMcp(id:string, name:string, args:unknown, server:object) {
		check(this.servers.get(name) === server);
		this.live();
		check(this.ran === id && this.proposed?.name === name && isDeepStrictEqual(this.proposed.arguments,args));
		if (computer(name)) check(readConfig().computerUse !== false);
	}
}

// Runs after editable gates, so a denied or rewritten call does not inherit approval.
export const borrowedGate = () => defineExtension({name:'borrowed-gate',hooks:[hook(ToolTask,{
	beforeTool:async (call,api,context) => {
		if (!call.id.startsWith('borrow-')) return;
		const run = actions.get(call.id);
		check(run && !call.parent);
		await awaitWithContext(run.authorize(Number(api.conversationId),call,context.abortSignal),withAbortSignal(run.signal,context));
		run.live();
	},
})]});
export function borrowedMcp(id:string,name:string,args:unknown,server:object,signal?:AbortSignal) {
	if (!id.startsWith('borrow-')) return;
	const run = actions.get(id); check(run);
	const live = signal ? AbortSignal.any([signal,run.signal]) : run.signal;
	const valid = () => { live.throwIfAborted(); run.atMcp(id,name,args,server); };
	valid();
	return {signal:live, valid, authorize:() => run.authorizeDispatch(name,live)};
}
export function requireLocal(by:string) {
	if (by !== 'host') throw Error('A local host decision is required');
}
export function borrowedSpace(chat:number) {
	return [...active.values()].find(run => run.chat === chat)?.space;
}
// Cancellation is local and immediate, even while the harness is awaiting a
// continuation. Never persist a capability or register the private conversation.
export function stopBorrowed(id:string, by:string) {
	const run = [...active.values()].find(one => one.stopId === id);
	if (!run) return undefined;
	requireLocal(by);
	run.controller.abort();
	return run.chat;
}
export function continueBorrowed(params:Command, destination?:number|null) {
	const run = [...active.values()].find(r => r.chat === params.chat);
	check(run && run.target?.chat === destination);
	return run.continue(params);
}
export function startBorrowed(client:Client, params:Command, local:AgentChoice, run:Parameters<PersonalRun['start']>[0], target?:BorrowTarget) {
	check(params.action === 'start' && active.size < 8);
	return new PersonalRun(client,params,local,target).start(run);
}
function stream(model:Model<string>, messages:Message[], signal?:AbortSignal) {
	const events = createAssistantMessageEventStream();
	const message:AssistantMessage = {role:'assistant',api:PROVIDER,model:model.id,provider:PROVIDER,
		timestamp:Date.now(),content:[],stopReason:'pending',usage:{...cost,totalTokens:0,cost:{...cost,total:0}}};
	void (async () => {
		try {
			const run = active.get(model.id); check(run);
			// End the actual harness stream even if the transport ignores abort.
			const live = signal ? AbortSignal.any([signal,run.signal]) : run.signal;
			const part = await awaitWithContext(run.generate(messages,live),withAbortSignal(live,BACKGROUND_CONTEXT));
			run.live(); signal?.throwIfAborted();
			message.content = [part]; message.stopReason = part.type === 'text' ? 'stop' : 'toolUse';
			events.push({type:'done',reason:message.stopReason,message});
		} catch {
			message.stopReason = signal?.aborted ? 'aborted' : 'error';
			message.errorMessage = 'Borrowed inference stopped. Check local activity and the operation receipt before continuing.';
			events.push({type:'error',reason:message.stopReason,error:message});
		} finally { events.end(); }
	})();
	return events;
}
export const borrowedModel = (modelId:string) => ({provider:PROVIDER,modelId});
// Resolve by private run ID only. No fallback, auto-discovery, compaction provider or transcript forwarding.
export function borrowedModels(models:Models):Models {
	return new Proxy(models, {get(target,key) {
		if (key === 'getModel') return (provider:string,id:string) => provider !== PROVIDER ? target.getModel(provider,id) :
			!active.has(id) ? undefined : {provider,id,name:'Borrowed inference',api:PROVIDER,baseUrl:'',input:['text'],
				reasoning:false,contextWindow:1000000,maxTokens:1000,cost};
		const method = Reflect.get(target,key,target);
		if (typeof method !== 'function') return method;
		if (['streamSimple','stream','completeSimple','complete'].includes(String(key))) return (model:Model<string>,context:{messages:Message[]},options?:{signal?:AbortSignal}) => {
			if (model.provider !== PROVIDER) return method.call(target,model,context,options);
			check(key === 'streamSimple');
			return stream(model,context.messages,options?.signal);
		};
		return method.bind(target);
	}});
}
