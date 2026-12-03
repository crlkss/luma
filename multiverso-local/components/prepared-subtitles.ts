import {rankSubtitleCandidates,type SubtitleCandidate} from "@/lib/subtitles";
type Subtitle={language:string;text:string;candidate:SubtitleCandidate};
const prepared=new Map<string,{expires:number;tracks:Subtitle[]}>();

export async function prepareSubtitles(imdb:string, season:number, episode:number, languages:string[], signal:AbortSignal){
  const key=[imdb,season,episode].join(":");
  const track=prepared.get(key);
  const missing=languages.filter(language=>!track?.tracks.some(item=>item.language===language));
  if(track&&track.expires>Date.now()&&!missing.length)return;
  const params=new URLSearchParams({imdb,season:String(season),episode:String(episode),languages:(track&&track.expires>Date.now()?missing:languages).join(",")});
  const response=await fetch("/api/opensubtitles?"+params,{signal});
  if(!response.ok)return;
  const {items}=await response.json();
  for(const language of languages){
    if(readySubtitle(imdb,season,episode,language))continue;
    const item=rankSubtitleCandidates(items||[],language)[0];
    if(!item)continue;
    const file=await fetch("/api/opensubtitles",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id:item.id}),signal});
    if(file.status===429)return;
    if(!file.ok)continue;
    const text=await file.text();
    if(!text.startsWith("WEBVTT")||text.length>3_000_000)continue;
    const current=prepared.get(key);
    if(prepared.size>=4&&!current)prepared.delete(prepared.keys().next().value!);
    prepared.set(key,{expires:Date.now()+30*60_000,tracks:[
      ...(current&&current.expires>Date.now()?current.tracks.filter(entry=>entry.language!==language):[]),{language,text,candidate:item},
    ]});
  }
}

export function readySubtitle(imdb:string,season:number,episode:number,language:string){
  const entry=prepared.get([imdb,season,episode].join(":"));
  return entry&&entry.expires>Date.now()?entry.tracks.find(item=>item.language===language) :undefined;
}
