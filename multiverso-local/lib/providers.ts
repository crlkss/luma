import {primerMediaUrl} from "./stremio-presets";
import {catalogLookup,type HttpAdapter} from "./http-adapter";
import {contract as mediaContract,identity as httpIdentity} from "./http-source.cjs";
import { compareSources } from "./source-ranking";
import { sourceMetadata } from "./source-metadata";
export { sourceMetadata } from "./source-metadata";
import { createHash } from "node:crypto";
import { secret } from "@/lib/runtime-env";
import { getProviders, webStreamrMbgDefault } from "./default-providers";
import { cached,providerHealth } from "./db";
import { ProviderConfig, Source } from "./types";
import { httpUrl, providerJson, ProviderHttpError, retryAfter } from "./security";
import { supports, resourceUrl } from "./stremio";
import {collectBounded,createPool} from './racing.cjs';
import { languageSearchWords } from "./language-search";
import { trackLanguage } from "./track-language.cjs";
import { tmdb } from "./tmdb";
import { inspectRelease, lookupReleaseIdentity } from "./servarr";
import {knownEpisodeNumbering,knownImdbEpisodeSuffix,loadEpisodeNumbering,loadOfficialTvdbOrder} from "./episode-numbering";
import type {EpisodeNumbering} from "./types";
import {webDiagnostic,providerDiagnostics} from "./web-diagnostics";
import { compatibleRelease, conflictsWithSeries, explicitlyWrongEpisode, matchesEpisodeFile } from "../desktop/app/episode-file.cjs";
import type {ResolveRequest} from "./luma/connect";
import {jellyfinSources} from "./jellyfin-playback";
import {plexSources} from "./plex";
import {cineHackExternal,isCineHackManifest} from "./cinehack";
import {libraryId,librarySources} from "./open-media";
import {createSourceLookupCache} from "./source-lookup-cache";
import {nuvioPluginStreams} from "./luma/nuvio-plugins";
export type {ResolveRequest} from "./luma/connect";
export type Provider=HttpAdapter<ResolveRequest>;
export class DirectProvider implements Provider {
  constructor(private config: ProviderConfig) {}
  async resolve(q: ResolveRequest): Promise<Source[]> {
    const c = this.config;
    if(c.id===libraryId)return librarySources(q.key,c.priority,q.imdb);
    if (c.mediaKey !== q.key) return [];
    return [
      {
        id: c.id,
        name: c.name,
        url: c.url,
        kind: kindOf(c.url),
        http: mediaContract(c.url,c.id,{allowPrivate:true,resourceId:c.id}),
        provider: c.name,
        priority: c.priority,
        subtitles: c.subtitles,
      },
    ];
  }
}
export class DebridProvider implements Provider {
  constructor(private config: ProviderConfig) {}
  async resolve(q: ResolveRequest): Promise<Source[]> {
    const c = this.config;
    if (
      c.mediaKey !== q.key ||
      (c.kind !== "realdebrid" && c.kind !== "alldebrid")
    )
      return [];
    const url = await debrid(c.kind, c.url);
    return [
      {
        id: c.id,
        name: c.name,
        url,
        kind: kindOf(url),
        provider: c.name,
        priority: c.priority,
      },
    ];
  }
}
export function kindOf(url: string): Source["kind"] {
  const path = new URL(url).pathname.toLowerCase();
  return path.endsWith(".m3u8")
    ? "hls"
    : path.endsWith(".mpd")
      ? "dash"
      : "http";
}
export function rankSources(sources:Source[],maxQuality=2160,preferredLanguage?:string,type:ResolveRequest["type"]="movie") {
 const ordered = sources.filter(source => source.kind !== "torrent" || source.infoHash)
   .sort((a,b) => compareSources(a,b,type,maxQuality,preferredLanguage));
 const unique=new Map<string,Source>();
 for(const s of ordered){
  // Never strip signed URL parameters or collapse different files in a season pack.
  const key=s.kind==="torrent"?`${s.infoHash?.toLowerCase()}:${s.fileIdx ?? s.filename ?? "auto"}`:httpIdentity(s);
  const old=unique.get(key);
  if(old){old.trackers=[...new Set([...(old.trackers||[]),...(s.trackers||[])])];old.origins=[...new Set([...(old.origins||[old.provider]),...(s.origins||[s.provider])])];old.subtitles=[...new Map([...(old.subtitles||[]),...(s.subtitles||[])].map(t=>[t.url,t])).values()];old.languages=[...new Set([...(old.languages||[]),...(s.languages||[])])];old.audioHint??=s.audioHint;old.edition??=s.edition;if(s.seeders!==undefined)old.seeders=Math.max(old.seeders??0,s.seeders);}
  else unique.set(key,{...s,origins:s.origins||[s.provider]});
 }
 return [...unique.values()].sort((a,b)=>compareSources(a,b,type,maxQuality,preferredLanguage));
}

async function searchTitles(q:ResolveRequest){
  const id=String(q.tmdbId??q.key.split(":")[1]);
  const fallback=q.title||q.imdb||q.key;
  if(!q.preferredLanguage||!/^\d{1,10}$/.test(id)||Number(id)>=1e10)return {original:fallback,localized:fallback};
  const locale=q.preferredLanguage==="es-419"?"es-MX":q.preferredLanguage;
  const metadata=await Promise.race([
    tmdb(`${q.type}/${id}`,{language:locale}).catch(()=>null),
    new Promise<null>(resolve=>setTimeout(()=>resolve(null),1100)),
  ]);
  return {original:metadata?.original_title||metadata?.original_name||fallback,
    localized:metadata?.title||metadata?.name||fallback};
}
function temporaryProviderFailure(error:unknown){
 return (error instanceof ProviderHttpError&&error.status>=500)||
   (error instanceof Error&&(error.name==="TimeoutError"||error instanceof TypeError&&error.message==="fetch failed"));
}
const lookupCache = createSourceLookupCache();
const unavailableManifests=new Map<string,{until:number;status:number}>();
export class StremioProvider implements Provider {
  unavailable=false;
  constructor(private config: ProviderConfig) {}
  async resolve(q: ResolveRequest, partial?: (sources: Source[]) => void, signal?:AbortSignal) {
    if (q.type === "tv" && (q.season === undefined || q.episode === undefined)) return [];
    const deadline=AbortSignal.timeout(/· HTTP/.test(this.config.name)?12000:22000);
    signal=signal?AbortSignal.any([signal,deadline]):deadline;
    const {id,stable,fallback,path}=webStreamrMbgDefault;
    const hasPublicFallback=this.config.id===id&&this.config.url===stable+path;
    if(!hasPublicFallback){
      try{return await this.resolveAt(this.config.url,q,partial,signal);}
      catch(error){
        signal.throwIfAborted();
        if(error instanceof ProviderHttpError&&error.status===502){this.unavailable=true;return [];}
        throw error;
      }
    }

    const stableDeadline=AbortSignal.timeout(6500);
    try{
      return await this.resolveAt(this.config.url,q,partial,signal?AbortSignal.any([signal,stableDeadline]):stableDeadline,true);
    }catch(error){
      signal?.throwIfAborted();
      if(!stableDeadline.aborted&&!temporaryProviderFailure(error))throw error;
    }

    try{
      return await this.resolveAt(fallback+path,q,partial,signal,true);
    }catch(error){
      signal?.throwIfAborted();
      if(error instanceof ProviderHttpError&&error.status===502){this.unavailable=true;return [];}
      const reason=error instanceof Error?error.message:"Error del proveedor";
      throw new Error(`WebStreamrMBG no respondió en la instancia estable. Respaldo: ${reason}`);
    }
  }

  private async resolveAt(manifestUrl:string,q:ResolveRequest,partial?: (sources: Source[]) => void,signal?:AbortSignal,failOver=false){
    const origin = new URL(manifestUrl).origin;
    const manifestKey = createHash("sha256").update(manifestUrl).digest("hex");
    const browserHeaders=/· HTTP/.test(this.config.name);
    const fetchJson=(url:string)=>providerJson(url,signal,origin,browserHeaders);
    const manifest = await cached(`manifest:${manifestKey}`,async()=>{
      const recent=unavailableManifests.get(manifestKey);
      if(recent&&recent.until>Date.now())throw new ProviderHttpError(recent.status,"Manifiesto temporalmente fuera de servicio");
      try{return await fetchJson(manifestUrl);}
      catch(error){
        if(error instanceof ProviderHttpError&&error.status>=500){
          if(unavailableManifests.size>=80)unavailableManifests.delete(unavailableManifests.keys().next().value!);
          unavailableManifests.set(manifestKey,{until:Date.now()+30000,status:error.status});
          if(error.status===502)console.warn(`[proveedores] ${new URL(origin).hostname}: HTTP 502 en manifiesto`);
        }
        throw error;
      }
    },3600,false);
    const type = q.type === "tv" ? "series" : "movie";
    const suffix = q.type === "tv" ? `:${q.season}:${q.episode}` : "";
    const tmdb = String(q.tmdbId??q.key.split(":")[1]);
    const streamResource = manifest.resources?.find((resource:any)=>resource?.name==="stream");
    const prefixes = [...(manifest.idPrefixes||[]), ...(streamResource?.idPrefixes||[])];
    const seriesIds = [q.imdb, prefixes.includes("tmdb:") && /^\d+$/.test(tmdb) && `tmdb:${tmdb}`]
      .filter((id):id is string=>typeof id==="string");
    const ids = seriesIds.map(id=>id+suffix)
      .filter((id):id is string=>typeof id==="string"&&supports(manifest,"stream",type,id));
    const knownSuffix=q.season!==undefined&&q.episode!==undefined?
      knownImdbEpisodeSuffix(Number(tmdb),q.imdb,q.season,q.episode):undefined;
    const knownId=knownSuffix&&q.imdb?q.imdb+knownSuffix:undefined;
    const ordinal=q.numbering?.current?.ordinal;
    const absolute=q.numbering?.current?.absolute;
    const alternateSuffixes=[
      ordinal&&ordinal!==q.episode?`:${q.season}:${ordinal}`:null,
      absolute&&q.season!==1?`:1:${absolute}`:null,
    ].filter(Boolean);
    const alternateIds=alternateSuffixes.flatMap(alias=>seriesIds.map(id=>id+alias))
      .filter(id=>supports(manifest,"stream",type,id));
    if(q.numbering&&prefixes.includes("kitsu:")){
      const numbering=q.numbering.current??(!ids.length?await Promise.race([
        q.numbering.pending,new Promise<null>(resolve=>setTimeout(()=>resolve(null),650)),
      ]):null);
      for(const item of numbering?.providers||[]){
        const id=`kitsu:${item.seriesId}:${item.episode}`;
        if(item.provider==="kitsu"&&supports(manifest,"stream",type,id)&&!ids.includes(id))ids.push(id);
      }
    }
    if(knownId&&supports(manifest,"stream",type,knownId)){
      ids.unshift(knownId);
      alternateIds.push(knownId);
    }
    for(const id of alternateIds)if(!ids.includes(id))ids.push(id);
    if(!ids.length)return [];
    const matching=(stream:any)=>q.type!=="tv"||!conflictsWithSeries(
      [stream?.name,stream?.title,stream?.behaviorHints?.filename].filter(Boolean).join(" "),
      Number(tmdb),q.season);
    const start = Date.now();
    let lastError: unknown;
    for(const id of ids){
      signal?.throwIfAborted();
      try{
        const data = await fetchJson(resourceUrl(manifestUrl, "stream", type, id));
        const rows = (data.streams || []).slice(0,100);
        const signInRequired = (stream:any) =>
          manifest.id==="com.penguplay" && /^you must sign in[.!]?$/i.test(String(stream?.title||"").trim());
        const annotation=(stream:any)=>[stream?.behaviorHints?.filename,stream?.title,stream?.name]
          .flatMap(value=>typeof value==="string"?value.split(/\r?\n/):[]);
        const alternate=alternateIds.includes(id);
        const playableRows = rows.filter((stream:any)=>{
          if(signInRequired(stream)||!matching(stream))return false;
          if(q.type!=="tv"||q.season===undefined||q.episode===undefined)return true;
          const filename=stream?.behaviorHints?.filename;
          if(filename&&matchesEpisodeFile(filename,q.season,q.episode,q.numbering?.current))return true;
          const names=annotation(stream);
          if(names.some(name=>explicitlyWrongEpisode(name,q.season!,q.episode!,q.numbering?.current)))return false;
          return !alternate||names.some(name=>matchesEpisodeFile(name,q.season!,q.episode!,q.numbering?.current))||
            (!!stream.infoHash&&names.some(name=>compatibleRelease(name,q.season!,q.episode!,q.numbering?.current)));
        });
        if(rows.length>0&&rows.every(signInRequired))
          throw new Error("PenguPlay requiere un manifiesto configurado después de iniciar sesión.");
        const normalize = (tracks: any[]) => playableRows
          .flatMap((stream:any,i:number) => normalizeAddonStream(stream,this.config,i,Date.now()-start,tracks));
        const streams=normalize([]);
        if(!streams.length)continue;
        partial?.(streams);
        if(alternate||!supports(manifest,"subtitles",type,id))return streams;
        const subtitles=await fetchJson(resourceUrl(manifestUrl,"subtitles",type,id)).catch(()=>({subtitles:[]}));
        return normalize(subtitles.subtitles||[]);
      }catch(error){
        if(error instanceof ProviderHttpError&&error.status===502){
          console.warn(`[proveedores] ${new URL(origin).hostname}: HTTP 502 en búsqueda`);
          if(!failOver)return [];
        }
        if(failOver&&temporaryProviderFailure(error))throw error;
        lastError=error;
      }
    }
    signal?.throwIfAborted();
    if(lastError)throw lastError;
    return [];
  }
}
export function normalizeAddonStream(s:any,c:ProviderConfig,i:number,latency=0,externalSubs:any[]=[],renewable=false):Source[] {
 if(!s||isCineHackManifest(c.url)&&cineHackExternal(s))return [];
 const infoHash=typeof s.infoHash==="string"&&/^[a-f0-9]{40}$/i.test(s.infoHash)?s.infoHash:undefined;
 const fileIdx=Number.isInteger(s.fileIdx)&&s.fileIdx>=0?s.fileIdx:undefined;
 if(c.kind==="stremio"&&c.url){
   const manifest=URL.canParse(c.url)?new URL(c.url):undefined;
   if(manifest?.protocol==="https:"&&["primerlatino.com","www.primerlatino.com"].includes(manifest.hostname)){
     const secure=primerMediaUrl(s.url);
     if(secure)s={...s,url:secure.href};
   }
 }
 let direct=false;
 if(typeof s.url==="string"){try{httpUrl(s.url);direct=true;}catch{}}
 if(!direct&&!infoHash)return [];
 const metadata=sourceMetadata(s);
 const access=direct?mediaContract(s.url,c.id,{
   format:s.format,
   resourceId:s.resourceId??s.id,
   renewal:renewable&&typeof s.resourceId==="string"&&s.resourceId?"catalog-resolve-v1":undefined,
   requestHeaders:s.behaviorHints?.proxyHeaders?.request??(c.kind==="catalog-http"?s.requestHeaders:undefined),
   expiresAt:s.expiresAt??s.behaviorHints?.expiresAt,
   allowPrivate:c.kind==="catalog-http"&&!!c.url&&new URL(c.url).origin===new URL(s.url).origin,
 }):undefined;
 const declaredLanguages=Array.isArray(s.languages)?s.languages.filter((code:unknown)=>typeof code==="string"&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(code)).map((code:string)=>trackLanguage(code)).slice(0,12):[];
 const declaredQuality=Number(s.quality);
 return [{...metadata,languages:[...new Set([...metadata.languages||[],...declaredLanguages])],
   ...(Number.isInteger(declaredQuality)&&declaredQuality>=144&&declaredQuality<=4320?{quality:declaredQuality}:{}),id:`${c.id}:${i}`,name:s.title||s.name||c.name,provider:c.name,priority:c.priority,latency,
   ...(access?{http:access}:{}),
   url:direct?s.url:`magnet:?xt=urn:btih:${infoHash}`,infoHash,fileIdx,
   addonStream:{...(s.infoHash!==undefined?{infoHash:s.infoHash}:{}),...(s.url!==undefined?{url:s.url}:{}),...(s.fileIdx!==undefined?{fileIdx:s.fileIdx}:{})},
   kind:direct?(access?.format==="hls"||access?.format==="dash"?access.format:kindOf(s.url)):"torrent",availability:direct?"direct":metadata.seeders?"peers":"unknown",
   subtitles:[...(s.subtitles||[]),...externalSubs].flatMap((t:any)=>{try{httpUrl(t.url);return [{url:t.url,lang:t.lang||"und",label:t.lang||"Subtítulo"}]}catch{return []}})
 }];
}
const PROWLARR_RESULT_LIMIT=120;
const PROWLARR_METADATA_LIMIT=6;

function cleanSearchTitle(title:string){
  const clean=title.replace(/\s*[(\[]\s*(?:19|20)\d{2}\s*[)\]]\s*$/,"")
    .replace(/\s+(?:19|20)\d{2}\s*$/,"")
    .normalize("NFKD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
  return clean||title;
}

function magnetHash(value: string): string | undefined {
  if (/^[a-f0-9]{40}$/i.test(value)) return value.toLowerCase();
  if (!/^[a-z2-7]{32}$/i.test(value)) return undefined;
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const decoded=Buffer.alloc(20);
  let bits=0, pending=0, index=0;
  for(const char of value.toUpperCase()){
    pending=(pending<<5)|alphabet.indexOf(char);
    bits+=5;
    if(bits>=8){
      bits-=8;
      decoded[index++]=(pending>>bits)&255;
    }
  }
  return decoded.toString("hex");
}

async function readProviderBytes(response:Response,limit:number){
  const reader=response.body?.getReader();
  if(!reader)return null;
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const part=await reader.read();
      if(part.done)break;
      size+=part.value.length;
      if(size>limit)throw new Error("La respuesta del proveedor excedió el límite");
      chunks.push(part.value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks);
}

async function configuredJson(url:URL,headers:Record<string,string>,signal:AbortSignal){
  const response=await fetch(url,{headers,signal,redirect:"error"});
  if(!response.ok){void response.body?.cancel().catch(()=>{});throw new ProviderHttpError(response.status,undefined,retryAfter(response.headers.get("retry-after")));}
  const bytes=await readProviderBytes(response,2_000_000);
  return bytes?JSON.parse(bytes.toString("utf8")):null;
}

function torrentMetadata(bytes:Buffer){
  let offset=0;
  let hash:string|undefined;
  const trackers:string[]=[];
  function readString(){
    const colon=bytes.indexOf(58,offset);
    const length=colon>=offset&&colon-offset<=8?bytes.toString("ascii",offset,colon):"";
    if(!/^\d+$/.test(length))throw new Error("Cadena bencode inválida");
    offset=colon+1+Number(length);
    if(offset>bytes.length)throw new Error("Torrent truncado");
    return bytes.subarray(colon+1,offset);
  }
  function skip(depth:number,readTrackers=false){
    if(depth>40)throw new Error("Torrent demasiado anidado");
    const type=bytes[offset];
    if(type===100||type===108){
      offset++;
      while(bytes[offset]!==101){
        if(type===100)readString();
        skip(depth+1,readTrackers&&type===108);
      }
      offset++;
    }else if(type===105){
      const end=bytes.indexOf(101,offset+1);
      if(end<0)throw new Error("Entero bencode inválido");
      offset=end+1;
    }else{
      const value=readString();
      if(readTrackers&&trackers.length<20)trackers.push(value.toString("utf8"));
    }
  }
  if(bytes[offset++]!==100)return null;
  while(bytes[offset]!==101){
    const key=readString().toString("ascii");
    const start=offset;
    skip(0,key==="announce"||key==="announce-list");
    if(key==="info"&&bytes[start]===100){
      if(hash)return null;
      hash=createHash("sha1").update(bytes.subarray(start,offset)).digest("hex");
    }
  }
  return hash?{hash,trackers}:null;
}

function magnetMetadata(link:string){
  if(!/^magnet:/i.test(link))return null;
  const magnet=URL.parse(link);
  const hash=magnet?.searchParams.getAll("xt").map(value=>/^urn:btih:(.+)$/i.exec(value)?.[1]).map(value=>magnetHash(value||"")).find(Boolean);
  return hash?{hash,trackers:magnet?.searchParams.getAll("tr")||[]}:null;
}

async function prowlarrTorrent(link:string,base:URL,indexerId:number,signal:AbortSignal){
  const target=URL.parse(link,base);
  const path=base.pathname.replace(/\/$/,"")+`/${indexerId}/download`;
  if(!target||target.origin!==base.origin||target.pathname!==path||target.username||target.password)return null;
  const response=await fetch(target,{redirect:"manual",signal:AbortSignal.any([signal,AbortSignal.timeout(3000)])});
  try{
    if(response.status>=300&&response.status<400)return magnetMetadata(response.headers.get("location")||"");
    if(!response.ok)return null;
    const bytes=await readProviderBytes(response,2_000_000);
    return bytes?torrentMetadata(bytes):null;
  }finally{
    if(!response.bodyUsed)await response.body?.cancel().catch(()=>{});
  }
}

export class ConfiguredProvider implements Provider {
  constructor(private config:ProviderConfig){}
  async resolve(q:ResolveRequest,partial?: (sources:Source[])=>void,parent?:AbortSignal):Promise<Source[]>{
    const base=httpUrl(this.config.url);
    const headers:Record<string,string>={Accept:"application/json"};
    const deadline=AbortSignal.timeout(this.config.kind==="prowlarr"?44000:14000);
    const signal=parent?AbortSignal.any([parent,deadline]):deadline;
    if(this.config.kind==="prowlarr")return this.resolveProwlarr(q,base,headers,signal,partial);
    const numbering=q.numbering?.current??(q.numbering?await Promise.race([
      q.numbering.pending,new Promise<null>(resolve=>setTimeout(()=>resolve(null),400)),
    ]):null);
    const data=await configuredJson(catalogLookup(base,q,numbering?.titles,numbering?.absolute),headers,signal);
    if(data?.key!==q.key)throw new Error("El catálogo HTTP devolvió otro título o episodio");
    return (data.streams||[]).slice(0,40).flatMap((s:any,i:number)=>normalizeAddonStream(s,this.config,i,0,[],data.renewal==="catalog-resolve-v1"));
  }

  async renew(mediaKey:string,resourceId:string,signal:AbortSignal):Promise<Source|null>{
    if(this.config.kind!=="catalog-http"||!this.config.enabled)return null;
    const target=httpUrl(this.config.url);
    target.searchParams.set("key",mediaKey);
    target.searchParams.set("refresh","1");
    target.searchParams.set("resource",resourceId);
    const data=await configuredJson(target,{Accept:"application/json"},signal);
    if(data?.key!==mediaKey||data.renewal!=="catalog-resolve-v1"||!Array.isArray(data.streams))return null;
    const exact=data.streams.filter((item:any)=>item?.resourceId===resourceId);
    if(exact.length!==1)return null;
    const [source]=normalizeAddonStream(exact[0],this.config,0,0,[],true);
    return source?.http?.renewal==="catalog-resolve-v1"?source:null;
  }

  private async resolveProwlarr(q:ResolveRequest,base:URL,headers:Record<string,string>,signal:AbortSignal,partial?: (sources:Source[])=>void){
    const key=secret("PROWLARR_API_KEY");
    if(!key)throw new Error("Configura PROWLARR_API_KEY en secrets.env");
    headers["X-Api-Key"]=key;
    const endpoint=(resource:string)=>{
      const url=new URL(base);
      url.pathname=base.pathname.replace(/\/$/,"")+"/api/v1/"+resource;
      url.search="";
      return url;
    };
    const indexers=await configuredJson(endpoint("indexer"),headers,AbortSignal.any([signal,AbortSignal.timeout(4000)]));
    if(!Array.isArray(indexers))throw new Error("Prowlarr no devolvió una lista de indexadores");
    const enabled=indexers.filter(x=>x.enable&&x.protocol==="torrent"&&Number.isSafeInteger(x.id))
      .map(x=>({id:x.id as number,name:String(x.name||""),tagged:Array.isArray(x.tags)&&x.tags.length>0,bridged:x.implementation==="Torznab",
        categories:Array.isArray(x.capabilities?.categories)?x.capabilities.categories.map((category:{id:number})=>category.id) as number[]:[]}))
      .filter(indexer=>!indexer.categories.length||indexer.categories.some(category=>
        Math.floor(category/1000)===(q.type==="tv"?5:2)||category===8000))
      .sort((a,b)=>Number(a.tagged)-Number(b.tagged));
    if(!enabled.length)return [];

    const episode=q.type==="tv"&&q.season!==undefined&&q.episode!==undefined
      ?` S${String(q.season).padStart(2,"0")}E${String(q.episode).padStart(2,"0")}`:"";
    const language=trackLanguage(q.preferredLanguage);
    const identity=lookupReleaseIdentity(q);
    let knownIdentity:Awaited<typeof identity>=null;
    void identity.then(value=>{knownIdentity=value;});
    const titles=searchTitles({...q,preferredLanguage:language==="und"?undefined:language});
    const baseTitle=q.title||q.imdb||q.key;
    const spanishTracker=(name:string)=>/^(divxtotal|mejortorrent|dontorrent|elitetorrent|subtorrent)$/i.test(name);
    const international=enabled.filter(i=>!spanishTracker(i.name)&&!i.tagged).sort((a,b)=>
      Number(/knaben|torrentgalaxy/i.test(b.name))-Number(/knaben|torrentgalaxy/i.test(a.name)));
    const localTitles=language.startsWith("es")?titles:searchTitles({...q,preferredLanguage:"es-419"});
    const primary=enabled.map(indexer=>({indexer,title:spanishTracker(indexer.name)?
      localTitles.then(t=>t.localized):Promise.resolve(baseTitle),keyword:""}));
    const canonicalTitle=Promise.race([identity.then(value=>value?.title||titles.then(t=>t.original)),titles.then(t=>knownIdentity?.title||t.original)]);
    const directed=[
      ...languageSearchWords(language).slice(0,3).flatMap((keyword,i)=>{
        const indexer=international[i%international.length];
        return indexer?[{indexer,title:titles.then(t=>t.original),keyword}]:[];
      }),
      ...international.slice(0,2).map(indexer=>({indexer,title:canonicalTitle,keyword:""})),
    ];
    const jobs=language==="und"?[...primary,...directed.slice(-2)]:[...primary.slice(0,1),...directed.slice(0,3),...primary.slice(1,3),...directed.slice(3),...primary.slice(3)];
    const queried=new Set<string>();
    const sources:Source[]=[];
    const checked=new Map<string,Promise<Source|null>>();
    const releaseKey=(source:Source)=>source.infoHash+":"+source.name;
    const ranked=()=>rankSources(sources,q.maxQuality,q.preferredLanguage,q.type).slice(0,PROWLARR_RESULT_LIMIT);
    let successful=0;
    let lastError:unknown;
    try{
      await collectBounded(jobs,async({indexer:{id:indexerId,name,tagged,bridged},title,keyword},task)=>{
        try{
          const resolvedTitle=await title;
          const episodic=q.type==="tv"&&q.season!==undefined&&q.episode!==undefined;
          const localSeason=spanishTracker(name)&&episodic;
          const absolute=q.numbering?.current?.absolute;
          const suffix=localSeason?` Temporada ${q.season}`:absolute?` ${absolute}`:episode;
          const query=(resolvedTitle+suffix+(keyword?" "+keyword:"")).trim();
          const request=async(text:string,timeout:number)=>{
            const queryKey=indexerId+":"+text.toLowerCase();
            if(queried.has(queryKey)||task.aborted)return undefined;
            queried.add(queryKey);
            const url=endpoint("search");
            url.searchParams.set("query",text);
            url.searchParams.set("type","search");
            url.searchParams.set("indexerIds",String(indexerId));
            url.searchParams.set("limit",String(PROWLARR_RESULT_LIMIT));
            const data=await configuredJson(url,headers,AbortSignal.any([task,AbortSignal.timeout(timeout)]));
            if(!Array.isArray(data))throw new Error("Prowlarr devolvió un resultado inválido");
            successful++;
            return data;
          };
          const budget=tagged||bridged?35000:9000;
          const first=await request(query,budget);
          if(!first)return;
          const compatible=(rows:any[])=>episodic?rows.filter(row=>typeof row?.title==="string"&&
            compatibleRelease(row.title,q.season!,q.episode!,q.numbering?.current)):rows;
          const excludeWrong=(rows:any[])=>!episodic?rows:rows.filter(row=>typeof row?.title==="string"&&
            !explicitlyWrongEpisode(row.title,q.season!,q.episode!,q.numbering?.current));
          let data=localSeason?compatible(first):excludeWrong(first);
          let packSearch=localSeason;
          if(!data.length){
            const clean=cleanSearchTitle(resolvedTitle);
            const retried=await request(clean+suffix,Math.min(budget,9500))||[];
            data=localSeason?compatible(retried):excludeWrong(retried);
            if(!data.length&&episodic&&!keyword){
              const numbering=q.numbering?.current??(q.episode!>=100&&q.numbering?await Promise.race([
                q.numbering.pending,new Promise<null>(resolve=>setTimeout(()=>resolve(null),650)),
              ]):null);
              if(numbering?.absolute){
                const alias=numbering.titles[0]||clean;
                data=compatible(await request(`${alias} ${numbering.absolute}`,9500)||[]);
                if(!data.length&&absolute)data=compatible(await request(clean+episode,9500)||[]);
                const arc=numbering.arcs.find(item=>item.season===q.season);
                if(!data.length&&arc)data=compatible(await request(`${alias} ${arc.name}`,9500)||[]);
              }
              const seasonQuery=localSeason?`${clean} ${q.season}ª Temporada`:`${clean} Season ${q.season}`;
              if(!data.length)data=compatible(await request(seasonQuery,9500)||[]);
              if(!data.length)data=compatible(await request(clean,9500)||[]);
              packSearch=true;
            }
          }
          const downloads:{title:string;downloadUrl:string;seeders?:number;size?:number}[]=[];
          const append=(row:{title:string;seeders?:number;size?:number},hash:string,trackers:string[])=>{
            const validTrackers=trackers.filter(value=>/^(udp|https?):\/\//i.test(value)&&value.length<=500).slice(0,20);
            const [source]=normalizeAddonStream({infoHash:hash,title:row.title,seeders:row.seeders,size:row.size,sources:validTrackers.map(value=>"tracker:"+value)},this.config,sources.length);
            if(!source)return undefined;
            return {...source,...(name?{provider:name}:{}),...(spanishTracker(name)?{audioHint:"es"}:{}),
              ...(packSearch?{episodePack:true}:{}),episodeNumbering:q.numbering?.current};
          };
          const batch:Source[]=[];
          for(const row of data.slice(0,PROWLARR_RESULT_LIMIT)){
            if(!row||typeof row.title!=="string"||row.protocol&&row.protocol!=="torrent")continue;
            const magnet=[row.magnetUrl,row.downloadUrl].filter(value=>typeof value==="string").map(magnetMetadata).find(Boolean);
            const hash=magnetHash(String(row.infoHash||""))||magnet?.hash;
            if(hash){const source=append(row,hash,magnet?.trackers||[]);if(source)batch.push(source);}
            else if(typeof row.downloadUrl==="string")downloads.push(row);
          }
          const validate=async(source:Source)=>{
            const key=releaseKey(source);
            let check=checked.get(key);
            if(!check){
              check=inspectRelease(q,source,knownIdentity,task);
              checked.set(key,check);
            }
            const accepted=await check;
            if(accepted)sources.push({...source,quality:accepted.quality,edition:accepted.edition,identityMatched:accepted.identityMatched,id:`${this.config.id}:${sources.length}`});
          };
          const ordered=rankSources(batch,q.maxQuality,q.preferredLanguage,q.type);
          await collectBounded(ordered.slice(0,4),validate,{signal:task,concurrency:2});
          sources.push(...ordered.slice(4).map((source,i)=>({...source,id:`${this.config.id}:${sources.length+i}`})));
          if(sources.length)partial?.(ranked());
          const candidates=downloads
            .map(row=>({row,source:{...sourceMetadata(row),id:"",url:"",name:row.title,kind:"torrent" as const,provider:this.config.name,priority:this.config.priority}}))
            .sort((a,b)=>compareSources(a.source,b.source,q.type,q.maxQuality,q.preferredLanguage))
            .slice(0,PROWLARR_METADATA_LIMIT);
          await collectBounded(candidates,async({row},downloadSignal)=>{
            try{
              const meta=await prowlarrTorrent(row.downloadUrl,base,indexerId,downloadSignal);
              if(meta){const source=append(row,meta.hash,meta.trackers);if(source){await validate(source);partial?.(ranked());}}
            }catch{/* An unavailable torrent file does not discard the other releases. */}
          },{signal:task,concurrency:2});
        }catch(error){lastError=error;}
      },{signal,concurrency:4});
    }catch(error){lastError=error;}
    if(!successful&&lastError)throw lastError;
    return ranked();
  }
}
export async function resolveSources(q: ResolveRequest, onPartial?: (result: {sources: Source[]; errors: {provider:string;message:string}[]}) => void, signal?:AbortSignal) {
  const started=performance.now();
  if(q.type==="tv"&&q.season!==undefined&&q.episode!==undefined){
    const id=Number(q.tmdbId??q.key.split(":")[1]);
    const current=knownEpisodeNumbering(id,q.season,q.episode);
    const numbering:NonNullable<ResolveRequest["numbering"]>={current,pending:loadEpisodeNumbering(id,q.season,q.episode)};
    void numbering.pending.then(value=>{if(value){
      numbering.current=value.absolute||!current?value:{...current,titles:[...new Set([...current.titles,...value.titles])],providers:value.providers};
      void loadOfficialTvdbOrder(id,numbering.current);
    }});
    q={...q,numbering};
  }
  if(q.preferredLanguage)q={...q,preferredLanguage:trackLanguage(q.preferredLanguage)};
  const lists = new Map<string, Source[]>();
  const health=providerHealth();
  const observed=new Map<string,Source["playbackHealth"]>();
  let reportedFirst=false;
  const errors: {provider:string;message:string}[] = [];
  const result = () => {
    const start=performance.now();
    const sources=rankSources([...lists.values()].flat().filter(source=>{
      if(q.type!=="tv"||q.season===undefined||q.episode===undefined)return true;
      const names=[source.name,source.filename||""];
      if(names.some(name=>conflictsWithSeries(name,Number(q.tmdbId??q.key.split(":")[1]),q.season)))return false;
      if(source.filename&&matchesEpisodeFile(source.filename,q.season,q.episode,q.numbering?.current))return true;
      return !names.some(name=>explicitlyWrongEpisode(name,q.season,q.episode,q.numbering?.current));
    }).map(source=>{
      const provider=source.http?.providerId;
      if(provider&&!observed.has(provider))observed.set(provider,health?.playbackProfile(provider));
      return {...source,episodeNumbering:q.numbering?.current??source.episodeNumbering,playbackHealth:provider?observed.get(provider):undefined};
    }), q.maxQuality, q.preferredLanguage, q.type);
    webDiagnostic("source-normalization-and-filter",{operationId:q.operationId,count:sources.length,ms:performance.now()-start});
    if(!reportedFirst&&sources.length){
      reportedFirst=true;
      webDiagnostic("sources-first",{operationId:q.operationId,count:sources.length,ms:Math.round(performance.now()-started)});
    }
    return {sources,errors:[...errors]};
  };
  const enabled=(await getProviders()).filter(c=>c.enabled&&(c.id===libraryId||
    c.url&&(c.kind!=="direct"||c.mediaKey===q.key)));
  const searchTimes = health?.searchTimes();
  enabled.sort((a,b)=>b.priority-a.priority || (searchTimes?.get(a.id)??1500)-(searchTimes?.get(b.id)??1500));
  const warm = new Set<string>();
  for (const provider of enabled) {
    if (provider.kind!=="stremio" && provider.kind!=="catalog-http" && provider.kind!=="nuvio-plugin") continue;
    const cached = lookupCache.read(provider, q);
    if (!cached) continue;
    const sources = cached.sources.filter(source => {
      if (!source.http) return true;
      const state = health?.known(q.key, source)?.state;
      return state!=="gone" && state!=="restricted" && state!=="incompatible";
    });
    if (sources.length) lists.set(provider.id, sources);
    if (cached.fresh && sources.length===cached.sources.length) warm.add(provider.id);
  }
  if (lists.size) onPartial?.(result());
  const lane=(c:ProviderConfig)=>c.kind==="direct"?"local":
    c.kind==="catalog-http"||/· HTTP/.test(c.name)?"http":
    c.kind==="nuvio-plugin"?"nuvio":c.kind==="stremio"?"addon":"other";
  const resolve=async (c:ProviderConfig,task:AbortSignal)=>{
    const start=performance.now();
    let count=0;
    let outcome="ok";
    const isHttp=lane(c)!=="other"&&c.id!==libraryId;
    if(isHttp&&(health?.state(c.id,"search")?.wait_until||0)>Date.now()){
      webDiagnostic("provider-search",{operationId:q.operationId,origin:c.id,count,outcome:"cooldown"});
      return;
    }
    const update = (sources: Source[]) => {
      task.throwIfAborted();
      lists.set(c.id, sources);
      onPartial?.(result());
    };
    try {
      const adapter=providerFactories[c.kind](c);
      const sources=await providerDiagnostics.run({operationId:q.operationId,origin:c.id},
        ()=>adapter.resolve(q, update,task));
      const unavailable=adapter instanceof StremioProvider&&adapter.unavailable;
      task.throwIfAborted();
      if(!unavailable && (c.kind==="stremio" || c.kind==="catalog-http" || c.kind==="nuvio-plugin"))lookupCache.write(c,q,sources);
      count=sources.length;
      if(isHttp){
        health?.observe(c.id,"search",unavailable?"temporary":"ok");
        const direct=sources.filter(s=>s.http);
        if(direct.length)health?.metric(c.id,"found",{count:direct.length});
        health?.metric(c.id,"search",{ms:performance.now()-start});
      }
      update(sources);
      for(const [candidate,source] of sources.entries())webDiagnostic("source-candidate",{operationId:q.operationId,
        origin:c.id, candidate:candidate+1, infoHash:source.infoHash, languages:source.languages, seeders:source.seeders,transport:source.kind,
        edition:/director/i.test(source.edition||"")?"directors-cut":/extended/i.test(source.edition||"")?"extended":source.edition?"other":undefined,
        outcome:"returned"});
    } catch(e) {
      outcome=signal?.aborted?"cancelled":"error";
      if(isHttp&&outcome!=="cancelled"){
        const status=e instanceof ProviderHttpError?e.status:0;
        const reason=status===429?"rate":[401,403].includes(status)?"access":
          (temporaryProviderFailure(e)||status>=500)?"temporary":"hard";
        health?.observe(c.id,"search",reason,{retryMs:e instanceof ProviderHttpError?e.retryMs:undefined});
        health?.metric(c.id,"search",{ms:performance.now()-start});
      }
      errors.push({provider:c.name, message:e instanceof Error ? e.message : "Error del proveedor"});
    } finally {
      webDiagnostic("provider-search",{operationId:q.operationId,origin:c.id,count,outcome,ms:Math.round(performance.now()-start)});
    }
  };
  const pool=createPool(6,name=>name==="local"?1:name==="nuvio"?2:3);
  const origin=q.localOrigin;
  const personal=origin?jellyfinSources(q,origin,signal).then(sources=>{
    if(!signal?.aborted&&sources.length){lists.set("jellyfin-library",sources);onPartial?.(result());}
  }).catch(()=>{
    if(!signal?.aborted)errors.push({provider:"Jellyfin",message:"La biblioteca no respondió a tiempo o su configuración es inválida."});
  }):undefined;
  const plex=origin?plexSources(q,origin,signal).then(sources=>{
    if(!signal?.aborted&&sources.length){lists.set("plex-library",sources);onPartial?.(result());}
  }).catch(()=>{
    if(!signal?.aborted)errors.push({provider:"Plex",message:"No se pudo consultar la biblioteca Plex conectada."});
  }):undefined;
  await Promise.all([personal,plex,collectBounded(enabled.filter(provider=>!warm.has(provider.id)),resolve,{signal,pool,lane})]);
  const final=result();
  webDiagnostic("sources-resolved",{operationId:q.operationId,count:final.sources.length,ms:Math.round(performance.now()-started),rssMiB:Math.round(process.memoryUsage.rss()/1048576)});
  return final;
}
export const providerFactories: Record<
  ProviderConfig["kind"],
  (config: ProviderConfig) => Provider
> = {
  direct: (c) => new DirectProvider(c),
  prowlarr: (c) => new ConfiguredProvider(c),
  'catalog-http': (c) => new ConfiguredProvider(c),
  stremio: (c) => new StremioProvider(c),
  "nuvio-plugin": c=>({resolve:async (query,partial,signal)=>{
    const started=performance.now();
    const normalize=(streams:Awaited<ReturnType<typeof nuvioPluginStreams>>)=>
      streams.flatMap((stream,index)=>normalizeAddonStream(stream,c,index,Math.round(performance.now()-started)));
    const streams=await nuvioPluginStreams(c,query,signal,rows=>partial?.(normalize(rows)));
    return normalize(streams);
  }}),
  realdebrid: (c) => new DebridProvider(c),
  alldebrid: (c) => new DebridProvider(c),
};
export async function debrid(kind: "realdebrid" | "alldebrid", link: string) {
  httpUrl(link);
  const token =
    kind === "realdebrid"
      ? secret("REAL_DEBRID_TOKEN")
      : secret("ALLDEBRID_TOKEN");
  if (!token)
    throw new Error(
      `Configura ${kind === "realdebrid" ? "REAL_DEBRID_TOKEN" : "ALLDEBRID_TOKEN"} en el servidor`,
    );
  const response =
    kind === "realdebrid"
      ? await fetch("https://api.real-debrid.com/rest/1.0/unrestrict/link", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: new URLSearchParams({ link }),
          signal: AbortSignal.timeout(10000),
        })
      : await fetch(
          `https://api.alldebrid.com/v4/link/unlock?agent=multiverso&link=${encodeURIComponent(link)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(10000),
          },
        );
  if (!response.ok) throw new Error(`Debrid respondió ${response.status}`);
  const data = await response.json();
  const url = kind === "realdebrid" ? data.download : data.data?.link;
  if (!url) throw new Error("El servicio no devolvió un enlace reproducible");
  httpUrl(url);
  return url;
}
