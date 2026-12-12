// A setup belongs to the source. Never execute a caller's program or enter a personal agent session.
import { randomUUID } from 'node:crypto';
import type { Workspace, Command, Infer, Snapshot } from './workspace.ts';
import { hash } from './wire.ts';
import { bound, exact, inferenceLimits, requireSetup as check, requestHash, setupFields, revision, type Offer, type Status } from './setup-contract.ts';
import { play } from './setup-loop.ts';

type Grant = { offer: Offer; source: string; knowledge: string; generation: number; left: number; inspection?: { permit: string; until: number } };
type Run = {
	setup: Offer; operation: string; input: string; digest: string; state: Status;
	turnsUsed: number; childrenUsed: number; deadline?: number; output?: string; released: boolean;
};
type Dispatch = { infer: Infer; verify: (phase: string) => Promise<void> };
const slot = (room: string, member: string, name: string) => `setup:${room}:${member}:${name}`;
function current(db: Workspace, room: string, member: string, name: string) {
	const s = db.snapshot(room, member);
	const g = db.saved<Grant>(slot(room,member,name));
	check(g);
	const o = g.offer;
	const { model, turns } = inferenceLimits(o);
	check(turns === 0 || model === s.room.model);
	check(o.until > s.now && g.generation === (s.room.members.find(m => m.id === member)!.generation ?? 0));
	check(o.revision === revision(g.source, g.knowledge, o.model, o.turns, o.children, o.depth));
	return g;
}
function issue(db: Workspace, s: Snapshot, c: Command, member: string, name: string) {
	const room = s.room.id, key = slot(room,member,name);
	const previous = db.saved<Grant>(key);
	if (c.action === 'withdraw') {
		check(previous && previous.offer.grant === c.grant);
		db.save(key, null);
		return { withdrawn: c.grant };
	}
	const m = s.room.members.find(m => m.id === member && !m.revoked && m.until > s.now);
	const { model, turns } = inferenceLimits(c);
	check(m && (turns === 0 || model === s.room.model));
	check(!previous || previous.offer.until <= s.now || previous.generation !== (m.generation ?? 0));
	const source = exact(c.source,16000), knowledge = c.knowledge === '' ? '' : exact(c.knowledge,8000);
	const children = bound(c.children,0,8), depth = bound(c.depth,0,4);
	const offer: Offer = {
		room, member, name, model, turns, children, depth, grant: randomUUID(),
		until: bound(c.until,s.now+1,Math.min(m.until,s.now+30*86400000)),
		revision: revision(source, knowledge, model, turns, children, depth),
	};
	db.save(key,{ offer, source, knowledge, generation: m.generation ?? 0, left: bound(c.slots,1,100) } satisfies Grant);
	return offer;
}
function reserve(db: Workspace, g: Grant, key: string, c: Command) {
	const o = g.offer;
	check(o.grant === c.grant && o.model === c.model && o.revision === c.revision);
	const operation = c.operation as string, input = c.input as string;
	const digest = requestHash(o, operation, input);
	const old = db.saved<Run>(key);
	if (old) {
		check(old.setup && old.digest === digest);
		return old;
	}
	check(g.left > 0);
	g.left--;
	db.save(slot(o.room,o.member,o.name),g);
	const r: Run = { setup:o, operation, input, digest, state:'pending', turnsUsed:0, childrenUsed:0, released:false };
	db.save(key,r);
	return r;
}
function valid(db: Workspace, run: Run) {
	const { room, member, name, grant } = run.setup;
	const g = current(db,room,member,name);
	check(g.offer.grant === grant && requestHash(g.offer,run.operation,run.input) === run.digest);
	return g;
}
function progress(r: Run, action: unknown) {
	const { setup, operation, digest, state, turnsUsed, childrenUsed, released } = r;
	return { ...setup, action, operation, digest, state, turnsUsed, childrenUsed, released };
}

// One in-memory execution per durable start. Reopening the host never replays a possibly billed call.
export class Setups {
	private active = new Map<string,{ control: AbortController; offer: Offer }>();
	stop(room?: string, member?: string, grant?: string) {
		for (const { control, offer } of this.active.values()) {
			if ((!room || room === offer.room) && (!member || member === offer.member) && (!grant || grant === offer.grant)) control.abort();
		}
	}
	command(db: Workspace, room: string, actor: string, c: Command, remote?: Dispatch) {
		const owner = !remote;
		setupFields(c,owner);
		const member = owner ? c.member as string : actor, name = c.name as string;
		let launch: { key: string; run: Run; grant: Grant } | undefined;
		const reply = db.transaction(() => {
			const s = db.snapshot(room,actor);
			check(owner === (actor === s.room.members[0].id));
			if (c.action === 'offer' || c.action === 'withdraw') return issue(db,s,c,member,name);
			// link.ts rechecks admission and the verifier immediately before this synchronous transaction.
			if (c.action === 'share' || c.action === 'unshare' || c.action === 'fetch') {
				const g = current(db,room,member,name), o = g.offer;
				check(o.grant === c.grant && o.revision === c.revision);
				const key = slot(room,member,name);
				if (c.action === 'share') {
					check(!g.inspection || g.inspection.until <= s.now);
					g.inspection = { permit:randomUUID(), until:bound(c.until,s.now+1,o.until) };
					db.save(key,g);
					return { name, grant:o.grant, revision:o.revision, permit:g.inspection.permit };
				}
				check(g.inspection && g.inspection.permit === c.permit);
				if (c.action === 'unshare') {
					delete g.inspection;
					db.save(key,g);
					return { withdrawn:c.permit };
				}
				check(remote && g.inspection.until > db.clock());
				return { ...o, ...g.inspection, action:c.action, source:g.source, knowledge:g.knowledge };
			}
			if (c.action === 'describe') return { ...current(db,room,member,name).offer, action:c.action };
			const key = db.receiptKey(room,member,c.operation);
			const r = c.action === 'request' ? reserve(db,current(db,room,member,name),key,c) : db.saved<Run>(key);
			check(r?.setup && r.setup.member === member && r.setup.room === room);
			if (c.action !== 'inspect' && c.action !== 'request')
				check(c.digest === r.digest && name === r.setup.name && c.grant === r.setup.grant);
			if (r.state === 'running' && (!this.active.has(key) || r.deadline! <= s.now)) {
				r.state = 'interrupted';
				db.save(key,r);
			}
			const g = valid(db,r);
			if (c.action === 'inspect') return { ...progress(r,c.action), source:g.source, knowledge:g.knowledge, input:r.input,
				...(r.output !== undefined ? { output:r.output, outputHash:hash(r.output) } : {}) };
			if (c.action === 'approve') {
				check(r.state === 'pending' && c.model === r.setup.model);
				r.state = 'approved';
			} else if (c.action === 'start') {
				check(remote && r.state === 'approved' && this.active.size < 4);
				r.state = 'running';
				r.deadline = Math.min(s.now+90000,r.setup.until);
				launch = { key, run:r, grant:g };
			} else if (c.action === 'cancel') {
				check(['pending','approved','running'].includes(r.state));
				r.state = 'cancelled';
			} else if (c.action === 'release') {
				check(r.state === 'complete' && r.output !== undefined && hash(r.output) === c.outputHash);
				r.released = true;
			} else if (c.action === 'result') {
				check(r.state === 'complete' && r.released);
				return { ...progress(r,c.action), output:r.output };
			} else return progress(r,c.action);
			db.save(key,r);
			return progress(r,c.action);
		});
		if (c.action === 'withdraw') this.stop(room,member,c.grant as string);
		if (c.action === 'cancel') this.active.get(db.receiptKey(room,member,c.operation))?.control.abort();
		if (launch && remote) void this.execute(db,launch,remote);
		return reply;
	}
	private async execute(db: Workspace, { key, run, grant }: { key: string; run: Run; grant: Grant }, remote: Dispatch) {
		const offer = run.setup;
		const control = new AbortController();
		this.active.set(key,{ control, offer });
		const timer = setTimeout(() => control.abort(),Math.max(0,run.deadline!-db.clock()));
		const live = () => {
			control.signal.throwIfAborted();
			const r = db.saved<Run>(key);
			check(r && r.digest === run.digest && r.state === 'running' && db.clock() < run.deadline!);
			valid(db,r);
			return r;
		};
		const verify = async (phase: string) => {
			live();
			await remote.verify(phase);
			live();
		};
		const child = () => db.transaction(() => {
			const r = live();
			check(++r.childrenUsed <= offer.children);
			db.save(key,r);
		});
		const ask = async (text: string) => {
			await verify('dispatch');
			db.transaction(() => {
				const r = live();
				check(offer.model && ++r.turnsUsed <= offer.turns);
				db.spendModelTurn(offer.room,offer.member);
				db.save(key,r);
			});
			const answer = await remote.infer(offer.model,text,() => verify('dispatch'),control.signal);
			await verify('disclose');
			return answer;
		};
		const work = async () => {
			const output = await play(grant,run.input,live,child,ask);
			await verify('commit');
			db.transaction(() => {
				const r = live();
				db.save(key,{ ...r, output, state:'complete' });
			});
		};
		try {
			// A provider may ignore cancellation or never finish selecting a model. Free
			// the slot anyway. Any late continuation still has to pass live().
			const cancelled = new Promise<never>((_, reject) => {
				control.signal.addEventListener('abort', () => reject(control.signal.reason), { once:true });
			});
			await Promise.race([work(),cancelled]);
		} catch {
			// No raw exception or intermediate answer becomes a progress message. A closed
			// store leaves 'running' on disk, reconciled as interrupted on the next read.
			try {
				db.transaction(() => {
					const r = db.saved<Run>(key);
					if (r?.digest === run.digest && r.state === 'running')
						db.save(key,{ ...r, state:control.signal.aborted ? 'interrupted' : 'failed' });
				});
			} catch {}
		} finally {
			clearTimeout(timer);
			this.active.delete(key);
		}
	}
}
