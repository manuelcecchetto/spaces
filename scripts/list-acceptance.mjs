// Node 24, after cargo build. Two disposable Mac windows, loopback only.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const out = resolve("target/proof");
mkdirSync(out, {recursive:true});
const homes = [0,1].map(() => mkdtempSync(process.cwd()+"/"));
const windows = new Map();
function rpc(home, method, params) {
	return new Promise((ok, fail) => {
		const socket = connect(join(homes[home], "brain.sock"));
		let line = "";
		socket.setEncoding("utf8");
		socket.setTimeout(30000, () => socket.destroy(Error("No reply")));
		socket.on("error", fail);
		socket.on("close", () => fail(Error("Connection closed")));
		socket.on("data", (part) => {
			line += part;
			if (!line.includes("\n")) return;
			socket.end();
			const answer = JSON.parse(line);
			if (answer.error) fail(Error(answer.error));
			else ok(answer.result);
		});
		socket.write(JSON.stringify({ id: 1, method, params }) + "\n");
	});
}
async function start(i) {
	const home = homes[i];
	assert.ok(join(home, "brain.sock").length < 104);
	mkdirSync(join(home,"pi"), {recursive:true});
	writeFileSync(join(home,"config.json"), JSON.stringify({onboarded:true,model:"spaces-dev/synthetic"}));
	const child = spawn(resolve("target/debug/spaces"), [], {stdio:["ignore","ignore","inherit"], env:{
		HOME:home, PATH:process.env.PATH, SPACES_HOME:home, PI_CODING_AGENT_DIR:join(home,"pi"),
		PI_CLAUDE_CODE_COMMAND:join(home,"no-cli"), SPACES_BRAIN_DIR:resolve("brain"),
		SPACES_DEV_INPUT:"1", SPACES_DEV_MODEL:"1",
	}});
	windows.set(i,child);
	const until = Date.now()+25000;
	while (Date.now()<until && child.exitCode===null) {
		try { await rpc(i,"watch",{topic:"connections",rev:0}); return; }
		catch(e) { if (!["ENOENT","ECONNREFUSED"].includes(e.code)) throw e; }
		await delay(200);
	}
	throw Error("Window did not start");
}
async function stop() {
	for (const c of windows.values()) {
		if (c.exitCode!==null || c.signalCode) continue;
		const exit = once(c,"exit");
		c.kill();
		const timer = setTimeout(()=>c.kill("SIGKILL"),5000);
		await exit;
		clearTimeout(timer);
	}
	// The window can exit before its brain closes the old listener.
	const deadline = Date.now()+10000;
	for (const i of windows.keys()) {
		const path = join(homes[i], "brain.sock");
		while (existsSync(path) && Date.now()<deadline) await delay(100);
		assert.ok(!existsSync(path), "previous brain still listening");
	}
	windows.clear();
}
let room, space;
const call = (i,op,extra={})=>rpc(i,"connections",{room,op,...extra});
const both = fn=>Promise.all([0,1].map(fn));
const places=[], anchors=[], members=[];
const key = "market/items";
async function picture(i,name,steps=[]) {
	const wait = {type:"wait",ms:1200};
	const {pages} = await rpc(i,"app.look",{space:places[i],width:386,// Waiting alone doesn't force the offscreen stage to redraw async rows before hit testing.
		steps:[wait,{type:"move",x:10,y:10},wait,...steps,wait,{type:"move",x:10,y:10},wait]});
	for (const [n,page] of pages.entries())
		writeFileSync(join(out,name+i+"-"+n+".jpg"), Buffer.from(page.split(",").at(-1),"base64"));
}
async function draw(i) {
	const page = (await call(i,"read")).room.spaces[0];
	const args = {room,space,anchor:anchors[i],base:page.version,revision:page.data.revision,dark:false};
	const {list,writable} = await rpc(i,"connections.view",args);
	assert.ok(writable);
	return {list, revision:args.revision,
		act:(verb,ids)=>rpc(i,"connections.view",{...args,action:list.actions[verb],ids:ids.map(String)})};
}
async function verify(stage,count) {
	const [a,b] = await both(draw);
	assert.equal(a.revision,b.revision);
	assert.deepEqual(a.list.items,b.list.items);
	const rows=a.list.items;
	assert.equal(rows.length,12);
	assert.ok(rows.every(row=>!("assignee" in row)));
	assert.equal(rows.filter(row=>row.flag).length,count);
	console.log(stage,a.revision,count,"bought");
	return rows;
}
try {
	await start(0);
	await start(1);
	room=await call(0,"new",{title:"House",name:"Jo"});
	await call(0,"listen",{host:"127.0.0.1"});
	await call(1,"join",{name:"Sam",invite:await call(0,"invite",{role:"worker"})});
	const titles = ["Apples","Bread","Carrots","Dates","Eggs","Fennel","Grapes","Honey","Ice cream","Jam","Kiwis","Lemons"];
	const program={owner:"market",files:{"main.js":`import { View, div } from "gpui-kit";
		export const sharedList = {key:"market/items", flag:"bought", label:"Bought"};
		export default class extends View { render(){return div()} }`}};
	const data={revision:0,values:{[key]:titles.map((title,i)=>({id:String(i),title,bought:false}))}};
	space=(await call(0,"newSpace",{title:"Market",program,data})).room.spaces[0].id;
	for (const i of [0,1]) {
		members[i]=(await call(i,"read")).me;
		await call(0,"spaceGrant",{member:members[i],space,right:"write",credits:15,days:1});
		anchors[i]=(await rpc(i,"watch",{topic:"connections",rev:0})).value.find(l=>l.id===room).anchor;
		places[i]=await call(i,"place",{space,anchor:anchors[i],name:"Groceries"});
	}
	const pick = [175,219,263,307,351,395].map(y=>({type:"click",x:80,y}));
	await picture(0,"selected",pick);
	const act=async(i,verb,...ids)=>(await draw(i)).act(verb,ids);
	const mark = {type:"click", x:110, y:130};
	await picture(0,"marked",[...pick,mark]);
	await verify("selected",6);
	await picture(1,"marked",[...pick.slice(0,5).map(step=>({...step,y:step.y+264})),mark]);
	await verify("selected",11);
	const race=await both(draw);
	const results=await Promise.allSettled(race.map(d=>d.act("set",[11])));
	const winner=results.findIndex(r=>r.status==="fulfilled");
	assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
	assert.match(results[1-winner].reason.message,/Refresh|changed/i);
	await verify("race",12);
	await act(0,"clear",0,1);
	await act(1,"clear",9,10);
	const final=await verify("cleared",8);
	await stop();
	await start(0);
	await start(1);
	assert.deepEqual(await verify("restarted",8),final);
	await both(i=>picture(i,"restart"));
} finally {
	await stop();
	for (const h of homes) rmSync(h,{recursive:true,force:true});
}
