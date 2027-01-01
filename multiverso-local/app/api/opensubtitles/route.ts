import {readLimitedJson} from "@/lib/luma/request-body";
import {NextRequest,NextResponse} from "next/server";
import {localRequest} from "@/lib/security";
import {secret} from "@/lib/runtime-env";
import {subtitleVtt} from "@/lib/subtitles";
import {tmdb} from "@/lib/tmdb";
import {createPool} from "@/lib/racing.cjs";
import {diagnosticOperation,webDiagnostic} from "@/lib/web-diagnostics";
export const runtime="nodejs";
const selected=new Map<number,string>();
const requests=createPool(2);
async function api(path:string,body:unknown,signal:AbortSignal){
 const key=secret("OPENSUBTITLES_API_KEY");if(!key)throw new Error("Configura la clave de OpenSubtitles en secrets.env");
 const token=secret("OPENSUBTITLES_TOKEN");
 return requests("opensubtitles",signal,async()=>{
 const r=await fetch(`https://api.opensubtitles.com/api/v1/${path}`,{method:body?"POST":"GET",headers:{"Api-Key":key,"User-Agent":"Multiverso v0.2.0",Accept:"application/json",...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),redirect:"follow"});
 const data=await r.json();if(!r.ok)throw new Error(data.message||`OpenSubtitles respondió ${r.status}`);return data;
 });
}
const searchCache=new Map<string,{expires:number;value:any}>();
type PendingSearch={controller:AbortController;promise:Promise<any>;listeners:number};
const searches=new Map<string,PendingSearch>();
async function searchSubtitles(query:string,signal:AbortSignal){
 signal.throwIfAborted();
 const cached=searchCache.get(query);
 if(cached&&cached.expires>Date.now())return cached.value;
 let entry=searches.get(query);
 if(!entry){
   const controller=new AbortController();
   const pending=api(query,undefined,controller.signal).then(value=>{
     if(searchCache.size>=100)searchCache.delete(searchCache.keys().next().value!);
     searchCache.set(query,{value,expires:Date.now()+(value.data?.length?600_000:30_000)});
     return value;
   }).finally(()=>{if(searches.get(query)?.controller===controller)searches.delete(query);});
   entry={controller,promise:pending,listeners:0};
   searches.set(query,entry);
 }
 const current=entry;
 current.listeners++;
 try{
   return await new Promise((resolve,reject)=>{
     const cancel=()=>reject(signal.reason);
     signal.addEventListener("abort",cancel,{once:true});
     current.promise.then(resolve,reject).finally(()=>signal.removeEventListener("abort",cancel));
   });
 }finally{
   if(--current.listeners===0&&searches.get(query)===current){
     searches.delete(query);
     current.controller.abort();
   }
 }
}
export async function GET(req:NextRequest){const start=performance.now();try{
 localRequest(req);const q=req.nextUrl.searchParams;const imdb=q.get("imdb")||"";if(!/^tt\d+$/.test(imdb))throw new Error("Este título todavía no tiene identificador IMDb");
 const season=q.get("season"),episode=q.get("episode");
 const isEpisode=!!season&&!!episode&&/^\d+$/.test(season)&&/^\d+$/.test(episode);
 const extra=(q.get("languages")||"").split(",").map(code=>code==="es-419"?"ea":code==="es-ES"?"sp":code).filter(code=>/^[a-z]{2}$/.test(code)).slice(0,4);
 const languages=[...new Set(extra.length?extra:["ea","en","es","sp"])].sort().join(",");
 const params=new URLSearchParams({[isEpisode?"parent_imdb_id":"imdb_id"]:imdb.slice(2),order_by:"download_count",order_direction:"desc"});
 if(q.get("all")!=="1")params.set("languages",languages);
 const page=Number(q.get("page")||1);
 if(!Number.isSafeInteger(page)||page<1||page>500)throw new Error("Página inválida");
 if(page>1)params.set("page",String(page));
 if(isEpisode){params.set("season_number",season);params.set("episode_number",episode);}
 const moviehash=q.get("moviehash");
 if(moviehash&&/^[a-f0-9]{16}$/i.test(moviehash))params.set("moviehash",moviehash);
 let data=await searchSubtitles(`subtitles?${params}`,req.signal);
 req.signal.throwIfAborted();
 const tmdbId=q.get("tmdb")||"";
 if(isEpisode&&/^\d{1,9}$/.test(tmdbId)&&(!data.data?.length||page>1&&Number(data.total_pages)===0)){
   const ids=await tmdb(`tv/${tmdbId}/season/${season}/episode/${episode}/external_ids`).catch(()=>null);
   if(/^tt\d+$/.test(ids?.imdb_id||"")){
     params.delete("parent_imdb_id");
     params.delete("season_number");params.delete("episode_number");
     params.set("imdb_id",ids.imdb_id.slice(2));
     data=await searchSubtitles(`subtitles?${params}`,req.signal);
   }
 }
 return NextResponse.json({totalPages:Math.min(500,Number(data.total_pages)||1),items:(data.data||[]).flatMap((row:any)=>(row.attributes?.files||[]).map((f:any)=>({id:f.file_id,language:row.attributes.language==="ea"?"es-419":row.attributes.language==="sp"?"es-ES":row.attributes.language,release:row.attributes.release||f.file_name,fileName:f.file_name,fps:row.attributes.fps,hashMatch:row.attributes.moviehash_match,hearingImpaired:row.attributes.hearing_impaired,downloads:row.attributes.download_count})))});
}catch(e){return NextResponse.json({error:(e as Error).message},{status:400});}
 finally{webDiagnostic("opensubtitles-search",{operationId:diagnosticOperation(req),ms:Math.round(performance.now()-start)});}}
export async function POST(req:NextRequest){try{
 localRequest(req);const {id}=await readLimitedJson(req,16384);if(!Number.isSafeInteger(id)||id<=0)throw new Error("Subtítulo inválido");
 let text=selected.get(id);if(!text){const data=await api("download",{file_id:id,sub_format:"srt"},req.signal);const url=new URL(data.link);if(url.protocol!=="https:"||!(url.hostname==="opensubtitles.com"||url.hostname.endsWith(".opensubtitles.com")))throw new Error("Destino de descarga inesperado");
 text=await requests("opensubtitles",req.signal,async()=>{
 const r=await fetch(url,{redirect:"error",signal:AbortSignal.any([req.signal,AbortSignal.timeout(15000)])});if(!r.ok)throw new Error("No se pudo descargar la pista");
 const reader=r.body?.getReader();if(!reader)throw new Error("Pista vacía");const chunks:Uint8Array[]=[];let size=0;while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>3000000){await reader.cancel();throw new Error("Pista demasiado grande");}chunks.push(part.value);}const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}let raw;try{raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{raw=new TextDecoder("windows-1252").decode(bytes);}return subtitleVtt(raw);});if(selected.size>=30)selected.delete(selected.keys().next().value!);selected.set(id,text);}
 return new Response(text,{headers:{"Content-Type":"text/vtt; charset=utf-8","Cache-Control":"no-store"}});
}catch(e){return NextResponse.json({error:(e as Error).message},{status:400});}}
