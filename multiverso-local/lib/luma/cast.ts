import type {Media} from "../types";
import {familyRequest} from "./family-client";

export type CastPlayback = ({
  type:"movie"|"tv"; id:number; title:string; imdb?:string; year?:string; metadataSource?:Media["metadataSource"];
  seconds:number; season?:number; episode?:number;
}|{type:"live";title:string;providerId:string;providerName?:string;channelId:string;channelType:string});
export type CastState = {code?:string;expiresAt?:string;playback?:CastPlayback;expired?:boolean;sent?:boolean};

export async function castRequest(profileId:string,operation:"open"|"poll"|"send"|"cancel",values:object={},signal?:AbortSignal){
  const result=await familyRequest("cast",{...values,profileId,operation},signal);
  if(!result.cast)throw new Error("La transmisión no está disponible en este momento.");
  return result.cast;
}

export function castPlayback(media:Media,key:string,seconds:number):CastPlayback|undefined{
  if(media.live)return media.liveChannel?{type:"live",title:media.title,...media.liveChannel}:undefined;
  if(!Number.isSafeInteger(media.id)||media.id<1||media.id>999999999999999)return;
  const [, , seasonText,episodeText]=key.split(":");
  const season=media.playbackEpisode?.season_number??Number(seasonText);
  const episode=media.playbackEpisode?.episode_number??Number(episodeText);
  if(media.type==="tv"&&(!Number.isInteger(season)||season<0||!Number.isInteger(episode)||episode<1))return;
  return {type:media.type,id:media.id,title:media.title,imdb:media.imdb,year:media.year,metadataSource:media.metadataSource,
    seconds:Number.isFinite(seconds)?Math.max(0,Math.min(999999,Number(seconds.toFixed(3)))):0,
    ...(media.type==="tv"?{season,episode}:{})};
}
