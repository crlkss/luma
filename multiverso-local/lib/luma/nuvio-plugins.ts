import {nuvioRepositories} from "./addon-manifest";
import {pluginDomains,publicPluginAddress,publicPluginGet,publicPluginRequest,runNuvioPlugin} from "./nuvio-plugin-runtime";
import type {ResolveRequest} from "./connect";
import type {ProviderConfig} from "../types";
import {webDiagnostic} from "../web-diagnostics";

const revisions:Partial<Record<(typeof nuvioRepositories)[number]["id"],string>>={
  kenneth:"7a101be59fbb9c501e643d76781c0889f5b329cd",
  adrian:"66209d1549ec624ba922d628b701a86892b50e0b",
  yoru:"ed38d1aee0024f56479369c9423fefb278e0b62a",
  "all-in-one":"3f09a6ff4360498895e622877af7a32212f75038",
  tico:"fcebfb1104253ae23ae2b5ac68dc72ab03649502",
  latinuvio:"594d72d870c963219987391ec95eed0d40afaa98",
  spidey:"83f0d168cef7a8c759897e6474e7dbf748ec04c0",
};
const ids=[
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec51",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec52",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec53",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec54",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec55",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec56",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec57",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec58",
  "0ac48ad9-e026-45dd-8cf4-7226bfc9ec59",
];

export const nuvioPluginPresets:ProviderConfig[]=nuvioRepositories.map((repo,index)=>({
  id:ids[index],name:`${repo.name} · ${repo.group}`,kind:"nuvio-plugin",addonPlatform:"nuvio",
  enabled:Boolean(revisions[repo.id]),priority:5,builtin:true,
  url:revisions[repo.id]?`https://raw.githubusercontent.com/${repo.repository}/${revisions[repo.id]}/manifest.json`:"",
  setupNote:repo.id==="alexis"?"El manifiesto publicado está vacío.":repo.id==="phisher"?"El repositorio público devuelve 404.":undefined,
}));

type Plugin = {file:string;types:string[];name:string};
type PluginStream = {url:string;title:string;quality:unknown;format:string;languages?:unknown[];subtitles?:{url:string;lang:string}[]};

export function nuvioSubtitles(media:URL, tracks:unknown) {
  if(!Array.isArray(tracks))return [];
  const subtitles=new Map<string,{url:string;lang:string}>();
  for(const track of tracks.slice(0,32)){
    if(typeof track?.url!=="string"||!track.url.trim())continue;
    try{
      const url=new URL(track.url,media);
      if(url.origin!==media.origin||url.username||url.password||url.hash||url.search||
        !/\.(?:vtt|srt|ass|ssa)$/i.test(url.pathname))continue;
      const code=track.lang??track.language;
      subtitles.set(url.href,{url:url.href,lang:typeof code==="string"&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(code)?code:"und"});
    }catch{continue;}
  }
  return [...subtitles.values()];
}
export function nuvioCandidates(rows:unknown[]) {
  const entries=new Map<string,{url:URL; item:Record<string,unknown>}>();
  for(const row of rows){
    const item=typeof row==="string"?{url:row}:row as Record<string,unknown>;
    if(!item||typeof item.url!=="string"||item.url.length>2400)continue;
    let url:URL;
    try{url=new URL(item.url);}catch{continue;}
    if(url.protocol!=="https:"||url.username||url.password||url.port||url.hash)continue;
    if(!entries.has(url.href))entries.set(url.href,{url,item});
  }
  return [...entries.values()];
}
export function nuvioProviderPath(value:unknown) {
  if(typeof value!=="string")return "";
  const file=value.replace(/^\.\//,"");
  return /^(?:src\/)?providers\/(?:[a-z\d_-]+\/)*[a-z\d_-][a-z\d_.-]*\.js$/i.test(file)?file:"";
}
const manifests=new Map<string,Plugin[]>();
const scripts=new Map<string,string|null>();
const scriptLoads=new Map<string,Promise<string|null>>();
const supportedImport=/\brequire\s*\(\s*["'](?:axios|cheerio|cheerio-without-node-native)["']\s*\)/g;
const unsupportedInvocation=/\b(?:eval|Function|require)\s*\(/;
const unsupported=/\b(?:CryptoJS|crypto-js|decrypt\w*|bypass\w*|\w*captcha|cf_clearance|cloudscraper|enc-dec\.app|document\.cookie|authorization|access_token|widevine|playready|licenseUrl)\b|\b_0x[0-9a-f]{4}/i;

export function supportsNuvioScript(code:string) {
  return code.length<=450_000&&!unsupported.test(code)&&!unsupportedInvocation.test(code.replace(supportedImport,""));
}

export async function scanNuvioQueue<T>(items:T[],signal:AbortSignal,visit:(item:T)=>Promise<void>,concurrency=3) {
  let next=0;
  await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{
    while(!signal.aborted&&next<items.length){
      const item=items[next++];
      await visit(item);
    }
  }));
  return items.length-next;
}

async function repositoryJson(url:URL,signal:AbortSignal) {
  const result=await publicPluginGet(url,signal);
  if(result.status!==200)throw new Error("El repositorio de Nuvio no respondió.");
  return result.body;
}

function loadNuvioScript(address:URL) {
  const key=address.href;
  const cached=scripts.get(key);
  if(cached!==undefined)return Promise.resolve(cached);
  const existing=scriptLoads.get(key);
  if(existing)return existing;
  const pending=repositoryJson(address,AbortSignal.timeout(3000)).then(raw=>{
    const code=supportsNuvioScript(raw)?raw:null;
    scripts.set(key,code);
    return code;
  }).finally(()=>scriptLoads.delete(key));
  scriptLoads.set(key,pending);
  return pending;
}

export async function prepareNuvioQueue<T,C>(items:T[],signal:AbortSignal,load:(item:T)=>Promise<C|null>,
  skipped:(reason:"unsupported"|"download")=>void) {
  const ready=new Map<T,C>();
  const waiting=await scanNuvioQueue(items,signal,async item=>{
    try{
      const code=await load(item);
      if(code===null)skipped("unsupported");
      else ready.set(item,code);
    }catch{skipped("download");}
  },10);
  return {ready:items.flatMap(item=>ready.has(item)?[{item,code:ready.get(item)!}]:[]),waiting};
}

export async function publicNuvioMedia(url:URL,domains:Set<string>,signal:AbortSignal,
  read=publicPluginRequest,check=publicPluginAddress) {
  if([...url.searchParams.keys()].some(key=>/(?:token|signature|credential|policy|session|cookie|auth|password|api.?key|^sig$)/i.test(key)))return undefined;
  const extension=/\.(mp4|m4v|mkv|webm|m3u8|mpd)$/i.exec(url.pathname)?.[1].toLowerCase();
  if(extension&&domains.has(url.hostname)&&!url.search){
    await check(url);
    return extension==="m3u8"?"hls":extension==="mpd"?"dash":extension==="m4v"?"mp4":extension;
  }
  const reply=await read(url,AbortSignal.any([signal,AbortSignal.timeout(1600)]),"HEAD");
  if(reply.status!==200&&reply.status!==206)return undefined;
  const mime=reply.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if(mime==="application/vnd.apple.mpegurl"||mime==="application/x-mpegurl"||mime==="audio/mpegurl"||mime==="audio/x-mpegurl")return "hls";
  if(mime==="application/dash+xml")return "dash";
  if(mime==="video/mp4"||mime==="video/x-m4v")return "mp4";
  if(mime==="video/webm")return "webm";
  if(mime==="video/x-matroska")return "mkv";
}

export async function nuvioPluginStreams(config:ProviderConfig,query:ResolveRequest,parent?:AbortSignal,
  onResults?:(streams:PluginStream[])=>void) {
  if(!config.url||!nuvioPluginPresets.some(p=>p.id===config.id&&p.url===config.url))return [];
  const tmdb=query.key.split(":")[1];
  if(!/^\d+$/.test(tmdb)||query.type==="tv"&&(!Number.isInteger(query.season)||!Number.isInteger(query.episode)))return [];
  const preparation=AbortSignal.timeout(6000);
  const prepareSignal=parent?AbortSignal.any([parent,preparation]):preparation;
  let plugins=manifests.get(config.id);
  if(!plugins){
    const manifest=JSON.parse(await repositoryJson(new URL(config.url),prepareSignal));
    const entries=manifest.scrapers??manifest.providers;
    if(!Array.isArray(entries))return [];
    plugins=entries.slice(0,100).flatMap((item:any)=>{
      const file=nuvioProviderPath(item?.filename);
      if(item?.enabled===false||!file||!Array.isArray(item.supportedTypes))return [];
      return [{file,types:item.supportedTypes,name:typeof item.name==="string"?item.name.trim().slice(0,55):""}];
    });
    manifests.set(config.id,plugins!);
  }
  const candidates=plugins!.filter(plugin=>plugin.types.includes(query.type)||
    query.type==="tv"&&plugin.types.includes("series"));
  const results=new Map<string,PluginStream>();
  const summary={unsupported:0,download:0,empty:0,filtered:0,error:0,timeout:0};
  const {ready,waiting:downloadWaiting}=await prepareNuvioQueue(candidates,prepareSignal,
    plugin=>loadNuvioScript(new URL(plugin.file,config.url)),reason=>summary[reason]++);
  const limit=AbortSignal.timeout(12_000);
  const signal=parent?AbortSignal.any([parent,limit]):limit;
  const waiting=await scanNuvioQueue(ready,signal,async ({item:plugin,code})=>{
    const deadline=AbortSignal.timeout(3500);
    const attempt=AbortSignal.any([signal,deadline]);
    try {
      const domains=pluginDomains(code);
      const rows=await runNuvioPlugin(code,[tmdb,query.type,query.season??null,query.episode??null,query.title??"",query.year??null],attempt);
      if(!rows.length){summary.empty++;return;}
      let playable=0;
      await scanNuvioQueue(nuvioCandidates(rows),attempt,async ({url,item})=>{
        let format:string|undefined;
        try{format=await publicNuvioMedia(url,domains,attempt);}catch{return;}
        if(!format||attempt.aborted)return;
        playable++;
        if(results.has(url.href))return;
        const declaredQuality=typeof item.quality==="string"?item.quality.trim():item.quality;
        const quality=declaredQuality==="4K"||declaredQuality==="4k"?2160:
          typeof declaredQuality==="string"&&/^\d{3,4}p$/i.test(declaredQuality)?parseInt(declaredQuality,10):declaredQuality;
        const title=[plugin.name,item.title||item.name,declaredQuality].filter(value=>typeof value==="string"&&value).join(" · ").slice(0,250);
        const languages=Array.isArray(item.languages)?item.languages.slice(0,12):undefined;
        results.set(url.href,{url:url.href,title:title||"Fuente Nuvio",quality,format,languages,subtitles:nuvioSubtitles(url,item.subtitles)});
      });
      if(!playable){
        if(attempt.aborted)summary.timeout++;else summary.filtered++;
      }
      if(playable&&!parent?.aborted)onResults?.([...results.values()]);
    } catch {
      if(attempt.aborted)summary.timeout++;else summary.error++;
    }
  });
  for(const [outcome,count] of Object.entries({...summary,downloadWaiting,waiting,playable:results.size})){
    if(count)webDiagnostic("nuvio-plugin-search",{operationId:query.operationId,origin:config.id,outcome,count});
  }
  return [...results.values()];
}
