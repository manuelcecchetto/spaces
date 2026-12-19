// Run from the repository root with Node 24 and a fresh cargo build.
// Two isolated native windows. The look stage plays real controls, not remote code.
import { root, start, stop, rpc } from "./native-homes.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
let room;
const call = (home,op,rest={})=>rpc(home,"connections",{room,op,...rest});
const host = (op,rest)=>call("a",op,rest);
const link = async h=>(await rpc(h,"watch",{topic:"connections",rev:0})).value[0];
const collection="Shopping";
const source={};
const list = (h,action="get",args={})=>call(h,"collection",{anchor:source[h].anchor,collection,action,...args});
const wait = {type:"wait",ms:500};
const click = (x,y)=>({type:"click",x,y});
async function look(h,name,steps=[],width=560) {
  const id=[room,source[h].anchor,collection].join("/");
  const {jpeg}=await rpc(h,"app.look",{space:"shared",page:"collection",id,width,steps:[wait,...steps,wait]});
  writeFileSync(join(root,name+".jpg"), Buffer.from(jpeg,"base64"));
}
try {
  await start("a");
  await start("b");
  room=await host("new",{title:"House",name:"One"});
  await host("listen",{host:"127.0.0.1"});
  await call("b","join",{invite:await host("invite",{role:"worker"}),name:"Two"});
  for(const h of ["a","b"]) source[h]=await link(h);
  await list("a","define");
  const member=source.b.me;
  await assert.rejects(list("b"));
  for(const right of ["read","write"]) await list("a","permit",{right,member,days:1,credits:right==="read"?1:10});
  for(const [title,aisle] of [["Milk","Dairy"],["Pears","Produce"],["Bread","Bakery"],["Butter","Dairy"],["Lemons","Produce"]])
    await list("a","put",{key:title,version:0,value:{title,aisle,done:false}});
  assert.equal((await list("b")).items.length,5);
  const settings = click(310,125);
  await look("a","group",[settings,click(470,375),click(300,445),wait,click(455,480),settings]);
  await look("b","sort",[settings,click(410,216),settings]);
  const prefs = h => JSON.parse(readFileSync(join(root,h,"data/store.json")))[
    "local:shared/collection/"+[room,source[h].anchor,collection].join("/")];
  const before = [prefs("a"),prefs("b")];
  assert.deepEqual(JSON.parse(before[0]),{group:"aisle",order:["Produce","Bakery","Dairy"]});
  assert.deepEqual(JSON.parse(before[1]),{sort:"asc"});
  console.log("Independent native preferences:",before);
  await look("a","add",[click(120,180),{type:"text",text:"Apples"},click(400,181),click(280,251),click(500,180)]);
  const added = (await list("b")).items.find(i=>i.value.title==="Apples");
  assert.deepEqual(added?.value,{title:"Apples",done:false,aisle:"Produce"});
  await Promise.all([
    look("a","live",[{type:"wait",ms:3800}]),
    look("b","tick",[wait,click(54,246)]),
  ]);
  const current = (await list("a")).items;
  assert.equal(current.length,6);
  assert.deepEqual(current,(await list("b")).items);
  assert.deepEqual(current.filter(x=>x.value.done),[{...added,version:2,value:{...added.value,done:true}}]);
  console.log("A added Apples to Produce. B ticked the same key. Both see six identical rows, one checked at version 2.");
  await assert.rejects(list("a","put",added),/changed/i);
  await stop();
  await start("a");
  await start("b");
  await host("read");
  await call("b","read");
  for (const h of ["a","b"]) assert.deepEqual((await list(h)).items,current);
  await look("a","aisles");
  await look("b","alphabetical");
  assert.deepEqual([prefs("a"),prefs("b")],before);
  console.log("Both restarted with unchanged local preferences and the same records.");
  await look("a","narrow",[],386);
  await look("b","details",[settings,click(475,267),settings,click(215,125)]);
  assert.deepEqual(JSON.parse(prefs("b")),{sort:"asc",details:"yes",filter:"done"});
  const other = prefs("b");
  const snapshots = await Promise.all(["a","b"].map(h=>call(h,"read")));
  for (const snapshot of snapshots) {
    assert(!JSON.stringify(snapshot.room).includes("Produce"));
    assert(!JSON.stringify(snapshot.room).includes("Apples"));
  }
  for(const [h,hidden] of [["a","asc"],["b","aisle"]]) {
    const store=readFileSync(join(root,h,"data/store.json"),"utf8");
    assert(!store.includes(hidden));
    assert(!store.includes("Apples"));
    assert.deepEqual((await link(h)).layouts ?? {},{});
  }
  const audit=(await list("a")).audit;
  await look("a","reset-a",[settings,click(480,583),settings]);
  assert.equal(prefs("a"),"null");
  assert.equal(prefs("b"),other);
  await look("b","reset-b",[settings,click(480,479),settings]);
  assert.equal(prefs("b"),"null");
  assert.equal(prefs("a"),"null");
  assert.deepEqual((await list("a")).audit,audit);
  assert.deepEqual((await list("b")).items,current);
  console.log("Private filters, details and group order. Independent resets, unchanged audit and records.");
  await list("a","permit",{right:"read",member,days:1,credits:0});
  await assert.rejects(list("b"));
  console.log("Revoked reader denied.");
} finally { await stop(); }
