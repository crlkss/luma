import assert from "node:assert/strict";
import {createServer} from "node:http";
import {execFileSync} from "node:child_process";
import {mkdtemp,readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
import path from "node:path";
import os from "node:os";
import {ConfiguredProvider as current} from "../lib/providers";
import type {ProviderConfig} from "../lib/types";
const req=createRequire(import.meta.url);
const matrix=[
 {key:"tv:37854:21:1000",title:"One Piece",year:1999,season:21,episode:1000,absolute:1000,aliases:["ワンピース"],need:"absolute",es:true},
 {key:"movie:10378",title:"Big Buck Bunny",year:2008,need:"year",es:false},
 {key:"movie:45745",title:"Sintel",year:2010,es:true},
 {key:"tv:34177:1:1",title:"Kaiba",year:2008,season:1,episode:1,aliases:["カイバ"],need:"alias",es:true},
 {key:"tv:38601:1:1",title:"The Booth at the End",year:2010,season:1,episode:1,es:false},
 {key:"tv:60572:1:1",title:"Pokémon",year:1997,season:1,episode:1,es:true},
 {key:"tv:60572:20:1",title:"Pokémon",year:1997,season:20,episode:1,need:"title",es:true},
 {key:"tv:5920:1:1",title:"El mentalista",year:2008,season:1,episode:1,aliases:["The Mentalist"],need:"alias",es:true},
 {key:"tv:1877:1:1",title:"Phineas y Ferb",year:2007,season:1,episode:1,es:true},
 {key:"tv:40075:1:1",title:"Gravity Falls",year:2012,season:1,episode:1,es:false},
];
async function main(){
 const archive=process.argv[2],out=process.argv[3];
 if(!archive||!out)throw Error("Faltan el respaldo y el destino del informe");
 const dir=await mkdtemp(path.join(os.tmpdir(),"prisma-coverage-"));
 const vendor=path.resolve("desktop/vendor");
 const ffprobe=path.join(vendor,"ffmpeg/ffprobe.exe");
 execFileSync("tar",["-xf",path.resolve(archive),"-C",dir,"./lib","./desktop/app/episode-file.cjs"]);
 const {ConfiguredProvider:previous}=await import(pathToFileURL(path.join(dir,"lib/providers.ts")).href);
 for(const language of ["spa","eng"]){
   execFileSync(path.join(vendor,"ffmpeg/ffmpeg.exe"),["-v","error","-f","lavfi","-i","color=c=blue:s=96x54:d=3",
     "-f","lavfi","-i","sine=440:d=3","-c:v","libx264","-c:a","aac","-metadata:s:a:0","language="+language,
     path.join(dir,language+".mkv")]);
 }
 const assets=new Map(await Promise.all(["spa","eng"].map(async code=>[code,await readFile(path.join(dir,code+".mkv"))] as const)));
 let origin="";
 const server=createServer((request,response)=>{
   const u=new URL(request.url!,"http://local");
   if(u.pathname==="/catalog"){
     const sample=matrix.find(row=>row.key===u.searchParams.get("key"));
     const want=sample?.need;
     const valid=sample&&(!want||(want==="absolute"?u.searchParams.get(want)===String(sample.absolute):
       want==="alias"?sample.aliases?.some(alias=>u.searchParams.getAll(want).includes(alias)):
       want==="year"?u.searchParams.get(want)===String(sample.year):u.searchParams.get(want)===sample.title));
     const code=sample?.es?"spa":"eng";
     response.end(JSON.stringify({key:u.searchParams.get("key"),streams:valid?[{resourceId:sample.key,url:origin+"/"+code+".mkv",title:sample.title}]:[]}));return;
   }
   const data=assets.get(u.pathname.slice(1,-4));
   if(!data){response.writeHead(404).end();return;}
   const match=/^bytes=(\d+)-(\d*)$/.exec(request.headers.range||"");
   const from=match?Number(match[1]):0,to=match?.[2]?Math.min(Number(match[2]),data.length-1):data.length-1;
   response.writeHead(match?206:200,{"Content-Length":to-from+1,...(match?{"Content-Range":`bytes ${from}-${to}/${data.length}`}:{})});
   response.end(data.subarray(from,to+1));
 });
 await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
 origin="http://127.0.0.1:"+(server.address() as import("node:net").AddressInfo).port;
 const cfg:ProviderConfig={id:"comparison",url:origin+"/catalog",enabled:true,kind:"catalog-http",name:"Fixture",priority:1};
 const relay=req("../desktop/app/http-media.cjs").create();
 const rows=[];
 try{
   for(const row of matrix){
     const results=[];
     const type=row.key.startsWith("tv:")?"tv":"movie";
     const query={key:row.key,type:type as "tv"|"movie",title:row.title,year:row.year,season:row.season,episode:row.episode,
       alternateTitles:row.aliases,...(row.absolute===undefined?{}:{numbering:{current:{season:21,episode:1000,absolute:row.absolute,titles:row.aliases||[],arcs:[],providers:[]},pending:Promise.resolve(null)}})};
     for(const Adapter of [previous,current]){
       const candidates=await new Adapter(cfg).resolve(query);
       let verified=0,spanish=false;
       for(const source of candidates){
         const abort=new AbortController();
         try{
           const ready=await relay.prepare(source,AbortSignal.timeout(4000),abort.signal,{
             decode:(address:string,kind:string,signal:AbortSignal)=>req("../desktop/app/alternate-audio.cjs").inspectNetwork(ffprobe,address,kind,signal),
             probeEbml:(address:string,signal:AbortSignal)=>req("../desktop/app/ebml-probe.cjs").probe(ffprobe,address,signal,65536),
           });
           verified++;
           spanish ||= ready.metadata.streams.some((track:any)=>track.codec_type==="audio"&&track.tags?.language==="spa");
         }finally{abort.abort();}
       }
       results.push({found:candidates.length,verified,spanish});
     }
     rows.push({title:row.title,key:row.key,...(row.episode?{season:row.season,episode:row.episode}:{}),before:results[0],after:results[1]});
   }
   assert.ok(rows.every(row=>row.after.verified===1));
   await writeFile(out,JSON.stringify({mode:"controlled-synthetic-catalog",rows},null,2));
   console.log(JSON.stringify(rows));
 }finally{relay.close();server.closeAllConnections();await new Promise<void>(yes=>server.close(()=>yes()));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
