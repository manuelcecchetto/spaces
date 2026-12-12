import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '../src/connections/client.ts';
import { meter } from '../src/connections/meter.ts';
import { provide } from '../src/connections/borrow.ts';
import type { Choose } from '../src/connections/turn.ts';

const start = 1000000, until = start+3000, model = 'fixture/model';
const price = {model,tariff:'fixed-v1',unit:'points',perTurn:3,ceiling:7,periodMs:1000,until};
const success:Choose = async (_m,_i,authorize) => {
	await Promise.all([authorize(),authorize()]);
	return {text:'ok'};
};
async function fixture(t:TestContext, changes={}) {
	const dir = mkdtempSync(join(process.cwd(),'.meter-test-'));
	let now = start;
	function open() {
		const client = new Client(dir,async()=>{throw Error('Unexpected inference');},()=>{});
		client.store().clock = () => now;
		return client;
	}
	let host = open();
	function close() { host.stop(); host.store().db.close(); }
	t.after(()=>{close(); rmSync(dir,{recursive:true});});
	await host.act({op:'new',title:'Fixture',name:'Issuer'});
	const {room,id,anchor} = host.state.links[0], route = {room,anchor};
	const db = () => host.store();
	const admin = (op:string,p={}) => db().apply(room,id,{op,...p});
	admin('model',{model});
	function joinMember(name:string) {
		const member = db().join(room,db().invite(room,id,'reader').id,name).id;
		admin('budget',{member,credits:10});
		return member;
	}
	const a = joinMember('First'), b = joinMember('Second');
	const manage = (action:string,p={}) => meter(host,{op:'meter',action,...route,...p});
	const terms = manage('create',{...price,...changes});
	assert('id' in terms);
	const ref = {meter:terms.id};
	const inspect = () => {
		const ledger = manage('inspect',ref);
		assert('periods' in ledger);
		return ledger.periods;
	};
	const grant = async (member:string,p={}) => host.act({op:'borrow',action:'allow',...route,member,model,until,...ref,...p}) as Promise<{grant:string;meter:typeof terms}>;
	const ask = (member:string,grant:string,operation:string,run:Choose=success,p={},verify=async (_phase:string)=>{}) =>
		provide(db(),room,member,{op:'borrow',action:'turn',model,grant,operation,input:'test',choices:[],...p},run,verify,new AbortController().signal);
	const credits = (member:string) => db().snapshot(room,id).room.members.find(m=>m.id===member)!.credits;
	const check = (member:string,grant:string,p={},verify=async (_phase:string)=>{}) =>
		provide(db(),room,member,{op:'borrow',action:'check',model,grant,...p},success,verify,new AbortController().signal);
	const holds = (p={}) => {
		const page = manage('holds',{...ref,...p});
		assert('holds' in page);
		return page.holds;
	};
	return {a,b,terms,ref,manage,inspect,grant,ask,credits,admin,db,room,host,route,check,holds,
		time:(offset:number)=>{now=start+offset;}, restart:()=>{close();host=open();}};
}

test('two grants race for the same last turn; callback repeats and retry do not debit twice',async t=>{
	const h = await fixture(t,{ceiling:5});
	const first = await h.grant(h.a), second = await h.grant(h.b);
	assert.deepEqual(first.meter,h.terms);
	first.meter.perTurn = 1;
	let count = 0;
	const ready = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
	const run:Choose = async (m,i,authorize,signal) => {
		const result = await success(m,i,authorize,signal);
		count++; ready.resolve(); await finish.promise;
		return result;
	};
	const race = Promise.allSettled([h.ask(h.a,first.grant,'same',run),h.ask(h.b,second.grant,'same',run)]);
	await ready.promise;
	assert.deepEqual(h.inspect()[0],{held:3,spent:0});
	finish.resolve();
	assert.equal((await race).filter(r=>r.status==='fulfilled').length,1);
	assert.equal(count,1);
	assert.equal(h.credits(h.a)+h.credits(h.b),19);
	h.restart();
	assert.deepEqual(h.inspect()[0],{held:0,spent:3});
	await assert.rejects(h.ask(h.a,first.grant,'next'));
	h.time(1000);
	await assert.rejects(h.ask(h.a,first.grant,'same'));
	await assert.rejects(h.ask(h.b,second.grant,'same'));
	await h.ask(h.b,second.grant,'fresh');
	assert.deepEqual(h.inspect()[1],{held:0,spent:3});
	h.time(0);
	await assert.rejects(h.ask(h.a,first.grant,'rollback'));
	h.time(3000);
	await assert.rejects(h.ask(h.a,first.grant,'expired'));
});

test('unconfirmed dispatch remains held after restart, grant replacement and withdrawal',async t=>{
	const h = await fixture(t);
	const {grant} = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,grant,'lost',async (_m,_i,authorize)=>{await authorize();throw Error('Lost');}));
	h.restart();
	assert.equal(h.db().receipt(h.room,h.a,'lost'),'unconfirmed');
	await assert.rejects(h.ask(h.a,grant,'lost'));
	h.admin('budget',{member:h.a,credits:10});
	await assert.rejects(h.ask(h.a,grant,'stale'));
	const replacement = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,replacement.grant,'lost'));
	await h.ask(h.a,replacement.grant,'ok');
	await assert.rejects(h.ask(h.a,replacement.grant,'excess'));
	h.manage('withdraw',h.ref);
	h.restart(); h.time(1100);
	await assert.rejects(h.grant(h.b));
	await assert.rejects(h.ask(h.a,replacement.grant,'closed'));
	assert.deepEqual(h.inspect()[0],{held:3,spent:3});
});

test('authority and period rechecked at every callback; failed disclosure never refunds',async t=>{
	const h = await fixture(t);
	const {grant} = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,grant,'late',async (_m,_i,authorize)=>{
		h.time(1000); await authorize(); return {text:'late'};
	}));
	assert.equal(h.credits(h.a),10);
	await assert.rejects(h.ask(h.a,grant,'changed',async (_m,_i,authorize)=>{
		await authorize(); h.admin('budget',{member:h.a,credits:4});
		await assert.rejects(authorize()); return {text:'changed'};
	}));
	const next = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,next.grant,'hidden',success,{},async phase=>{
		if (phase==='disclose') h.manage('withdraw',h.ref);
	}));
	assert.deepEqual(h.inspect()[1],{held:6,spent:0});
	assert.equal(h.credits(h.a),3);
});

test('no caller prices, missing meters, edits, ambiguous anchors or unsafe arithmetic',async t=>{
	const h = await fixture(t,{ceiling:Number.MAX_SAFE_INTEGER,perTurn:Number.MAX_SAFE_INTEGER});
	for (const bad of [{ceiling:2},{perTurn:-1},{perTurn:0},{perTurn:1.5},{ceiling:2**53},{periodMs:1},
		{until:start},{until:start+31*86400000},{tariff:''},{unit:' '},{model:'other'},{rate:1},{anchor:undefined}])
		assert.throws(()=>h.manage('create',{...price,...bad}));
	assert.throws(()=>h.manage('inspect',{...h.ref,anchor:'wrong'}));
	assert.throws(()=>h.manage('withdraw',{...h.ref,perTurn:1}));
	assert.throws(()=>h.manage('update',{...h.ref,ceiling:20}));
	for (const bad of [{meter:null},{meter:h.a},{meter:h.terms},{perTurn:1},{until:until+1}])
		await assert.rejects(h.grant(h.a,bad));
	const {grant} = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,grant,'fake',success,{meter:h.ref.meter}));
	await h.ask(h.a,grant,'one');
	await assert.rejects(h.ask(h.a,grant,'two'));
	assert.deepEqual(h.inspect()[0],{spent:Number.MAX_SAFE_INTEGER,held:0});
	assert(!JSON.stringify(h.db().snapshot(h.room,h.a)).includes(h.ref.meter));
});

test('a delayed result settles its original period; withdrawal of a single grant leaves peers intact',async t=>{
	const h = await fixture(t,{ceiling:3});
	const first = await h.grant(h.a), second = await h.grant(h.b);
	await h.ask(h.a,first.grant,'slow',async (_m,_i,authorize)=>{
		await authorize(); h.time(1000);
		await h.ask(h.b,second.grant,'next');
		return {text:'slow'};
	});
	assert.deepEqual(h.inspect().slice(0,2),[{spent:3,held:0},{spent:3,held:0}]);
	h.time(2000);
	await h.host.act({op:'borrow',action:'withdraw',...h.route,member:h.a,grant:first.grant});
	await assert.rejects(h.ask(h.a,first.grant,'old'));
	await h.ask(h.b,second.grant,'last');
});

test('owner only; a changed price or missing ledger fails closed before dispatch',async t=>{
	const h = await fixture(t);
	const link = h.host.state.links[0];
	link.id = h.a;
	assert.throws(()=>h.manage('inspect',h.ref));
	assert.throws(()=>h.manage('withdraw',h.ref));
	assert.throws(()=>h.manage('create',price));
	link.id = h.db().snapshot(h.room,h.a).room.members[0].id;
	const {grant} = await h.grant(h.a);
	const slot = `meter:${h.room}:${h.ref.meter}`;
	const ledger = h.manage('inspect',h.ref);
	assert('terms' in ledger);
	ledger.terms.perTurn = 1;
	h.db().save(slot,ledger);
	await assert.rejects(h.ask(h.a,grant,'changed'));
	h.db().save(slot,null);
	await assert.rejects(h.ask(h.a,grant,'missing'));
	assert.equal(h.credits(h.a),10);
});

test('failure before authorization cannot charge, including a late callback; ordinary grants stay separate',async t=>{
	const h = await fixture(t);
	const {grant} = await h.grant(h.a);
	let late!:()=>Promise<void>;
	await assert.rejects(h.ask(h.a,grant,'skipped',async (_m,_i,authorize)=>{
		late=authorize; return {text:'not authorized'};
	}));
	await assert.rejects(late());
	assert.equal(h.credits(h.a),10);
	const normal = await h.host.act({op:'borrow',action:'allow',...h.route,member:h.b,model,until}) as {grant:string};
	await h.ask(h.b,normal.grant,'ordinary');
	assert.equal(h.credits(h.b),9);
	assert.deepEqual(h.inspect()[0],{held:0,spent:0});
});

test('spend check is bound, non-reserving and rechecks the shared period after verification',async t=>{
	const h = await fixture(t,{ceiling:3});
	const a = await h.grant(h.a), b = await h.grant(h.b);
	const plain = () => h.check(h.a,a.grant);
	const spend = () => h.check(h.a,a.grant,{spend:true});
	assert.notEqual((await plain()).binding,(await spend()).binding);
	for (const value of [false,null,1,'true',{}]) await assert.rejects(h.check(h.a,a.grant,{spend:value}));
	await assert.rejects(h.ask(h.a,a.grant,'invalid',success,{spend:true}));
	assert.equal(h.credits(h.a),10);
	assert.deepEqual(h.inspect()[0],{held:0,spent:0});
	await assert.rejects(h.check(h.a,a.grant,{spend:true},async ()=>{await h.ask(h.b,b.grant,'last');}));
	await assert.rejects(spend()); await plain();
	h.time(1000); await spend();
	await assert.rejects(h.check(h.a,a.grant,{spend:true},async ()=>{ h.manage('withdraw',h.ref); }));
	await assert.rejects(plain());
});

test('zero credits block only spending, including on an unmetered grant',async t=>{
	const h = await fixture(t);
	for (const member of [h.a,h.b]) {
		h.admin('budget',{member,credits:1});
		const {grant} = member === h.a ? await h.grant(member) :
			await h.host.act({op:'borrow',action:'allow',...h.route,member,model,until}) as {grant:string};
		await h.check(member,grant,{spend:true});
		await h.ask(member,grant,'last');
		assert.equal(h.credits(member),0);
		await h.check(member,grant);
		await assert.rejects(h.check(member,grant,{spend:true}));
	}
});

const uncertain:Choose = async (_m,_i,authorize)=>{await authorize();throw Error('Unknown outcome');};
test('owner closes only the exact hold after restart, without refund or provider confirmation',async t=>{
	const h = await fixture(t,{ceiling:6});
	const a = await h.grant(h.a), b = await h.grant(h.b);
	for (const [member,grant] of [[h.a,a.grant],[h.b,b.grant]])
		await assert.rejects(h.ask(member,grant,'same',uncertain));
	const charge = {member:h.a,operation:'same',...h.ref};
	const expected = [h.a,h.b].sort().map(member=>({member,operation:'same',grant:member===h.a?a.grant:b.grant,
		period:0,terms:h.terms}));
	assert.deepEqual(h.holds(),expected);
	h.restart();
	assert.deepEqual(h.holds(),expected);
	assert.deepEqual(h.holds({after:{member:expected[0].member,operation:'same'}}),expected.slice(1));
	assert.throws(()=>h.holds({after:{member:h.a}}));
	const other = h.manage('create',price); assert('id' in other);
	for (const bad of [{meter:other.id},{operation:'unknown'},{period:1},{amount:1},{anchor:'wrong'}])
		assert.throws(()=>h.manage('charge',{...charge,...bad}));
	h.manage('charge',charge); h.manage('charge',charge);
	assert.deepEqual(h.inspect()[0],{spent:3,held:3});
	assert.deepEqual(h.holds(),expected.filter(v=>v.member===h.b));
	assert.equal(h.db().receipt(h.room,h.a,'same'),'unconfirmed');
	assert.equal(h.credits(h.a),9);
	await assert.rejects(h.check(h.a,a.grant,{spend:true}));
	await assert.rejects(h.ask(h.a,a.grant,'extra'));
	h.admin('revoke',{member:h.b}); h.manage('withdraw',h.ref);
	h.time(3100); h.restart();
	h.manage('charge',{...charge,member:h.b});
	assert.deepEqual(h.holds(),[]);
	assert.deepEqual(h.inspect(),[{spent:6,held:0},{spent:0,held:0},{spent:0,held:0}]);
});

test('cancelled before dispatch is distinct from a hold and cannot be charged or replayed',async t=>{
	const h = await fixture(t);
	const {grant} = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,grant,'denied',success,{},async ()=>{throw Error('Denied');}));
	h.restart();
	assert.equal(h.db().receipt(h.room,h.a,'denied'),'cancelled');
	assert.equal(h.credits(h.a),10);
	await assert.rejects(h.ask(h.a,grant,'denied'));
	await assert.rejects(h.ask(h.a,grant,'lost',uncertain));
	assert.throws(()=>h.manage('charge',{...h.ref,member:h.a,operation:'denied'}));
	assert.equal(h.holds().length,1);
	assert.deepEqual(h.inspect()[0],{spent:0,held:3});
});

test('a late result never consumes another hold after owner settlement',async t=>{
	const h = await fixture(t);
	const {grant} = await h.grant(h.a);
	await assert.rejects(h.ask(h.a,grant,'unrelated',uncertain));
	const charge = {...h.ref,member:h.a,operation:'slow'};
	await h.ask(h.a,grant,'slow',async (_m,_i,authorize)=>{
		await authorize();
		const link = h.host.state.links[0], owner = link.id;
		link.id = h.a;
		assert.throws(()=>h.manage('charge',charge)); assert.throws(()=>h.holds());
		link.id = owner;
		h.manage('charge',charge);
		return {text:'slow'};
	});
	assert.equal(h.db().receipt(h.room,h.a,'slow'),'complete');
	assert.deepEqual(h.inspect()[0],{spent:3,held:3});
	assert.deepEqual(h.holds().map(v=>v.operation),['unrelated']);
});

test('a failed credit write rolls back the indexed hold and leaves a cancelled receipt',async t=>{
	const h = await fixture(t);
	const {grant} = await h.grant(h.a);
	const fault = t.mock.method(h.db(),'spendModelTurn',()=>{throw Error('Storage failure');});
	await assert.rejects(h.ask(h.a,grant,'rollback'),/Storage failure/);
	fault.mock.restore(); h.restart();
	assert.equal(h.db().receipt(h.room,h.a,'rollback'),'cancelled');
	assert.deepEqual(h.holds(),[]);
	assert.equal(h.credits(h.a),10);
	assert.deepEqual(h.inspect()[0],{spent:0,held:0});
	await h.ask(h.a,grant,'new');
});
