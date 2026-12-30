import {type Media} from "../types";
import {titleAliases,type recommendationSignals} from "./taste-ranking";

export async function relatedCandidates(signals:ReturnType<typeof recommendationSignals>,signal:AbortSignal,anchor?:Media){
  const seeds=anchor?[anchor]:signals.positive.slice(0,3).map(row=>row.media);
  const replies=await Promise.allSettled(seeds.map(async media=>{
    const response=await fetch("/api/recommendations/"+media.type+"/"+(media.tmdbId||media.id),{signal});
    if(!response.ok)return [];
    const result=await response.json() as {items?:Media[]};
    return result.items??[];
  }));
  const items=replies.flatMap(reply=>reply.status==="fulfilled"?reply.value:[]);
  const seen=new Set<string>();
  return items.filter(media=>{
    const aliases=titleAliases(media);
    if(aliases.some(alias=>seen.has(alias)))return false;
    aliases.forEach(alias=>seen.add(alias));return true;
  });
}
