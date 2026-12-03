import {contract} from "./http-source.cjs";
import {jellyfinId,jellyfinRequest,jellyfinSignature,loadLibrary,readJellyfinConfig,type Jellyfin} from "./jellyfin";
import type {ResolveRequest} from "./luma/connect";
import {trackLanguage} from "./track-language.cjs";
import type {Source} from "./types";

const providerId="jellyfin-library";
const bucket=15*60_000;
type JellyfinStream={Type:string;Index:number;Language?:string;DisplayTitle?:string;Height?:number;Codec?:string;IsExternal?:boolean};
type JellyfinEdition={Id:string;Size?:number;Name?:string;Container?:string;Protocol?:string;MediaStreams?:JellyfinStream[]};
const textSubtitles=new Set(["srt","subrip","ass","ssa","vtt","webvtt","smi","ttml"]);

function localUrl(origin:string,server:Jellyfin,item:string,edition:string,track?:number){
  const expires=Math.floor(Date.now()/bucket)*bucket+8*60*60_000;
  const value=[item,edition,track??"video",expires].join(".");
  const url=new URL("/api/jellyfin-playback",origin);
  url.searchParams.set("asset",value+"."+jellyfinSignature(server,"playback",value));
  return url.href;
}

async function records<T>(server:Jellyfin,path:string,params:Record<string,string>,signal:AbortSignal){
  const response=await jellyfinRequest(server,path,params,signal);
  if(!response.ok){await response.body?.cancel();throw new Error("Jellyfin no devolvió los datos de reproducción.");}
  return await response.json() as T;
}

export async function jellyfinSources(query:ResolveRequest,origin:string,parent?:AbortSignal):Promise<Source[]>{
  const server=readJellyfinConfig();
  if(!server)return [];
  const [,tmdb]=query.key.split(":");
  if(query.type==="tv"&&(query.season===undefined||query.episode===undefined))return [];
  parent?.throwIfAborted();
  const signal=parent?AbortSignal.any([parent,AbortSignal.timeout(4500)]):AbortSignal.timeout(4500);
  // The shared index may warm in the background. This title's lookup has its own deadline.
  const index=await new Promise<Awaited<ReturnType<typeof loadLibrary>>>((resolve,reject)=>{
    const cancel=()=>reject(signal.reason);
    signal.addEventListener("abort",cancel,{once:true});
    loadLibrary(server).then(resolve,reject).finally(()=>signal.removeEventListener("abort",cancel));
  });
  const ids=[...new Set([...(index.get(`${query.type}:${tmdb}`)??[]),
    ...(query.imdb?index.get(`${query.type}:${query.imdb}`)??[]:[])])].slice(0,4);
  const batches=await Promise.allSettled(ids.map(async id=>{
    let items=[id];
    if(query.type==="tv"){
      const {Items=[]}=await records<{Items?:{Id:string;IndexNumber:number;ParentIndexNumber:number}[]}>(server,
        `Shows/${id}/Episodes`,{season:String(query.season),enableImages:"false",enableUserData:"false"},signal);
      items=Items.filter(item=>item.IndexNumber===query.episode&&item.ParentIndexNumber===query.season&&jellyfinId.test(item.Id))
        .map(item=>item.Id).slice(0,2);
    }
    const editions=await Promise.all(items.map(async item=>{
      const {MediaSources=[]}=await records<{MediaSources?:JellyfinEdition[]}>(server,`Items/${item}/PlaybackInfo`,{},signal);
      return MediaSources.filter(edition=>jellyfinId.test(edition.Id)&&edition.Protocol==="File"&&
        edition.MediaStreams?.some(stream=>stream.Type==="Video")).slice(0,4).map(edition=>{
        const streams=edition.MediaStreams??[];
        const url=localUrl(origin,server,item,edition.Id);
        const id=`jellyfin:${item}:${edition.Id}`;
        return {id,url,name:edition.Name||query.title||"Biblioteca Jellyfin",provider:"Jellyfin · Mi biblioteca",
          kind:"http",priority:6,availability:"direct",identityMatched:true,sizeBytes:edition.Size,
          quality:Math.max(...streams.filter(track=>track.Type==="Video").map(track=>track.Height??0)),
          languages:[...new Set(streams.filter(track=>track.Type==="Audio").map(track=>trackLanguage(track.Language,track.DisplayTitle)))],
          subtitles:streams.filter(track=>track.Type==="Subtitle"&&track.IsExternal&&Number.isSafeInteger(track.Index)&&track.Index>=0&&
            textSubtitles.has(track.Codec?.toLowerCase()??"")).map(track=>({url:localUrl(origin,server,item,edition.Id,track.Index),
              lang:trackLanguage(track.Language,track.DisplayTitle),label:track.DisplayTitle||track.Language||"Jellyfin"})),
          http:contract(url,providerId,{allowPrivate:true,resourceId:id,format:edition.Container?.split(",")[0]}),
        } satisfies Source;
      });
    }));
    return editions.flat();
  }));
  signal.throwIfAborted();
  const sources=batches.flatMap(batch=>batch.status==="fulfilled"?batch.value:[]);
  if(ids.length&&!sources.length&&batches.every(batch=>batch.status==="rejected"))throw new Error("La biblioteca Jellyfin no respondió.");
  return sources;
}
