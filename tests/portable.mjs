import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";

export function assembleTest(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"churniq-"));
  try{
    const file=path.join(dir,"pilot.html");
    execFileSync(process.env.PYTHON || "python",["scripts/offline.py",file]);
    const html=fs.readFileSync(file,"utf8");
    assert.ok(html.includes("connect-src 'none'"));
    assert.ok(!html.includes("<script src="));
    const module=html.split('<script type="module">')[1].split("</script>")[0];
    assert.doesNotMatch(module,/^import /m);
    const js=path.join(dir,"bundle.mjs");
    fs.writeFileSync(js,module);
    execFileSync(process.execPath,["--check",js]);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
