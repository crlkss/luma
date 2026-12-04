import {rankSubtitleCandidates,type SubtitleCandidate} from "@/lib/subtitles";
import {matchesTrackLanguage,trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";
import type {SubSenseSubtitle} from "@/lib/luma/subsense";

export function isSpanishSubtitle(language?:string,title?:string){
  return matchesTrackLanguage("es",trackLanguage(language,title));
}

type AvailableTrack={lang?:string;language?:string;title?:string;label?:string;forced?:boolean;selected?:boolean;"hearing-impaired"?:boolean};

export function spanishTrack<T extends AvailableTrack>(tracks:T[],preferred:string){
  const language=(track:T)=>trackLanguage(track.lang||track.language,track.title||track.label);
  return tracks.filter(track=>!track.forced&&isSpanishSubtitle(track.lang||track.language,track.title||track.label)&&
    !/\b(forced|signs.only|partial|sample|forzado[s]?)\b/i.test(track.title||track.label||""))
    .sort((a,b)=>trackLanguagePriority(preferred,language(b))-trackLanguagePriority(preferred,language(a))||
      Number(!!a["hearing-impaired"])-Number(!!b["hearing-impaired"])||Number(!!b.selected)-Number(!!a.selected))[0];
}

export type SonarrSubtitle = Omit<SubtitleCandidate,"id"> & {id:string;source:"sonarr";forced?:boolean};
export type RemoteSubtitle = SubtitleCandidate | SonarrSubtitle | SubSenseSubtitle;

export async function listSubSense(imdb:string,playKey:string,signal:AbortSignal):Promise<SubSenseSubtitle[]>{
  const [type,,season,episode]=playKey.split(":");
  if(type==="tv"&&(!season||!episode))return [];
  const params=new URLSearchParams({imdb,...(type==="tv"?{season,episode}:{})});
  const response=await fetch("/api/subsense?"+params,{signal});
  if(!response.ok)return [];
  const {items}=await response.json();
  return Array.isArray(items)?items:[];
}

export async function listSonarrSubtitles(imdb:string,playKey:string,signal:AbortSignal):Promise<SonarrSubtitle[]>{
  const [type,,season,episode]=playKey.split(":");
  if(type!=="tv"||!season||!episode)return [];
  const query=new URLSearchParams({imdb,season,episode});
  const response=await fetch("/api/sonarr-subtitles?"+query,{signal});
  if(!response.ok)return [];
  const {items}=await response.json();
  return Array.isArray(items)?items:[];
}

export function downloadSubtitle(candidate:RemoteSubtitle,signal:AbortSignal){
  if("source" in candidate&&candidate.source==="subsense")
    return fetch("/api/subtitles",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({url:candidate.url}),signal});
  return fetch(typeof candidate.id==="string"?"/api/sonarr-subtitles":"/api/opensubtitles",
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:candidate.id}),signal});
}

export async function readSubtitle(candidate:RemoteSubtitle,signal:AbortSignal){
  const response=await downloadSubtitle(candidate,signal);
  if(!response.ok)return;
  const text=await response.text();
  if(text.length<=3_000_000&&/^WEBVTT\b/.test(text)&&text.includes("-->"))return text;
}

function subtitlesForEdition(text:string,candidate:RemoteSubtitle,ranked:RemoteSubtitle[]){
  const language=trackLanguage(candidate.language);
  const alternative=ranked.find(item=>item.id!==candidate.id&&trackLanguage(item.language)===language&&
    (!item.hearingImpaired||candidate.hearingImpaired)&&(!item.release||item.release!==candidate.release));
  return {text,candidate,alternative};
}

export async function findSpanishSubtitle({imdb,playKey,moviehash,preferred,name,savedId,signal}:{
  imdb?:string;playKey:string;moviehash?:string;preferred:string;name?:string;savedId?:number;signal:AbortSignal;
}){
  if(!imdb)return;
  const [,tmdb,season,episode]=playKey.split(":");
  const query=new URLSearchParams({imdb,languages:"es,es-419,es-ES",
    ...(season&&episode?{season,episode,tmdb}:{}),...(moviehash?{moviehash}:{})});
  const opensubtitles=fetch("/api/opensubtitles?"+query,{signal}).catch(()=>null);
  const local=await listSonarrSubtitles(imdb,playKey,AbortSignal.any([signal,AbortSignal.timeout(1600)])).catch(()=>[]);
  const rankedLocal=local.filter(item=>!item.forced&&isSpanishSubtitle(item.language))
    .sort((a,b)=>trackLanguagePriority(preferred,trackLanguage(b.language))-trackLanguagePriority(preferred,trackLanguage(a.language))||
      Number(!!a.hearingImpaired)-Number(!!b.hearingImpaired));
  for(const candidate of rankedLocal.slice(0,2)){
    const text=await readSubtitle(candidate,signal).catch(()=>undefined);
    signal.throwIfAborted();
    if(text)return subtitlesForEdition(text,candidate,rankedLocal);
  }
  const response=await opensubtitles;
  const {items}=response?.ok ? await response.json() as {items:SubtitleCandidate[]} : {items:[]};
  const ranked=rankSubtitleCandidates((items||[]).filter(item=>isSpanishSubtitle(item.language)&&
    !/\b(forced|signs.only|partial|sample|forzado[s]?)\b/i.test(item.release||item.fileName||"")),undefined,{name});
  ranked.sort((a,b)=>Number(b.id===savedId)-Number(a.id===savedId)||Number(!!b.hashMatch)-Number(!!a.hashMatch)||
    trackLanguagePriority(preferred,trackLanguage(b.language))-trackLanguagePriority(preferred,trackLanguage(a.language)));
  for(const candidate of ranked.slice(0,3)){
    const response=await downloadSubtitle(candidate,signal).catch(()=>null);
    signal.throwIfAborted();
    if(response?.status===429)break;
    if(!response?.ok)continue;
    const text=await response.text().catch(()=>undefined);
    signal.throwIfAborted();
    if(text&&text.length<=3_000_000&&/^WEBVTT\b/.test(text)&&text.includes("-->"))return subtitlesForEdition(text,candidate,ranked);
  }
  const subsense=await listSubSense(imdb,playKey,signal).catch(()=>[]);
  const available=subsense.filter(item=>!item.forced&&isSpanishSubtitle(item.language))
    .sort((a,b)=>trackLanguagePriority(preferred,b.language)-trackLanguagePriority(preferred,a.language)||
      Number(!!a.hearingImpaired)-Number(!!b.hearingImpaired));
  for(const candidate of available.slice(0,3)){
    const text=await readSubtitle(candidate,signal).catch(()=>undefined);
    signal.throwIfAborted();
    if(text)return subtitlesForEdition(text,candidate,available);
  }
}
