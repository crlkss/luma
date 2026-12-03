const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {execFileSync}=require("node:child_process");
const {writeFileSync}=require("node:fs");
const path=require("node:path");
const Module=require("node:module");
const {create}=require("../desktop/app/http-media.cjs");
const {contract}=require("../desktop/app/http-source.cjs");
async function main(){
 const old=execFileSync("tar",["-xOf",process.argv[2],"./desktop/app/http-media.cjs"],{encoding:"utf-8"});
 const absolute=path.resolve(__dirname,"../desktop/app/old-relay-fixture.cjs");
 const before=new Module(absolute,module);
 before.filename=absolute;
 before.paths=Module._nodeModulePaths(path.dirname(absolute));
 before._compile(old,absolute);
 let oldGone=false,attempts=0;
 const data=Buffer.concat([Buffer.alloc(4),Buffer.from("ftyp"),Buffer.alloc(90000,7)]);
 const server=createServer((req,res)=>{
   if(oldGone&&req.url==="/old.mp4"){res.writeHead(410,{"x-prisma-link-status":"expired"}).end();return;}
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||"");
   const start=range?Number(range[1]):0,end=range?.[2]?Math.min(Number(range[2]),data.length-1):data.length-1;
   const chunk=data.subarray(start,end+1);
   res.writeHead(range?206:200,{"Content-Type":"video/mp4","Content-Length":chunk.length,ETag:'"stable-fixture"',
     ...(range?{"Content-Range":`bytes ${start}-${end}/${data.length}`}:{})});
   res.end(chunk);
 });
 await new Promise(yes=>server.listen(0,"127.0.0.1",yes));
 const base="http://127.0.0.1:"+server.address().port;
 const source=name=>{
   const url=base+"/"+name+".mp4";
   return {url,http:contract(url,"controlled",{allowPrivate:true,resourceId:"same-fixture",renewal:"catalog-resolve-v1"})};
 };
 const rows=[];
 try{
   for(const [version,open] of [["0.5.52",before.exports.create],["0.5.53",create]]){
     oldGone=false;attempts=0;
     const bridge=open(),stop=new AbortController();
     try{
       const ready=await bridge.prepare(source("old"),AbortSignal.timeout(2000),stop.signal,{
         decode:async()=>({streams:[{codec_type:"video"}]}),
         renew:async()=>{attempts++;return source("new");},
       });
       oldGone=true;
       const started=performance.now();
       const res=await fetch(ready.url,{headers:{Range:"bytes=600-699"},signal:AbortSignal.timeout(3000)});
       const body=Buffer.from(await res.arrayBuffer());
       rows.push({version,interruptions:1,http:res.status,attempts,recovered:body.equals(data.subarray(600,700)),
         definitiveErrors:res.status!==206?1:0,ms:Math.round(performance.now()-started)});
     }finally{stop.abort();bridge.close();}
   }
   assert.equal(rows[0].http,410);
   assert.deepEqual([rows[1].http,rows[1].attempts,rows[1].recovered],[206,1,true]);
   writeFileSync(process.argv[3], JSON.stringify(rows,null,2));
   console.log(JSON.stringify(rows));
 }finally{server.closeAllConnections();await new Promise(yes=>server.close(yes));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
