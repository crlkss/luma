import {mediaKey,type Media,type Platform} from "../types";
import {catalogProgram,curatedTv} from "./catalog-programs";
import {canonicalTitle,fuzzyTitleScore,genreSearchCategories,titleSearchProbes} from "./catalog-search";

export type CatalogHit={
  media:Media;
  checked:boolean;
  link?:string;
  services:{name:string;mode:string;platform?:Platform}[];
};
type SearchPage={items:CatalogHit[];totalPages:number};

async function read<T>(route:string,params:Record<string,string>,signal:AbortSignal):Promise<T>{
  const response=await fetch("/api/"+route+"?"+new URLSearchParams(params),{signal});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"No se pudo consultar el catálogo.");
  return data;
}

export async function findTitles(query:string,page:number,signal:AbortSignal):Promise<SearchPage>{
  const pageNumber=String(page);
  const term=canonicalTitle(query);
  const categories=genreSearchCategories(term);
  if(categories.length){
    const pages=await Promise.allSettled(categories.map(async ({type,facet})=>{
      const load=(region?:string)=>read<{items:Media[];totalPages:number}>("discovery",
        {type,facet,page:pageNumber,...(region?{region}:{})},signal);
      const regional=await load("MX").catch(()=>null);
      const result=regional&&(regional.items.length||page>1)?regional:await load();
      return {...result,items:result.items.filter(media=>curatedTv(media,facet))};
    }));
    const available=pages.flatMap(result=>result.status==="fulfilled"?[result.value]:[]);
    if(!available.length)throw new Error("Este género no está disponible temporalmente.");
    const items=available.flatMap(group=>group.items.map(media=>({media,checked:false,services:[]})));
    return {items,totalPages:Math.max(page,...available.map(group=>group.totalPages))};
  }

  const load=(q:string,p=pageNumber)=>read<SearchPage>("search",{q,page:p},signal);
  const match=(hit:CatalogHit)=>fuzzyTitleScore(term,[hit.media.title,hit.media.originalTitle]);
  const result=await load(term);
  const main=result.items.filter(hit=>!catalogProgram(hit.media));
  let items=main;
  if(page===1&&!main.some(hit=>match(hit)>=.84)){
    const probes=await Promise.allSettled(titleSearchProbes(term).map(q=>load(q,"1")));
    items=[...main,...probes.flatMap(probe=>probe.status==="fulfilled"?probe.value.items:[])
      .filter(hit=>!catalogProgram(hit.media)&&match(hit)>=.76)];
  }
  const unique=new Map<string,CatalogHit>();
  for(const hit of items){
    const key=hit.media.imdb||mediaKey(hit.media);
    if(!unique.has(key))unique.set(key,hit);
  }
  return {...result,items:[...unique.values()].sort((a,b)=>match(b)-match(a)).slice(0,32)};
}
