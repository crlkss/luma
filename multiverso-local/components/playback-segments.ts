"use client";

import {useEffect,useState} from "react";
import type {Episode,Media} from "@/lib/types";
import type {PlaybackSegments} from "@/lib/playback-segment-types";

export function usePauseEpisode(visible:boolean,playKey:string,initial?:Pick<Episode,"name"|"overview">){
 const [cached,setCached]=useState<{key:string;episode:Episode}>();
 const known=initial??(cached?.key===playKey?cached.episode:undefined);
 useEffect(()=>{
   const [type,id,season,episode]=playKey.split(":");
   if(!visible||known||type!=="tv"||!season||!episode||Number(id)>=1e12)return;
   const abort=new AbortController();
   void fetch("/api/season/"+encodeURIComponent(id)+"/"+encodeURIComponent(season),{signal:abort.signal})
     .then(async response=>{
       if(!response.ok)return;
       const data=await response.json() as {episodes?:Episode[]};
       const selected=data.episodes?.find(item=>item.episode_number===Number(episode));
       if(selected&&!abort.signal.aborted)setCached({key:playKey,episode:selected});
     }).catch(()=>{});
   return()=>abort.abort();
 },[visible,known,playKey]);
 return known;
}

export {NEXT_EPISODE_COUNTDOWN,episodeCue,playbackSkip} from "@/lib/luma/skip";

export function usePlaybackSegments(playKey:string,duration:number,media:Pick<Media,"imdb"|"genres"|"originalLanguage">) {
 const durationMs=Number.isFinite(duration)?Math.round(duration)*1000:0;
 const anime=(!media.originalLanguage||media.originalLanguage==="ja")&&!!media.genres?.includes(16);
 const [type,id,season,episode]=playKey.split(":");
 const numericId=Number(id);
 const tmdb=Number.isSafeInteger(numericId)&&numericId>0&&numericId<=999999999?id:undefined;
 const fallbackImdb=numericId>100_000_000_000&&numericId<110_000_000_000
   ? "tt"+String(numericId-100_000_000_000).padStart(7,"0"):undefined;
 const imdb=media.imdb||fallbackImdb;
 const key=JSON.stringify([playKey,durationMs,imdb,anime]);
 const [result,setResult]=useState<{key:string;data:PlaybackSegments}>();
 useEffect(()=>{
   if((type!=="tv"&&type!=="movie")||!durationMs||(!tmdb&&!imdb)||(type==="tv"&&(!season||!episode)))return;
   const abort=new AbortController();
   const params=new URLSearchParams({type,duration_ms:String(durationMs)});
   if(tmdb)params.set("tmdb_id",tmdb);
   if(imdb)params.set("imdb_id",imdb);
   if(type==="tv"){params.set("season",season);params.set("episode",episode);}
   if(anime)params.set("anime","1");
   void fetch(`/api/playback-segments?${params}`,{signal:abort.signal}).then(async response=>{
     if(!response.ok)return;
     const data:PlaybackSegments=await response.json();
     // Optional skip metadata must never interrupt an otherwise playable video.
     const kinds=["intro","recap","credits","preview","postCredits"] as const;
     if(!data||!kinds.every(kind=>Array.isArray(data[kind])&&data[kind].every(segment=>
       segment&&Number.isFinite(segment.start)&&(segment.end===null||Number.isFinite(segment.end)))))return;
     if(!abort.signal.aborted)setResult({key,data});
   }).catch(()=>{});
   return()=>abort.abort();
 },[type,tmdb,imdb,season,episode,durationMs,anime,key]);
 return result?.key===key?result.data:undefined;
}

