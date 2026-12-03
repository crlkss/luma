import {secret} from "./runtime-env";
import {providerDiagnostics,webDiagnostic} from "./web-diagnostics";
import {compatibleRelease} from "../desktop/app/episode-file.cjs";
import type {ResolveRequest} from "./luma/connect";
import type {Source} from "./types";

export async function arrRequest(q:Pick<ResolveRequest,"type">,path:string,params:Record<string,string>,signal?:AbortSignal,timeout=1400){
  const name=q.type==="tv"?"SONARR":"RADARR";
  const base=URL.parse(secret(name+"_URL"));
  const key=secret(name+"_API_KEY");
  if(!key||!base||!["http:","https:"].includes(base.protocol)||base.username||base.password)return null;
  base.pathname=base.pathname.replace(/\/$/,"")+"/api/v3/"+path;
  base.search=new URLSearchParams(params).toString();
  const deadline=AbortSignal.timeout(timeout);
  try{
    const response=await fetch(base,{headers:{"X-Api-Key":key},redirect:"error",
      signal:signal?AbortSignal.any([signal,deadline]):deadline});
    return response.ok?await response.json():null;
  }catch{return null;}
}

type Identity = {title:string;year?:number;aliases:string[]};
const identities=new Map<string,Identity>();
const pendingIdentities=new Map<string,Promise<Identity|null>>();

export function lookupReleaseIdentity(q:ResolveRequest){
  const id=q.key.split(":")[1];
  if(q.type==="tv"&&!q.imdb||q.type==="movie"&&!/^\d{1,10}$/.test(id))return Promise.resolve(null);
  const term=q.type==="tv"?`imdb:${q.imdb}`:`tmdb:${id}`;
  const cached=identities.get(term);
  if(cached)return Promise.resolve(cached);
  const pending=pendingIdentities.get(term);
  if(pending)return pending;
  const request=arrRequest(q,q.type==="tv"?"series/lookup":"movie/lookup",{term},undefined,4500).then(data=>{
    const rows=Array.isArray(data)?data:data?[data]:[];
    const row=rows.find(value=>q.type==="tv"?value.imdbId===q.imdb:Number(value.tmdbId)===Number(id));
    if(typeof row?.title!=="string")return null;
    const aliases:string[]=(Array.isArray(row.alternateTitles)?row.alternateTitles:[])
      .map((value:{title?:string})=>value?.title).filter((value:unknown)=>typeof value==="string");
    const identity={title:row.title,year:row.year,aliases};
    if(identities.size>=160)identities.delete(identities.keys().next().value!);
    identities.set(term,identity);
    return identity;
  }).finally(()=>pendingIdentities.delete(term));
  pendingIdentities.set(term,request);
  return request;
}

export async function inspectRelease(q:ResolveRequest,source:Source,identity:Identity|null,signal:AbortSignal):Promise<Source|null>{
  const started=performance.now();
  let accepted=false;
  try{
  const parsed=await arrRequest(q,"parse",{title:source.name.split("\n")[0].slice(0,350)},signal);
  const info=q.type==="tv"?parsed?.parsedEpisodeInfo:parsed?.parsedMovieInfo;
  if(!info){accepted=true;return source;}
  if(q.type==="tv"&&!source.episodePack&&q.season!==undefined&&q.episode!==undefined&&
     !info.isAbsoluteNumbering&&!info.isDaily&&!info.isMultiSeason&&!info.special){
    const episodes=Array.isArray(info.episodeNumbers)?info.episodeNumbers:[];
    if((episodes.length||info.fullSeason)&&
       (Number(info.seasonNumber)!==q.season||episodes.length&&!episodes.includes(q.episode))&&
       !compatibleRelease(source.name,q.season,q.episode,q.numbering?.current)&&
       !q.numbering?.current?.providers.some(order=>order.provider==="tvdb"&&order.order==="official"&&
         Number(info.seasonNumber)===order.season&&episodes.includes(order.episode)))return null;
  }
  if(q.type==="tv"&&q.imdb&&parsed.series?.imdbId&&parsed.series.imdbId!==q.imdb)return null;
  if(q.type==="movie"){
    const imdb=parsed.movie?.imdbId||info.imdbId;
    const tmdb=Number(parsed.movie?.tmdbId||info.tmdbId);
    if(imdb&&q.imdb&&imdb!==q.imdb||tmdb>0&&tmdb!==Number(q.key.split(":")[1]))return null;
    if(identity?.year&&Number(info.year)>=1900&&Math.abs(identity.year-Number(info.year))>1)return null;
  }
  if(identity){
    const normalize=(value:string)=>value.normalize("NFKD").toLowerCase().replace(/[\p{M}]/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
    const names=[identity.title,...identity.aliases,q.title||""].map(normalize).filter(Boolean);
    const titles:string[]=(q.type==="tv"?[info.seriesTitleInfo?.titleWithoutYear,info.seriesTitle]:
      [...(Array.isArray(info.movieTitles)?info.movieTitles:[]),info.movieTitle])
      .filter((value:unknown)=>typeof value==="string").map(normalize).filter(Boolean);
    // Alias data is incomplete. A different named edition is only a hard
    // rejection when the service also returned a conflicting media ID.
    if(titles.length&&titles.some(title=>names.includes(title)))source={...source,identityMatched:true};
  }
  const edition=q.type==="movie"&&typeof info.edition==="string"?info.edition.trim():undefined;
  if(/\b(?:trailer|sample)\b/i.test(edition||""))return null;
  const resolution=Number(info.quality?.quality?.resolution);
  accepted=true;
  return {...source,quality:source.quality||(resolution>0?resolution:undefined),edition:edition||source.edition};
  }finally{
    webDiagnostic("release-verification",{...providerDiagnostics.getStore(),infoHash:source.infoHash,
      seeders:source.seeders,languages:source.languages,outcome:accepted?"kept":"rejected",ms:Math.round(performance.now()-started)});
  }
}
