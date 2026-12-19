import test from "node:test";
import assert from "node:assert/strict";
import { project, tick } from "../../seed/spaces/shared/collection-view.js";

test("group order, filtering and sorting preserve record identity and nested fields", () => {
  const items = [
    {key:"x",version:7,value:{name:"Same",stage:"Review",meta:[3]}},
    {key:"y",version:2,value:{name:"Same",stage:"Draft",done:true}},
    {key:"z",version:4,value:{name:"A",stage:"Draft"}},
    {key:"lost",version:3},
  ];
  const before = JSON.stringify(items);
  const a = project(items,{group:"stage",order:["Review","Draft"],filter:"open"});
  const b = project(items,{sort:"asc"});
  assert.equal(a.sections[0].name,"Review");
  assert.deepEqual(b.sections[0].rows.map((r:any)=>r.item.key), ["z","x","y"]);
  assert.deepEqual(tick(b.sections[0].rows[1]),{key:"x",version:7,value:{name:"Same",stage:"Review",meta:[3],done:true}});
  assert.equal(project(items,{filter:"done"}).sections[0].rows[0].item.key,"y");
  assert.equal(a.sections[1].rows.length,1);
  assert.equal(JSON.stringify(items),before);
});

test("unknown shapes stay readable without coercing them on write", () => {
  for (const value of ["a",42,null,[],{done:"no"}]) {
    const row = project([{key:"r",version:1,value}]).sections[0].rows[0];
    assert.throws(()=>tick(row));
  }
});

test("scalar filters distinguish numbers from text, even on an empty result", () => {
  const rows = [1,"1",false].map((priority,i)=>({key:String(i),version:1,value:{priority}}));
  const result = project(rows,{match:"priority",equals:"1"});
  assert.deepEqual(result.sections[0].rows.map((r:any)=>r.item.key),["0"]);
  assert.equal(result.values.length,3);
  assert.equal(project(rows,{match:"priority",equals:"true"}).sections.length,0);
});
