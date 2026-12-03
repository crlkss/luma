const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {openLog}=require("../lib/streamsync.cjs");

test("concurrent JSONL events rotate in order without leaking sensitive values",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"prisma-log-"));
  try{
    const log=openLog(dir,{limit:640,archives:3});
    for(let candidate=0;candidate<60;candidate++){
      log.record("source-candidate",{candidate,operationId:"operation-1",
        origin:"https://example.test/?token=secret",url:"https://example.test/private",password:"secret",cookie:"session"});
    }
    await log.flush();
    const files=(await fs.readdir(dir)).sort().reverse();
    assert.equal(files.length,4);
    const content=await Promise.all(files.map(file=>fs.readFile(path.join(dir,file),"utf8")));
    assert.ok(content.every(file=>Buffer.byteLength(file)<=640&&file.endsWith("\n")));
    assert.doesNotMatch(content.join(""),/secret|https|cookie|password/);
    const ids=content.join("").trim().split("\n").map(line=>JSON.parse(line).candidate);
    assert.deepEqual(ids,Array.from({length:ids.length},(_,i)=>60-ids.length+i));
    const reopened=openLog(dir,{limit:640,archives:3});
    reopened.record("source-candidate",{candidate:60});
    await reopened.flush();
    assert.equal(JSON.parse((await fs.readFile(path.join(dir,"streamsync.jsonl"),"utf8")).trim().split("\n").at(-1)).candidate,60);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
