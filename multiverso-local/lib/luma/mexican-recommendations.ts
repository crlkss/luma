import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {catalogProgram} from "./catalog-programs";
import {genreSearchCategories} from "./catalog-search";
import {curatorCandidate,type CuratorTaste} from "./curator";
import {recommendationGenreAffinity,tasteSeeds} from "../recommendations";

export type MexicanFeed={type:Media["type"];facet:string};
export const varietyFeeds:MexicanFeed[]=[
  {type:"movie",facet:"Acción"},{type:"tv",facet:"Comedia"},
  {type:"tv",facet:"Anime"},{type:"movie",facet:"Suspenso"},
  {type:"tv",facet:"K-dramas"},{type:"movie",facet:"Ciencia ficción"},
  {type:"tv",facet:"Crimen"},{type:"movie",facet:"Comedia"},
  {type:"tv",facet:"Ciencia ficción"},{type:"movie",facet:"Drama"},
  {type:"movie",facet:"Anime"},{type:"tv",facet:"Drama"},
];

export async function mexicanPage(feed:MexicanFeed,page:number,signal:AbortSignal){
  const query=new URLSearchParams({region:"MX",type:feed.type,facet:feed.facet,page:String(page)});
  const response=await fetch("/api/discovery?"+query,{signal});
  if(!response.ok)throw Error("No se pudo consultar el catálogo de México.");
  const data=await response.json() as {items?:Media[];totalPages?:number};
  const items=(data.items??[]).filter(item=>item.id>0&&item.poster&&!item.live&&!catalogProgram(item));
  return {items,totalPages:Math.min(500,Math.max(0,Number(data.totalPages)||0))};
}

export function seedFeed(media:Media):MexicanFeed{
  if(media.originalLanguage==="ja"&&media.genres?.includes(16))return {type:media.type,facet:"Anime"};
  if(media.type==="tv"&&media.originalLanguage==="ko"&&media.genres?.includes(18))return {type:"tv",facet:"K-dramas"};
  const options:Record<number,string>={28:"Acción",10759:"Acción",878:"Ciencia ficción",10765:"Ciencia ficción",
    53:"Suspenso",9648:"Misterio",80:"Crimen",35:"Comedia",16:"Animación",18:"Drama",27:"Terror",10749:"Romance"};
  return {type:media.type,facet:(media.genres??[]).map(id=>options[id]).find(Boolean)||""};
}

export function lumineFeeds(prompt:string,progress:Progress[],notes:WatchNote[],watchlist:Media[],round:number){
  const text=prompt.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
  const explicit=/\b(anime|k[ -]?dramas?|terror|comedia|accion|ciencia ficcion|romance|suspenso|thrillers?|crimen|drama|aventura|fantasia|misterio|documentales?|telenovelas?)\b/.exec(text);
  const onlyMovie=/\b(peliculas?|peli|cine|film)\b/.test(text);
  const onlyTv=/\b(series?|temporadas?)\b/.test(text);
  const type=onlyMovie!==onlyTv?(onlyMovie?"movie":"tv"):undefined;
  const genre=explicit?genreSearchCategories(explicit[1]).map(({type,facet})=>({type,facet})):[];
  const byTaste=tasteSeeds(progress,notes,watchlist).map(({media})=>seedFeed(media));
  const mixed=varietyFeeds.map((_,index)=>varietyFeeds[(index+round)%varietyFeeds.length]);
  const feeds=genre.length?genre:[...byTaste.slice(0,2),...mixed];
  const unique=new Map(feeds.filter(feed=>!type||feed.type===type).map(feed=>[feed.type+":"+feed.facet,feed]));
  return [...unique.values()].slice(0,3);
}

export function preferencePool(items:Media[],taste:CuratorTaste,progress:Progress[],notes:WatchNote[],excluded:Set<string>,rotation:number){
  const watched=new Set(progress.filter(row=>row.seconds>0).flatMap(row=>[mediaKey(row.media),row.media.imdb??"",
    row.media.tmdbId?`${row.media.type}:${row.media.tmdbId}`:""]));
  const disliked=new Set(notes.filter(note=>note.rating!=null&&note.rating<6).map(note=>note.key));
  const genres=new Map(taste.genres.map(item=>[item.name,item.weight]));
  const used=new Set<string>();
  return items.flatMap((media,index)=>{
    const key=mediaKey(media);
    if(used.has(key)||watched.has(key)||!!media.imdb&&watched.has(media.imdb)||excluded.has(key)||disliked.has(key))return [];
    used.add(key);
    const names=curatorCandidate(media).genres;
    const genreWeight=names.reduce((total,name)=>total+(genres.get(name)||0),0)/Math.max(1,names.length);
    const year=Number(media.year);
    const recency=Math.max(0,1-(new Date().getFullYear()-year)/28);
    const decade=taste.decades.indexOf(Math.floor(year/10)*10);
    const variation=((index*17+rotation*11)%23)/50;
    return [{media,score:genreWeight*2.1+media.rating/10+recency*.6+variation+
      Number(decade>=0)*.24+Number(taste.types[0]===media.type)*.15}];
  }).sort((a,b)=>b.score-a.score).map(item=>item.media);
}

export function similarInMexico(seed:Media,items:Media[]){
  return items.filter(item=>mediaKey(item)!==mediaKey(seed)&&recommendationGenreAffinity(seed,item)>=.26);
}
