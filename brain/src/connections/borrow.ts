// The owner grants free-form inference separately from task reviews or hosted execution.
// No session state, tool implementations, provider replies or prompts in the shared record.
import { randomUUID } from 'node:crypto';
import { account, bind, type Terms } from './meter.ts';
import { member, limit } from './limits.ts';
import { answer, command, digest, fields, requireTurn as check, type Choose } from './turn.ts';
import type { Workspace, Command } from './workspace.ts';

type Grant = { grant:string; model:string; generation:number; until:number; meter?:Terms };
// Older hosts must not read a metered grant as an ordinary unmetered grant.
type Stored = Grant | { metered: Grant & {meter:Terms} };
function load(db:Workspace, slot:string) {
	const value = db.saved<Stored>(slot);
	if (value && 'metered' in value) {
		check(value.metered?.meter);
		return value.metered;
	}
	return value;
}
const key = (room:string, id:string) => `borrow:${room}:${id}`;
export function allow(db: Workspace, room:string, owner:string, c:Command) {
	return db.transaction(() => {
		const s = db.snapshot(room,owner);
		const m = member(s,c.member);
		check(member(s,owner).role === 'owner' && m.role !== 'owner');
		const slot = key(room,m.id), old = load(db,slot);
		if (c.action === 'withdraw') {
			fields(c,'op room action member grant');
			check(old && c.grant === old.grant);
			db.save(slot,null);
			return {withdrawn:old.grant};
		}
		fields(c,'op room action member model until meter');
		const generation = m.generation ?? 0;
		check(c.action === 'allow' && s.room.model && c.model === s.room.model && m.credits > 0);
		check(!old || old.generation !== generation || old.until <= s.now);
		const grant = {grant:randomUUID(), model:s.room.model, generation,
			until:limit(c.until,s.now+1,Math.min(m.until,s.now+30*86400000))};
		if (Object.hasOwn(c,'meter')) {
			const metered = {...grant,meter:bind(db,s,c.meter,grant.until)};
			db.save(slot,{metered});
			return metered;
		}
		db.save(slot,grant);
		return grant;
	});
}
export async function provide(db:Workspace, room:string, id:string, raw:Command, run:Choose | undefined,
	verify:(phase:string) => Promise<void>, signal:AbortSignal) {
	const c = command(raw), binding = digest(room,id,c);
	const current = () => {
		signal.throwIfAborted();
		const s = db.snapshot(room,id), m = member(s,id), grant = load(db,key(room,id));
		check(grant && grant.until > s.now && grant.grant === c.grant && grant.generation === (m.generation ?? 0));
		check(grant.model === c.model && grant.model === s.room.model && run);
		return {m, budget:grant.meter ? account(db,s,grant.meter) : undefined};
	};
	if (c.action === 'check') {
		const preflight = () => db.transaction(() => {
			const {m,budget} = current();
			if (c.spend) {
				check(m.credits > 0);
				budget?.available();
			}
		});
		preflight();
		await verify('disclose');
		preflight();
		return { binding };
	}
	const ticket = db.receiptKey(room,id,c.operation);
	const period = db.transaction(() => {
		const {m,budget} = current();
		check(!db.saved(ticket) && m.credits > 0);
		budget?.available();
		db.save(ticket,{binding,status:budget ? 'pending' : 'unconfirmed'});
		return budget?.period;
	});
	let debited = false, active = true;
	const authorize = async () => {
		await verify('dispatch');
		db.transaction(() => {
			const {budget} = current();
			check(active && budget?.period === period);
			if (debited) return;
			budget?.reserve(id,c.operation,c.grant,binding);
			db.spendModelTurn(room,id);
		});
		debited = true;
	};
	let value;
	try {
		value = await run!(c.model,{input:c.input, choices:structuredClone(c.choices)},authorize,signal);
	} finally {
		active = false;
		if (!debited && period !== undefined) db.transaction(() => {
			const receipt = db.saved<{binding:string;status:string}>(ticket);
			check(receipt?.binding === binding && receipt.status === 'pending');
			db.save(ticket,{binding,status:'cancelled'});
		});
	}
	check(debited);
	const result = answer(value,c.choices);
	await verify('disclose');
	db.transaction(() => {
		const {budget} = current();
		if (period !== undefined) {
			check(budget);
			budget.complete(id,c.operation,binding,period);
		} else db.save(ticket,{binding,status:'complete'});
	});
	return {binding,result};
}
