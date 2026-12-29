import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {execFileSync} from "node:child_process";
import {parseCSV,score,summary,shifts} from "../web/engine.mjs";

const model=JSON.parse(fs.readFileSync("web/model.json","utf8"));
const demo=JSON.parse(fs.readFileSync("web/demo.json","utf8"));
const csv=fs.readFileSync("examples/customers.csv","utf8").trim();
const lines=csv.split("\n");

test("accept the template, quoted fields, BOM, CRLF and column reordering",()=>{
  const reversed=lines.map(line=>line.split(",").reverse().map(s=>`"${s}"`).join(",")).join("\r\n");
  assert.deepEqual(parseCSV("\uFEFF"+reversed),demo.rows.slice(0,12));
});

test("reject invalid columns, duplicates, spreadsheet formulas and numeric errors",()=>{
  for(const value of [lines[0],csv.replace("customer_id","unknown"),csv+"\n"+lines[1],
    csv.replace("Birch Labs","=1+1"),csv.replace(",249,",",,"),
    csv.replace(",249,",",Infinity,"),csv.replace(",249,",",-1,"),
    csv.replace(",15,4,",",29,4,"),csv.replace(",15,4,",",15,0,"),
    csv.replace(",15,4,",",15,4.5,")]) assert.throws(()=>parseCSV(value));
});

test("reject more than 5,000 records before scoring",()=>{
  assert.throws(()=>parseCSV(lines[0]+"\n"+(lines[1]+"\n").repeat(5001)),/5,000/);
});

test("browser scores agree with the Python engine for all 1,040 demo customers",()=>{
  const program = `
import json
from pathlib import Path
from churniq.predict import predict
model = json.loads(Path("web/model.json").read_text())
rows = json.loads(Path("web/demo.json").read_text())["rows"]
print(json.dumps([predict(model, r)["probability"] for r in rows]))
`;
  const python=JSON.parse(execFileSync(process.env.PYTHON || "python",["-c",program],{encoding:"utf8"}));
  const records=demo.rows.map((r,i)=>{
    const result=score(model,r);
    assert.ok(Math.abs(result.p-python[i]) < 1e-12);
    return result;
  });
  const totals=summary(records);
  const last=demo.history.at(-1);
  for(const k of ["rate","loss","count","high"])assert.ok(Math.abs(totals[k]-last[k])<1e-8);
  assert.equal(shifts(model,records).length,6);
});
