import {mediaKey,type Media} from "../types";
import {curatedTv} from "./catalog-programs";
import {genreSearchCategories} from "./catalog-search";
import {recommendationIntent,recommendationSignals,titleAliases} from "./taste-ranking";

export type MexicanFeed={type:Media["type"];facet:string};
export const varietyFeeds:MexicanFeed[]=[
  {type:"movie",facet:"Acción"},{type:"tv",facet:"Comedia"},
  {type:"tv",facet:"Acción"},{type:"movie",facet:"Suspenso"},
  {type:"tv",facet:"Misterio"},{type:"movie",facet:"Ciencia ficción"},
  {type:"tv",facet:"Crimen"},{type:"movie",facet:"Comedia"},
  {type:"tv",facet:"Ciencia ficción"},{type:"movie",facet:"Drama"},
  {type:"movie",facet:"Aventura"},{type:"tv",facet:"Drama"},
];
type Page={items:Media[];totalPages:number};
const pages=new Map<string,{page:Page;expires:number}>();

export async function mexicanPage(feed:MexicanFeed,page:number,signal:AbortSignal):Promise<Page>{
  if(signal.aborted)throw signal.reason;
  const query=new URLSearchParams({region:"MX",type:feed.type,facet:feed.facet,page:String(page)});
  const key=query.toString();
  const hit=pages.get(key);
  if(hit&&hit.expires>Date.now())return hit.page;
  const response=await fetch("/api/discovery?"+key,{signal});
  if(!response.ok)throw Error("No se pudo consultar el catálogo de México.");
  const data=await response.json() as {items?:Media[];totalPages?:number};
  const items=(data.items??[]).filter(item=>item.id>0&&item.poster&&!item.live&&curatedTv(item,feed.facet));
  const result={items,totalPages:Math.min(500,Math.max(0,Number(data.totalPages)||0))};
  if(result.items.length&&pages.size>=48)pages.delete(pages.keys().next().value!);
  if(result.items.length)pages.set(key,{page:result,expires:Date.now()+240_000});
  return result;
}

export function seedFeed(media:Media):MexicanFeed{
  if(media.originalLanguage==="ja"&&media.genres?.includes(16))return {type:media.type,facet:"Anime"};
  if(media.type==="tv"&&media.originalLanguage==="ko"&&media.genres?.includes(18))return {type:"tv",facet:"K-dramas"};
  const options:[number,string][]=[[878,"Ciencia ficción"],[10765,"Ciencia ficción"],[27,"Terror"],[9648,"Misterio"],
    [80,"Crimen"],[53,"Suspenso"],[10749,"Romance"],[35,"Comedia"],[10759,"Acción"],[28,"Acción"],[16,"Animación"],[18,"Drama"]];
  const facet=options.find(([id])=>media.genres?.includes(id))?.[1]??"";
  return {type:media.type,facet:media.type==="tv"&&facet==="Terror"?"Misterio":facet};
}

export function lumineFeeds(prompt:string,signals:ReturnType<typeof recommendationSignals>,round:number,anchor?:Media){
  const intent=recommendationIntent(prompt);
  const format=(["movie","tv"] as const).filter(type=>!intent.type||intent.type===type);
  if(intent.family==="anime")return format.map(type=>({type,facet:"Anime"}));
  if(intent.family==="kdrama")return intent.type==="movie"?[]:[{type:"tv" as const,facet:"K-dramas"}];
  const genre=prompt?genreSearchCategories(intent.positive).map(({type,facet})=>({type,facet})):[];
  const secondary=genre.flatMap(({type,facet})=>{
    const partner:Record<string,string>={Crimen:"Misterio",Misterio:"Crimen",Suspenso:"Misterio",
      Acción:"Aventura",Aventura:"Acción",Fantasía:"Ciencia ficción","Ciencia ficción":"Fantasía"};
    return partner[facet]?[{type,facet:partner[facet]}]:[];
  });
  const byTaste=signals.positive.map(({media})=>seedFeed(media));
  const mixed=varietyFeeds.map((_,index)=>varietyFeeds[(index+round)%varietyFeeds.length]);
  const broad=format.map(type=>({type,facet:""}));
  const topical=intent.include.flatMap(topic=>{
    const related:Record<string,string>={espacio:"Ciencia ficción",futuro:"Ciencia ficción",magia:"Fantasía",
      crimen:"Crimen",romance:"Romance",aventura:"Acción",familia:"Familia",humor:"Comedia",terror:"Terror",supervivencia:"Suspenso"};
    return related[topic]?genreSearchCategories(related[topic]).map(({type,facet})=>({type,facet})):[];
  });
  const feeds=genre.length||topical.length?[...genre,...topical,...secondary,...broad]:
    [...byTaste.slice(0,4),...(prompt?broad:[]),...mixed,...broad];
  if(anchor)feeds.unshift(seedFeed(anchor),{type:anchor.type,facet:""});
  const unique=new Map(feeds.filter(feed=>format.includes(feed.type)).map(feed=>[feed.type+":"+feed.facet,feed]));
  return [...unique.values()].slice(0,4);
}

export async function retrieveMexicanTitles(feeds:MexicanFeed[],page:number,signal:AbortSignal){
  const results=await Promise.allSettled(feeds.map(async feed=>{
    const first=await mexicanPage(feed,page,signal);
    if(page===1||first.items.length)return first.items;
    return (await mexicanPage(feed,1,signal)).items;
  }));
  if(signal.aborted)throw signal.reason;
  if(results.length&&results.every(result=>result.status==="rejected"))throw Error("No se pudo consultar el catálogo de México.");
  const unique=new Map<string,Media>();
  for(const result of results){
    if(result.status!=="fulfilled")continue;
    for(const item of result.value)unique.set(mediaKey(item),item);
  }
  return [...unique.values()];
}

export function rememberSuggestions(target:Set<string>,media:Media[],cap=180){
  for(const item of media)for(const key of titleAliases(item)){
    target.delete(key);
    target.add(key);
  }
  while(target.size>cap)target.delete(target.values().next().value!);
}
