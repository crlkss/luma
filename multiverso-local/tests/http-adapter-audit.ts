import {readFile,mkdtemp,writeFile} from "node:fs/promises";
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import os from "node:os";
import {defaultProviders,webStreamrMbgDefault} from "../lib/default-providers";
import {StremioProvider} from "../lib/providers";
import type {ProviderConfig,Source} from "../lib/types";

function label(status:number){
 if(status===401||status===403)return "access-refused";
 if(status===429)return "rate-limited";
 if(status>=500)return "upstream-error";
 return status>=400?"request-error":"response";
}
const standardFetch=globalThis.fetch;
async function main(){
 const home=path.join(process.env.APPDATA!,"Multiverso");
 const settings=JSON.parse(await readFile(path.join(home,"settings.json"),"utf8"));
 const directory=settings.dataDirectory||path.join(home,"data");
 const db=new DatabaseSync(path.join(directory,"multiverso.sqlite"),{readOnly:true});
 const stored=db.prepare("SELECT data FROM documents WHERE namespace='providers'").all().map(row=>JSON.parse(String(row.data)) as ProviderConfig);
 db.close();
 const merged=defaultProviders.map(item=>stored.find(config=>config.id===item.id||config.url===item.url)||item);
 const defaultIds=new Set(merged.map(item=>item.id));
 merged.push(...stored.filter(item=>!defaultIds.has(item.id)));
 process.env.MULTIVERSO_DATA_DIR=await mkdtemp(path.join(os.tmpdir(),"prisma-http-adapters-"));
 const rows=[];
 for(const [index,provider] of merged.entries()){
   const name=defaultIds.has(provider.id)?provider.name:`Adaptador configurado ${index+1}`;
   if(!provider.enabled||!provider.url||provider.kind!=="stremio"){
     rows.push({provider:name,kind:provider.kind,enabled:provider.enabled,hasUrl:!!provider.url,result:"inventory-only"});
     continue;
   }
   const fixture={type:"movie" as const,key:"movie:10378",imdb:"tt1254207",title:"Big Buck Bunny"};
   const network:unknown[]=[];
   const detail:{direct:number;p2p:number;external:number;requestHints:string[];responseHints:string[]}[]=[];
   const permittedHeaderNames=(object:object|undefined)=>Object.keys(object||{}).map(s=>s.toLowerCase())
     .filter(s=>["referer","user-agent","origin","authorization","cookie","accept","range","content-type","content-length"].includes(s));
   globalThis.fetch=async(input,init)=>{
     const address=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
     const stage=address.pathname.endsWith("/manifest.json")?"manifest":address.pathname.includes("/stream/")?"stream":"other";
     const endpoint=address.hostname===new URL(webStreamrMbgDefault.fallback).hostname?"fallback":"configured";
     const begin=performance.now();
     const round=()=>Math.round(performance.now()-begin);
     try{
       const res=await standardFetch(input,init);
       const headersMs=round();
       const row={stage,endpoint,status:res.status,outcome:label(res.status),headersMs,firstBytesMs:null as number|null,
         redirect:res.redirected?"followed":res.status>=300&&res.status<400?"offered":"none",
         contentType:res.headers.get("content-type")?.split(";")[0]||null,
         length:res.headers.get("content-length"),sentNames:[...new Headers(init?.headers).keys()]};
       network.push(row);
       const other=res.clone();
       const observer=other.body?.getReader();
       void observer?.read().then(value=>{if(value.value?.byteLength)row.firstBytesMs=round();}).finally(()=>{void observer.cancel().catch(()=>{});}).catch(()=>{});
       if(stage==="stream"&&res.ok&&row.contentType?.includes("json")){
         void res.clone().json().then(payload=>{
           const streams=Array.isArray(payload.streams)?payload.streams:[];
           detail.push({
             direct:streams.filter((s:any)=>typeof s.url==="string"&&/^https?:\/\//i.test(s.url)).length,
             p2p:streams.filter((s:any)=>!!s.infoHash).length,external:streams.filter((s:any)=>!!s.externalUrl).length,
             requestHints:[...new Set<string>(streams.flatMap((s:any)=>permittedHeaderNames(s.behaviorHints?.proxyHeaders?.request)))],
             responseHints:[...new Set<string>(streams.flatMap((s:any)=>permittedHeaderNames(s.behaviorHints?.proxyHeaders?.response)))],
           });
         }).catch(()=>{});
       }
       return res;
     }catch(error:any){
       network.push({stage,endpoint,ms:round(),outcome:error.name==="TimeoutError"||init?.signal?.reason?.name==="TimeoutError"?"timeout":"connection-failed"});
       throw error;
     }
   };
   const began=performance.now();
   let result="returned",http=0,p2p=0;
   try{
     const sources=await new StremioProvider(provider).resolve(fixture,undefined,AbortSignal.timeout(22000));
     p2p=sources.filter((s:Source)=>s.kind==="torrent").length;http=sources.length-p2p;
     if(!sources.length)result="empty";
   }catch(error:any){
     const message=String(error.message);
     result=error.name==="TimeoutError"?"timeout":/403|rechazado/i.test(message)?"access-refused":
       /429|Límite de consultas/i.test(message)?"rate-limited":
       error.name==="ProviderHttpError"?"provider-http-error":/Autoriza |direcciones públicas/i.test(message)?"provider-policy":"adapter-error";
   }finally{
     globalThis.fetch=standardFetch;
     rows.push({provider:name,result,resolveMs:Math.round(performance.now()-began),http,p2p,network,streamSummary:detail,
       mediaProbed:false,range:"desconocido"});
   }
 }
 if(process.argv[2])await writeFile(process.argv[2],JSON.stringify({title:"Big Buck Bunny",storedCount:stored.length,rows},null,2));
 console.log(JSON.stringify(rows.map((r:any)=>[r.provider,r.result,r.resolveMs,r.http,r.p2p,r.network?.map((x:any)=>[x.stage,x.endpoint,x.status,x.outcome]),r.streamSummary])));
}
main().catch(error=>{console.error(error.name);process.exitCode=1;});
