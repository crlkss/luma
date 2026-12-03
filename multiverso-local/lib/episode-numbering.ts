import {readFileSync} from "node:fs";
import {tmdb} from "./tmdb";
import {secret,hasTmdb} from "./runtime-env";
import {cached} from "./db";
import type {EpisodeNumbering} from "./types";

type VerifiedOrder={provider:"kitsu"|"tvdb";seriesId:number;season?:number;episode:number;episodeId?:number;order?:string;airDate:string};

// TMDB lists these arcs with their original broadcast numbers.
// https://one-piece.com/story/index.html
const onePieceArcs = [
  { season: 20, name: "Reverie", start: 878, end: 891 },
  { season: 21, name: "Wano", start: 892, end: 1088 },
  { season: 22, name: "Egghead", start: 1089, end: 1155 },
];

export function knownEpisodeNumbering(id:number,season:number,episode:number):EpisodeNumbering|undefined {
  if(id!==37854)return;
  const arc=onePieceArcs.find(item=>item.season===season&&episode>=item.start&&episode<=item.end);
  if(!arc)return;
  return {season,episode,absolute:episode,ordinal:episode-arc.start+1,
    titles:["One Piece","ワンピース"],arcs:onePieceArcs.map(({season,name})=>({season,name})),providers:[]};
}

// Cinemeta places the last three episodes of Wano at the start of season 22.
// https://v3-cinemeta.strem.io/meta/series/tt0388629.json
export function knownImdbEpisodeSuffix(id:number,imdb:string|undefined,season:number,episode:number):string|undefined {
  if(id!==37854||imdb!=="tt0388629")return;
  if(season===21&&episode>=892&&episode<=1085)return `:21:${episode-891}`;
  if((season===21&&episode>=1086&&episode<=1088)||(season===22&&episode>=1089&&episode<=1155))
    return `:22:${episode-1085}`;
}

async function officialTvdbOrder(id:number,season:number,episode:number,seriesId:number):Promise<VerifiedOrder[]>{
  const token=secret("TVDB_API_TOKEN");
  if(!token||!Number.isSafeInteger(seriesId)||seriesId<1)return [];
  try{
    const ids=await tmdb(`tv/${id}/season/${season}/episode/${episode}/external_ids`);
    if(!Number.isSafeInteger(ids.tvdb_id)||ids.tvdb_id<1)return [];
    const response=await fetch(`https://api4.thetvdb.com/v4/episodes/${ids.tvdb_id}`,{
      headers:{Authorization:`Bearer ${token}`},redirect:"error",signal:AbortSignal.timeout(2500),
    });
    if(!response.ok)return [];
    const {data}=await response.json();
    return data?.seriesId===seriesId&&data.id===ids.tvdb_id?
      [{provider:"tvdb",seriesId,episodeId:data.id,season:data.seasonNumber,episode:data.number,airDate:data.aired,order:"official"}]:[];
  }catch{return [];}
}

export function buildEpisodeNumbering(season:number,episode:number,series:any,details:any,orders:VerifiedOrder[]=[]):EpisodeNumbering|null{
  const rows=Array.isArray(details?.episodes)?details.episodes:[];
  const index=rows.findIndex((row:any)=>row.episode_number===episode);
  if(index<0||rows[index].season_number!==season)return null;
  const row=rows[index];
  const contiguous=rows.every((entry:any,i:number)=>entry.episode_number===rows[0].episode_number+i);
  const global=season>0&&contiguous&&rows[0].episode_number>1;
  const titles=[series.name,series.original_name,...(series.alternative_titles?.results||[]).map((item:any)=>item.title)]
    .filter((title:unknown):title is string=>typeof title==="string").slice(0,30);
  const arcs=(series.seasons||[]).flatMap((entry:any)=>{
    const name=String(entry.name||"").replace(/^temporada\s+\d+\s*:\s*/i,"").trim();
    return name&&!/^(?:temporada|season)\s+\d+$|^specials$|^especiales$/i.test(name)?[{season:entry.season_number,name}]:[];
  });
  const providers=(row.air_date?orders:[]).filter(order=>order.airDate===row.air_date&&
    Number.isSafeInteger(order.seriesId)&&order.seriesId>0&&Number.isSafeInteger(order.episode)&&order.episode>0&&
    ["kitsu","tvdb"].includes(order.provider));
  return {season,episode,absolute:global?episode:undefined,ordinal:global?index+1:undefined,titles,arcs,providers};
}

const pending=new Map<string,Promise<EpisodeNumbering|null>>();
export function loadEpisodeNumbering(id:number,season:number,episode:number){
  if(!hasTmdb()||!Number.isSafeInteger(id)||id<1||id>1e9)return Promise.resolve(null);
  const key=`episode-order:v1:${id}:${season}:${episode}`;
  const existing=pending.get(key);
  if(existing)return existing;
  const load=cached(key,async()=>{
    const [series,details]=await Promise.all([
      tmdb(`tv/${id}`,{language:"en-US",append_to_response:"alternative_titles,external_ids"}),
      tmdb(`tv/${id}/season/${season}`,{language:"en-US"},60),
    ]);
    const file=secret("PRISMA_EPISODE_MAP");
    let orders:VerifiedOrder[]=[];
    if(file){
      try{
        const entry=JSON.parse(readFileSync(file,"utf8"))[`${id}:${season}:${episode}`];
        if(Array.isArray(entry))orders=entry.filter(order=>order&&
          (order.provider!=="tvdb"||order.seriesId===series.external_ids?.tvdb_id));
      }catch{/* A missing optional map does not block normal playback. */}
    }
    const result=buildEpisodeNumbering(season,episode,series,details,orders);
    if(!result)throw new Error("Episodio sin correspondencia confirmada");
    return result;
  },3600).catch(()=>null).finally(()=>pending.delete(key));
  pending.set(key,load);
  return load;
}

export async function loadOfficialTvdbOrder(id:number,numbering:EpisodeNumbering){
  if(!secret("TVDB_API_TOKEN"))return;
  const key=`episode-tvdb-v1:${id}:${numbering.season}:${numbering.episode}`;
  const verified=await cached(key,async()=>{
    const [series,details]=await Promise.all([
      tmdb(`tv/${id}`,{language:"en-US",append_to_response:"alternative_titles,external_ids"}),
      tmdb(`tv/${id}/season/${numbering.season}`,{language:"en-US"},60),
    ]);
    const orders=await officialTvdbOrder(id,numbering.season,numbering.episode,series.external_ids?.tvdb_id);
    return buildEpisodeNumbering(numbering.season,numbering.episode,series,details,orders)?.providers||[];
  },3600).catch(()=>[]);
  if(verified.length&&!numbering.providers.some(order=>order.provider==="tvdb"&&order.order==="official"))numbering.providers.push(...verified);
}
