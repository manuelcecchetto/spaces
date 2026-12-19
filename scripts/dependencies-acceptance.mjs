// Run through scripts/connections-acceptance.mjs --dependencies. No model or personal account.
import assert from "node:assert/strict";

export async function dependencies({ start, stop, rpc, call }) {
	const key = "window.ui/source-pins";
	const links = async () => (await rpc("host", "watch", {topic:"connections",rev:0})).value;
	const impact = (anchor, op = "review", fields = {}) => rpc("host", "connections.dependencies", {op,anchor,...fields});
	const list = (action, fields = {}) => rpc("host","connections.personal",{action,...fields});
	const data = "queue/items";
	async function connect(home, title) {
		const room = await call(home,"new",{title,name:"Owner"});
		await call(home,"listen",{room,host:"127.0.0.1"});
		await call("host","join",{name:"Reader",invite:await call(home,"invite",{role:"reader",room})});
		const {anchor,me} = (await links()).find(l => l.id === room);
		const program = {owner:"queue",files:{"main.js":`import { View, div } from "gpui-kit";
import { data } from "../../lib/brain.js";
export default class extends View {
 init(_,cx){data.follow(cx,"queue/items",v=>this.rows=v)}
 render(){return div().child(this.rows.map(x=>x.title).join(", "))}
}`}};
		await call(home,"newSpace",{room,title:"Schedule"});
		await call(home,"newSpace",{room,title:"Assignments",program,data:{revision:0,values:{
			[data]:[{id:"same",title:"Check "+title,assignee:me,extra:"UNSELECTED"}],
		}}});
		const {spaces} = (await call("host","read",{room,anchor})).room;
		return {room,anchor,space:spaces[0].id,assignments:spaces[1].id};
	}
	const east = await connect("a","East studio"), west = await connect("b","West studio");
	const pin = ({room,anchor,space},id,name) => ({room,anchor,space,id,name,kind:"shared"});
	const original = pin(east,"a","Production calendar"), other = pin(west,"b","Weekly plan");
	await rpc("host","data.add",{key,records:[original,other]});
	await rpc("host","data.set",{key:"private/notes",value:"LOCAL_ONLY"});
	const draft = {room:east.room,anchor:east.anchor,space:east.assignments,key:data,list:"My morning list",when:"mine",deadline:true};
	await list("enable",{...draft,authorize:true,token:(await list("preview",draft)).token});
	const stale = await impact(east.anchor);
	await call("host","layout",{room:east.room,anchor:east.anchor,space:east.assignments,layout:"compact"});
	await assert.rejects(impact(east.anchor,"disconnect",{version:stale.version}),/Review/);
	const before = await impact(east.anchor);
	assert.equal(before.status,"connected");
	assert.deepEqual(before.counts,{pin:1,layout:1,rule:1});
	const ask = async () => {
		const prompt = "synthetic tool sources_connection_impact "+JSON.stringify({name:"East studio"});
		const answer = await rpc("host","agent.run",{prompt,model:"spaces-dev/synthetic",maxTurns:3});
		assert.doesNotMatch(answer,/morning|UNSELECTED|LOCAL_ONLY|Check East|token|version/);
		return JSON.parse(answer.slice(answer.indexOf("{")));
	};
	assert.deepEqual((await ask()).counts,before.counts);
	console.log("Before: 1 pin, 1 layout, 1 private list. Stale review refused. Synthetic tool saw counts only.");
	await impact(east.anchor,"disconnect",{version:before.version});
	await assert.rejects(call("host","read",{room:east.room,anchor:east.anchor}));
	assert.deepEqual((await impact(east.anchor)).counts,before.counts);
	const redirect = {id:"a",kind:"shared",previousSpace:east.space,target:west.anchor,room:west.room,space:west.assignments};
	await assert.rejects(impact(east.anchor,"redirect",{...redirect,space:east.space}));
	assert.deepEqual(await rpc("host","data.get",{key}),[original,other]);
	assert.equal(await impact(east.anchor,"redirect",redirect),1);
	await stop("host");
	await start("host");
	const after = await ask();
	assert.equal(after.chat,false);
	assert.equal(after.status,"disconnected");
	assert.deepEqual(after.counts,{layout:1,rule:1});
	const [moved,same] = await rpc("host","data.get",{key});
	assert.deepEqual(moved,{...original,anchor:west.anchor,room:west.room,space:west.assignments});
	assert.deepEqual(same,other);
	for (const {room,anchor,space} of [moved,same]) {
		const live = (await call("host","read",{room,anchor})).room;
		assert.equal(live.name,"West studio");
		assert.ok(live.spaces.some(p => p.id === space));
	}
	assert.equal(await rpc("host","data.get",{key:"private/notes"}),"LOCAL_ONLY");
	assert.deepEqual((await list("lists")).rules[0].items,[{id:"same",title:"Check East studio",done:false}]);
	assert.doesNotMatch(JSON.stringify(await links()),/My morning list|LOCAL_ONLY/);
	for (const home of ["a","b"]) {
		assert.deepEqual((await rpc(home,"connections.personal",{action:"lists"})).rules,[]);
		assert.equal(await rpc(home,"data.get",{key}),null);
	}
	console.log("After restart: 2 left on East; moved pin and untouched pin live on West. Private note and last list intact. No pin content, private rules or checks transferred.");
}
