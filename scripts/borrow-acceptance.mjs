// No editor, paired window, workflow, provider or additions on the personal brain.
// --borrow-mac additionally requires a logged-in Mac and an already-authorized Cua Driver.
import assert from 'node:assert/strict';
import { existsSync,readFileSync,mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { stage } from './setup-acceptance.mjs';

async function scratch(root,work) {
  assert.equal(process.platform,'darwin');
  const exe = join(root,'ChoiceTest');
  execFileSync('swiftc',['scripts/choice-window.swift','-o',exe],{timeout:30000});
  const child = spawn(exe,[root],{stdio:['ignore','ignore','inherit']});
  try {
    const deadline = Date.now()+6000;
    const path = join(root,'window');
    while (!existsSync(path) && child.exitCode === null && Date.now()<deadline) await delay(50);
    const window_id = Number(readFileSync(path,'utf8'));
    assert(child.pid && window_id && child.exitCode === null);
    const target = {pid:child.pid,window_id,session:'Disposable counter'};
    const tool = 'mcp__computer__run_steps';
    const args = {...target,steps:[{click:{role:'button',name:'Draw number'}}],observe:{include_screenshot:false}};
    await work({tool,args},output => {
      const n = Number(readFileSync(join(root,'draw'),'utf8'));
      assert(n > 99999 && n < 1000000 && output.includes('Value '+n));
      return n;
    });
    assert(!existsSync(join(root,'duplicate')));
  } finally { child.kill('SIGTERM'); }
}
export async function borrow({root,start,stop,rpc,call},mac) {
  const entry = stage(root,'bare');
  await start('source',undefined,entry,{computerUse:false});
  const personal = () => start('personal',undefined,entry,{synthetic:false,computerUse:mac});
  await personal();
  const topic = async (h,topic) => (await rpc(h,'watch',{topic,rev:0})).value;
  for (const home of ['source','personal']) for (const path of ['brain','spaces/shared']) assert(!existsSync(join(root,home,'live',path)));
  const room = await call('source','new',{title:'Shared work',name:'Source'});
  const local = (op,args) => call('source',op,{room,...args});
  await local('listen',{host:'127.0.0.1'});
  await call('personal','join',{name:'Requester',invite:await local('invite',{access:'scoped'})});
  const {me:member,anchor} = (await topic('personal','connections'))[0];
  const source = (await topic('source','connections'))[0].anchor;
  const model = 'spaces-dev/synthetic';
  await local('model',{model}); await local('budget',{member,credits:12});
  const credits = async () => (await local('read')).room.members.find(m => m.id === member).credits;
  const until = Date.now()+180000;
  const meter = await local('meter',{anchor:source,action:'create',model,tariff:'fixed',unit:'cents',perTurn:3,
    ceiling:mac ? 21 : 27,periodMs:30*86400000,until});
  const {grant} = await local('borrow',{anchor:source,member,action:'allow',model,until,meter:meter.id});
  await call('personal','read',{room,anchor});
  const route = {room,anchor,model,grant};
  const ask = params => rpc('personal','agent.borrow',{...route,...params});
  const initial = (target,operation) => ({action:'start',operation,input:'synthetic tool measure {}',
    bindings:[{name:'measure',description:'Read the test value',...target}]});
  const history = chat => rpc('personal','chat.entries',{chat});
  async function hidden(chat) {
    assert(Number.isSafeInteger(chat) && chat > 0);
    assert(!(await topic('personal','chats')).some(item => item.id === chat));
    assert.deepEqual(await topic('personal','runs'),[]);
    await assert.rejects(history(chat),/no chat/);
    await assert.rejects(rpc('personal','chat.watch',{chat,rev:0}),/no chat/);
    await assert.rejects(rpc('personal','chat.output',{chat,call:'probe'}),/no chat/);
    await assert.rejects(rpc('personal','chat.usage',{chat}),/no chat/);
    await assert.rejects(rpc('personal','chat.send',{chat,text:'Ordinary send'}),/agent.borrow/);
    const search = query => rpc('personal','chat.search',{query,runs:true,archived:true});
    assert.deepEqual(await search('LOCAL_ONLY'),[]);
    assert.deepEqual(await search('synthetic tool measure'),[]);
    assert.deepEqual(await rpc('personal','chat.search',{query:'synthetic',runs:true,chats:[chat]}),[]);
  }
  let chat;
  async function trial(target,number) {
    const params = initial(target,'first');
    const first = await ask(params);
    assert.equal(first.status,'observation'); assert.equal(first.tool,target.tool);
    const n = number(first.output);
    assert.equal(await credits(),11);
    chat = first.chat;
    const {token} = first;
    await hidden(chat);
    const follow = {action:'continue',chat,token,operation:'next',input:`synthetic increment ${n}`,offer:[]};
    for (const bad of [{token:'wrong'},{model:'other'},{chat:chat+1},{operation:'first'},{offer:['measure']},{input:''}])
      await assert.rejects(ask({...follow,...bad}));
    assert.equal(await credits(),11);
    const end = await ask(follow);
    assert.deepEqual(end,{status:'done',chat,text:`Next: ${n+1}`});
    await hidden(chat);
    assert.equal(await credits(),10);
    await assert.rejects(ask(follow)); await assert.rejects(ask(params));
    assert.equal((await topic('source','runs')).length,0);
    assert.equal((await rpc('personal','agent.stop',{id:first.stopId})).stopped,false);
    console.log(`PASS: remote synthetic tool request → personal ${target.tool} → ${n} → separate release → ${end.text}. One local agent session, no source agent.`);
  }
  const sample = randomInt(100000,1000000), key = 'private/number';
  await rpc('personal','data.set',{key,value:`Value ${sample} LOCAL_ONLY`});
  const target = {tool:'data_get',args:{key}};
  if (mac) await scratch(root,trial);
  else await trial(target,output => {assert(output.includes(`Value ${sample} LOCAL_ONLY`)); return sample;});
  assert.equal(await rpc('source','data.get',{key}),null);
  assert(!JSON.stringify(await local('read')).includes('LOCAL_ONLY'));
  await stop('personal'); await personal();
  await hidden(chat);
  await assert.rejects(ask(initial(target,'first')));
  if (!mac) {
    await assert.rejects(ask(initial({tool:'mcp__computer__run_steps',args:{}},'off')),/Computer use is unavailable/);
    assert.equal(await credits(),10);
  }
  const cancelled = await ask(initial(target,'cancel'));
  await hidden(cancelled.chat);
  assert.equal((await rpc('personal','agent.stop',{id:cancelled.stopId})).stopped,true);
  await assert.rejects(ask({action:'continue',chat:cancelled.chat,token:cancelled.token,operation:'cancelled',input:'hidden',offer:[]}));
  assert.equal(await credits(),9);
  let pending;
  if (mac) {
    await scratch(mkdtempSync(join(root,'chat-window-')),async (target,number) => {
      const send = body => rpc('personal','chat.borrow',{...route,...body});
      const init = {...initial(target,'ordinary-press'),chat:null};
      const observation = await send(init);
      assert.equal(observation.status,'observation');
      const n = number(observation.output), {chat,run,token} = observation;
      const answer = await send({action:'continue',run,token,chat,operation:'ordinary-evidence',offer:[],input:`synthetic increment ${n}`});
      assert.equal(answer.text,`Next: ${n+1}`);
      const saved = await history(answer.chat);
      assert(!JSON.stringify(saved).includes('Draw number'));
      assert.equal(saved.items.find(i=>i.id===answer.entry).data.text,answer.text);
      assert.equal(await credits(),7);
      console.log(`PASS: chat.borrow → one local AppKit press → ${n} → separate release → ${answer.text}; no action arguments in transcript.`);
    });
  } else {
    const send = params => rpc('personal','chat.borrow',{...route,...params});
    const method = (await rpc('personal','brain.describe',{})).methods.find(m => m.name === 'chat.borrow');
    assert.equal(method.hostOnly,true);
    const create = {chat:null,action:'start',operation:'chat-init',input:'synthetic increment 1',bindings:[]};
    const created = await send(create);
    assert.equal(created.status,'done'); assert.equal(created.text,'Next: 2');
    const personalChat = created.chat;
    await rpc('personal','chat.note',{chat:personalChat,kind:'test.private',data:{text:'AMBIENT'}});
    const before = await history(personalChat);
    const start = {...initial(target,'chat-measure'),chat:personalChat};
    await assert.rejects(send({...start,chat})); // a private agent.borrow run is not a personal chat
    await assert.rejects(rpc('personal','chat.send',{...route,chat:personalChat,text:'do not use a default'}),/chat.borrow/);
    const observation = await send(start);
    assert.equal(observation.status,'observation'); assert.equal(observation.chat,personalChat);
    assert(observation.output.includes(`Value ${sample} LOCAL_ONLY`));
    const {run,token} = observation;
    assert.notEqual(run,personalChat);
    assert.deepEqual(await history(personalChat),before);
    await hidden(run);
    const release = {action:'continue',chat:personalChat,run,token,operation:'chat-release',input:`synthetic increment ${sample}`,offer:[]};
    await assert.rejects(send({...release,chat:null}));
    const {run:privateRun,...plain} = release;
    await assert.rejects(ask({...plain,chat:privateRun}));
    const answer = await send(release);
    assert.equal(answer.chat,personalChat); assert.equal(answer.text,`Next: ${sample+1}`);
    const saved = await history(personalChat);
    const note = saved.items.find(item => item.id === answer.entry);
    assert.equal(note.kind,'app.borrowed');
    const {at} = note.data;
    assert(Number.isSafeInteger(at) && at > 0);
    assert.deepEqual(note.data,{input:start.input,text:answer.text,at});
    await hidden(run);
    assert.equal(note.model,undefined); assert(!JSON.stringify(saved).includes('LOCAL_ONLY'));
    assert.equal(await credits(),6);
    await stop('personal'); await personal();
    assert.deepEqual(await history(personalChat),saved);
    const view = await rpc('personal','chat.watch',{chat:personalChat,rev:0});
    assert.equal(view.length,2);
    const turn = view.turns[1].head;
    assert.equal(turn.text,start.input); assert.equal(turn.answer.text,answer.text);
    assert.equal(turn.live,false); assert(!JSON.stringify(view).includes('LOCAL_ONLY'));
    await hidden(run); await hidden(chat);
    await assert.rejects(send(start)); await assert.rejects(send(release));
    await assert.rejects(rpc('personal','chat.continue',{chat:run}),/agent.borrow/);
    const paused = await send({...start,operation:'chat-hold'});
    assert.equal(paused.status,'observation');
    pending = async () => {
      await assert.rejects(send({...release,run:paused.run,token:paused.token,operation:'chat-retired'}));
      assert.deepEqual(await history(personalChat),saved);
    };
    console.log(`PASS: chat.borrow start(chat:null) → chat ${personalChat}; start(chat:${personalChat}) → private observation ${run}; continue(approved ${sample}) → chat.entries ${answer.entry} (${answer.text}); unchanged after restart.`);
  }
  const held = await ask(initial(target,'second'));
  assert.equal(held.status,'observation');
  const charges = async () => (await local('meter',{anchor:source,action:'inspect',meter:meter.id})).periods[0].spent;
  assert.equal(await charges(),mac ? 18 : 24);
  await local('borrow',{action:'withdraw',member,grant,anchor:source});
  await assert.rejects(ask({action:'continue',chat:held.chat,token:held.token,operation:'last',input:'synthetic increment 1',offer:[]}));
  if (pending) await pending();
  assert.equal(await credits(),mac ? 6 : 4);
  // Reissue against the same meter. Revocation does not refund the previous user's spend.
  route.grant = (await local('borrow',{anchor:source,member,action:'allow',model,until,meter:meter.id})).grant;
  const last = await ask({action:'start',operation:'at-limit',input:'synthetic increment 1',bindings:[]});
  assert.equal(last.text,'Next: 2');
  await assert.rejects(ask(initial(target,'over-cap')));
  assert.equal(await charges(),mac ? 21 : 27);
  assert.equal(await credits(),mac ? 5 : 3);
  console.log('PASS: a metered source refused the next call despite remaining member credits.');
  console.log('PASS: no release for the wrong session, expired choice, wrong model, duplicate, restart or withdrawal between turns.');
}
