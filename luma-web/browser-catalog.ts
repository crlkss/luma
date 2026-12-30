import {cinemetaArtwork,cinemetaEpisodes,cinemetaFacets,cinemetaImdb,normalizeCinemeta,stremioType,type CinemetaItem} from "@/lib/cinemeta-format";
import type {Media} from "@/lib/types";
import {catalogProgram,curatedTv,hasReleased} from "@/lib/luma/catalog-programs";
import {canonicalTitle,fuzzyTitleScore,genreSearchCategories,titleSearchProbes} from "@/lib/luma/catalog-search";
import {readTitleIndex} from "@/lib/luma/title-index";
import {gatewayRead,gatewayStatus} from "@/lib/catalog-gateway";
import {normalize as normalizeTmdb,discoveryFilters,catalogCompanies} from "@/lib/luma/catalog-discovery";
import {westernTvCountries,wantsWesternTv,isWesternLanguage} from "@/lib/luma/catalog-programs";

type Snapshot = {library:Media[];platforms:Record<string,Media[]>;regional?:Record<string,Media[]>;festival?:Media[]};
const endpoint = "https://v3-cinemeta.strem.io/";
const normalize = (value:string) => value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim();
const cached = new Map<string,{until:number;data:unknown}>();
const imdbId=/^tt\d{7,10}$/;
const externalIds=new Map<string,string>();

export async function browserImdb(type:Media["type"],id:number,signal:AbortSignal){
  if(!Number.isSafeInteger(id)||id<1||id>999999999||signal.aborted)return;
  const key=`${type}/${id}/external_ids`;
  if(externalIds.has(key))return externalIds.get(key);
  try{
    const response=await gatewayRead("tmdb",key,undefined,3500);
    if(!response.ok||signal.aborted)return;
    const {imdb_id}=await response.json();
    if(typeof imdb_id!=="string"||!imdbId.test(imdb_id))return;
    if(externalIds.size>=128)externalIds.delete(externalIds.keys().next().value!);
    externalIds.set(key,imdb_id);
    return imdb_id;
  }catch{}
}

export function browserCatalog(fetcher:typeof fetch) {
  let snapshot:Promise<Snapshot>|undefined;
  let catalogOrigin:Promise<string|undefined>|undefined;
  const livePages=new Map<string,{until:number;value:{items:Media[];totalPages:number;demo:boolean}}>();
  async function liveCatalog(path:string,params:URLSearchParams,signal:AbortSignal){
    catalogOrigin??=fetcher(import.meta.env.BASE_URL+"media-gateway.json").then(response=>response.json()).then(data=>{
      const url=new URL(data.origin);return url.protocol==="https:"&&!url.username&&!url.password&&url.pathname==="/"?url.origin:undefined;
    }).catch(()=>undefined);
    const origin=await catalogOrigin;
    const url=origin?new URL("/v1/catalog",origin):undefined;
    if(url){url.search=new URLSearchParams(params).toString();url.searchParams.set("path",path);}
    const response=url?await fetcher(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(4900)])}):await gatewayRead("tmdb",path,params,4900);
    if(!response.ok)throw Error("Catálogo no disponible");
    return response.json();
  }
  async function liveDiscovery(type:Media["type"],page:number,facet:string,signal:AbortSignal,platform?:string){
    const key=[type,facet,page,platform??""].join(":");const cached=livePages.get(key);
    if(cached&&cached.until>Date.now())return cached.value;
    const params=new URLSearchParams({language:"es-MX",page:String(page),sort_by:"popularity.desc",watch_region:"MX",
      with_watch_monetization_types:platform?"flatrate|ads":"flatrate|free|ads|rent|buy",
      [type==="tv"?"first_air_date.lte":"primary_release_date.lte"]:new Date().toISOString().slice(0,10),...discoveryFilters(type,facet)});
    if(type==="tv"&&wantsWesternTv(facet)&&facet!=="Telenovela")params.set("with_origin_country",westernTvCountries);
    if(platform){
      const names:Record<string,RegExp>={netflix:/^Netflix(?: Standard with Ads)?$/i,disney:/^Disney(?: Plus|\+)(?: Standard with Ads)?$/i,prime:/^Amazon Prime Video(?: with Ads)?$/i,hbo:/^(?:HBO Max|Max)(?: (?:Basic|Standard) with Ads)?$/i,paramount:/^Paramount(?: Plus|\+)(?: Basic with Ads)?$/i};
      const providers=await liveCatalog("watch/providers/"+type,new URLSearchParams({watch_region:"MX"}),signal);
      const ids=(providers.results??[]).filter((provider:any)=>names[platform]?.test(provider.provider_name)).map((provider:any)=>provider.provider_id);
      if(!ids.length)throw Error("Plataforma no disponible");params.set("with_watch_providers",ids.join("|"));
    }
    const company=catalogCompanies[facet];
    if(company){
      const found=await liveCatalog("search/company",new URLSearchParams({query:company}),signal);
      const ids=(found.results??[]).filter((item:any)=>String(item.name).toLowerCase().includes(company.toLowerCase())).slice(0,5).map((item:any)=>item.id);
      if(!ids.length)return {items:[],totalPages:1,demo:false};params.set("with_companies",ids.join("|"));
    }
    const data=await liveCatalog("discover/"+type,params,signal);
    const items=(data.results??[]).filter((item:any)=>!item.adult).map((item:any)=>normalizeTmdb(item,type,platform as Media["platform"]))
      .filter((item:Media)=>item.poster&&hasReleased(item)&&curatedTv(item,facet)&&(type!=="movie"||facet==="Anime"||isWesternLanguage(item)));
    const result={items,totalPages:Math.min(500,Math.max(1,Number(data.total_pages)||1)),demo:false};
    if(livePages.size>=70)livePages.delete(livePages.keys().next().value!);livePages.set(key,{until:Date.now()+180000,value:result});return result;
  }
  async function readSnapshot() {
    return snapshot ??= fetcher(import.meta.env.BASE_URL+"catalog-snapshot.json")
      .then(response=>{if(!response.ok)throw Error("Biblioteca no disponible.");return response.json() as Promise<Snapshot>;})
      .catch(error=>{snapshot=undefined;throw error;});
  }
  async function cine<T>(path:string, signal:AbortSignal):Promise<T> {
    const hit=cached.get(path);
    if(hit&&hit.until>Date.now())return hit.data as T;
    const response=await fetcher(endpoint+path+".json",{signal,credentials:"omit"});
    if(!response.ok)throw Error("No se pudo consultar el catálogo. Intenta de nuevo.");
    const data=await response.json();
    if(cached.size>=160)cached.delete(cached.keys().next().value!);
    cached.set(path,{data,until:Date.now()+900_000});
    return data;
  }
  const meta = (type:Media["type"], imdb:string, signal:AbortSignal) =>
    cine<{meta:CinemetaItem}>(`meta/${stremioType(type)}/${imdb}`,signal).then(data=>data.meta);
  async function list(type:Media["type"], collection:string, extra:string, signal:AbortSignal) {
    const result=await cine<{metas:CinemetaItem[]}>(`catalog/${stremioType(type)}/${collection}${extra?"/"+extra:""}`,signal);
    return Array.isArray(result.metas)?result.metas:[];
  }
  const rows=(metas:CinemetaItem[],type:Media["type"])=>metas.flatMap(item=>normalizeCinemeta(item,type)??[]);
  async function lookup(type:Media["type"],id:number,params:URLSearchParams,signal:AbortSignal){
    const data=await readSnapshot().catch(()=>undefined);
    const local=data?.library.find(item=>item.id===id&&item.type===type);
    const seen=Object.values(data?.platforms??{}).flat().find(item=>item.id===id&&item.type===type)
      ??(!cinemetaImdb(id)?(await readTitleIndex()).find(item=>item.id===id&&item.type===type):undefined);
    const requestedImdb=params.get("imdb")??"";
    let imdb=imdbId.test(requestedImdb)?requestedImdb:cinemetaImdb(id)||local?.imdb||seen?.imdb;
    if(!imdb)imdb=await browserImdb(type,id,signal);
    if (!imdb && (seen || params.get("title"))) {
      const query=seen?.originalTitle||seen?.title||params.get("title")||"";
      const candidates=await list(type,"top",`search=${encodeURIComponent(query)}`,signal).catch(()=>[]);
      imdb=candidates.find(item=>normalize(item.name)===normalize(query)
        && (!seen?.year||String(item.releaseInfo||item.year||"").startsWith(seen.year)))?.id;
    }
    const value=imdb?await meta(type,imdb,signal).catch(error=>{if((local||seen)&&!signal.aborted)return undefined;throw error;}):undefined;
    if (!value && !local && !seen)throw Error("No se encontró la ficha del título.");
    return {value,local,seen};
  }
  async function discovery(type:Media["type"],page:number,facet:string,signal:AbortSignal,mexicoOnly=false){
    if(facet==="Palma de Oro")return {items:page===1&&type==="movie"?(await readSnapshot()).festival??[]:[],totalPages:1,demo:false};
    if(mexicoOnly){
      try{return await liveDiscovery(type,page,facet,signal);}catch(error){if(signal.aborted)throw error;}
      const snapshot=await readSnapshot();
      const special=["Anime","K-dramas","Mejor valoradas","Historias reales","De temporada","Giros inesperados","Realidades extrañas"].includes(facet);
      const genre=genreSearchCategories(facet).find(row=>row.type===type)?.facet;
      const genreIds:Record<string,number>={Acción:type==="tv"?10759:28,Aventura:type==="tv"?10759:12,
        Comedia:35,Crimen:80,Drama:18,Misterio:9648,"Ciencia ficción":type==="tv"?10765:878,
        Animación:16,Suspenso:type==="tv"?9648:53,Romance:type==="tv"?18:10749,Terror:type==="tv"?9648:27,
        Fantasía:type==="tv"?10765:14,Familia:10751,Documentales:99,Telenovela:10766,
        Historia:36,Música:10402,Guerra:10752,"Guerra y política":10768,Western:37,Infantil:10762};
      const pool=[...(snapshot.regional?.[`${type}:${special?facet:""}`]??[]),
        ...(special?[]:Object.values(snapshot.platforms).flat().filter(item=>item.type===type))];
      let items=[...new Map(pool.filter(item=>hasReleased(item)&&curatedTv(item,facet)&&
        (!genre||!genreIds[genre]||item.genres?.includes(genreIds[genre])))
        .map(item=>[item.id,item])).values()];
      if(facet==="Mejor valoradas")items=items.sort((a,b)=>b.rating-a.rating);
      return {items:items.slice((page-1)*20,page*20),totalPages:Math.max(1,Math.ceil(items.length/20)),demo:false};
    }
    const genre=cinemetaFacets[facet];
    const selected=facet==="Mejor valoradas"?"imdbRating":facet==="Novedades populares"?"year":"top";
    if(["Historias reales","De temporada"].includes(facet))return {items:[],totalPages:1,demo:false};
    const extra=[selected==="year"?"genre="+new Date().getFullYear():genre?`genre=${encodeURIComponent(genre)}`:"",page>1?`skip=${(page-1)*50}`:""].filter(Boolean).join("&");
    const metas=await list(type,selected,extra,signal);
    const filtered=facet==="Anime"?metas.filter(item=>/\bJapan\b/i.test(item.country||"")):
      facet==="K-dramas"?metas.filter(item=>/\b(korea|south korea|republic of korea)\b/i.test(item.country||"")):metas;
    const items=rows(filtered,type).filter(item=>curatedTv(item,facet));
    return {items,totalPages:metas.length>=50?page+1:page,demo:false};
  }
  return {
    async library(){return (await readSnapshot()).library;},
    clear(){cached.clear();livePages.clear();snapshot=undefined;},
    discovery,
    async platform(platform:string,type:Media["type"],page:number,facet:string,query:string,signal:AbortSignal){
      if(!query)try{return await liveDiscovery(type,page,facet,signal,platform);}catch(error){if(signal.aborted)throw error;}
      const sort=facet==="Mejor valoradas"?"vote_average.desc":"popularity.desc";
      const supported=["","Inicio","Mejor valoradas","Popular","Novedades populares","Series","Películas","Todas","Todos"];
      const {platforms}=await readSnapshot();
      const data=platforms[`${platform}:${type}:${sort}`]||[];
      const items=page===1&&supported.includes(facet)?
        data.filter(item=>curatedTv(item,facet)&&(!query||fuzzyTitleScore(query,[item.title,item.originalTitle])>=.7)):[];
      return {items,totalPages:1,demo:false};
    },
    async search(query:string,page:number,signal:AbortSignal,titleOnly=false) {
      query=canonicalTitle(query);
      if(query.trim().length<2)return {items:[],totalPages:1};
      const genreCategories=titleOnly?[]:genreSearchCategories(query);
      if(genreCategories.length){
        const groups=await Promise.all(genreCategories.map(category=>discovery(category.type,page,category.facet,signal,true).then(result=>result.items.length||page>1?result:discovery(category.type,page,category.facet,signal))));
        return {items:groups.flatMap(group=>group.items),totalPages:Math.max(1,...groups.map(group=>group.totalPages))};
      }
      try{
        const data=await liveCatalog("search/multi",new URLSearchParams({query,language:"es-MX",page:String(page)}),signal);
        const items=(data.results??[]).filter((row:any)=>!row.adult&&["movie","tv"].includes(row.media_type)).map((row:any)=>normalizeTmdb(row,row.media_type)).filter((item:Media)=>!catalogProgram(item));
        if(items.length||page>1)return {items,totalPages:Math.min(500,Number(data.total_pages)||1)};
      }catch(error){if(signal.aborted)throw error;}
      if(page>1)return {items:[],totalPages:1};
      const local=(await readSnapshot().catch(()=>({library:[]}))).library
        .filter(item=>fuzzyTitleScore(query,[item.title,item.originalTitle])>=.7);
      const searchTerm=(term:string)=>Promise.allSettled((["movie","tv"] as const).map(async type=>
        rows(await list(type,"top",`search=${encodeURIComponent(term)}`,signal),type)));
      const replies=await searchTerm(query);
      if(replies.every(reply=>reply.status==="rejected")&&!local.length)throw Error("No hay conexión con el catálogo.");
      let items=replies.flatMap(reply=>reply.status==="fulfilled"?reply.value:[]);
      const matchScore=(item:Media)=>fuzzyTitleScore(query,[item.title,item.originalTitle]);
      if(!items.some(item=>matchScore(item)>=.76)){
        const recovered=await Promise.all(titleSearchProbes(query).map(term=>searchTerm(term)));
        items=[...items,...recovered.flatMap(group=>group.flatMap(reply=>reply.status==="fulfilled"?reply.value:[]))
          .filter(item=>matchScore(item)>=.72)];
      }
      const imdb=new Set(local.map(item=>item.imdb).filter(Boolean));
      const unique=[...new Map([...local,...items.filter(item=>!imdb.has(item.imdb))]
        .filter(item=>!catalogProgram(item)).map(item=>[`${item.type}:${item.imdb||item.id}`,item])).values()];
      return {items:unique.sort((a,b)=>matchScore(b)-matchScore(a)),totalPages:1};
    },
    async related(type:Media["type"],id:number,params:URLSearchParams,signal:AbortSignal){
      if(!cinemetaImdb(id)){
        try{
          const response=await gatewayRead("tmdb",type+"/"+id+"/recommendations",new URLSearchParams({language:"es-MX"}),3500);
          if(response.ok&&!signal.aborted){
            const data=await response.json();
            const related=(data.results??[]).filter((item:any)=>!item.adult&&item.poster_path).map((item:any)=>normalizeTmdb(item,type)).filter((item:Media)=>!catalogProgram(item)&&hasReleased(item));
            if(related.length)return related.slice(0,30);
          }
        }catch{}
      }
      const {value}=await lookup(type,id,params,signal);
      const genre=value?.genres?.[0];
      if(!genre)return [];
      const suggestions=await list(type,"top",`genre=${encodeURIComponent(genre)}`,signal);
      return rows(suggestions.filter(item=>item.id!==value?.id),type).slice(0,12);
    },
    async detail(type:Media["type"],id:number,params:URLSearchParams,signal:AbortSignal) {
      const {value,local,seen}=await lookup(type,id,params,signal);
      const base=value?normalizeCinemeta(value,type):undefined;
      const episodes=value&&type==="tv"?cinemetaEpisodes(value):[];
      const seasons=new Map<number,number>();
      for(const episode of episodes)seasons.set(episode.season_number,(seasons.get(episode.season_number)||0)+1);
      const seasonsList=Array.from(seasons,([season_number,episode_count])=>({season_number,episode_count,
        name:season_number?`Temporada ${season_number}`:"Especiales"}));
      return {...base,...seen,...local,id,imdb:base?.imdb||local?.imdb||seen?.imdb,
        tmdbId:base?.tmdbId??seen?.tmdbId??local?.tmdbId??(!cinemetaImdb(id)&&seen?id:undefined),
        seasons:local?.seasons||seen?.seasons||(seasonsList.length?seasonsList:undefined)};
    },
    async season(id:number,season:number,params:URLSearchParams,signal:AbortSignal){
      const {value,local}=await lookup("tv",id,params,signal);
      const episodes=local?.episodes?.length&&season===1?local.episodes:value?cinemetaEpisodes(value):[];
      return {episodes:episodes.filter(item=>item.season_number===season)};
    },
    async logo(type:Media["type"],id:number,params:URLSearchParams,signal:AbortSignal) {
      const {value}=await lookup(type,id,params,signal);
      return {logo:cinemetaArtwork(value?.logo)||null};
    },
  };
}
