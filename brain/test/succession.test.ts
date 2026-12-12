import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { hash } from '../src/connections/wire.ts';
import { Client } from '../src/connections/client.ts';
import { identity, secret, type Command, type Snapshot } from '../src/connections/workspace.ts';
import { succession, successionMember } from '../src/connections/succession.ts';

// Two independent stores. Replace transport only, using the identity from the saved link, not the command.
function homes(t: TestContext) {
	const root = mkdtempSync(join(process.cwd(), '.succession-'));
	const open = (dir: string) => new Client(join(root, dir), async () => { throw Error('Unexpected model'); }, () => {});
	const h = { a: open('a'), b: open('b'), now: 1000, lose: false, writes: 0, beforeWrite: async () => {}, verify: async (_phase: string) => {} };
	t.after(() => {
		h.a.db?.db.close(); h.b.db?.db.close();
		rmSync(root, { recursive: true, force: true });
	});
	const db = () => h.a.store();
	function connect() {
		db().clock = () => h.now;
		const send = h.b.send.bind(h.b);
		h.b.send = async (l, c, valid?: () => void) => {
			if (!l.key) return send(l, c);
			assert.equal(db().key(l.id)?.key, l.key);
			if (c.op === 'read') return db().snapshot(l.room, l.id);
			await h.beforeWrite();
			valid?.();
			h.writes++;
			const reply = await successionMember(db(), l.room, l.id, c, h.verify);
			if (h.lose) throw Error('Lost reply');
			return structuredClone(reply) as Snapshot;
		};
	}
	connect();
	function restart() {
		db().db.close(); h.b.store().db.close();
		h.a = open('a'); h.b = open('b'); connect();
	}
	const owner = db().create('Ledger', 'Source'), room = owner.room;
	const add = (name: string) => db().join(room, db().invite(room, owner.id, 'worker').id, name);
	const peer = add('Target'), other = add('Other');
	const local = { op: 'succession', room, anchor: identity() }, remote = { ...local, anchor: identity() };
	h.a.state.links.push({ ...owner, anchor: local.anchor, host: '', port: 0, name: 'Ledger' });
	h.b.state.links.push({ ...peer, anchor: remote.anchor, host: 'unused.invalid', port: 1, name: 'Ledger' });
	h.a.save(); h.b.save();
	const write = (c: Command) => db().apply(room, owner.id, c).room;
	const read = () => db().snapshot(room, owner.id).room;
	write({ op: 'note', text: 'Selected' });
	const nominate = (c: Command = {}) => succession(h.a, { ...local, action: 'nominate', member: peer.id,
		revision: read().revision, notes: [0], tasks: [], until: 9000, ...c });
	const accept = (digest: string) => succession(h.b, { ...remote, action: 'accept', digest });
	return { h, db, restart, room, owner, peer, other, local, remote, write, read, nominate, accept };
}

test('lost reply leaves no writer; only the same holder resumes after restart and expiry, exactly once', async t => {
	const { h, db, restart, room, owner, peer, other, remote, write, read, nominate, accept } = homes(t);
	const invitation = db().invite(room, owner.id, 'reader');
	write({ op: 'note', text: 'Not selected' });
	write({ op: 'grant', scope: 'memory', member: peer.id, credits: 3, days: 1 });
	const task = write({ op: 'create', title: 'Closed' }).tasks[0].id;
	write({ op: 'claim', task, version: 0 });
	write({ op: 'finish', task, version: 1, text: 'Resolved' });
	const pending = write({ op: 'create', title: 'Pending' }).tasks[0].id;
	write({ op: 'claim', task: pending, version: 0 });
	db().access(room, owner.id, { op: 'define', collection: 'private' });
	await assert.rejects(nominate({ tasks: [pending] }));
	const revision = read().revision;
	const proposal = await nominate({ tasks: [task] });
	assert.ok('digest' in proposal && proposal.digest);
	assert.deepEqual(await succession(h.b, { ...remote, action: 'inspect' }), proposal);
	assert.doesNotMatch(JSON.stringify(proposal), /Pending|Not selected|private|allowances|credits/);
	h.lose = true;
	await assert.rejects(accept(proposal.digest), /Lost reply/);
	await assert.rejects(h.b.act({op:'forget',room}),/pending transfer/);
	restart();
	await assert.rejects(h.b.act({op:'forget',room}),/pending transfer/);
	await assert.rejects(succession(h.b,{...remote,action:'abandon'}));
	assert.throws(read, /Retired/);
	assert.throws(() => db().snapshot(room, peer.id), /Retired/);
	assert.throws(() => write({ op: 'note', text: 'Late' }), /Retired/);
	assert.throws(() => db().access(room, owner.id, { op: 'list' }), /Retired/);
	assert.throws(() => db().invite(room, owner.id, 'reader'), /Retired/);
	assert.throws(() => db().join(room, invitation.id, 'Late'));
	assert.throws(() => db().db.prepare('INSERT OR REPLACE INTO rooms VALUES(?,?)').run(room, '{}'), /Retired/);
	assert.equal(db().key(other.id), undefined);
	assert.throws(() => h.b.store().snapshot(room, peer.id));
	await assert.rejects(successionMember(db(), room, peer.id, { op: 'succession', room, action: 'accept', proof: secret(), digest: proposal.digest }, h.verify));
	h.lose = false;
	h.now = 40 * 86400000; // Even the original membership has expired. Only delivery remains.
	await assert.rejects(accept(secret()));
	await assert.rejects(succession(h.b, { ...remote, action: 'inspect' }));
	await assert.rejects(successionMember(db(), room, peer.id, { op: 'succession', room, action: 'accept', proof: secret(), digest: proposal.digest }, h.verify));
	h.verify = async () => { throw Error('Denied'); };
	await assert.rejects(accept(proposal.digest), /Denied/);
	h.verify = async () => {};
	const receipt = await accept(proposal.digest);
	assert.ok('anchor' in receipt && receipt.anchor !== remote.anchor);
	restart();
	const link = h.b.state.links[0], target = h.b.store();
	assert.equal(link.key, '');
	const r = target.snapshot(room, link.id).room;
	assert.equal(r.revision, revision + 1);
	assert.equal(r.members.length, 1);
	assert.deepEqual(r.notes.map(n => n.text), ['Selected']);
	assert.deepEqual(r.tasks.map(t => [t.id, t.result, t.holder]), [[task, 'Resolved', '']]);
	assert.deepEqual(target.access(room, link.id, { op: 'list' }), []);
	assert.equal(target.key(peer.id), undefined);
	target.apply(room, link.id, { op: 'note', text: 'New' });
	await assert.rejects(accept(proposal.digest));
	assert.equal(target.snapshot(room, link.id).room.notes.length, 2);
	assert.throws(read, /Retired/);
});

test('only the exact active nominee at the reviewed revision; checks survive a delayed verifier', async t => {
	const { h, db, room, peer, other, local, remote, nominate, accept, read, write } = homes(t);
	await assert.rejects(nominate({ anchor: identity() }));
	await assert.rejects(nominate({ notes: [0, 0] }));
	await assert.rejects(nominate({ revision: 1 }));
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	await assert.rejects(successionMember(db(), room, other.id, { op: 'succession', action: 'inspect', room, proof: secret() }, h.verify));
	await assert.rejects(succession(h.b, { ...remote, action: 'accept', digest: p.digest, proof: secret() }));
	await assert.rejects(accept(secret()));
	await succession(h.a, { ...local, action: 'withdraw', digest: p.digest });
	await assert.rejects(accept(p.digest));
	const q = await nominate();
	assert.ok('digest' in q && q.digest);
	await assert.rejects(accept(p.digest));
	h.verify = async phase => { if (phase === 'disclose') throw Error('Denied'); };
	await assert.rejects(accept(q.digest), /Denied/);
	h.verify = async phase => { if (phase === 'disclose') write({ op: 'note', text: 'Changed' }); };
	await assert.rejects(accept(q.digest));
	const r = await nominate();
	assert.ok('digest' in r && r.digest);
	h.verify = async () => { h.now = 9000; };
	await assert.rejects(accept(r.digest));
	const s = await nominate({ until: 10000 });
	assert.ok('digest' in s && s.digest);
	h.verify = async phase => { if (phase === 'disclose') write({ op: 'revoke', member: peer.id }); };
	await assert.rejects(accept(s.digest));
	assert.equal(read().notes.length, 2);
});

test('retirement fences a model already dispatched, including its durable receipt', async t => {
	const { db, room, peer, write, read, nominate, accept } = homes(t);
	write({ op: 'model', model: 'test' });
	write({ op: 'budget', member: peer.id, credits: 1 });
	const task = write({ op: 'create', title: 'Question' }).tasks[0].id;
	db().apply(room, peer.id, { op: 'claim', task, version: 0 });
	write({ op: 'contextGrant', allow: true, member: peer.id, model: 'test', task, version: 1, revision: read().revision });
	const delayed = Promise.withResolvers<string>();
	const result = db().infer(room, peer.id, { model: 'test', task, version: 1, operation: 'held' }, async () => delayed.promise);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	await accept(p.digest);
	delayed.resolve('Late');
	await assert.rejects(result, /Retired/);
	const key = db().receiptKey(room, peer.id, 'held');
	assert.equal(db().saved<{status:string}>(key)?.status, 'unconfirmed');
	assert.throws(() => db().save(key, { status: 'complete' }), /Retired/);
});

test('storage errors roll back the source or leave it retired; failed activation never publishes a link', async t => {
	const { h, db, restart, room, remote, read, nominate, accept } = homes(t);
	const plan = await nominate();
	assert.ok('digest' in plan && plan.digest);
	db().db.exec(`CREATE TEMP TRIGGER fail_freeze BEFORE DELETE ON rooms BEGIN SELECT RAISE(ABORT,'freeze failed'); END`);
	await assert.rejects(accept(plan.digest), /freeze failed/);
	assert.equal(db().retired(room), false);
	assert.equal(read().revision, plan.offer.revision);
	restart();
	h.b.store().db.exec(`CREATE TEMP TRIGGER fail_link BEFORE INSERT ON local WHEN NEW.id='connections'
		BEGIN SELECT RAISE(ABORT,'link failed'); END`);
	await assert.rejects(accept(plan.digest), /link failed/);
	assert.throws(read, /Retired/);
	assert.equal(h.b.state.links[0].anchor, remote.anchor);
	assert.equal(h.b.store().db.prepare('SELECT 1 FROM rooms WHERE id=?').get(room), undefined);
	restart();
	await accept(plan.digest);
	assert.throws(read, /Retired/);
	assert.equal(h.b.store().snapshot(room, h.b.state.links[0].id).room.revision, plan.offer.revision + 1);
});

test('no selection transfers only continuity; expiry inside retirement rolls it back', async t => {
	const { h, db, room, local, peer, read, accept, restart } = homes(t);
	const command = { ...local, action: 'nominate', member: peer.id, revision: read().revision, until: 9000 };
	db().clock = () => db().saved(`nomination:${room}`) ? 9000 : 1000;
	await assert.rejects(succession(h.a, command));
	assert.equal(db().saved(`nomination:${room}`), undefined);
	db().clock = () => h.now;
	const p = await succession(h.a, command);
	assert.ok('digest' in p && p.digest);
	assert.deepEqual(p.offer.notes, []);
	assert.deepEqual(p.offer.tasks, []);
	db().clock = () => db().retired(room) ? 9000 : 1000;
	await assert.rejects(accept(p.digest));
	assert.equal(db().retired(room), false);
	restart();
	assert.equal(read().revision, p.offer.revision);
	await accept(p.digest);
	const r = h.b.store().snapshot(room, h.b.state.links[0].id).room;
	assert.deepEqual([r.notes, r.tasks, r.spaces ?? []], [[], [], []]);
});

test('a limited member cannot be nominated or accept an earlier nomination', async t => {
	const { db, h, room, peer, read, remote, nominate, accept } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	// Change eligibility alone, without relying on a revision bump to invalidate the offer.
	const r = read();
	Object.assign(r.members.find(m => m.id === peer.id)!, { limited: true });
	db().db.prepare('UPDATE rooms SET body=? WHERE id=?').run(JSON.stringify(r), room);
	await assert.rejects(nominate());
	await assert.rejects(succession(h.b, { ...remote, action: 'inspect' }));
	await assert.rejects(accept(p.digest));
	assert.equal(db().retired(room), false);
});

test('pause/resume fences inspection; shutdown fences activation but not later redelivery', async t => {
	const { h, remote, nominate, accept, restart, db, room } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	h.verify = async () => {
		await h.b.act({ ...remote, op: 'pause' });
		await h.b.act({ ...remote, op: 'resume' });
	};
	await assert.rejects(succession(h.b, { ...remote, action: 'inspect' }), /Disconnected/);
	h.verify = async phase => { if (phase === 'disclose') h.b.stop(); };
	await assert.rejects(accept(p.digest), /Disconnected/);
	assert.equal(db().retired(room), true);
	assert.equal(h.b.state.links[0].anchor, remote.anchor);
	restart();
	h.verify = async () => {};
	h.now = 9000;
	await accept(p.digest);
	assert.equal(h.b.state.links[0].key, '');
});

test('explicit published spaces carry independent document and data revisions, never authority or personal settings', async t => {
	const { h, room, peer, write, nominate, accept, restart, remote } = homes(t);
	const program = { owner: 'demo', files: { 'main.js': 'throw Error("Must not evaluate")' } };
	const data = { revision: 0, values: { 'demo/items': [1] } };
	const space = write({ op: 'newSpace', title: 'Prior', program, data }).spaces![0].id;
	const plain = write({ op: 'newSpace', title: 'Plain' }).spaces![1].id;
	write({ op: 'newSpace', title: 'Excluded' });
	for (const right of ['write', 'propose', 'publish'])
		write({ op: 'spaceGrant', space, member: h.a.state.links[0].id, right, days: 1, credits: 3 });
	write({ op: 'mutate', space, base: 0, data: { revision: 0, values: { 'demo/items': [2] } } });
	const document = { layout: 'plain', title: 'Current', sections: [{ kind: 'text', title: 'Name', text: 'Public' }] };
	const draft = write({ op: 'propose', space, base: 0, document }).spaces![0].drafts[0].id;
	write({ op: 'publish', space, base: 0, draft });
	const pending = write({ op: 'propose', space, base: 1, document: { ...document, title: 'Unpublished' } }).spaces![0].drafts[0].id;
	write({ op: 'spaceGrant', space, member: peer.id, right: 'publishDraft', draft: pending, base: 1, days: 1, credits: 1 });
	await assert.rejects(nominate({ spaces: [space, space] }));
	await assert.rejects(nominate({ spaces: [identity()] }));
	const p = await nominate({ notes: [], spaces: [space, plain] });
	assert.ok('digest' in p && p.digest);
	assert.doesNotMatch(JSON.stringify(p), /Prior|Excluded|Unpublished|grants|approvals|history|drafts|Selected/);
	assert.deepEqual(await succession(h.b, { ...remote, action: 'inspect' }), p);
	Object.assign(h.b.state.links[0], { workflow: 'personal', layouts: { [space]: 'compact' }, copying: true });
	await accept(p.digest);
	restart();
	const link = h.b.state.links[0];
	assert.equal(link.workflow ?? link.layouts ?? link.copying, undefined);
	const r = h.b.store().snapshot(room, link.id).room;
	assert.deepEqual(r.spaces?.map(p => p.id), [space, plain]);
	assert.deepEqual(r.spaces![0], { id: space, version: 1, document, program,
		data: { revision: 1, values: { 'demo/items': [2] } }, grants: [], drafts: [], history: [] });
	assert.throws(() => h.b.store().apply(room, link.id, { op: 'mutate', space, base: 1, data: r.spaces![0].data }), /permission/);
});

test('even a matching digest cannot install malformed or authority-bearing space projections', async t => {
	const { h, write, nominate, accept, room } = homes(t);
	const id = write({ op: 'newSpace', title: 'Published' }).spaces![0].id;
	const p = await nominate({ spaces: [id] });
	assert.ok('offer' in p && p.offer?.spaces);
	const page = p.offer.spaces[0];
	const program = { owner: 'demo', files: { 'main.js': '' } };
	for (const fields of [{ version: -1 }, { grants: [] }, { document: { ...page.document, hook: 'run' } },
		{ program }, { data: { revision: 0, values: {} } },
		{ program, data: { revision: 0, values: { 'outside/key': 1 } } }]) {
		const offer = { ...p.offer, spaces: [{ ...page, ...fields }] }, digest = hash(offer);
		h.b.send = async (_, c) => ({ offer, digest, holder: hash(c.proof) }) as unknown as Snapshot;
		await assert.rejects(accept(digest));
		assert.equal(h.b.store().db.prepare('SELECT 1 FROM rooms WHERE id=?').get(room), undefined);
	}
});

test('forget is blocked mid-retirement; an abandoned proof cannot arrive late and retire the issuer', async t => {
	const { h, room, read, remote, nominate, accept } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	h.verify = async () => { entered.resolve(); await finish.promise; };
	const pending = assert.rejects(accept(p.digest));
	await entered.promise;
	await assert.rejects(h.b.act({op:'forget',room}),/pending transfer/);
	h.verify = async () => {};
	await succession(h.b,{...remote,action:'abandon'});
	await h.b.act({op:'forget',room});
	finish.resolve();
	await pending;
	assert.equal(read().notes[0].text,'Selected');
});

// No nomination, digest, caller-supplied proof or saved command is available to this caller.
function recover(client: Client) {
	const { room, anchor } = client.state.links[0];
	return client.act({ op: 'succession', action: 'resume', room, anchor });
}

test('restart recovers the committed attempt from durable state despite earlier and later wrong digests', async t => {
	const { h, db, restart, nominate, accept, room, remote } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	await assert.rejects(accept(secret()));
	h.lose = true;
	await assert.rejects(accept(p.digest), /Lost reply/);
	assert.equal(db().retired(room), true);
	restart();
	h.lose = false;
	await assert.rejects(accept(secret()));
	await assert.rejects(succession(h.b, { ...remote, action: 'abandon' }));
	await assert.rejects(h.b.act({ op: 'forget', room }), /pending transfer/);
	restart();
	h.now = 40 * 86400000;
	h.verify = async phase => { if (phase === 'disclose') throw Error('Denied'); };
	await assert.rejects(recover(h.b), /Denied/);
	h.verify = async () => {};
	await recover(h.b);
	restart();
	const link = h.b.state.links[0];
	assert.equal(link.key, '');
	assert.equal(h.b.store().snapshot(room, link.id).room.audit[0].text, `${p.offer.revision} ${p.digest}`);
	assert.equal(h.b.store().saved(`succession:${remote.anchor}:accept`), null);
	await assert.rejects(recover(h.b));
});

test('resume cannot approve an inspection, caller digest, or previously denied live offer', async t => {
	const { h, db, restart, nominate, accept, room, remote } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	await succession(h.b, { ...remote, action: 'inspect' });
	await assert.rejects(recover(h.b));
	await assert.rejects(succession(h.b, { ...remote, action: 'resume', digest: p.digest }));
	await assert.rejects(succession(h.b, { ...remote, action: 'accept' }));
	assert.equal(h.writes, 1);
	h.verify = async () => { throw Error('Denied'); };
	await assert.rejects(accept(p.digest), /Denied/);
	restart();
	h.verify = async () => {};
	await assert.rejects(recover(h.b));
	assert.equal(db().retired(room), false);
	await succession(h.b, { ...remote, action: 'abandon' });
	restart();
	await assert.rejects(recover(h.b));
	await accept(p.digest);
});

test('a wrong digest alone never authorizes a different valid delivery, even with the same holder', async t => {
	const { h, restart, nominate, accept, room } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	await assert.rejects(accept(secret()));
	restart();
	h.b.send = async (_, c) => ({ ...p, holder: hash(c.proof) }) as unknown as Snapshot;
	await assert.rejects(recover(h.b));
	assert.equal(h.b.store().db.prepare('SELECT 1 FROM rooms WHERE id=?').get(room), undefined);
});

test('a pause and reconnect before transport write fences retirement and abandonment', async t => {
	const { h, db, nominate, accept, room, remote } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	h.beforeWrite = async () => {
		await h.b.act({ ...remote, op: 'pause' });
		await h.b.act({ ...remote, op: 'resume' });
	};
	await assert.rejects(accept(p.digest), /Disconnected/);
	await assert.rejects(succession(h.b, { ...remote, action: 'abandon' }), /Disconnected/);
	await assert.rejects(recover(h.b), /Disconnected/);
	assert.equal(h.writes, 0);
	assert.equal(db().retired(room), false);
	await assert.rejects(h.b.act({ op: 'forget', room }), /pending transfer/);
	h.beforeWrite = async () => {};
	await accept(p.digest);
});

test('failed persistence never dispatches, legacy proofs require an explicit digest', async t => {
	const { h, db, restart, nominate, accept, room, remote } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	h.b.store().db.exec(`CREATE TEMP TRIGGER fail_pending BEFORE INSERT ON local WHEN NEW.id LIKE 'succession:%'
		BEGIN SELECT RAISE(ABORT,'pending failed'); END`);
	await assert.rejects(accept(p.digest), /pending failed/);
	assert.equal(h.writes, 0);
	assert.equal(db().retired(room), false);
	restart();
	const key = `succession:${remote.anchor}:accept`;
	h.b.store().save(key, secret());
	await assert.rejects(recover(h.b));
	await assert.rejects(h.b.act({ op: 'forget', room }), /pending transfer/);
	await accept(p.digest);
});

test('lost abandonment acknowledgement keeps the link until the source confirms closure again', async t => {
	const { h, db, restart, nominate, accept, room, remote } = homes(t);
	const p = await nominate();
	assert.ok('digest' in p && p.digest);
	await assert.rejects(accept(secret()));
	h.lose = true;
	await assert.rejects(succession(h.b, { ...remote, action: 'abandon' }), /Lost reply/);
	restart();
	h.lose = false;
	await assert.rejects(accept(p.digest));
	await assert.rejects(recover(h.b));
	await assert.rejects(h.b.act({ op: 'forget', room }), /pending transfer/);
	assert.equal(db().retired(room), false);
	await succession(h.b, { ...remote, action: 'abandon' });
	await h.b.act({ op: 'forget', room });
	assert.equal(h.b.state.links.length, 0);
});
