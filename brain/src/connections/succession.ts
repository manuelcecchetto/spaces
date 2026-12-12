// The source commits its last write before returning a delivery. There is deliberately no restore command.
import type { Client } from './client.ts';
import type { Connection } from './session.ts';
import { identity, secret, words, type Workspace, type Command, type Room, type Entry } from './workspace.ts';
import { identifier, limit, member, subset } from './limits.ts';
import { document, type Member, type SharedSpace } from './protocol.ts';
import { program, records } from './portable.ts';
import { hash } from './wire.ts';

function check(ok: unknown): asserts ok {
	if (!ok) throw Error('Succession unavailable or changed');
}
function fields(c: Command, allowed: string) {
	const names = allowed.split(' ');
	check(Object.keys(c).every(k => names.includes(k)));
}
function digest(v: unknown) {
	check(typeof v === 'string' && /^[a-f0-9]{64}$/.test(v));
	return v;
}
// All attempts under one proof close together. Never evict a possibly committed digest.
const maxAttempts = 128;
function attempts(value: unknown): string[] {
	check(Array.isArray(value) && value.length > 0 && value.length <= maxAttempts);
	return value.map(digest);
}
type Pending = { proof: string; digests: string[] };
function pending(db: Workspace, key: string): Pending | undefined {
	const row = db.saved<Pending | string>(key);
	if (row == null) return;
	// Older stores have only a proof. They need another explicit digest, never a guess.
	if (typeof row === 'string') return { proof: digest(row), digests: [] };
	return { proof: digest(row.proof), digests: attempts(row.digests) };
}
const slot = (room: string) => `nomination:${room}`;
const integer = (n: unknown) => limit(n, 0, Number.MAX_SAFE_INTEGER - 1);
function note(e: Entry) {
	check(e.kind === 'note');
	return { by: identifier(e.by), at: integer(e.at), kind: 'note', text: words(e.text) };
}
// Project only the published version. Validate module text and its manifest without loading a view.
type Published = Pick<SharedSpace, 'id' | 'version' | 'document' | 'program' | 'data'>;
function published(p: Published): Published {
	const page = { id: identifier(p.id), version: integer(p.version), document: document(p.document) };
	if (p.program === undefined) {
		check(p.data === undefined);
		return page;
	}
	const source = program(p.program), data = records(source.owner, p.data);
	integer(data.revision);
	return { ...page, program: source, data };
}
function selection(r: Room, c: Command) {
	const { notes = [], tasks: requested = [], spaces = [] } = c;
	const ids = subset(requested, identifier), pages = subset(spaces, identifier);
	check(Array.isArray(notes) && notes.length <= 32);
	const indexes = new Set(notes.map(integer));
	check(indexes.size === notes.length && [...indexes].every(i => i < r.notes.length));
	const selected = (r.spaces ?? []).filter(p => pages.includes(p.id));
	check(selected.length === pages.length);
	const tasks = r.tasks.filter(t => ids.includes(t.id));
	check(tasks.length === ids.length && tasks.every(t => t.result));
	return {
		notes: r.notes.filter((_, i) => indexes.has(i)).map(note),
		tasks: tasks.map(t => ({ id: t.id, title: t.title, result: t.result, completed: t.events.at(-1)! })),
		// Preserve the digest of already durable offers without spaces.
		...(selected.length ? { spaces: selected.map(published) } : {}),
	};
}
type Offer = ReturnType<typeof selection> & {
	room: string; member: string; name: string; title: string; revision: number; until: number; nomination: string;
};
function validate(o: Offer, room: string, id: string) {
	check(o.room === room && o.member === id && Array.isArray(o.notes) && Array.isArray(o.tasks));
	const { spaces = [] } = o;
	check(o.notes.length <= 32 && o.tasks.length <= 32 && Array.isArray(spaces) && spaces.length <= 32);
	const tasks = subset(o.tasks.map(t => t.id), identifier);
	check(subset(spaces.map(p => p.id), identifier).every(id => !tasks.includes(id)));
	const clean: Offer = {
		room, member: id, name: words(o.name, 60), title: words(o.title, 80), revision: integer(o.revision),
		until: integer(o.until), nomination: identifier(o.nomination), notes: o.notes.map(note),
		tasks: o.tasks.map(({ id, title, result, completed: e }) => {
			check(e.kind === 'completed' && e.text === result);
			return { id, title: words(title, 300), result: words(result),
				completed: { kind: 'completed', text: result, by: identifier(e.by), at: integer(e.at) } };
		}),
		...(spaces.length ? { spaces: spaces.map(published) } : {}),
	};
	// Leave room for fresh authority metadata and a first write under the workspace size limit.
	check(Buffer.byteLength(JSON.stringify(clean)) <= 1_780_000);
	return clean;
}
function eligible(m: Member & { limited?: boolean }) {
	check(m.limited === undefined || m.limited === false);
}
function plan(db: Workspace, room: string, owner: string, c: Command) {
	const s = db.snapshot(room, owner);
	check(s.room.members[0].id === owner);
	if (c.action === 'withdraw') {
		const old = db.saved<Offer>(slot(room));
		fields(c, 'op room anchor action digest');
		check(old && hash(old) === c.digest);
		db.save(slot(room), null);
		return { withdrawn: true };
	}
	fields(c, 'op room anchor action member revision until notes tasks spaces');
	check(c.action === 'nominate' && c.revision === s.room.revision);
	const m = member(s, c.member);
	eligible(m);
	check(m.id !== owner && db.key(m.id)?.room === room);
	const offer = validate({ room, member: m.id, name: m.name, title: s.room.name, revision: s.room.revision,
		until: limit(c.until, s.now + 1, m.until), nomination: identity(), ...selection(s.room, c) }, room, m.id);
	const digest = hash(offer);
	db.save(slot(room), offer);
	check(offer.until > db.clock());
	return { offer, digest };
}

// Called only by the authenticated member branch, including retries after the source has retired.
export async function successionMember(db: Workspace, room: string, id: string, c: Command, verify: (phase: string) => Promise<void>) {
	const accept = c.action === 'accept', resume = c.action === 'resume', abandon = c.action === 'abandon';
	check(c.op === 'succession' && c.room === room && (c.action === 'inspect' || accept || resume || abandon));
	fields(c, 'op room action proof' + (accept ? ' digest' : resume ? ' digests' : ''));
	const holder = hash(digest(c.proof));
	const requested = accept ? [digest(c.digest)] : resume ? attempts(c.digests) : [];
	if (accept || resume || abandon) await verify('commit');
	await verify('disclose');
	const value = db.transaction(() => {
		const key = db.key(id);
		check(key?.room === room && !key.invite && !key.role);
		// A failed acceptance and a lost successful reply look the same locally.
		// Close this proof before releasing the last authentication route. A late
		// request with that proof can never retire the issuer after abandonment.
		const closed = `abandoned:${room}:${id}:${holder}`;
		if (abandon) {
			check(!db.retired(room));
			db.save(closed,true);
			return {abandoned:holder};
		}
		check(!db.saved(closed));
		const frozen = db.db.prepare('SELECT delivery FROM retired WHERE room=?').get(room);
		if (frozen) {
			// Expiry fences the decision, not redelivery of an irrevocable decision.
			const delivery = JSON.parse(String(frozen.delivery));
			check(delivery.holder === holder && requested.includes(delivery.digest) &&
				delivery.offer.room === room && delivery.offer.member === id && hash(delivery.offer) === delivery.digest);
			return delivery;
		}
		// Recovery is a read of an irrevocable decision, never permission to make one.
		check(!resume);
		const s = db.snapshot(room, id), offer = db.saved<Offer>(slot(room));
		check(offer && offer.member === id && offer.until > s.now && offer.revision === s.room.revision);
		const nominee = member(s, id);
		eligible(nominee);
		check(offer.until <= nominee.until);
		const digest = hash(offer);
		if (!accept) return { offer, digest };
		check(digest === requested[0]);
		const delivery = { offer, digest, holder };
		// Move, don't just mark: old readers, invitations and late continuations all require a live room.
		check(db.db.prepare('INSERT INTO retired SELECT id,body,? FROM rooms WHERE id=?')
			.run(JSON.stringify(delivery), room).changes === 1);
		db.db.prepare('DELETE FROM rooms WHERE id=?').run(room);
		db.db.prepare('DELETE FROM keys WHERE room=? AND id<>?').run(room, id);
		db.save(slot(room), null);
		// Still inside the transaction: expiry here rolls back every retirement write.
		check(offer.until > db.clock());
		return delivery;
	});
	if (accept) db.setups.stop(room);
	return value;
}

function vacant(db: Workspace, room: string) {
	check(!db.retired(room) && !db.db.prepare('SELECT 1 FROM rooms WHERE id=?').get(room));
}
function install(client: Client, link: Connection, offer: Offer, proofKey: string) {
	const db = client.store(), id = identity(), room = link.room;
	const next = { room, id, key: '', name: offer.title, anchor: identity(), host: '', port: 0 };
	const state = { ...client.state, links: client.state.links.map(l => l === link ? next : l) };
	const r: Room = {
		id: room, name: offer.title, revision: offer.revision + 1, model: '', contextLimit: 0, leaseMs: db.lease,
		members: [{ id, name: offer.name, role: 'owner', until: 0, credits: 0, revoked: false }],
		spaces: offer.spaces?.map(p => ({ ...p, grants: [], drafts: [], history: [] })),
		notes: offer.notes, tasks: offer.tasks.map(({ id, title, result, completed }) =>
			({ id, title, result, holder: '', expires: 0, version: 0, events: [completed] })),
		audit: [{ kind: 'succession', by: id, at: db.clock(), text: `${offer.revision} ${hash(offer)}` }],
	};
	db.transaction(() => {
		vacant(db, room);
		db.db.prepare('INSERT INTO rooms VALUES(?,?)').run(room, JSON.stringify(r));
		db.save('connections', state);
		db.save(proofKey, null);
	});
	client.state = state;
	client.views.delete(room);
	return next;
}

export async function succession(client: Client, c: Command) {
	const room = identifier(c.room), anchor = identifier(c.anchor);
	check(c.op === 'succession');
	const { link, valid } = client.pin(c);
	const db = client.store();
	if (!link.key) return db.transaction(() => plan(db, room, link.id, c));
	const accept = c.action === 'accept', resume = c.action === 'resume', abandon = c.action === 'abandon';
	fields(c, 'op room anchor action' + (accept ? ' digest' : ''));
	check(accept || resume || abandon || c.action === 'inspect');
	vacant(db, room);
	const proofKey = `succession:${anchor}:accept`;
	const prior = pending(db, proofKey);
	if (resume || abandon) check(prior);
	const proof = c.action === 'inspect' ? secret() : prior?.proof ?? secret();
	const command: Command = { op: 'succession', room, action: c.action, proof };
	let requested: string[] = [];
	if (accept) {
		const exact = digest(c.digest);
		requested = [exact]; // An explicit retry cannot install a different earlier attempt.
		command.digest = exact;
		const digests = [...new Set([...(prior?.digests ?? []), exact])];
		check(digests.length <= maxAttempts);
		// One durable write, also the forget interlock, before transport can retire the source.
		db.save(proofKey, { proof, digests });
	} else if (resume) {
		requested = attempts(prior?.digests);
		command.digests = [...requested];
	}
	const current = () => {
		valid();
		check(link.anchor === anchor);
		if (accept || resume || abandon) check(pending(db, proofKey)?.proof === proof);
	};
	const raw: unknown = await client.send(link, command, current);
	current();
	if (abandon) {
		check((raw as Command).abandoned === hash(proof));
		db.save(proofKey, null);
		return { abandoned: true };
	}
	const reply = raw as { offer: Offer; digest: string; holder?: string };
	const offer = validate(reply.offer, room, link.id);
	check(hash(offer) === reply.digest && hash(reply.offer) === reply.digest);
	if (!accept && !resume) return { offer, digest: reply.digest };
	check(requested.includes(reply.digest) && reply.holder === hash(proof));
	const next = install(client, link, offer, proofKey);
	await client.refresh(next);
	return { room, anchor: next.anchor, revision: offer.revision + 1 };
}
