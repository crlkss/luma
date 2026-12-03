const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {trimEngine,engineSettings,ENGINE_BUDGET}=require("../desktop/app/cache-policy.cjs");

test("cache cleanup evicts only stale engine media and preserves other files and directories",async()=>{
 const data=await fs.mkdtemp(path.join(os.tmpdir(),"prisma-cache-policy-"));
 try{
   const engine=path.join(data,"engine");
   const config=path.join(engine,"config");
   const cache=path.join(engine,"cache","torrent-cache");
   const metadata=path.join(cache,"metadata");
   await fs.mkdir(metadata,{recursive:true});
   await fs.mkdir(config);
   const settings=path.join(config,"settings.json");
   await fs.writeFile(settings,JSON.stringify({cacheSize:9*ENGINE_BUDGET,unrelated:true}));
   await fs.writeFile(path.join(metadata,"sample.torrent"),"fixture");
   await fs.writeFile(path.join(data,"perfil.sqlite"),"fixture");
   await fs.writeFile(path.join(cache,"old.mkv"),Buffer.alloc(64));
   await fs.utimes(path.join(cache,"old.mkv"),new Date(0),new Date(0));
   await fs.writeFile(path.join(cache,"new.mkv"),Buffer.alloc(48));
   assert.equal(await engineSettings(engine),true);
   assert.deepEqual(JSON.parse(await fs.readFile(settings,"utf8")),{cacheSize:ENGINE_BUDGET,unrelated:true});
   assert.deepEqual(await trimEngine(data,{budget:48}),{removed:1,freedBytes:64,remaining:48});
   assert.equal((await fs.stat(path.join(cache,"new.mkv"))).size,48);
   assert.equal(await fs.readFile(path.join(metadata,"sample.torrent"),"utf8"),"fixture");
   assert.equal(await fs.readFile(path.join(data,"perfil.sqlite"),"utf8"),"fixture");
   await fs.writeFile(settings,JSON.stringify({cacheSize:64}));
   await engineSettings(engine);
   assert.deepEqual(JSON.parse(await fs.readFile(settings,"utf8")),{cacheSize:64});
 }finally{await fs.rm(data,{recursive:true,force:true});}
});
