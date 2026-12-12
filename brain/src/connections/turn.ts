// A provider can suggest one public choice. Its reply is data, never a tool name or arguments to dispatch.
import { operationID, tag, words, type Command } from './protocol.ts';
import { hash } from './wire.ts';

export type Choice = { name: string; description: string };
export type Input = { input: string; choices: Choice[] };
export type Answer = { text: string } | { choice: string };
export type Choose = (model: string, input: Input, authorize: () => Promise<void>, signal: AbortSignal) => Promise<Answer>;
export function requireTurn(value: unknown): asserts value {
	if (!value) throw Error('Inference unavailable or changed');
}
export function fields(c: Command, allowed: string) {
	requireTurn(c && typeof c === 'object' && !Array.isArray(c) && Object.keys(c).every(k => allowed.split(' ').includes(k)));
}
export function exact(v: unknown, length: number) {
	words(v, length);
	return v as string;
}
export function options(list: unknown): Choice[] {
	requireTurn(Array.isArray(list) && list.length <= 8);
	const names = new Set<string>();
	return list.map(c => {
		fields(c, 'name description');
		const name = tag(c.name);
		requireTurn(/^[a-z][a-z0-9_]*$/.test(name) && !names.has(name));
		names.add(name);
		return {name, description: exact(c.description, 240)};
	});
}
export function route(c: Command) {
	requireTurn(typeof c.grant === 'string' && /^[a-f0-9-]{36}$/.test(c.grant));
	return { grant: c.grant, model: words(c.model,160) };
}
export function command(c: Command) {
	const base = 'op room action grant model proof';
	requireTurn(c.op === 'borrow' && (c.action === 'turn' || c.action === 'check'));
	fields(c, c.action === 'turn' ? base+' input choices operation' : base+' spend');
	requireTurn(!Object.hasOwn(c,'spend') || c.spend === true);
	requireTurn(c.proof === undefined || (typeof c.proof === 'string' && /^[a-f0-9]{64}$/.test(c.proof)));
	const common = {op:'borrow', ...route(c)};
	return c.action === 'check' ? {...common, action:'check' as const, ...(c.spend === true ? {spend:true as const} : {})} : {
		...common, action:'turn' as const, input:exact(c.input,8000), choices:options(c.choices), operation:operationID(c.operation),
	};
}
export function digest(room: string, member: string, c: ReturnType<typeof command>) {
	return hash(['borrow:1',room,member,c]);
}
export function answer(value: unknown, choices: Choice[]): Answer {
	const v = value as Command;
	if (v && Object.hasOwn(v,'text')) {
		fields(v,'text');
		return {text:exact(v.text,8000)};
	}
	fields(v,'choice');
	requireTurn(typeof v.choice === 'string' && choices.some(c => c.name === v.choice));
	return {choice:v.choice};
}
