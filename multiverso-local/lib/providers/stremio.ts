import {createHash} from "node:crypto";
import {webStreamrMbgDefault} from "../default-providers";
import {cached} from "../db";
import {providerJson,ProviderHttpError} from "../security";
import {supports,resourceUrl} from "../stremio";
import {knownImdbEpisodeSuffix} from "../episode-numbering";
import {compatibleRelease,conflictsWithSeries,explicitlyWrongEpisode,matchesEpisodeFile} from "../../desktop/app/episode-file.cjs";
import type {ProviderConfig,Source} from "../types";
import type {Provider,ResolveRequest} from "./types";
import {normalizeAddonStream} from "./addon-stream";
import {temporaryProviderFailure} from "./http";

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
