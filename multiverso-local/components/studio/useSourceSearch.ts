import {useEffect,useRef} from "react";
import {identity as httpIdentity} from "@/lib/http-source.cjs";
import {mediaKey,type Episode,type Media,type Source} from "@/lib/types";
import {episodeHasAired} from "../episode-refresh";
import {readSeriesTracks} from "../series-tracks";
import {readTrackSettings,resolveTrackSettings} from "../TrackSettings";
import {currentSources,resolveFast,type SourceRequest} from "./client";

type WarmSearch={
  key:string;
  expires:number;
  available:Source[];
  abort:AbortController;
  promise:ReturnType<typeof resolveFast>;
  notify?:(sources:Source[])=>void;
};
type Options={profile:string;selected:Media|null;season:number;playing:{key:string}|null};

export function mergeDiscoveredSources(old:Source[],updated:Source[],web:boolean){
  const sameSource=(a:Source,b:Source)=>a.id===b.id||
    Boolean(a.url&&b.url&&httpIdentity(a)===httpIdentity(b)&&a.fileIdx===b.fileIdx&&(!web||
      (a.providerId??a.provider)===(b.providerId??b.provider)&&a.quality===b.quality));
  return [
    ...old.map(source=>{
      const fresh=updated.find(item=>sameSource(source,item));
      return fresh?{...fresh,id:source.id}:source;
    }),
    ...updated.filter(item=>!old.some(source=>sameSource(source,item))),
  ];
}

export function useSourceSearch({profile,selected,season,playing}:Options){
  const detailSources=useRef<WarmSearch|null>(null);
  const episodeIntent=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);

  function targetAudio(m:Media,key:string){
    const saved=readSeriesTracks(profile,key);
    if(saved.audioLanguage||saved.audio?.language)return saved.audioLanguage||saved.audio?.language;
    const settings=readTrackSettings(profile).audio;
    return resolveTrackSettings(settings,m.originalLanguage)[0];
  }

  function cancelSourceWarmup(){
    detailSources.current?.abort.abort();
    detailSources.current=null;
  }

  useEffect(()=>{
    if(!selected&&!detailSources.current?.notify){
      cancelSourceWarmup();
    }
    return ()=>clearTimeout(episodeIntent.current);
  },[selected,season,playing]);
  function warmDetail(item:Media,candidate?:Episode){
    if(!item.imdb)return;
    const s=candidate?.season_number,ep=candidate?.episode_number;
    const key=mediaKey(item,s,ep);
    const preferredLanguage=targetAudio(item,key);
    const searchKey=key+":"+preferredLanguage;
    if(detailSources.current?.key===searchKey&&detailSources.current.expires>Date.now())return;
    detailSources.current?.abort.abort();
    const abort=new AbortController();
    const entry:WarmSearch={key:searchKey,abort,expires:Date.now()+45_000,available:[],promise:resolveFast({key,type:item.type,imdb:item.imdb,tmdbId:item.tmdbId,title:item.title,year:Number(item.year)||undefined,alternateTitles:item.originalTitle?[item.originalTitle]:undefined,season:s,episode:ep,maxQuality:1080,preferredLanguage},sources=>{
      entry.available=sources;
      entry.notify?.(sources);
    },abort.signal)};
    detailSources.current=entry;
    void entry.promise.catch(()=>{if(detailSources.current===entry)detailSources.current=null;});
  }
  function planEpisodeSearch(item:Media,episode:Episode){
    if(!episodeHasAired(episode))return;
    clearTimeout(episodeIntent.current);
    episodeIntent.current=setTimeout(()=>warmDetail(item,episode),250);
  }

  async function resolveWarmedSources(request:SourceRequest,onSources:(sources:Source[])=>void,signal:AbortSignal){
    const warmed=detailSources.current;
    if(!warmed||warmed.key!==request.key+":"+request.preferredLanguage||warmed.expires<=Date.now()){
      warmed?.abort.abort();
      return resolveFast(request,onSources,signal);
    }
    warmed.notify=onSources;
    const abortWarmup=()=>warmed.abort.abort();
    signal.addEventListener("abort",abortWarmup,{once:true});
    onSources(currentSources(warmed.available));
    try{
      const result=await Promise.race([
        warmed.promise,
        new Promise<never>((_,reject)=>{
          if(signal.aborted)reject(signal.reason);
          else signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
        }),
      ]).catch(error=>{
        if(signal.aborted)throw signal.reason;
        return resolveFast(request,onSources,signal);
      });
      const sources=currentSources(result.sources);
      return !sources.length&&!signal.aborted?await resolveFast(request,onSources,signal):{...result,sources};
    }finally{
      signal.removeEventListener("abort",abortWarmup);
      if(warmed.notify===onSources)warmed.notify=undefined;
    }
  }

  return {targetAudio,episodeIntent,warmDetail,planEpisodeSearch,cancelSourceWarmup,resolveWarmedSources};
}
