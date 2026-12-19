import { test } from "node:test";
import assert from "node:assert/strict";
import { free, choices, event, label } from "./availability.mjs";

process.env.TZ = "America/New_York";
const date = "2030-01-11";
const prefs = {date,from:9,to:17,buffer:15};
const row = (start,end) => ({date,start,end});
test("buffers coalesce busy time and clamp to the selected day",()=>{
  const windows = free(prefs,[row("12:30","13:00"), row("08:00","09:05"),row("12:00","12:45"),row("16:55","17:55")],0);
  assert.deepEqual(windows,[event(row("09:20","11:45")),event(row("13:15","16:40"))]);
  assert.deepEqual(free(prefs,[row("08:00","20:00")],0),[]);
  assert.throws(()=>free(prefs,[row("12:00","12:00")],0));
  assert.throws(()=>free(prefs,[{}],0));
});
test("same slot, different wall times, exact fit, never in the past",()=>{
  const w = event(row("09:00","09:45"));
  const slots = {windows:[[w],free(prefs,[],0)],minutes:45};
  assert.deepEqual(choices(slots,0),[w[0]]);
  assert.deepEqual(choices(slots,w[0]),[]);
  assert.deepEqual(choices({...slots,minutes:46},0),[]);
  assert.match(label(w),/09:00 – 09:45 UTC−05:00/);
  process.env.TZ = "Europe/Zurich";
  try { assert.match(label(w),/15:00 – 15:45 UTC\+01:00/); }
  finally { process.env.TZ = "America/New_York"; }
});
test("reject ambiguous or missing local hours; explicit offsets distinguish them",()=>{
  assert.throws(()=>event({date:"2026-03-08",start:"02:30",end:"03:45"}));
  assert.throws(()=>event({date:"2026-11-01",start:"01:30",end:"02:45"}));
  const [a,b] = event({start:"2026-11-01T01:30:00-04:00",end:"2026-11-01T01:30:00-05:00"});
  assert.equal(b-a,3600000);
});

test("a window crossing midnight shows both dates",()=>{
  const start = event(row("19:15","21:00"))[0];
  assert.equal(label([start,start+285*60000]),"2030-01-11  19:15 – 2030-01-12  00:00 UTC−05:00");
});
