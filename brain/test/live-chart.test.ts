import test from "node:test";
import assert from "node:assert/strict";
import { buckets, day } from "../../seed/lib/buckets.js";

const spec = { date: "when", group: "when", measure: "cost", days: 31 };
test("31 civil days, exact sources and a live correction", () => {
  const rows = Array.from({length:31}, (_,i) => ({
    id: String(i), when: "2024-03-" + String(i+1).padStart(2,"0"), cost: i === 30 ? 80 : i
  }));
  rows.push({id:"other",when:"2024-03-31",cost:40});
  const {bins} = buckets(rows,spec);
  assert.equal(bins.length,31);
  assert.equal(bins[0].value,120);
  assert.equal(bins[0].rows[1],rows[31]);
  assert.deepEqual(bins.flatMap((b:any) => b.rows),[rows[30],rows[31],...rows.slice(0,30).reverse()]);
  rows[31].cost = 25;
  assert.equal(buckets(rows,spec).bins[0].value,105);
});
test("absent dates, missing amounts, actual zero, leap day and cutoff", () => {
  const rows = [{when:"2024-03-02",cost:null},{when:"2024-02-29",cost:0},
    {when:"2024-02-28",cost:45},{when:"2024-02-30",cost:3}];
  const result = buckets(rows,{...spec,days:3});
  assert.equal(result.missing,2);
  assert.deepEqual(result.bins.map((b:any)=>b.value),[null,null,0]);
  assert.deepEqual(result.bins[2].rows,[rows[1]]);
  assert.equal(day("1970-01-01"),0);
  assert.equal(day("2023-02-29"),null);
  assert.deepEqual(buckets([],spec).bins,[]);
});
test("count includes blanks; signed sums use cents and respect the same range", () => {
  const rows = [0.1,0.2,null,-1,50].map((cost,i)=>({cost,when:i===4?"2024-02-01":"2024-03-01",tag:i<3?"A":"B"}));
  const options = {...spec,days:7,group:"tag"};
  const {bins} = buckets(rows,options);
  assert.deepEqual(bins.map((b:any)=>b.value),[0.3,-1]);
  assert.deepEqual(bins[0].rows,rows.slice(0,2));
  assert.equal(buckets(rows,{...options,measure:""}).bins[0].value,3);
  assert.equal(buckets(rows,{...options,days:0}).bins[0].value,49);
});
