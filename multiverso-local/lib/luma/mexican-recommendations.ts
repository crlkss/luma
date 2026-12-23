import {mediaKey,type Media} from "../types";
import {curatedTv,hasReleased} from "./catalog-programs";
import {genreSearchCategories} from "./catalog-search";
import {recommendationFamily,recommendationIntent,recommendationSignals,titleAliases} from "./taste-ranking";

export type MexicanFeed={type:Media["type"];facet:string};
export const varietyFeeds:MexicanFeed[]=[
  {type:"movie",facet:"Acción"},{type:"tv",facet:"Comedia"},
  {type:"tv",facet:"Acción"},{type:"movie",facet:"Suspenso"},
  {type:"tv",facet:"Misterio"},{type:"movie",facet:"Ciencia ficción"},
  {type:"tv",facet:"Crimen"},{type:"movie",facet:"Comedia"},
  {type:"tv",facet:"Ciencia ficción"},{type:"movie",facet:"Drama"},
  {type:"movie",facet:"Aventura"},{type:"tv",facet:"Drama"},
  {type:"tv",facet:"Anime"},{type:"tv",facet:"K-dramas"},{type:"movie",facet:"Romance"},{type:"movie",facet:"Terror"},
  {type:"movie",facet:"Historias reales"},{type:"tv",facet:"Animación"},{type:"movie",facet:"Fantasía"},
];
type Page={items:Media[];totalPages:number};
type CachedPage={page:Page;expires:number};
const pages=new Map<string,CachedPage>();
const diskCacheKey="luma:regional-recommendations:v2";
let diskPages:Record<string,CachedPage>|undefined;
let diskWrite:ReturnType<typeof setTimeout>|undefined;
function cachedRegional():Record<string,CachedPage>{
  if(diskPages)return diskPages;
  try{return diskPages=JSON.parse(localStorage.getItem(diskCacheKey)||"{}");}catch{return diskPages={};}
}
function persistRegional(key:string,value:CachedPage){
  if(typeof localStorage==="undefined")return;
  cachedRegional()[key]=value;
  if(diskWrite)return;
  diskWrite=setTimeout(()=>{diskWrite=undefined;
    try{const recent=Object.entries(cachedRegional()).filter(([,entry])=>entry.expires>Date.now()).sort((a,b)=>b[1].expires-a[1].expires).slice(0,12);
      diskPages=Object.fromEntries(recent);localStorage.setItem(diskCacheKey,JSON.stringify(diskPages));}catch{}
  },750);
}

export async function mexicanPage(feed:MexicanFeed,page:number,signal:AbortSignal):Promise<Page>{
  if(signal.aborted)throw signal.reason;
  const query=new URLSearchParams({region:"MX",type:feed.type,facet:feed.facet,page:String(page)});
  const key=query.toString();
  const hit=pages.get(key)??(page<=2?cachedRegional()[key]:undefined);
  if(hit&&hit.expires>Date.now())return hit.page;
  const response=await fetch("/api/discovery?"+key,{signal});
  if(!response.ok)throw Error("No se pudo consultar el catálogo de México.");
  const data=await response.json() as {items?:Media[];totalPages?:number};
  const items=(data.items??[]).filter(item=>item.id>0&&item.poster&&!item.live&&hasReleased(item)&&curatedTv(item,feed.facet));
  const result={items,totalPages:Math.min(500,Math.max(0,Number(data.totalPages)||0))};
  if(result.items.length&&pages.size>=48)pages.delete(pages.keys().next().value!);
  if(result.items.length){const value={page:result,expires:Date.now()+240_000};pages.set(key,value);
    if(page<=2)persistRegional(key,{...value,expires:Date.now()+30*60_000});}
  return result;
}

export function seedFeed(media:Media):MexicanFeed{
  if(recommendationFamily(media)==="anime")return {type:media.type,facet:"Anime"};
  if(recommendationFamily(media)==="kdrama")return {type:"tv",facet:"K-dramas"};
  const options:[number,string][]=[[878,"Ciencia ficción"],[10765,"Ciencia ficción"],[27,"Terror"],[9648,"Misterio"],
    [80,"Crimen"],[53,"Suspenso"],[10749,"Romance"],[35,"Comedia"],[10759,"Acción"],[28,"Acción"],[16,"Animación"],[18,"Drama"]];
  const facet=options.find(([id])=>media.genres?.includes(id))?.[1]??"";
  return {type:media.type,facet:media.type==="tv"&&facet==="Terror"?"Misterio":facet};
}

const feedKey=(feed:MexicanFeed)=>feed.type+":"+feed.facet;

export function shufflePlan(signals:ReturnType<typeof recommendationSignals>,round:number){
  const scores=new Map<string,{feed:MexicanFeed;score:number}>();
  for(const signal of signals.positive){
    const feed=seedFeed(signal.media);
    if(!feed.facet)continue;
    const key=feedKey(feed);
    const prior=scores.get(key)?.score??0;
    scores.set(key,{feed,score:prior+signal.weight/Math.sqrt(1+prior)});
  }
  for(const {media,negative} of signals.negative){
    const entry=scores.get(feedKey(seedFeed(media)));
    if(entry)entry.score-=negative*.55;
  }
  const preferred=[...scores.values()].filter(entry=>entry.score>0)
    .sort((a,b)=>b.score-a.score).map(entry=>entry.feed);
  const negativeFeeds=new Set(signals.negative.map(signal=>feedKey(seedFeed(signal.media))));
  const nearby=varietyFeeds.filter(feed=>!negativeFeeds.has(feedKey(feed)));
  const explore=(nearby.length?nearby:varietyFeeds);
  const rotation=[...explore.slice(round%explore.length),...explore.slice(0,round%explore.length)];
  const primary=preferred.slice(0,2);
  const extra=preferred.length>2?preferred[2+round%(preferred.length-2)]:undefined;
  const ordered=[...primary,...(extra?[extra]:[]),...rotation];
  const unique=[...new Map(ordered.map(feed=>[feedKey(feed),feed])).values()];
  return unique.slice(0,4).map((feed,index)=>({feed,page:index<2?1+round%3:1+(round+index)%3}));
}

export async function shuffleCandidates(signals:ReturnType<typeof recommendationSignals>,round:number,signal:AbortSignal){
  const plan=shufflePlan(signals,round);
  const replies=await Promise.allSettled(plan.map(({feed,page})=>retrieveMexicanTitles([feed],page,signal)));
  if(signal.aborted)throw signal.reason;
  if(replies.every(reply=>reply.status==="rejected"))throw Error("No se pudo consultar el catálogo de México.");
  return replies.flatMap(reply=>reply.status==="fulfilled"?reply.value:[]);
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

export async function retrieveRecommendationPool(feeds:MexicanFeed[],signal:AbortSignal,onPartial?:(items:Media[])=>void){
  const collected:Media[]=[];
  const capture=(items:Media[])=>{collected.push(...items);if(!signal.aborted)onPartial?.([...collected]);return items;};
  const tasks=feeds.map(feed=>retrieveMexicanTitles([feed],1,signal).then(capture));
  for(const feed of feeds.slice(0,Math.min(2,6-feeds.length))){
    if(feed.facet)tasks.push(mexicanPage(feed,2,signal).then(page=>page.items).then(capture));
  }
  if(onPartial&&feeds[0]?.facet)tasks.push(mexicanPage(feeds[0],3,signal).then(page=>page.items).then(capture));
  const rows=await Promise.allSettled(tasks);
  signal.throwIfAborted();
  if(rows.length&&rows.every(row=>row.status==="rejected"))throw Error("No se pudo consultar el catálogo de México.");
  return rows.flatMap(row=>row.status==="fulfilled"?row.value:[]);
}

export function rememberSuggestions(target:Set<string>,media:Media[],cap=180){
  for(const item of media)for(const key of titleAliases(item)){
    target.delete(key);
    target.add(key);
  }
  while(target.size>cap)target.delete(target.values().next().value!);
}
