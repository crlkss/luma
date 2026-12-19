import {createHash} from "node:crypto";
import {secret} from "../runtime-env";
import {sourceMetadata} from "../source-metadata";
import {compareSources} from "../source-ranking";
import {collectBounded} from "../racing.cjs";
import {languageSearchWords} from "../language-search";
import {trackLanguage} from "../track-language.cjs";
import {tmdb} from "../tmdb";
import {inspectRelease,lookupReleaseIdentity} from "../servarr";
import {compatibleRelease,explicitlyWrongEpisode} from "../../desktop/app/episode-file.cjs";
import type {ProviderConfig,Source} from "../types";
import type {ResolveRequest} from "./types";
import {normalizeAddonStream} from "./addon-stream";
import {configuredJson,readProviderBytes} from "./http";
import {rankSources} from "./source-ranking";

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

export async function resolveProwlarr(config:ProviderConfig,q:ResolveRequest,base:URL,headers:Record<string,string>,signal:AbortSignal,partial?: (sources:Source[])=>void){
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
          const [source]=normalizeAddonStream({infoHash:hash,title:row.title,seeders:row.seeders,size:row.size,sources:validTrackers.map(value=>"tracker:"+value)},config,sources.length);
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
          if(accepted)sources.push({...source,quality:accepted.quality,edition:accepted.edition,identityMatched:accepted.identityMatched,id:`${config.id}:${sources.length}`});
        };
        const ordered=rankSources(batch,q.maxQuality,q.preferredLanguage,q.type);
        await collectBounded(ordered.slice(0,4),validate,{signal:task,concurrency:2});
        sources.push(...ordered.slice(4).map((source,i)=>({...source,id:`${config.id}:${sources.length+i}`})));
        if(sources.length)partial?.(ranked());
        const candidates=downloads
          .map(row=>({row,source:{...sourceMetadata(row),id:"",url:"",name:row.title,kind:"torrent" as const,provider:config.name,priority:config.priority}}))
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
