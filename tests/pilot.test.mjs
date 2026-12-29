import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {measure,inspectHistory} from "../web/evidence.mjs";
import {parseCSV,score,summary} from "../web/engine.mjs";
import {assembleTest} from "./portable.mjs";

const model=JSON.parse(fs.readFileSync("web/model.json","utf8"));
const history=fs.readFileSync("web/history-example.csv","utf8");
const gym=fs.readFileSync("web/gym-example.csv","utf8");
const day=new Date("2026-12-29T10:00:00Z");
const check=s=>inspectHistory(model,s,day);

test("gym walkthrough stays reproducible",()=>{
  const rows=parseCSV(gym).map(r=>score(model,r));
  const s=summary(rows);
  assert.equal(s.count,240);
  assert.equal(s.high,42);
  assert.equal(Math.round(s.rate*240),59);
  assert.equal(Math.round(s.loss),57923);
  assert.equal(rows.filter(r=>r.failed_payments_30d).length,36);
  assert.equal(rows.filter(r=>r.inactive_days>=14).length,33);
  assert.equal(rows.find(r=>r.customer_id==="M-0021").inactive_days,37);
});

test("history is labeled and produces only aggregates",()=>{
  const results=check(history);
  assert.equal(results.positives,90);
  assert.equal(results.n,300);
  assert.ok(Math.abs(results.auc-.8474338624)<1e-8);
  assert.ok(results.brier<results.baseline);
  assert.equal(results.bands.reduce((n,b)=>n+b.size,0),300);
  assert.ok(!JSON.stringify(results).includes("H-0001"));
});

test("require valid dates, observed outcomes and both classes",()=>{
  assert.throws(()=>check(gym));
  assert.throws(()=>check(history.replace("2026-08-01","2026-12-15")));
  assert.throws(()=>check(history.replace("2026-08-01","2026-02-30")));
  assert.throws(()=>check(history.replace("2026-08-01,0","2026-08-01,3")));
  assert.throws(()=>check(history.replaceAll("2026-08-01,1","2026-08-01,0")));
  assert.throws(()=>parseCSV(history));
});

test("tie-aware ranking is independent of file order",()=>{
  for(const labels of [[1,0],[0,1]]){
    const tied=measure(labels.map(y=>({y,p:.4})));
    assert.equal(tied.auc,.5);
    assert.equal(tied.lift,1);
  }
  const perfect=measure([{y:1,p:1},{y:0,p:0}]);
  assert.equal(perfect.auc,1);
  assert.equal(perfect.brier,0);
  assert.equal(measure([{y:1,p:0},{y:0,p:1}]).auc,0);
});

test("self-contained offline build loads no external scripts",assembleTest);
