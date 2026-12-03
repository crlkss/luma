import type {PlaybackSegments} from "../playback-segment-types";

export const NEXT_EPISODE_COUNTDOWN=10;

export function episodeCue(segments:PlaybackSegments|undefined,time:number,duration:number,ended:boolean){
 if(ended)return {remaining:0,countdown:true};
 if(!Number.isFinite(duration)||duration<=0)return null;
 const remaining=duration-time;
 const protectedScene=segments?.postCredits.some(({end})=>end===null||time<end);
 const upcomingPreview=segments?.preview.some(({end})=>end===null||time<end);
 if(protectedScene||upcomingPreview)return null;
 if(remaining<=NEXT_EPISODE_COUNTDOWN)return {remaining,countdown:true};
 const activeCredits=segments?.credits.some(({start,end})=>time>=start&&(end===null||time<end));
 return activeCredits?{remaining:NEXT_EPISODE_COUNTDOWN,countdown:false}:null;
}

export function playbackSkip(segments:PlaybackSegments|undefined,time:number,duration:number) {
 if(!segments)return null;
 for(const [kind,label] of [["intro","Saltar intro"],["recap","Saltar resumen"]] as const){
   const marker=segments[kind].find(({start,end})=>end!==null&&end<=duration+0.5&&time>=start&&time<end-.25);
   if(marker?.end!=null)return {target:Math.min(marker.end,duration),label};
 }
 const extra=segments.postCredits.find(({start})=>start<duration&&start>time+.25);
 if(extra&&segments.credits.some(({start,end})=>time>=start&&(end===null||time<end))){
   return {target:extra.start,label:"Ir a la escena extra"};
 }
 return null;
}

