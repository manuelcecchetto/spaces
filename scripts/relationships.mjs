// A single home across independent issuers. Every person, tariff and external effect is invented.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stage } from './setup-acceptance.mjs';
import { toolFixture } from './tool-fixture.mjs';

export async function relationships({root,start,stop,rpc,call}) {
  const entry = stage(root,'bare'), service = await toolFixture(root,'external');
  const config = JSON.parse(readFileSync(service.config,'utf8'));
  writeFileSync(service.config,JSON.stringify({...config,effectNamespace:'one-reference'}));
  const boot = home => start(home,home === 'shop' ? service.config : undefined,entry,{synthetic:home==='lender'||home==='peer'});
  const homes = ['personal','studio','lender','shop','club','peer'];
  try {
    for (const home of homes) {
      await boot(home);
      for (const path of ['brain','spaces/shared']) assert(!existsSync(join(root,home,'live',path)));
    }
    const links = async h => (await rpc(h,'watch',{topic:'connections',rev:0})).value;
    async function at(home,room) {
      const {anchor,me} = (await links(home)).find(x => x.id === room);
      const act = (op,body) => call(home,op,{room,anchor,...body}).catch(e => { throw Error(`${home} ${op} ${body?.action ?? ''}: ${e.message}`); });
      const cmd = op => (action,body) => act(op,{action,...body});
      const add = async (target,options = {access:'scoped'}) => {
        await call(target,'join',{name:target,invite:await act('invite',options)});
        return at(target,room);
      };
      return {home,room,anchor,me,act,add,cap:cmd('capability'),coll:cmd('collection'),cmd};
    }
    async function host(home) {
      const room = await call(home,'new',{title:'Operations',name:'Source'});
      const h = await at(home,room);
      await h.act('listen',{host:'127.0.0.1'});
      return h;
    }
    const until = Date.now()+180000, model = 'spaces-dev/synthetic';
    const [studio,lender,shop,club] = await Promise.all(['studio','lender','shop','club'].map(host));
    const privateRoom = await call('personal','new',{title:'Travel',name:'Private'});
    await call('personal','note',{room:privateRoom,text:'surprise dinner'});
    const regular = {role:'worker'};
    const design = await studio.add('personal',regular), team = await studio.add('peer',regular);
    const friends = await club.add('personal',regular), successor = await club.add('peer',regular);
    const plan = (await club.act('newSpace',{title:'Itinerary'})).room.spaces[0].id;
    await friends.act('read');
    await friends.act('layout',{space:plan,layout:'compact'});
    const update = async (author,space,base,title,issuer=author) => {
      for (const right of ['propose','publish']) await issuer.act('spaceGrant',{space,member:author.me,right,days:1,credits:1});
      const document = {title,layout:'reading',sections:[{kind:'text',title}]};
      const {proposed:draft} = await author.act('propose',{space,base,document});
      await author.act('publish',{space,base,draft});
    };
    await successor.act('read');
    await successor.act('layout',{space:plan,layout:'grouped'});
    await update(club,plan,0,'Arrival at ten');
    // This local recipe can only summarize what the other home actually received.
    const summary = async () => {
      const {room} = await successor.act('read');
      assert(!JSON.stringify(room).includes('surprise dinner'));
      return room.spaces.find(s=>s.id===plan).document.sections.map(s=>s.title).join('; ');
    };
    assert.equal(await summary(),'Arrival at ten');
    await friends.act('read');
    await update(friends,plan,1,'Arrival at noon',club);
    assert.equal(await summary(),'Arrival at noon');
    assert.equal((await friends.act('read')).room.spaces[0].document.title,'Arrival at noon');
    assert.equal((await links('personal')).find(x=>x.id===club.room).layouts[plan],'compact');
    assert.equal((await links('peer')).find(x=>x.id===club.room).layouts[plan],'grouped');
    console.log('01: peer summary changed with partner correction, independent layouts and no personal note');

    await lender.act('note',{text:'other project'});
    await lender.act('model',{model});
    const periodMs = 30*86400000, endOfAllowance = Date.now()+periodMs;
    const borrowed = await lender.add('personal',{access:'scoped',until:endOfAllowance}), member = borrowed.me;
    const narrow = (await borrowed.act('read')).room;
    assert.deepEqual(narrow.members.map(m=>m.id),[member]);
    assert.equal(narrow.notes.length,0); assert.equal(narrow.model,''); assert.equal(narrow.revision,0);
    await assert.rejects(borrowed.act('create',{title:'neither a reader nor a writer'}));
    await lender.act('budget',{member,credits:6});
    const price = {model,until:endOfAllowance,unit:'cents',tariff:'fixed',periodMs,perTurn:6};
    const terms = await lender.cmd('meter')('create',{...price,ceiling:10});
    const {grant} = await lender.cmd('borrow')('allow',{model,until:endOfAllowance,member,meter:terms.id});
    const target = {kind:'model',room:lender.room,actor:member,grant,model,operation:'area'};
    const release = {holder:design.me,subject:design.me,until,target,text:'synthetic increment 41'};
    const condition = studio.cmd('condition');
    await assert.rejects(condition('issue',release));
    const {condition:area} = await condition('issue',{...release,discloseToHolder:true});
    const send = {condition:area,destination:borrowed.anchor,target};
    await assert.rejects(design.cmd('forward')('send',{...send,destination:friends.anchor}));
    await assert.rejects(design.cmd('forward')('send',{...send,target:{...target,operation:'other'}}));
    assert.deepEqual(await design.cmd('forward')('send',send),{text:'Next: 42'});
    assert.deepEqual(await design.cmd('forward')('status',send),{status:'complete'});
    await assert.rejects(design.cmd('forward')('send',send));
    const turn = (link,grant,operation) => link.cmd('borrow')('turn',{grant,model,operation,input:'synthetic increment 4',choices:[]});
    const ledger = async (issuer,meter) => (await issuer.cmd('meter')('inspect',{meter})).periods;
    await assert.rejects(turn(borrowed,grant,'extra'));
    assert.deepEqual(await ledger(lender,terms.id),[{spent:6,held:0}]);
    await lender.cmd('borrow')('withdraw',{member,grant});
    const higher = await lender.cmd('meter')('create',{...price,ceiling:18});
    const replacementGrant = await lender.cmd('borrow')('allow',{model,until:endOfAllowance,member,meter:higher.id});
    // Same direct call and prior spend, with capacity for the second call and one more.
    for (const op of ['control','extra']) assert.deepEqual(await turn(borrowed,replacementGrant.grant,op),{text:'Next: 5'});
    assert.deepEqual(await ledger(lender,terms.id),[{spent:6,held:0}]);
    assert.deepEqual(await ledger(lender,higher.id),[{spent:12,held:0}]);
    console.log('02,05: limited membership, fixed tariff, duplicate names and wrong destination denied');

    const sitter = await club.add('shop',{access:'scoped',until});
    const pickup = await club.cmd('record')('create',{text:'Gate 2',readers:[sitter.me]});
    assert.equal((await sitter.cmd('record')('read',{record:pickup.id})).text,'Gate 2');
    assert.equal((await sitter.act('read')).room.spaces,undefined);
    await club.act('revoke',{member:sitter.me});
    await assert.rejects(sitter.cmd('record')('read',{record:pickup.id}));
    console.log('03: scoped temporary reader saw one record; early cancellation ended access');

    const batch = {collection:'items',key:'one'};
    await club.coll('define',{collection:batch.collection});
    for (const right of ['read','write']) await club.coll('permit',{member:friends.me,collection:batch.collection,right,days:1,credits:1});
    const box = friends.cmd('outbox');
    const {generation} = await box('prepare',{collection:batch.collection});
    const queued = {operation:'purchase',...batch,generation,change:'put',version:0,value:{bought:1}};
    await club.act('stop');
    await box('queue',queued);
    await stop('personal'); await boot('personal');
    await club.coll('put',{...batch,version:0,value:{needed:3}});
    await club.act('listen',{host:'127.0.0.1'});
    assert.equal((await box('flush',{operation:queued.operation})).status,'conflict');
    assert.deepEqual((await box('list',{operation:queued.operation})).value,queued.value);
    assert.equal((await club.coll('get',batch)).value.needed,3);
    await box('queue',{...queued,operation:'revised',version:1,value:{needed:2}});
    assert.equal((await box('flush',{operation:'revised'})).status,'complete');
    assert.equal((await club.coll('get',batch)).value.needed,2);
    console.log('04: two offline intents survived restart; explicit resolution, no silent overwrite');

    const payroll = {collection:'payroll',key:'row'};
    await studio.coll('define',{collection:'payroll'});
    const rows = [{employee:'PRIVATE_FIRST',amount:812309571},{employee:'PRIVATE_SECOND',amount:279521873}];
    await studio.coll('put',{...payroll,value:rows,version:0});
    // The bookkeeper can reconcile one collection, not salary details. A changed
    // recipient list supersedes an earlier decision before delivery.
    await studio.coll('define',{collection:'payments'});
    for (const right of ['read','write']) await studio.coll('permit',{collection:'payments',member:design.me,right,days:1,credits:1});
    await design.coll('put',{collection:'payments',key:'batch',value:'reconciled',version:0});
    await assert.rejects(design.coll('get',payroll));
    const releaseId = randomUUID(), derive = studio.cmd('derivation');
    const args = {release:releaseId,mode:'declassify'};
    const source = await studio.coll('get',payroll);
    const text = 'Batch total: '+source.value.reduce((sum,row) => sum + row.amount,0);
    const {digest} = await derive('review',{...args,sources:[{...payroll,version:source.version}],readers:[team.me,design.me],until,text});
    await derive('approve',{...args,digest});
    const narrowed = await derive('restrict',{release:releaseId,readers:[team.me]});
    assert.deepEqual(narrowed.readers,[team.me]);
    // Independent pull notice. Not an automatic subscription to the derivation:
    // no report content, name or access token in the notification.
    const notice = await studio.cmd('record')('create',{text:'Report ready',readers:[team.me]});
    await assert.rejects(design.cmd('derivation')('read',{release:releaseId}));
    const total = await team.cmd('derivation')('read',{release:releaseId});
    assert.deepEqual(total,{release:releaseId,text:'Batch total: 1091831444'});
    await assert.rejects(team.coll('get',payroll));
    await stop('personal'); await boot('personal');
    await assert.rejects(design.cmd('record')('read',{record:notice.id}));
    await assert.rejects(design.cmd('derivation')('read',{release:releaseId}));
    assert.deepEqual(await design.cmd('record')('list'),[]);
    const expected = {id:notice.id,at:notice.at,kind:'entry',text:'Report ready'};
    assert.deepEqual(await team.cmd('record')('list'),[expected]);
    assert.deepEqual(await team.cmd('record')('read',{record:notice.id}),expected);
    for (const reader of [design,team]) {
      const snapshot = await reader.act('read'), history = await links(reader.home);
      assert.doesNotMatch(JSON.stringify([snapshot,history]),/Report ready/);
      assert.doesNotMatch(JSON.stringify([snapshot,history,await reader.cmd('record')('list')]),
        /PRIVATE_FIRST|PRIVATE_SECOND|812309571|279521873|1091831444|Batch total:|payroll/);
    }
    console.log('06: computed total, narrowed delivery, private pull notice and history including restart');

    const printer = await shop.add('personal'), deputy = await shop.add('peer');
    const authority = await studio.add('shop');
    const status = await condition('issue',{subject:team.me,holder:authority.me,until});
    const requires = {room:studio.room,anchor:authority.anchor,condition:status.condition};
    const {privateKey:otherKey} = generateKeyPairSync('ed25519');
    const {publicKey,privateKey} = generateKeyPairSync('ed25519');
    const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const signer = publicKey.export({format:'jwk'}).x;
    const params = {tool:'counter',resource:'paper',verbs:['increment'],credits:4,depth:0,delegates:[],until};
    service.resource = 'print';
    const rootGrant = await shop.cap('issue',{...params,resource:'print',member:deputy.me,signer,requires,depth:1,delegates:[printer.me]});
    const g = await deputy.cap('delegate',{parent:rootGrant.id,member:printer.me,verbs:params.verbs,credits:3,slots:8,depth:0,delegates:[],until});
    assert(!JSON.stringify(await printer.cap('grant',{grant:g.id})).includes(authority.anchor));
    const space = (await shop.act('newSpace',{title:'Contract'})).room.spaces[0].id;
    const permit = async (operation,version,revision='v0') => {
      const target = {kind:'proposal',room:shop.room,actor:printer.me,grant:g.id,operation,revision,verb:'increment'};
      const gate = await condition('issue',{...release,target,text:' +1 ',discloseToHolder:true});
      const send = {condition:gate.condition,target,destination:printer.anchor};
      const exact = await design.cmd('forward')('send',send);
      const argument = {...exact,member:printer.me};
      const intent = await shop.cap('inspect',{operation,member:printer.me});
      assert.equal(intent.input,' +1 ');
      await assert.rejects(shop.cap('approve',argument));
      const {id,message} = await shop.cmd('endorsement')('challenge',{...argument,until,space,version});
      // An independent synthetic key, not evidence of human presence or key custody.
      // Compare with the intended operation and source before signing any bytes.
      const page = (await shop.act('read')).room.spaces.find(s=>s.id===space);
      assert.equal(page.version,version);
      const body = JSON.parse(message);
      assert.equal(body.domain,'spaces.action.endorsement.v1');
      assert.equal(body.issuer,shop.me); assert.equal(body.signer,signer);
      assert(body.issued<=Date.now() && Date.now()<body.until && body.until===until);
      assert.deepEqual(body.source,{space,version,digest:hash([page.document,page.program,page.data])});
      assert.deepEqual(body.route,{version:1,room:shop.room,actor:printer.me,operation,lineage:[g.id,rootGrant.id],
        adapter:rootGrant.adapter,until,tool:'counter',resource:'print',verb:'increment',revision,
        inputHash:hash(' +1 '),audienceHash:hash([intent.record,[]])});
      assert.equal(body.digest,hash(body.route)); assert.equal(body.digest,exact.digest); assert.equal(hash(body),id);
      const wrong = sign(null,Buffer.from(message),otherKey).toString('base64url');
      await assert.rejects(shop.cmd('endorsement')('submit',{...argument,id,signature:wrong}));
      await assert.rejects(shop.cap('approve',argument));
      const signature = sign(null,Buffer.from(message),privateKey).toString('base64url');
      await shop.cmd('endorsement')('submit',{...argument,id,signature});
      await shop.cap('approve',argument);
      assert.deepEqual(await design.cmd('forward')('status',send),{status:'approved'});
      return exact;
    };
    service.allowed.add(shop.room+':'+printer.me);
    const signed = await permit('first',0);
    await update(shop,space,0,'Changed clause');
    await assert.rejects(printer.cap('execute',signed));
    assert.equal(service.inquiries.length,0);
    const accepted = await permit('current',1);
    await printer.cap('execute',accepted);
    assert.equal(service.calls.length,1);
    const stale = await permit('second',1,'v1');
    let withdrawn = false;
    service.beforeReady = async () => {
      await studio.act('revoke',{member:team.me});
      withdrawn = true;
    };
    await assert.rejects(printer.cap('execute',stale));
    assert.equal(withdrawn,true,'upstream revocation must complete');
    const upstream = (await studio.act('read')).room.members.find(m=>m.id===team.me);
    assert.equal(upstream.revoked,true);
    await assert.rejects(team.act('read'));
    assert.deepEqual(service.ready,[accepted.digest,stale.digest]);
    assert.equal(service.inquiries.length,2); assert.equal(service.calls.length,1);
    assert.equal(service.read().count,1);
    service.resource = 'paper';
    service.beforeReady = async () => {};
    // A second issuer has the same title and model, and a working, funded route.
    const other = await host('peer');
    await other.act('model',{model});
    const alternative = await other.add('personal');
    await other.act('budget',{member:alternative.me,credits:4});
    const backup = await other.cmd('meter')('create',{...price,ceiling:18});
    const allowed = await other.cmd('borrow')('allow',{model,until,member:alternative.me,meter:backup.id});
    assert.deepEqual(await turn(alternative,allowed.grant,'control'),{text:'Next: 5'});
    await lender.cmd('borrow')('withdraw',{member,grant:replacementGrant.grant});
    await assert.rejects(turn(borrowed,replacementGrant.grant,'withdrawn'));
    assert.deepEqual(await ledger(lender,higher.id),[{spent:12,held:0}]);
    assert.deepEqual(await ledger(other,backup.id),[{spent:6,held:0}]);
    assert.deepEqual(await turn(alternative,allowed.grant,'withdrawn'),{text:'Next: 5'});
    assert.equal((await design.act('read')).me,design.me);
    console.log('07,08,11: exact signed dispatch succeeded; stale signed revision denied; upstream revocation during independent tool inquiry stopped execution; design still readable after lender withdrawal');

    // A method can request evidence in ordinary text. No guest has a tool channel.
    const method = dependency => `({knowledge,text})=>({kind:'finish',text:text==='request'?${JSON.stringify(dependency)}:knowledge+text})`;
    const setup = {member:design.me,name:'check',source:method('style'),model:'',knowledge:'checked:',turns:0,depth:0,children:0,slots:2,until};
    assert.equal((await studio.act('read')).room.model,'');
    const offer = await studio.cmd('setup')('offer',setup);
    const {name,revision} = offer;
    // Run the same revision before the author permits a copy. Nothing installs.
    const use = design.cmd('setup'), publish = studio.cmd('setup');
    const advertised = await use('describe',{name});
    assert(!('source' in advertised || 'knowledge' in advertised));
    const request = {name,grant:offer.grant,operation:'hosted'};
    const started = await use('request',{...request,revision,input:'draft',model:''});
    const exact = {...request,digest:started.digest};
    await publish('approve',{member:design.me,...exact,model:''});
    await use('start',exact);
    const limit = Date.now()+10000;
    let inspected;
    do {
      inspected = await publish('inspect',{operation:request.operation,member:design.me});
      if (inspected.state!=='running') break;
      await delay(50);
    } while (Date.now()<limit);
    assert.equal(inspected.state,'complete');
    await assert.rejects(use('result',exact));
    await publish('release',{...exact,member:design.me,outputHash:inspected.outputHash});
    assert.equal((await use('result',exact)).output,'checked:draft');
    await assert.rejects(use('fetch',{name,grant:offer.grant,revision,permit:randomUUID()}));
    const share = await studio.cmd('setup')('share',{member:design.me,name,revision,grant:offer.grant,until});
    const local = (action,fields) => call('personal','adoption',{action,...fields});
    const {copy} = await local('receive',{room:studio.room,anchor:design.anchor,...share});
    const {program,previous} = await local('review',{copy});
    assert.equal(program.source,setup.source);
    await studio.cmd('setup')('unshare',{member:design.me,...share});
    await assert.rejects(local('receive',{room:studio.room,anchor:design.anchor,...share}));
    const {id:targetId} = await local('activate',{copy,revision,previous,knowledge:true,turns:0,model:'',children:0,depth:0,credits:0,slots:3,until});
    const fire = (id,action,fields) => call('personal','trigger',{id,action,...fields});
    const schedule = {target:targetId,input:'one',kind:'event',authorize:true,automatic:false,until};
    for (const id of ['sweep','cancelled']) {
      await fire(id,'create',schedule);
      await fire(id,'signal',{signal:'event-1'});
      await fire(id,'signal',{signal:'event-1'});
    }
    await fire('cancelled','cancel');
    await fire('wake','create',{...schedule,kind:'interval',first:Date.now()+500,every:60000,missed:'skip',automatic:true});
    await stop('personal'); await boot('personal');
    const end = Date.now()+10000;
    let wake;
    do {
      wake = (await fire('wake','inspect')).occurrences[0];
      if (wake?.state==='done') break;
      await delay(100);
    } while (Date.now()<end);
    assert.equal(wake?.state,'done');
    assert.equal((await fire('wake','result',{operation:wake.operation})).output,'checked:one');
    assert.equal(await fire('cancelled','dispatch'),null);
    const done = await fire('sweep','dispatch');
    assert.equal((await fire('sweep','result',{operation:done.operation})).output,'checked:one');
    assert.equal(await fire('sweep','dispatch'),null);
    // This example chooses the recipient explicitly. No notification or business rule in the scheduler.
    const bystander = await club.add('lender',regular);
    const heading = 'Shift '+randomUUID();
    const report = await club.cmd('record')('create',{text:heading,readers:[friends.me,successor.me],writer:friends.me,until,credits:1});
    const posted = {sequence:1,record:report.id,text:wake.operation+': '+(await fire('wake','result',{operation:wake.operation})).output};
    for (let i=0;i<2;i++) await friends.cmd('record')('report',posted);
    const delivered = await successor.cmd('record')('read',{record:report.id});
    assert.deepEqual(delivered.reports.entries.map(r=>r.text),[posted.text]);
    await assert.rejects(bystander.cmd('record')('read',{record:report.id}));
    assert.deepEqual(await bystander.cmd('record')('list'),[]);
    for (const link of [friends,successor,bystander]) {
      const common = JSON.stringify([await link.act('read'),await links(link.home)]);
      for (const hidden of [report.id,heading,wake.operation,'checked:one']) assert(!common.includes(hidden));
    }
    // An updated method is inert too. Decline an unrequested dependency; then replace and roll back.
    await publish('withdraw',{member:design.me,name,grant:offer.grant});
    const newer = await publish('offer',{...setup,source:method('history'),knowledge:'changed:'});
    const changed = await publish('share',{member:design.me,name,revision:newer.revision,grant:newer.grant,until});
    const nextCopy = await local('receive',{room:studio.room,anchor:design.anchor,...changed});
    const activate = async copy => {
      const {previous,program} = await local('review',{copy});
      const opts = {copy,previous,revision:program.revision,knowledge:true,turns:0,model:'',children:0,depth:0,credits:0,slots:4,until};
      await assert.rejects(local('activate',{...opts,turns:1,credits:1,model}));
      return (await local('activate',opts)).id;
    };
    const run = id => local('run',{id,input:'now',operation:randomUUID()});
    assert.equal((await run(targetId)).output,'checked:now');
    const changedId = await activate(nextCopy.copy);
    assert.equal((await run(changedId)).output,'changed:now');
    const key = 'editing/local';
    await rpc('personal','data.set',{key,value:{style:'short titles',history:'NEVER_RELEASE'}});
    let lookups = 0;
    // This choice belongs to the requester. The program can neither select
    // the local RPC or key nor supply arguments. Only the chosen field returns.
    const useStyle = async (id,allowedRevision) => {
      const request = await local('run',{id,input:'request',operation:randomUUID()});
      if (request.revision!==allowedRevision) return 'unreviewed';
      if (request.output!=='style') return {declined:request.output,revision:request.revision};
      lookups++;
      const {style} = await rpc('personal','data.get',{key});
      return (await local('run',{id,input:style,operation:randomUUID()})).output;
    };
    assert.deepEqual(await useStyle(changedId,newer.revision),{declined:'history',revision:newer.revision});
    assert.equal(lookups,0);
    const back = await activate(copy);
    assert.equal((await run(back)).output,'checked:now');
    await assert.rejects(run(changedId));
    assert.equal(await useStyle(back,newer.revision),'unreviewed');
    assert.equal(lookups,0);
    assert.equal(await useStyle(back,revision),'checked:short titles');
    assert.equal(lookups,1);
    assert.equal(await rpc('studio','data.get',{key}),null);
    assert.doesNotMatch(JSON.stringify(await studio.act('read')),/short titles|NEVER_RELEASE/);
    console.log('09,10: provider-free hosted use, adoption, refused dependency, local lookup after rollback, schedule and one report to a named reader');

    const task = (await friends.act('create',{title:'Verify totals'})).room.tasks[0].id;
    await friends.act('claim',{task,version:0});
    await friends.act('append',{task,version:1,kind:'evidence',text:'two receipts'});
    await friends.act('release',{task,version:1});
    const next = (await successor.act('claim',{task,version:2})).room.tasks[0];
    assert(next.events.some(e=>e.text==='two receipts'));
    await assert.rejects(friends.act('finish',{task,version:1,text:'late'}));
    await successor.act('finish',{task,version:3,text:'verified'});
    console.log('12: evidence handoff, one live claim, late resolution rejected');

    const book = async (who,operation,revision) => {
      service.allowed.add(shop.room+':'+who.me);
      const issued = await shop.cap('issue',{...params,member:who.me});
      const {digest} = await who.cap('propose',{operation,grant:issued.id,input:' +1 ',revision,verb:'increment',readers:[]});
      await shop.cap('approve',{member:who.me,operation,digest});
      return {operation,digest};
    };
    const first = await book(printer,'book','v1'), second = await book(deputy,'retry','v2');
    service.lose = true;
    await assert.rejects(printer.cap('execute',first));
    service.lose = false;
    assert.equal(service.calls.length,2);
    await stop('shop'); await boot('shop');
    // A current revision would pass the provider's own comparison. The authority must still refuse it.
    const inquiries = service.inquiries.length;
    await assert.rejects(deputy.cap('execute',second));
    assert.equal(service.inquiries.length,inquiries+1);
    assert.equal(service.inquiries.at(-1).revision,'v2');
    service.verifiable.add(shop.room+':'+printer.me);
    assert.equal(await shop.act('reconcile',{member:printer.me,...first}),'complete');
    assert.equal(service.calls.length,2); assert.equal(service.probes.length,1);
    console.log('13: lost reply, host restart, second agent denied, authenticated probe confirmed one effect');

    await successor.act('offerJobs',{member:friends.me,credits:1,days:1});
    await club.act('grant',{member:friends.me,scope:'request-job',days:1,credits:1});
    await stop('peer');
    const ticket = (await friends.act('create',{title:'Report'})).room.tasks[0].id;
    await friends.act('claim',{task:ticket,version:0});
    const taskKey = {task:ticket,version:1};
    const job = (await friends.act('delegate',{...taskKey,member:successor.me,kind:'job',job:'()=>"report"'})).room.tasks[0];
    await friends.act('cancel',{...taskKey,request:job.request.id});
    await boot('peer');
    await assert.rejects(successor.act('accept',{...taskKey,kind:'job',request:job.request.id}));
    assert(!(await friends.act('read')).room.tasks[0].events.some(e=>e.kind==='output'));
    console.log('14: cancelled job denied after executor restart (no phone assumed)');
    await studio.act('revoke',{member:design.me});
    await assert.rejects(design.act('read'));
    await design.act('forget');
    assert.deepEqual(await design.cmd('forward')('status',send),{status:'complete'});
    assert.equal((await friends.act('read')).me,friends.me);
    assert.equal((await call('personal','read',{room:privateRoom})).room.notes[0].text,'surprise dinner');
    console.log('15: work removed; friendship and personal home intact');

    await club.act('note',{text:'Ledger 42'});
    const current = (await club.act('read')).room;
    const nomination = await club.cmd('succession')('nominate',{member:successor.me,revision:current.revision,until,notes:[0],tasks:[task]});
    const reviewed = await successor.cmd('succession')('inspect');
    assert.equal(reviewed.digest,nomination.digest);
    await successor.cmd('succession')('accept',{digest:reviewed.digest});
    await stop('club'); await boot('club');
    await assert.rejects(club.act('note',{text:'old host'}));
    const replacement = await at('peer',club.room);
    const received = (await replacement.act('note',{text:'next entry'})).room;
    assert.deepEqual(received.notes.map(n=>n.text),['Ledger 42','next entry']);
    assert.equal(received.members.length,1); assert.equal(received.tasks.length,1);
    assert.deepEqual(await replacement.coll('list'),[]);
    console.log('16: same record identity, selected ledger and completed work, no personal data or grants. Old writer retired.');
  } finally { await service.close(); }
}
