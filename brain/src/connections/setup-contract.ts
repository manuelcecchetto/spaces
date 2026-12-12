// The offer is private to one membership. Source disclosure needs a separate release.
import { operationID, tag, words, type Command } from './protocol.ts';
import { hash } from './wire.ts';

export type Offer = {
	room: string; member: string; name: string; grant: string; revision: string;
	model: string; turns: number; children: number; depth: number; until: number;
};
export function revision(source: string, knowledge: string, model: string, turns: number, children: number, depth: number) {
	// Change the dialect version if the guest contract or derivation semantics change.
	return hash(['text-loop:1', source, knowledge, model, turns, children, depth]);
}
// An empty model is a denial, never a request to select the room default.
export function inferenceLimits(v: Command) {
	const turns = bound(v.turns,0,16);
	const model = turns === 0 ? '' : words(v.model,160);
	requireSetup(v.model === model);
	return { model, turns };
}
export type Bundle = Offer & { source: string; knowledge: string; permit: string };
// One fixed dialect; never deserialize a provider, tool, hook or native module.
export function bundle(v: Command): Bundle {
	const { room, member, name, grant, revision: digest, permit } = v;
	for (const id of [room, member, grant, permit]) requireSetup(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id));
	const source = exact(v.source,16000), knowledge = v.knowledge === '' ? '' : exact(v.knowledge,8000);
	const { model, turns } = inferenceLimits(v);
	const children = bound(v.children,0,8), depth = bound(v.depth,0,4);
	const pinned = revision(source, knowledge, model, turns, children, depth);
	requireSetup(digest === pinned);
	return { room:room as string, member:member as string, name:tag(name), grant:grant as string, permit:permit as string,
		revision:pinned, model, turns, children, depth, until:bound(v.until,1,Number.MAX_SAFE_INTEGER), source, knowledge };
}
export const states = ['pending', 'approved', 'running', 'cancelled', 'interrupted', 'failed', 'complete'] as const;
export type Status = typeof states[number];
export function requireSetup(ok: unknown): asserts ok {
	if (!ok) throw Error('Setup unavailable or changed');
}
export function bound(n: unknown, min: number, max: number) {
	requireSetup(typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max);
	return n;
}
export function exact(v: unknown, limit: number) {
	words(v, limit);
	return v as string;
}
// Do not forward arbitrary fields, even to a valid source. An offer is not authority
// to disclose an input. An approved derivation is not authority to return a result.
export function setupFields(c: Command, owner: boolean) {
	const run = 'name grant operation digest';
	const fields: Record<string,string> = owner ? {
		share: 'member name grant revision until', unshare: 'member name grant revision permit',
		offer: 'member name source knowledge model turns children depth slots until',
		withdraw: 'member name grant', inspect: 'member operation', approve: `member ${run} model`,
		cancel: `member ${run}`, release: `member ${run} outputHash`,
	} : {
		fetch: 'name grant revision permit', describe: 'name', request: 'operation name grant revision model input',
		start: run, status: run, cancel: run, result: run,
	};
	requireSetup(typeof c.action === 'string' && Object.hasOwn(fields, c.action));
	const keys = fields[c.action].split(' ');
	for (const k of Object.keys(c)) requireSetup(['op','room','action','proof',...keys].includes(k));
	for (const k of keys) {
		const v = c[k];
		if (['depth','turns','children','until','slots'].includes(k)) requireSetup(Number.isSafeInteger(v));
		else {
			requireSetup(typeof v === 'string');
			if (['digest','revision','outputHash'].includes(k)) requireSetup(/^[a-f0-9]{64}$/.test(v));
			if (k === 'operation') operationID(v);
			if (k === 'name') tag(v);
			if (k === 'grant' || k === 'member' || k === 'permit') requireSetup(/^[a-f0-9-]{36}$/.test(v));
			// Request and approval carry no turn count; the host matches the exact stored model.
			if (k === 'model' && v !== '') requireSetup(words(v,160) === v);
			if (k === 'input') exact(v,8000);
		}
	}
	if (c.proof !== undefined) requireSetup(typeof c.proof === 'string' && /^[a-f0-9]{64}$/.test(c.proof));
}
export function requestHash(o: Offer, operation: string, input: string) {
	return hash(['setup:1', o.room, o.member, o.name, o.grant, o.revision, o.model,
		o.turns, o.children, o.depth, o.until, operation, input]);
}
export function setupResponse(c: Command, value: unknown, member: string) {
	const v = value as Command;
	requireSetup(v && v.room === c.room && v.member === member && v.action === c.action);
	if (c.action === 'fetch') {
		const copy = bundle(v);
		requireSetup(Object.keys(v).every(k => k === 'action' || Object.hasOwn(copy,k)) &&
			copy.name === c.name && copy.grant === c.grant && copy.revision === c.revision && copy.permit === c.permit);
		return copy;
	}
	const limits = inferenceLimits(v);
	if (c.action === 'describe' || c.action === 'request') {
		requireSetup(v.name === c.name && typeof v.grant === 'string' && /^[a-f0-9-]{36}$/.test(v.grant));
		requireSetup(typeof v.revision === 'string' && /^[a-f0-9]{64}$/.test(v.revision));
		const offer: Offer = {
			room: v.room as string, member, name: tag(v.name), grant: v.grant, revision: v.revision,
			...limits, until: bound(v.until,1,Number.MAX_SAFE_INTEGER),
			children: bound(v.children,0,8), depth: bound(v.depth,0,4),
		};
		if (c.action === 'describe') return offer;
		requireSetup(offer.grant === c.grant && offer.revision === c.revision && offer.model === c.model &&
			v.digest === requestHash(offer, operationID(c.operation), c.input as string));
	} else requireSetup(v.digest === c.digest && v.name === c.name && v.grant === c.grant);
	requireSetup(v.operation === c.operation && states.some(state => state === v.state) && typeof v.released === 'boolean');
	const status = { name:c.name, grant:c.grant, operation: c.operation, digest: v.digest, state: v.state, released: v.released,
		turns: bound(v.turnsUsed,0,limits.turns), children: bound(v.childrenUsed,0,8) };
	if (c.action !== 'result') return status;
	requireSetup(v.state === 'complete' && v.released);
	return { ...status, output: exact(v.output,8000) };
}
