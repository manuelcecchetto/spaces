// Issuer-local, fixed-price accounting. Neither the borrower nor a provider supplies a price.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Client } from './client.ts';
import { identifier, limit, member } from './limits.ts';
import { operationID, tag, type Snapshot, type Command } from './protocol.ts';
import { fields, requireTurn as check } from './turn.ts';
import type { Workspace } from './workspace.ts';

export type Terms = {
	id:string; model:string; tariff:string; unit:string; perTurn:number; ceiling:number;
	start:number; until:number; periodMs:number;
};
type Ledger = { terms:Terms; withdrawn:boolean; periods:{held:number; spent:number}[] };
const key = (room:string, id:unknown) => `meter:${room}:${identifier(id)}`;
function read(db:Workspace, room:string, id:unknown) {
	const ledger = db.saved<Ledger>(key(room,id));
	check(ledger && ledger.terms.id === id);
	return ledger;
}

// Only unsettled debits need an index. The operation receipt keeps the attribution after settlement.
type Hold = { member:string; operation:string; grant:string; period:number; terms:Terms };
type Receipt = { binding:string; status:string; debit?:Hold; chargedBy?:string };
const prefix = (room:string, meter:string) => `meter-hold:${room}:${meter}:`;
const suffix = (member:unknown, operation:unknown) => `${identifier(member)}:${operationID(operation)}`;

function settle(db:Workspace, room:string, ledger:Ledger, member:string, operation:string,
                by:{owner:string} | {binding:string; period:number}) {
	const ticket = db.receiptKey(room,member,operation), receipt = db.saved<Receipt>(ticket);
	const debit = receipt?.debit, terms = ledger.terms;
	check(db.db.isTransaction && receipt?.status === 'unconfirmed' && debit &&
		debit.member === member && debit.operation === operation && isDeepStrictEqual(terms,debit.terms));
	if ('binding' in by) check(receipt.binding === by.binding && debit.period === by.period);
	if (receipt.chargedBy) {
		// Accounting can close before a valid late reply. Never charge the same turn again.
		if ('owner' in by) return;
	} else {
		const index = prefix(room,terms.id)+suffix(member,operation);
		const balance = ledger.periods[debit.period];
		check(isDeepStrictEqual(db.saved(index),debit) && balance && balance.held >= terms.perTurn &&
			balance.spent <= terms.ceiling - balance.held);
		balance.held -= terms.perTurn;
		balance.spent += terms.perTurn;
		db.save(key(room,terms.id),ledger);
		check(db.db.prepare('DELETE FROM local WHERE id=?').run(index).changes === 1);
		if ('owner' in by) receipt.chargedBy = by.owner;
	}
	if ('binding' in by) receipt.status = 'complete';
	db.save(ticket,receipt);
}

export function meter(client:Client, c:Command) {
	const link = client.state.links.find(l => l.room === c.room);
	check(c.op === 'meter' && link && link.key === '' && !link.paused && link.anchor && link.anchor === c.anchor);
	const db = client.store(), room = link.room;
	return db.transaction(() => {
		const s = db.snapshot(room,link.id);
		check(member(s,link.id).role === 'owner');
		if (c.action === 'create') {
			fields(c,'op room anchor action model tariff unit perTurn ceiling until periodMs');
			check(s.room.model && c.model === s.room.model);
			const start = s.now, until = limit(c.until,start+1,start+30*86400000);
			const periodMs = limit(c.periodMs,Math.ceil((until-start)/366),30*86400000);
			const ceiling = limit(c.ceiling,1,Number.MAX_SAFE_INTEGER);
			const terms:Terms = {id:randomUUID(), model:s.room.model, tariff:tag(c.tariff), unit:tag(c.unit),
				perTurn:limit(c.perTurn,1,ceiling), ceiling, start, until, periodMs};
			const periods = Array.from({length:Math.ceil((until-start)/periodMs)},()=>({held:0,spent:0}));
			db.save(key(room,terms.id),{terms,withdrawn:false,periods});
			return terms;
		}
		if (c.action === 'holds') {
			fields(c,'op room anchor action meter after');
			const base = prefix(room,read(db,room,c.meter).terms.id);
			const after = c.after as Command | undefined;
			if (after !== undefined) fields(after,'member operation');
			const cursor = after ? suffix(after.member,after.operation) : '';
			const holds = db.db.prepare('SELECT body FROM local WHERE id>? AND id<? ORDER BY id LIMIT 50')
				.all(base+cursor,base+'~').map(row=>JSON.parse(String(row.body)) as Hold);
			return {holds};
		}
		if (c.action === 'charge') {
			fields(c,'op room anchor action meter member operation');
			const ledger = read(db,room,c.meter);
			settle(db,room,ledger,identifier(c.member),operationID(c.operation),{owner:link.id});
			return ledger;
		}
		fields(c,'op room anchor action meter');
		check(c.action === 'inspect' || c.action === 'withdraw');
		const ledger = read(db,room,c.meter);
		if (c.action === 'withdraw') {
			ledger.withdrawn = true;
			db.save(key(room,c.meter),ledger);
		}
		return ledger;
	});
}

export function bind(db:Workspace, s:Snapshot, id:unknown, until:number) {
	const {terms,withdrawn} = read(db,s.room.id,id);
	check(!withdrawn && terms.model === s.room.model && terms.start <= s.now && until <= terms.until);
	return terms;
}

// A period is fixed at admission. Never roll a delayed dispatch into a fresh allowance.
export function account(db:Workspace, s:Snapshot, terms:Terms) {
	const slot = key(s.room.id,terms.id), ledger = read(db,s.room.id,terms.id);
	check(!ledger.withdrawn && isDeepStrictEqual(terms,ledger.terms));
	check(s.room.model === terms.model && terms.start <= s.now && s.now < terms.until);
	const period = Math.floor((s.now-terms.start)/terms.periodMs);
	const balance = ledger.periods[period];
	return {
		period,
		available() { check(terms.perTurn <= terms.ceiling - balance.spent - balance.held); },
		reserve(member:string, operation:string, grant:string, binding:string) {
			const ticket = db.receiptKey(s.room.id,member,operation), receipt = db.saved<Receipt>(ticket);
			const index = prefix(s.room.id,terms.id)+suffix(member,operation);
			check(db.db.isTransaction && receipt?.status === 'pending' && receipt.binding === binding &&
				!receipt.debit && !db.saved(index));
			this.available();
			const debit:Hold = {member,operation,grant,period,terms};
			db.save(ticket,{binding,status:'unconfirmed',debit});
			db.save(index,debit);
			balance.held += terms.perTurn;
			db.save(slot,ledger);
		},
		complete(member:string, operation:string, binding:string, index:number) {
			settle(db,s.room.id,ledger,member,operation,{binding,period:index});
		},
	};
}
