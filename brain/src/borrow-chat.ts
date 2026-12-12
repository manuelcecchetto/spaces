// A normal chat is a history destination only. Its provider, pending submissions,
// hooks for ordinary sends and context are not the execution environment.
// Contract: prepare must return the same client and freshly selected filters for
// the destination. Selection can only narrow the original bindings. It is async;
// only synchronous destination validity can be fenced at the transport write.
// Local harness, simulated transport: node --test brain/test/borrow-chat.test.ts
import { type Context, withAbortSignal, withoutAbortSignal } from '@earendil-works/chord/context';
import { AssistantEntry, type Harness, type RegistryReader } from '@earendil-works/pi-durable';
import { borrowedModel, continueBorrowed, requireLocal, startBorrowed } from './borrowed-agent.ts';
import { asChange, type AgentChoice, type ChatStore } from './chats.ts';
import type { Client } from './connections/client.ts';
import { exact, fields, requireTurn as check } from './connections/turn.ts';
import { caller, type Json } from './rpc.ts';

export type BorrowHost = {
	registry: RegistryReader;
	chats: ChatStore;
	harness: Harness;
	context: Context;
	mcp: { prepareComputer(): Promise<void>; bindings(): Map<string, object> };
	prepare(space?: string, chat?: number): Promise<{ client: Client; local: AgentChoice }>;
};

export async function borrowChat(raw: Record<string, Json>, host: BorrowHost): Promise<Json> {
	requireLocal(caller());
	const { chat, run, ...params } = structuredClone(raw);
	check(chat === null || (typeof chat === 'number' && Number.isSafeInteger(chat) && chat > 0));
	if (params.action === 'continue') {
		check(typeof run === 'number' && Number.isSafeInteger(run) && run > 0);
		return continueBorrowed({ ...params, chat: run }, chat);
	}
	fields(params, 'action room anchor grant model operation input bindings');
	check(params.action === 'start' && run === undefined);
	const target = host.chats.borrowTarget(chat, exact(params.input, 8000));
	return execute(params, host, target.space, target);
}

export async function borrowAgent(raw: Record<string, Json>, host: BorrowHost): Promise<Json> {
	requireLocal(caller());
	const params = structuredClone(raw);
	if (params.action === 'continue') return continueBorrowed(params);
	check(params.space === undefined || (typeof params.space === 'string' && params.space.length > 0));
	return execute(params, host, params.space);
}

async function execute(params: Record<string, Json>, host: BorrowHost, space?: string, target?: ReturnType<ChatStore['borrowTarget']>) {
	const input = exact(params.input, 8000);
	const { harness, context, mcp, registry } = host;
	// Always select for the original destination, never the isolated harness ID.
	const prepare = () => host.prepare(space, target?.chat ?? undefined);
	const { client, local } = await prepare();
	const current = async () => {
		const fresh = await prepare();
		check(fresh.client === client);
		return fresh.local;
	};
	target?.valid();
	return startBorrowed(client, params, local, async (id, names, attach, signal) => {
		const scope = withAbortSignal(signal, context);
		if (names.some(name => name.startsWith('mcp__computer__'))) await mcp.prepareComputer();
		signal.throwIfAborted();
		const tools = names.map(name => ({ name }));
		const choice = asChange({ ...local, model: borrowedModel(id), thinkingLevel: 'off', tools, modelTools: tools, maxTurns: 9 });
		// Deliberately neither a listed chat nor a RunStore record: chat.entries,
		// chat.watch and search (even with runs:true) must not expose observations.
		const session = await harness.createConversation({ ownership: { kind: 'ownerless' },
			agent: { ...choice, compaction: { enabled: false } } }, scope);
		attach(Number(session.id), mcp.bindings(), registry, current, space);
		target?.valid();
		// Cancelling a waiter alone leaves placed inputs and local tools running.
		// Abort the isolated conversation, never the destination. If cancellation
		// races submission, abort again after placement with a live cleanup context.
		const abort = () => { void session.abort(withoutAbortSignal(context)).catch(() => {}); };
		signal.throwIfAborted();
		signal.addEventListener('abort', abort, { once: true });
		let settled;
		try {
			const submission = await session.submit({ type: 'input', content: input }, context);
			if (signal.aborted) abort();
			settled = await submission.wait(scope);
		} finally {
			signal.removeEventListener('abort', abort);
		}
		check(settled.status === 'done' && settled.type === 'input');
		const entry = await session.commit(tx => tx.entry(AssistantEntry, settled.answer), scope);
		const message = entry?.model?.[0];
		check(message?.role === 'assistant' && message.stopReason === 'stop' && message.content.length === 1);
		const part = message.content[0];
		check(part.type === 'text');
		return part.text;
	}, target);
}
