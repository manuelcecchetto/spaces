// node scripts/connections-acceptance.mjs --hosted. Every participant runs the identical, bare host.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stage } from './setup-acceptance.mjs';

// A role selects the model input. A hook checks the reply before a child can return a finding.
function review({role, text, history, knowledge}) {
  if (typeof process !== 'undefined' || typeof require !== 'undefined' || typeof use_computer !== 'undefined') throw Error();
  if (role === 'root') {
    if (!history.length) return {kind:'child', role:'read', text, turns:1};
    if (history.length === 1) return {kind:'child', role:'verify', text:history[0].answer, turns:1};
    return {kind:'finish', text:history[1].answer === 'confirmed' ? 'Two checks passed' : 'Not verified'};
  }
  if (!history.length) return {kind:'ask', text:'synthetic links '+role+'-'+text};
  const expected = role === 'read' ? 'read-'+knowledge : 'verify-selected';
  const matched = history[0].answer.includes('space:'+expected+')');
  return {kind:'finish', text:matched ? (role === 'read' ? 'selected' : 'confirmed') : 'unknown'};
}
// Different policy, no children. The second model call depends on the first answer.
function label({text,history}) {
  if (!history.length) return {kind:'ask',text:'synthetic links '+text};
  if (history.length === 1) return {kind:'ask',text:'synthetic links '+(history[0].answer.includes('space:note)') ? 'local' : 'other')};
  return {kind:'finish',text:history[1].answer.includes('space:local)') ? 'Index locally' : 'Review'};
}
export async function hosted({root,start,stop,rpc,call}) {
  const entry = stage(root,'bare');
  const homes = ['author','requester','observer'];
  for (const home of homes) {
    await start(home,undefined,entry);
    for (const path of ['brain','spaces/shared']) assert(!existsSync(join(root,home,'live',path)));
  }
  const topic = async (h,topic) => (await rpc(h,'watch',{topic,rev:0})).value;
  const room = await call('author','new',{title:'Shared work',name:'Source'});
  const local = (op,args) => call('author',op,{room,...args});
  await local('listen',{host:'127.0.0.1'});
  const links = {};
  for (const h of homes) {
    if (h !== 'author') await call(h,'join',{name:h,invite:await local('invite',{role:'reader'})});
    links[h] = (await topic(h,'connections')).find(l => l.id === room);
  }
  const member = links.requester.me, model = 'spaces-dev/synthetic';
  await local('model',{model}); await local('budget',{member,credits:12});
  const setup = (home,action,args) => call(home,'setup',{room,anchor:links[home].anchor,action,...args});
  const owner = (action,args) => setup('author',action,{member,...args});
  const client = (action,args) => setup('requester',action,args);
  const offer = (name,fn,knowledge='',children=0) => owner('offer',{name,source:fn.toString(),model,knowledge,turns:2,depth:children?1:0,children,slots:3,until:Date.now()+120000});
  async function prepare(name,operation,input) {
    const {revision,grant} = await client('describe',{name});
    const {digest} = await client('request',{name,operation,revision,grant,input,model});
    const exact = {name,grant,operation,digest};
    const inspection = await owner('inspect',{operation});
    assert.equal(inspection.input,input); assert.equal(inspection.digest,digest);
    await owner('approve',{...exact,model});
    return exact;
  }
  async function wait(exact,state) {
    const end = Date.now()+12000;
    for (;;) {
      const p = await owner('inspect',{operation:exact.operation});
      if (p.state !== 'running' || Date.now()>end) { assert.equal(p.state,state); return p; }
      await delay(35);
    }
  }
  async function finish(exact,answer,children,offline=false) {
    const p = await wait(exact,'complete');
    assert.equal(p.output,answer); assert.equal(p.turnsUsed,2); assert.equal(p.childrenUsed,children);
    if (offline) await start('requester',undefined,entry);
    await assert.rejects(client('result',exact));
    await owner('release',{...exact,outputHash:p.outputHash});
    assert.equal((await client('result',exact)).output,answer);
    await assert.rejects(setup('observer','result',exact));
    await assert.rejects(client('start',exact));
  }
  const first = await offer('checks',review,'note',2);
  const run = await prepare('checks','alpha','note');
  assert.equal((await client('start',run)).state,'running');
  await stop('requester');
  assert.equal((await owner('inspect',{operation:'alpha'})).state,'running');
  await finish(run,'Two checks passed',2,true);
  console.log('PASS: disconnected before completion; two roles and hooks, filtered release, no replay or observer access.');
  const stale = await prepare('checks','stale','note');
  await owner('withdraw',{name:first.name,grant:first.grant});
  const changed = await offer('checks',review,'different',2);
  assert.notEqual(changed.revision,first.revision);
  await assert.rejects(client('start',stale)); await assert.rejects(client('result',run));
  const revised = await prepare('checks','beta','note');
  await client('start',revised); await finish(revised,'Not verified',2);
  await offer('index',label);
  const second = await prepare('index','gamma','note');
  await client('start',second); await finish(second,'Index locally',0);
  console.log('PASS: new knowledge invalidates the first approval. Same model and input, different setup and outcome.');
  const cancelled = await prepare('index','cancel','note');
  await client('cancel',cancelled); await assert.rejects(client('start',cancelled));
  await offer('no-tools',() => ({kind:'ask', text:'synthetic tool use_computer {}'}));
  const tools = await prepare('no-tools','nothing','private marker');
  await client('start',tools); const refusal = await wait(tools,'failed');
  assert.equal(refusal.turnsUsed,1); assert.equal(refusal.output,undefined);
  const snapshot = (await local('read')).room;
  assert.equal(snapshot.members.find(m => m.id === member).credits,5);
  assert.doesNotMatch(JSON.stringify(snapshot),/Two checks|private marker|Index locally|synthetic links/);
  for (const home of homes) assert.deepEqual(await topic(home,'runs'),[]);
  await local('revoke',{member}); await assert.rejects(client('result',second));
  console.log('PASS: cancellation, refusal of model tool use, shared turn debit, no personal agent sessions, revocation.');
}
