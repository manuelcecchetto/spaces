// A source attests one live condition to a holder. A holder can be another issuer.
// A separate, optional release names one plaintext and one destination. Neither is a bearer token.
import { randomUUID } from 'node:crypto';
import type { Client } from './client.ts';
import type { Workspace } from './workspace.ts';
import { operationID, tag, type Command } from './protocol.ts';
import { chain, identifier, limit, member, type Grant } from './limits.ts';
import { command, digest, exact, fields, route } from './turn.ts';
import { hash, request } from './wire.ts';

function insist(ok: unknown): asserts ok { if (!ok) throw Error('Condition unavailable or changed'); }
function destination(c: Command) {
	const room = identifier(c.room), actor = identifier(c.actor), grant = identifier(c.grant), operation = operationID(c.operation);
	if (c.kind === 'model') {
		fields(c,'kind room actor grant operation model');
		return {kind:'model' as const,room,actor,grant,operation,model:route(c).model};
	}
	fields(c,'kind room actor grant operation verb revision');
	insist(c.kind === 'proposal');
	return {kind:'proposal' as const,room,actor,grant,operation,verb:tag(c.verb),revision:tag(c.revision)};
}
type Destination = ReturnType<typeof destination>;
type Gate = { holder:string; subject:string; grant?:string; until:number; release?:{target:Destination; text:string} };
export type Reference = {room:string; anchor:string; condition:string};
function key(room:string,id:unknown) { return `condition:${room}:${identifier(id)}`; }
export function reference(raw:unknown) {
	const c = raw as Command;
	fields(c,'room anchor condition');
	return {room:identifier(c.room),anchor:identifier(c.anchor),condition:identifier(c.condition)};
}
export function condition(client:Client,c:Command) {
	const {link} = client.pin(c), db = client.store();
	insist(!link.key);
	return db.transaction(() => {
		const s = db.snapshot(link.room,link.id);
		insist(s.room.members[0].id === s.me);
		if (c.action === 'withdraw' || c.action === 'inspect') {
			const slot = key(link.room,c.condition), gate = db.saved<Gate>(slot);
			insist(gate);
			if (c.action === 'inspect') return gate;
			db.save(slot,null);
			return {withdrawn:c.condition};
		}
		fields(c,'op room anchor action holder subject grant until target text discloseToHolder');
		insist(c.action === 'issue');
		const holder = member(s,c.holder), subject = member(s,c.subject);
		insist(holder.id !== link.id && subject.id !== link.id);
		const until = limit(c.until,s.now+1,Math.min(holder.until,subject.until));
		const gate:Gate = {holder:holder.id,subject:subject.id,until};
		if (c.grant !== undefined) {
			const path = chain(db,s,c.grant);
			insist(!path.at(-1)?.requires);
			const g = path[0];
			insist(g.member === subject.id && until <= g.until);
			gate.grant = g.id;
		}
		if (c.target !== undefined || c.text !== undefined) {
			// The authenticated holder *receives* these bytes. It is not a blind relay.
			insist(c.discloseToHolder === true);
			gate.release = {target:destination(c.target as Command),text:exact(c.text,8000)};
		} else insist(c.discloseToHolder === undefined);
		const condition = randomUUID();
		db.save(key(link.room,condition),gate);
		return {condition,until};
	});
}
// Caller has authenticated and just checked the verifier. Return only a decision to the exact holder.
export function attest(db:Workspace,room:string,id:string,c:Command) {
	fields(c,'op room proof condition nonce target');
	const s = db.snapshot(room,id), gate = db.saved<Gate>(key(room,c.condition));
	insist(gate && gate.holder === id && gate.until > s.now);
	member(s,gate.subject);
	if (gate.grant) insist(!chain(db,s,gate.grant).at(-1)?.requires);
	const target = c.target === undefined ? undefined : destination(c.target as Command);
	insist(target ? gate.release && hash(target) === hash(gate.release.target) : !gate.release);
	return {nonce:identifier(c.nonce),remaining:gate.until-s.now,...(target ? {text:gate.release!.text} : {})};
}
function proof(client:Client,ref:Reference,target?:Destination) {
	const {link,valid} = client.pin(ref);
	insist(link.key);
	return async () => {
		const nonce = randomUUID(), start = performance.now();
		const value = await request<Command>(link,{op:'attest',condition:ref.condition,nonce,target},undefined,valid);
		insist(value?.nonce === nonce);
		// No shared wall clock. Deduct the full round trip; never reuse an answer on a later handoff.
		const ttl = Math.min(7000,limit(value.remaining,1,Number.MAX_SAFE_INTEGER));
		const check = () => { valid(); insist(performance.now()-start < ttl); };
		check();
		return {check,text:target ? exact(value.text,8000) : ''};
	};
}
export function dependency(client:Client|undefined, path:Grant[]) {
	const source = path.at(-1)?.requires;
	if (!source) return;
	insist(client);
	return proof(client,source);
}
// Read-only recovery is bound to the exact original input, not just a potentially reused ID.
export function evidence(db:Workspace,room:string,id:string,c:Command) {
	fields(c,'op room operation proof');
	const status = db.receipt(room,id,c.operation);
	const receipt = db.saved<{binding?:string;readers?:string[];route?:{lineage:string[];inputHash:string;verb:string;revision:string}}>(db.receiptKey(room,id,c.operation));
	const r = receipt?.route;
	return {status,binding:r ? hash([r.lineage[0],r.verb,r.revision,r.inputHash,receipt?.readers]) : receipt?.binding};
}
function confirmation(room:string,actor:string,target:Destination,input:string) {
	const {grant,operation} = target;
	return target.kind === 'model'
		? digest(room,actor,command({op:'borrow',action:'turn',grant,model:target.model,operation,input,choices:[]}))
		: hash([grant,target.verb,target.revision,hash(input),[]]);
}
// Route only to an exact local anchor. Never forward a returned answer, use a remote name as a
// destination, or interpret the release as permission to execute a proposed action.
export async function forward(client:Client,c:Command) {
	fields(c,'op room anchor condition destination target action');
	const ref = reference({room:c.room,anchor:c.anchor,condition:c.condition});
	const target = destination(c.target as Command);
	const pin = {room:target.room,anchor:identifier(c.destination)};
	const {link,valid} = client.pin(pin);
	insist(link.key && link.id === target.actor && link.room !== ref.room);
	const {grant,operation} = target;
	const db = client.store(), slot = `forward:${hash([pin,link.id,operation])}`;
	const source = hash([ref,target]);
	if (c.action === 'status') {
		const held = db.saved<{source:string;binding:string;confirmed?:boolean}>(slot);
		insist(held && held.source === source);
		const r = await request<Command>(link,{op:'evidence',operation},undefined,valid);
		valid();
		if (r?.binding !== held.binding || !['pending','approved','complete','cancelled','unconfirmed'].includes(String(r.status)))
			return {status:'unconfirmed'};
		return {status:r.status};
	}
	insist(c.action === 'send' && !db.saved(slot));
	const read = proof(client,ref,target);
	const remote = target.kind === 'model' ? client.borrow({...pin,grant,model:target.model}) : undefined;
	if (remote) await remote.check(undefined,true);
	else {
		const g = await client.act({op:'capability',action:'grant',...pin,grant}) as Grant;
		insist(target.kind === 'proposal' && g.member === link.id && g.left && g.verbs.includes(target.verb));
	}
	valid();
	let permission = await read();
	const {text} = permission;
	const permitted = () => { valid(); permission.check(); };
	permitted();
	// The receiver also deduplicates by operation. Never retry even a send of plaintext on a lost reply.
	const binding = confirmation(link.room,link.id,target,text);
	db.transaction(() => { insist(!db.saved(slot)); db.save(slot,{source,binding}); });
	let result:unknown;
	if (remote) result = await remote.turn({operation,input:text,choices:[]},undefined,permitted,async () => {
		// A second spending check can wait for an independent decision. Refresh
		// the release after that wait, not just after plaintext has already left.
		permission = await read();
		insist(permission.text === text);
	});
	else {
		insist(target.kind === 'proposal');
		const cmd = {op:'capability',action:'propose',room:link.room,grant,operation,input:text,verb:target.verb,revision:target.revision,readers:[]};
		const value = await request<Command>(link,cmd,undefined,permitted);
		const {scopedResponse} = await import('./validate.ts');
		scopedResponse(cmd,value,link.id);
		result = {operation,digest:value.digest};
	}
	const fresh = await read();
	fresh.check(); valid(); remote?.valid();
	insist(fresh.text === text);
	return result;
}
