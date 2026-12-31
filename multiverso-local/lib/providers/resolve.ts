import {downloadProvider,downloadableSource} from "../luma/download-sources";
import {getProviders} from "../default-providers";
import {providerHealth} from "../db";
import {ProviderHttpError} from "../security";
import {collectBounded,createPool} from "../racing.cjs";
import {trackLanguage} from "../track-language.cjs";
import {knownEpisodeNumbering,loadEpisodeNumbering,loadOfficialTvdbOrder} from "../episode-numbering";
import {webDiagnostic,providerDiagnostics} from "../web-diagnostics";
import {conflictsWithSeries,explicitlyWrongEpisode,matchesEpisodeFile} from "../../desktop/app/episode-file.cjs";
import {jellyfinSources} from "../jellyfin-playback";
import {plexSources} from "../plex";
import {libraryId} from "../open-media";
import {createSourceLookupCache} from "../source-lookup-cache";
import {nuvioPluginStreams} from "../luma/nuvio-plugins";
import type {ProviderConfig,Source} from "../types";
import type {Provider,ResolveRequest} from "./types";
import {temporaryProviderFailure} from "./http";
import {rankSources} from "./source-ranking";
import {normalizeAddonStream} from "./addon-stream";
import {StremioProvider} from "./stremio";
import {ConfiguredProvider} from "./configured";
import {DirectProvider,DebridProvider} from "./direct";

const lookupCache=createSourceLookupCache();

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
      if(q.purpose==="download"&&!downloadableSource(source))return false;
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
  const enabled=(await getProviders()).filter(c=>c.enabled&&(q.purpose!=="download"||downloadProvider(c))&&(c.id===libraryId||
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
  const origin=q.purpose==="download"?undefined:q.localOrigin;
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
