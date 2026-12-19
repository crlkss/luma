import {mediaKey,type Media,type Platform} from "../types";
import {catalogProgram,curatedTv} from "./catalog-programs";
import {canonicalTitle,genreSearchCategories,titleMatcher,titleSearchProbes} from "./catalog-search";
import {matchIndexedTitles,readTitleIndex} from "./title-index";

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
  const scorer=titleMatcher(term);
  const match=(hit:CatalogHit)=>scorer([hit.media.title,hit.media.originalTitle]);
  const [remote,index]=await Promise.allSettled([load(term),page===1?readTitleIndex():[]]);
  if(signal.aborted)throw signal.reason;
  const local=index.status==="fulfilled"?matchIndexedTitles(term,index.value):[];
  if(remote.status==="rejected"&&!local.length)throw remote.reason;
  const result=remote.status==="fulfilled"?remote.value:{items:[],totalPages:1};
  const main=result.items.filter(hit=>!catalogProgram(hit.media));
  let items=main;
  if(page===1&&!main.some(hit=>match(hit)>=.90)){
    const correction=local[0]?.score>=.86?local[0].media.title:undefined;
    const queries=correction&&correction!==term?[correction]:titleSearchProbes(term);
    const probes=await Promise.allSettled(queries.map(q=>load(q,"1")));
    if(signal.aborted)throw signal.reason;
    items=[...main,...probes.flatMap(probe=>probe.status==="fulfilled"?probe.value.items:[])
      .filter(hit=>!catalogProgram(hit.media)&&match(hit)>=.76)];
  }
  const titles=new Set<string>(), keys=new Set<string>();
  const ranked=[...items,...local.map(({media})=>({media,checked:false,services:[]}))]
    .map(hit=>({hit,score:match(hit)})).filter(({score})=>score>=.74);
  const results:CatalogHit[]=[];
  for(const {hit} of ranked.sort((a,b)=>b.score-a.score)){
    const media=hit.media;
    const key=media.imdb||mediaKey(media);
    const titleKey=(value:string)=>media.type+":"+media.year+":"+value.normalize("NFKC").toLowerCase();
    const names=[media.title,media.originalTitle].flatMap(title=>title?[titleKey(title)]:[]);
    if(keys.has(key)||names.some(name=>titles.has(name)))continue;
    keys.add(key);
    names.forEach(name=>titles.add(name));
    results.push(hit);
    if(results.length===32)break;
  }
  return {...result,items:results};
}
