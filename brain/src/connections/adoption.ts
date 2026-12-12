// Local-only. Receipt of bytes does not create even a zero-turn execution right.
import { randomUUID } from 'node:crypto';
import { caller } from '../rpc.ts';
import { device } from '../device.ts';
import type { Client } from './client.ts';
import type { Workspace } from './workspace.ts';
import { operationID, words, type Command } from './protocol.ts';
import { bundle, bound, exact, requireSetup as check, type Bundle } from './setup-contract.ts';
import { hasEvaluationCapacity } from './isolate.ts';
import { play } from './setup-loop.ts';
import { hash } from './wire.ts';

function local(client: Client) {
	if (caller() !== 'host' || device() !== null) throw Error('Local host required');
	return client.store();
}
type Copy = { anchor: string; program: Bundle };
type Activation = {
	id: string; copy: string; revision: string; enabled: boolean; model: string; knowledge: boolean;
	turns: number; children: number; depth: number; credits: number; slots: number; until: number;
};
const fields: Record<string,string> = {
	receive: 'room anchor name grant revision permit', review: 'copy',
	activate: 'copy revision previous model knowledge turns children depth credits slots until',
	pin: 'id', deactivate: 'id', run: 'id operation input',
};
function digest(v: unknown) {
	check(typeof v === 'string' && /^[a-f0-9]{64}$/.test(v));
	return v;
}
function lineage({anchor,program:p}: Copy) {
	return `adopt:head:${hash([anchor,p.room,p.member,p.name])}`;
}
function load(db: Workspace, copy: string) {
	const saved = db.saved<Copy>(`adopt:copy:${digest(copy)}`);
	check(saved && hash(saved) === copy);
	return { anchor:saved.anchor, program:bundle(saved.program) };
}
async function receive(client: Client, c: Command) {
	const { room, anchor, name, grant, revision, permit } = c;
	const link = client.state.links.find(l => l.room === room && l.anchor === anchor);
	check(link?.key && typeof anchor === 'string' && anchor && !link.paused);
	// Session fences pause/rejoin and verifies the exact response. Never forward a local command.
	const answer = await client.act({ op:'setup', action:'fetch', room, anchor, name, grant, revision, permit });
	const program = bundle(answer as Command);
	check(client.state.links.includes(link) && !link.paused && program.room === room && program.member === link.id &&
		program.name === name && program.grant === grant && program.revision === revision && program.permit === permit);
	const saved = { anchor, program }, copy = hash(saved), db = client.store();
	db.transaction(() => {
		if (!db.saved(`adopt:copy:${copy}`)) db.save(`adopt:copy:${copy}`,saved);
	});
	return { copy };
}
function current(db: Workspace, id: string) {
	const key = db.saved<string>(`adopt:id:${operationID(id)}`);
	if (!key) return;
	const a = db.saved<Activation>(key);
	if (a?.id === id) return { key, a };
}
function pinned(db: Workspace, id: string) {
	const head = current(db,id);
	if (!head?.a.enabled || !(db.clock() < head.a.until)) return;
	const { key, a } = head, saved = load(db,a.copy);
	if (lineage(saved) === key && saved.program.revision === a.revision) return { a, saved };
}
// Check remaining allowance for a *new* scheduled run only. The last admitted
// run still needs its live pin after spending the final slot or credit.
export function canSchedule(db: Workspace, id: string) {
	const a = pinned(db,id)?.a;
	return !!a && a.slots > 0 && (a.turns === 0 || a.credits > 0);
}
// Persist this ID with scheduled inputs. Never resolve a name to its newest revision on dispatch.
export function pinAdoption(client: Client, id: string) {
	const pin = pinned(local(client),id);
	check(pin);
	return pin.a;
}
const running = new WeakMap<Workspace,Map<AbortController,string>>();
export const hasCapacity = (db:Workspace) => (running.get(db)?.size ?? 0) < 4 && hasEvaluationCapacity();
// Shutdown fences this incarnation's work, not the durable grant. Snapshot before
// aborting: provider callbacks may synchronously remove entries from this map.
export function stopAdoptions(db: Workspace) {
	stop(db);
}
function stop(db: Workspace, id?: string) {
	for (const [control, active] of [...(running.get(db) ?? [])]) if (id === undefined || active === id) control.abort();
}
function activate(db: Workspace, c: Command) {
	const copy = digest(c.copy), saved = load(db,copy), p = saved.program, key = lineage(saved);
	const old = db.saved<Activation>(key);
	check(c.previous === (old?.id ?? null) && c.revision === p.revision && typeof c.knowledge === 'boolean');
	const turns = bound(c.turns,0,p.turns), slots = bound(c.slots,1,100);
	const model = turns ? words(c.model,160) : '';
	check(model === c.model);
	const now = db.clock();
	const a: Activation = {
		id:randomUUID(), copy, revision:p.revision, enabled:true, knowledge:c.knowledge, model, turns, slots,
		children:bound(c.children,0,p.children), depth:bound(c.depth,0,p.depth),
		credits:bound(c.credits,turns ? 1 : 0,slots*turns), until:bound(c.until,now+1,now+30*86400000),
	};
	db.save(key,a);
	db.save(`adopt:id:${a.id}`,key);
	return a;
}
export async function runActivation(client: Client, c: Command, fence:()=>void = () => {}, signal?: AbortSignal) {
	const db = local(client);
	fence();
	signal?.throwIfAborted();
	const operation = operationID(c.operation), input = exact(c.input,8000), id = operationID(c.id);
	const active = running.get(db) ?? new Map<AbortController,string>();
	running.set(db,active);
	const receipt = `adopt:run:${operation}`;
	const { a, saved } = db.transaction(() => {
		const pin = pinned(db,id);
		check(pin);
		const { a, saved } = pin;
		check(hasCapacity(db) && a.slots > 0 && !db.saved(receipt));
		a.slots--;
		db.save(lineage(saved),a);
		// Crash, cancellation and uncertain provider calls never free this operation for replay.
		db.save(receipt,{ id, revision:a.revision, at:db.clock() });
		return { a, saved };
	});
	const key = lineage(saved), control = new AbortController();
	active.set(control,id);
	const cancel = () => control.abort();
	// Release concurrency immediately, even if the provider ignores cancellation.
	control.signal.addEventListener('abort',() => active.delete(control),{ once:true });
	signal?.addEventListener('abort',cancel,{ once:true });
	const deadline = Math.min(a.until,db.clock()+90000);
	const timer = setTimeout(() => control.abort(),Math.max(0,deadline-db.clock()));
	const live = () => {
		control.signal.throwIfAborted();
		fence();
		const latest = pinAdoption(client,id);
		check(latest.copy === a.copy && db.clock() < deadline);
		return latest;
	};
	const ask = async (text: string) => {
		db.transaction(() => {
			const latest = live();
			check(latest.credits > 0 && a.model);
			latest.credits--;
			db.save(key,latest);
		});
		const answer = await client.infer(a.model,text,() => { live(); },control.signal);
		live();
		return answer;
	};
	const { source, knowledge, ...origin } = saved.program;
	const offer = { ...origin, model:a.model, turns:a.turns, children:a.children, depth:a.depth, until:a.until };
	try {
		const cancelled = new Promise<never>((_,reject) => {
			control.signal.addEventListener('abort',() => reject(control.signal.reason),{ once:true });
		});
		const output = await Promise.race([play({offer,source,knowledge:a.knowledge ? knowledge : ''},input,live,live,ask),cancelled]);
		live();
		return { id, revision:a.revision, operation, output };
	} catch {
		throw Error('Adopted run failed or ended');
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener('abort',cancel);
		control.abort();
	}
}
export async function adoption(client: Client, c: Command) {
	check(c.op === 'adoption' && typeof c.action === 'string' && Object.hasOwn(fields,c.action));
	const keys = ['op','action',...fields[c.action].split(' ')];
	check(keys.every(k => Object.hasOwn(c,k)) && Object.keys(c).length === keys.length);
	const db = local(client);
	switch (c.action) {
		case 'receive': return receive(client,c);
		case 'review': {
			const saved = load(db,digest(c.copy));
			const head = db.saved<Activation>(lineage(saved));
			return { ...saved, previous:head?.id ?? null };
		}
		case 'activate': {
			const a = db.transaction(() => activate(db,c));
			if (typeof c.previous === 'string') stop(db,c.previous);
			return a;
		}
		case 'pin': return pinAdoption(client,operationID(c.id));
		case 'run': return runActivation(client,c);
		case 'deactivate': {
			const id = operationID(c.id);
			db.transaction(() => {
				const head = current(db,id);
				check(head?.a.enabled);
				const { key, a } = head;
				// Rotate the compare-and-swap token too: an approval prepared before
				// deactivation must not silently reactivate the lineage afterwards.
				db.save(key,{ ...a, id:randomUUID(), enabled:false });
			});
			stop(db,id);
			return { deactivated:id };
		}
	}
}
