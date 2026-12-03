import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";
import type {DatabaseSync} from "node:sqlite";

const root=path.resolve(process.argv[2]);
const total=12;
const state=globalThis as typeof globalThis & {multiversoLocalDb?:DatabaseSync};
async function main(){
  const variants=await Promise.all([
    import(pathToFileURL(path.join(root,"lib","db.ts")).href),
    import("../lib/db"),
  ]) as [typeof import("../lib/db"),typeof import("../lib/db")];
  const report=variants.map((_,index)=>({version:index?"rc72":"rc71",samples:[] as object[]}));
  for(let iteration=0;iteration<total;iteration++)for(const index of (iteration%2?[1,0]:[0,1])){
    const temp=mkdtempSync(path.join(tmpdir(),"luma-cache-bench-"));
    process.env.MULTIVERSO_DATA_DIR=temp;
    const variant=variants[index];
    try{
      const db=variant.db();
      db.exec("WITH RECURSIVE numbers(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM numbers WHERE i<1000) INSERT INTO metadata_cache SELECT 'expired-'||i,'0',0 FROM numbers");
      let loads=0;
      const begin=performance.now();
      await Promise.all(Array.from({length:16},()=>variant.cached("fixture",async()=>{
        loads++;
        await new Promise(resolve=>setTimeout(resolve,45));
        return {value:1};
      })));
      const ms=Number((performance.now()-begin).toFixed(2));
      const expired=db.prepare("SELECT COUNT(*) AS count FROM metadata_cache WHERE expires_at=0").get()?.count;
      report[index].samples.push({ms,loads,expired});
    }finally{
      state.multiversoLocalDb?.close();
      state.multiversoLocalDb=undefined;
      rmSync(temp,{recursive:true,force:true});
    }
  }
  console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
