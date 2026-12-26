import {mediaKey,type Media,type Platform} from "../types";
import {catalogProgram,curatedTv} from "./catalog-programs";
import {catalogFieldMatcher,catalogPopularity,matchesGenreIntent,titleSearchRank,searchFieldWeights} from "./catalog-ranking";
import {canonicalTitle,genreSearchCategories,titleSearchProbes} from "./catalog-search";
import {readTitleIndex} from "./title-index";

export type CatalogHit={
  media:Media;
  checked:boolean;
  link?:string;
  services:{name:string;mode:string;platform?:Platform}[];
};
type SearchPage={items:CatalogHit[];totalPages:number};
const blankHit=(media:Media):CatalogHit=>({media,checked:false,services:[]});
const indexPageSize=24;
const localRanks=new Map<string,CatalogHit[]>();
const indexes=new WeakMap<Media[],Map<string,Media>>();
function rankedIndex(query:string,index:Media[]){
  const key=query.trim().toLocaleLowerCase("es");
  const present=localRanks.get(key);if(present)return present;
  const hits=rankCatalogHits(query,index.map(blankHit));
  if(localRanks.size>=12)localRanks.delete(localRanks.keys().next().value!);
  if(index.length)localRanks.set(key,hits);return hits;
}
function indexedAliases(index:Media[]){
  const present=indexes.get(index);if(present)return present;
  const aliases=new Map(index.flatMap(media=>identifiers(media).map(key=>[key,media] as const)));
  indexes.set(index,aliases);return aliases;
}

async function read<T>(route:string,params:Record<string,string>,signal:AbortSignal):Promise<T>{
  const response=await fetch("/api/"+route+"?"+new URLSearchParams(params),{signal});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"No se pudo consultar el catálogo.");
  return data;
}

async function discoverGenres(categories:ReturnType<typeof genreSearchCategories>,page:string,signal:AbortSignal):Promise<SearchPage>{
  const results=await Promise.allSettled(categories.map(async ({type,facet})=>{
    const load=(region?:string)=>read<{items:Media[];totalPages:number}>("discovery",
      {type,facet,page,...(region?{region}:{})},signal);
    const regional=await load("MX").catch(()=>null);
    const result=regional&&(regional.items.length||page!=="1")?regional:await load();
    return {...result,items:result.items.filter(media=>curatedTv(media,facet))};
  }));
  const pages=results.flatMap(result=>result.status==="fulfilled"?[result.value]:[]);
  return {items:pages.flatMap(part=>part.items.map(blankHit)),totalPages:Math.max(1,...pages.map(part=>part.totalPages))};
}

function identifiers(media:Media){
  return [...new Set([
    mediaKey(media),media.tmdbId?media.type+":"+media.tmdbId:"",
    media.imdb?media.type+":"+media.imdb:"",
    ...[media.title,media.originalTitle].flatMap(title=>title?[media.type+":"+media.year+":"+title.normalize("NFKC").toLowerCase()]:[]),
  ].filter(Boolean))];
}

export function rankCatalogHits(query:string,items:CatalogHit[],limit=Infinity){
  const match=catalogFieldMatcher(query);
  const categories=genreSearchCategories(query);
  const ranked=items.flatMap(hit=>{
    if(catalogProgram(hit.media))return [];
    if(categories.length)return matchesGenreIntent(hit.media,categories)?[{hit,score:catalogPopularity(hit.media)+(hit.media.poster?2:0)}]:[];
    const score=match(hit.media);
    return score?[{hit,score:titleSearchRank(query,hit.media,score)}]:[];
  }).sort((a,b)=>b.score-a.score||
    Number(b.hit.checked)-Number(a.hit.checked)||(b.hit.media.voteCount??0)-(a.hit.media.voteCount??0)||
    b.hit.media.rating-a.hit.media.rating);
  const seen=new Set<string>();
  const results=[];
  for(const {hit} of ranked){
    const keys=identifiers(hit.media);
    if(keys.some(key=>seen.has(key)))continue;
    keys.forEach(key=>seen.add(key));
    results.push(hit);
    if(results.length===limit)break;
  }
  return results;
}

export async function findTitles(query:string,page:number,signal:AbortSignal):Promise<SearchPage>{
  const term=canonicalTitle(query);
  const pageNumber=String(page);
  const categories=genreSearchCategories(query);
  const load=(q:string,p=pageNumber)=>read<SearchPage>("search",{q,page:p,match:"title"},signal);
  if(categories.length){
    const genreHits=await discoverGenres(categories,pageNumber,signal);
    if(signal.aborted)throw signal.reason;
    const regional=rankCatalogHits(query,genreHits.items,40);
    if(regional.length||genreHits.totalPages>1)return {items:regional,totalPages:genreHits.totalPages};
    const index=await readTitleIndex();
    const local=rankedIndex(query,index);
    return {items:local.slice((page-1)*indexPageSize,page*indexPageSize),totalPages:Math.max(genreHits.totalPages,Math.ceil(local.length/indexPageSize))};
  }
  const [remote,index]=await Promise.all([load(term).catch(()=>null),readTitleIndex()]);
  const genreHits={items:[] as CatalogHit[],totalPages:1};
  if(signal.aborted)throw signal.reason;
  const local=rankedIndex(query,index);
  if(!remote&&!genreHits.items.length&&!local.length)throw new Error("No se pudo consultar el catálogo.");
  const match=catalogFieldMatcher(query);
  const items=[...(remote?.items??[]),...genreHits.items];
  if(page===1&&!categories.length&&!items.some(hit=>(match(hit.media)?.weight??0)>=searchFieldWeights.alternate)){
    const first=local.find(hit=>(match(hit.media)?.weight??0)>=searchFieldWeights.alternate);
    const correction=first?.media.title;
    const requests=correction&&correction!==term?[correction]:local.length?[]:titleSearchProbes(term);
    const probes=await Promise.allSettled(requests.map(q=>load(q,"1")));
    if(signal.aborted)throw signal.reason;
    for(const probe of probes)if(probe.status==="fulfilled")items.push(...probe.value.items);
  }

  const indexed=indexedAliases(index);
  const merged=items.map(hit=>{
    const known=identifiers(hit.media).map(key=>indexed.get(key)).find(Boolean);
    if(!known)return hit;
    const media=hit.media;
    return {...hit,media:{...known,...media,overview:media.overview||known.overview,
      alternateTitles:media.alternateTitles??known.alternateTitles,keywords:media.keywords??known.keywords,
      cast:media.cast??known.cast,synopsisTerms:media.synopsisTerms??known.synopsisTerms,
      imdb:media.imdb??known.imdb,tmdbId:media.tmdbId??known.tmdbId,voteCount:media.voteCount??known.voteCount,popularity:media.popularity??known.popularity}};
  });
  const localPage=local.slice((page-1)*indexPageSize,page*indexPageSize);
  return {items:rankCatalogHits(query,[...merged,...localPage],40),
    totalPages:Math.max(remote?.totalPages??1,genreHits.totalPages,Math.ceil(local.length/indexPageSize))};
}
