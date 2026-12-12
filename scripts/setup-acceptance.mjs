// node scripts/connections-acceptance.mjs --setup. No home or installed seed is modified.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { toolFixture } from './tool-fixture.mjs';

// No starter editor or default additions in the participating homes. Only the source gets the fixture.
export function stage(root, side) {
  const dir = join(root, side);
  cpSync('brain/src', join(dir, 'brain/src'), { recursive: true });
  cpSync('brain/package.json', join(dir, 'brain/package.json'));
  symlinkSync(realpathSync('brain/node_modules'), join(dir, 'brain/node_modules'));
  cpSync('seed', join(dir, 'seed'), { recursive: true, filter: p => !['seed/brain', 'seed/spaces/shared'].includes(p) });
  if (side === 'source') cpSync('scripts/stock-fixture.mjs', join(dir, 'seed/brain/stock.mjs'));
  return join(dir, 'brain/src/main.ts');
}
export async function setup({ root, start, stop, rpc, call }) {
  const team = join(root, 'team');
  mkdirSync(team);
  const provider = await toolFixture(team, 'queue');
  provider.queue = new Map();
  try {
    const source = stage(root, 'source'), plain = stage(root, 'plain');
    const topic = async (who, topic) => (await rpc(who, 'watch', { topic, rev: 0 })).value;
    const policy = join(team, 'threshold.json');
    writeFileSync(policy, '5');
    await start('team', provider.config, source);
    await start('caller', undefined, plain);
    await start('other', undefined, plain);
    assert(!existsSync(join(root, 'caller/live/brain')));
    const pin = () => 'v' + createHash('sha256').update(readFileSync('scripts/stock-fixture.mjs'))
      .update(':' + readFileSync(policy, 'utf8')).digest('base64url');
    const revision = pin();
    const installed = join(team, 'live/brain/stock.mjs');
    assert.deepEqual(readFileSync(installed), readFileSync('scripts/stock-fixture.mjs'));
    const room = await call('team', 'new', { title: 'Inventory', name: 'Source' });
    const cmd = (who, op, args) => call(who, op, { room, ...args });
    const owner = (op, args) => cmd('team', op, args);
    await owner('listen', { host: '127.0.0.1' });
    async function joinAs(who) {
      await cmd(who, 'join', { name: who, invite: await owner('invite', { role: 'reader' }) });
      return (await topic(who, 'connections')).find(l => l.id === room);
    }
    const caller = await joinAs('caller'), other = await joinAs('other');
    const member = caller.me, { anchor } = (await topic('team', 'connections'))[0];
    const cap = (who, action, args) => cmd(who, 'capability', { action, anchor: who === 'team' ? anchor : caller.anchor, ...args });
    const list = (who, link) => cmd(who, 'record', { anchor: link.anchor, action: 'list' });
    const model = 'spaces-dev/synthetic', prompt = 'synthetic tool stock_check {}';
    const control = await rpc('caller', 'agent.run', { prompt, model, tools: ['stock_check'], maxTurns: 2 });
    assert.match(control, /Tool stock_check is not available/);
    assert.doesNotMatch(control, /reorder|enough/);
    assert.equal((await topic('caller', 'runs')).length, 1);
    assert.deepEqual(await topic('team', 'runs'), []);
    provider.allowed.add(room + ':' + member);
    await owner('backup', { member: other.me, days: 1 });
    const before = (await cmd('other', 'read')).room;
    const offers = [];
    function authorize() {
      writeFileSync(join(team, 'update'), JSON.stringify({ room, anchor, offers }));
      renameSync(join(team, 'update'), join(team, 'offers.json'));
    }
    async function request(operation, version = pin()) {
      const grant = await cap('team', 'issue', { member, tool: 'enqueue', resource: 'stock', verbs: ['submit'],
        depth: 0, credits: 1, delegates: [], until: Date.now() + 120000 });
      const args = { grant: grant.id, operation, revision: version, input: 'two-counts', verb: 'submit', readers: [] };
      const { digest } = await cap('caller', 'propose', args);
      const inspect = await cap('team', 'inspect', { member, operation });
      assert.equal(inspect.digest, digest);
      assert.equal(inspect.route.revision, version);
      assert.equal(inspect.input, 'two-counts');
      const exact = { operation, digest };
      await cap('team', 'approve', { member, ...exact });
      await assert.rejects(cap('caller', 'propose', { ...args, input: 'something else' }));
      provider.queue.set(digest, version);
      if (operation === 'cancel') await cap('caller', 'cancel', exact);
      else {
        await cap('caller', 'execute', exact);
        assert.equal(await cmd('caller', 'receipt', { anchor: caller.anchor, operation }), 'complete');
        offers.push({ member, ...exact });
      }
      await assert.rejects(cap('caller', 'execute', exact));
      if (operation === 'withdraw') await cap('team', 'withdraw', { grant: grant.id });
      return digest;
    }
    await request('cancel');
    const withdrawn = await request('withdraw');
    const good = await request('count');
    assert.deepEqual(provider.read().receipts, [withdrawn, good]);
    assert.deepEqual(await list('caller', caller), []);
    await stop('caller');
    const offline = Date.now();
    await stop('team');
    // Only the source operator authorizes pickup, after the caller has exited. All admissions predate restart.
    authorize();
    await start('team', provider.config, source);
    const wait = async (marker) => {
      const end = Date.now() + 15000;
      while (!existsSync(join(team, marker)) && Date.now() < end) await delay(100);
      return readFileSync(join(team, marker), 'utf8');
    };
    assert.equal(await wait(withdrawn + '.done'), 'denied');
    assert.equal(await wait(good + '.done'), 'reported');
    const runs = await topic('team', 'runs');
    function checkPairs(runs, last) {
      assert.equal(runs.length, 4);
      for (const [name, result] of [['first-count', 'enough'], ['second-count', last]]) {
        const parent = runs.find(r => r.name === name), child = runs.find(r => r.parent === parent.chat);
        assert.equal(parent.title, prompt);
        assert.equal(parent.by, 'addition:stock');
        assert.equal(child.title, 'synthetic tool stock_count {}');
        assert.equal(child.text, 'The tool answered: ' + result);
        assert.equal(parent.text, 'The tool answered: ' + child.text);
        assert([parent, child].every(r => r.model === model && r.status === 'done' && r.startedAt >= offline));
      }
    }
    checkPairs(runs, 'reorder');
    assert.deepEqual(await list('other', other), []);
    assert.deepEqual((await cmd('other', 'read')).room, before);
    await cmd('other', 'copy');
    const copy = await cmd('other', 'recover', { revision: before.revision, title: 'Copy', name: 'Owner' });
    const backup = (await topic('other', 'connections')).find(l => l.id === copy);
    assert.deepEqual(await call('other', 'record', { room: copy, anchor: backup.anchor, action: 'list' }), []);
    assert.doesNotMatch(JSON.stringify(backup), /Restock|reorder/);
    await start('caller', undefined, plain);
    const reports = await list('caller', caller);
    assert.deepEqual(reports.map(r => r.text), ['Restock after two counts.']);
    await assert.rejects(cmd('other', 'record', { action: 'read', anchor: other.anchor, record: reports[0].id }));
    assert.equal((await topic('caller', 'runs')).length, 1);
    // Change the real source policy between admission and execution. Old consent cannot
    // silently cover it. The same caller opts into the new revision without installing it.
    const changed = await request('changed');
    await stop('team');
    writeFileSync(policy, '2');
    assert.notEqual(pin(), revision);
    authorize();
    await start('team', provider.config, source);
    assert.equal(await wait(changed + '.done'), 'mismatch');
    assert.deepEqual(await topic('team', 'runs'), runs);
    assert.deepEqual(await list('caller', caller), reports);
    const fresh = await request('fresh');
    authorize();
    assert.equal(await wait(fresh + '.done'), 'reported');
    const revised = (await topic('team', 'runs')).filter(r => !runs.some(old => old.chat === r.chat));
    checkPairs(revised, 'enough');
    assert.deepEqual((await list('caller', caller)).map(r => r.text), ['Restock after two counts.', 'No need to restock.']);
    assert(!existsSync(join(root, 'caller/live/brain')));
    // Permission is taken away while waiting for the next sweep.
    const late = await request('late');
    authorize();
    await wait(late + '.next');
    await owner('revoke', { member });
    assert.equal(await wait(late + '.done'), 'denied');
    await assert.rejects(list('caller', caller));
    await cmd('caller', 'forget');
    const rejoined = await joinAs('caller');
    assert.notEqual(rejoined.me, member);
    assert.deepEqual(await list('caller', rejoined), []);
    assert.equal((await topic('team', 'runs')).length, 10);
    assert.equal((await list('team', { anchor })).filter(r => r.kind === 'entry').length, 2);
    console.log('PASS: identical requester prompt did not run the team setup. Offline: two scheduled parents, two child agents, hook decisions enough then reorder.');
    console.log('PASS: threshold changed from 5 to 2 on source. Old approval refused. Fresh approval: enough twice. No install on requester.');
    console.log('PASS: separate queue admission, revision refusal, withdrawal, restart, private delivery, recovery, revocation between ticks and fresh membership.');
  } finally { await provider.close(); }
}
