// Run from the repository root with Node 24 and a fresh cargo build.
// Native scratch window, synthetic list, no generation. Play input against the real collection editor.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
mkdirSync("target",{recursive:true});
const root = mkdtempSync("target/chart-");
const brains = new Map();
function rpc(home, method, params) {
	return new Promise((ok, fail) => {
		const socket = connect(join(root, home, "brain.sock"));
		let line = "";
		socket.setEncoding("utf8");
		socket.setTimeout(15000, () => socket.destroy(Error("No reply")));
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
console.log(root);
// macOS limits Unix socket paths to 103 bytes. Bind the very same socket
// relative to the test process on long worktree paths; keep HOME absolute for git.
const env = {};
if (process.platform === "darwin" && Buffer.byteLength(join(process.cwd(),root,"a","brain.sock")) > 103) {
  const script = join(process.cwd(), root, "short-socket.cjs");
  writeFileSync(script, `
    const net = require("node:net"), path = require("node:path");
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function(socket, ...args) {
      if (socket === path.join(process.env.SPACES_HOME, "brain.sock"))
        socket = path.relative(process.cwd(), socket);
      return listen.call(this, socket, ...args);
    };
  `);
  env.NODE_OPTIONS = '--require="' + script + '"';
}
async function start(home) {
  const dir = join(process.cwd(),root,home);
  mkdirSync(join(dir,"pi"),{recursive:true});
  writeFileSync(join(dir,"config.json"),JSON.stringify({onboarded:true,model:"spaces-dev/synthetic"}));
  const child = spawn("target/debug/spaces",[],{env:{
    PATH:process.env.PATH, HOME:dir, SPACES_HOME:dir, PI_CODING_AGENT_DIR:join(dir,"pi"),
    SPACES_DEV_MODEL:"1", PI_CLAUDE_CODE_COMMAND:join(dir,"no-provider"),
    SPACES_DEV_APP:join(root,"seed"), ...env
  },stdio:["ignore","ignore","inherit"]});
  brains.set(home,child);
  const end = Date.now()+20000;
  while (Date.now()<end && child.exitCode===null && !child.signalCode) {
    try { await rpc(home,"watch",{topic:"connections",rev:0}); return; }
    catch(e){ if (!["ENOENT","ECONNREFUSED"].includes(e.code)) throw e; }
    await delay(150);
  }
  throw Error("Home failed to start");
}
async function stop() {
  for (const [home,child] of [...brains].reverse()) {
    if (child.exitCode===null && !child.signalCode) {
      const dead = once(child,"exit");
      child.kill();
      const timer = setTimeout(()=>child.kill("SIGKILL"),5000);
      await dead;
      clearTimeout(timer);
    }
    brains.delete(home);
  }
}
cpSync("seed",join(root,"seed"),{recursive:true});
const dir = join(root,"seed/spaces/expenses");
mkdirSync(dir,{recursive:true});
writeFileSync(join(dir,"main.js"),`
import { Collection } from "../../collection.js";
export const name = "Expenses", icon = "wallet";
export default class Expenses extends Collection {
  init(_,cx) {
    this.setup("expenses",{title:name,fields:[{label:"Date",kind:"text"},{label:"Category",kind:"text"},{label:"Amount",kind:"number"}],
      layout:{group:"",sum:"Amount",unfinished:false}},cx);
  }
}`);
const key="expenses/items";
const records=Array.from({length:31},(_,i)=>({id:"r"+i,f0:"2026-10-"+String(i+1).padStart(2,"0"),f1:["Food","Travel","Books"][i%3],f2:i===30?80:i===29?0:i===28?null:12+i*13%81}));
records.push({id:"train",f0:"2026-10-31",f1:"Travel",f2:40});
const click=(x,y)=>({type:"click",x,y}), wait={type:"wait",ms:300}, move={type:"move",x:5,y:5};
async function look(name,width,steps=[]) {
  const result=await rpc("a","app.look",{space:"expenses",width,phone:width===386,steps:[wait,move,wait,...steps,wait,move,wait]});
  const pages=result.pages ?? [result.jpeg];
  for(const [i,page] of pages.entries()) writeFileSync(join(root,name+i+".jpg"),Buffer.from(page.split(",").at(-1),"base64"));
}
try {
  await start("a");
  await rpc("a","data.set",{key,value:records});
  const drill=[click(700,251),wait,move,wait];
  const edit=[...drill,click(729,342),wait,move,wait];
  const save=[...edit,click(300,215),{type:"key",keystroke:"cmd-a"},{type:"text",text:"25"},wait,click(730,268)];
  await look("before",840,[click(160,124),wait,move,wait,...drill]);
  await look("editor",840,edit);
  await look("after",840,save);
  const corrected=records.map(r=>r.id==="train"?{...r,f2:25}:r);
  assert.deepEqual(await rpc("a","data.get",{key}),corrected);
  console.log("Save changed only train, 40 to 25");
  await look("phone",386,[click(310,255)]);
  await look("zero",386,[click(310,300)]);
  const prefs=()=>JSON.parse(JSON.parse(readFileSync(join(root,"a/data/store.json")))["local:expenses/chart"]);
  await look("category",840,[click(250,176),wait,click(125,247)]);
  assert.equal(prefs().group,"f1");
  for (const width of [840,386]) for (let i=0;i<3;i++)
    await look("sources-"+width+"-"+i+"-",width,[click(width===840?700:310,253+i*44)]);
  await look("counts",840,[click(130,176),wait,click(110,217),wait,move,wait,click(324,176)]);
  assert.deepEqual(prefs(),{measure:"",group:"f1",date:"f0",days:7});
  console.log(prefs());
  const saved=prefs();
  await stop();
  await start("a");
  await look("restart",386);
  assert.deepEqual(prefs(),saved);
  assert.deepEqual(await rpc("a","data.get",{key}),corrected);
  console.log("Restart retained definition and all 32 records");
} finally { await stop(); }
