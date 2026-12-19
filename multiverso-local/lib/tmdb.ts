import { secret, hasTmdb } from "@/lib/runtime-env";
import {gatewayRead,gatewayStatus} from "./catalog-gateway";
import { cached } from "./db";
import { Media, Platform } from "./types";
import { demo, demoFor, playbackExample } from "./demo";
import {seasonalCollection} from "./home-discovery";
import {completeEpisodeText, needsEpisodeText} from "./episode-metadata";
import {enrichTvdbEpisodes, catalogHasTvdb} from "./tvdb";
import {cinemetaDetail, cinemetaDiscovery, cinemetaImdb, cinemetaLegacyId, cinemetaLogo, cinemetaRelated, cinemetaSearch, cinemetaSeason} from "./cinemeta";
import {canonicalTitle,fuzzyTitleScore,genreSearchCategories,titleSearchProbes} from "./luma/catalog-search";
import {catalogProgram,curatedTv,isWesternTv,wantsWesternTv,westernTvCountries} from "./luma/catalog-programs";
import {recommendationGenreAffinity} from "./recommendations";
const names: Record<Platform, RegExp> = {
  netflix: /^Netflix(?: Standard with Ads)?$/i,
  disney: /^Disney(?: Plus|\+)(?: Standard with Ads)?$/i,
  prime: /^Amazon Prime Video(?: with Ads)?$/i,
  hbo: /^(HBO Max|Max)(?: (?:Basic|Standard) with Ads)?$/i,
  paramount: /^Paramount(?: Plus|\+)(?: Basic with Ads)?$/i,
};
const pendingMetadata=new Map<string,Promise<any>>();
export async function catalogHasTmdb(){return hasTmdb() || !!(await gatewayStatus()).tmdb;}
export async function tmdb(path: string, params: Record<string, string> = {}, seconds=21600) {
  const query = new URLSearchParams({ language: "es-MX", ...params });
  const cacheKey=`tmdb:${path}:${query}${seconds===21600?"":`:live-${seconds}`}`;
  const pending=pendingMetadata.get(cacheKey);
  if(pending)return pending;
  const request=cached(cacheKey, async () => {
    const requestQuery=new URLSearchParams(query);
    if(!hasTmdb()){
      const response=await gatewayRead("tmdb",path,requestQuery);
      if(!response.ok)throw new Error("El catálogo compartido no pudo consultar TMDB.");
      return response.json();
    }
    if(!secret("TMDB_TOKEN"))requestQuery.set("api_key",secret("TMDB_API_KEY"));
    const r = await fetch(`https://api.themoviedb.org/3/${path}?${requestQuery}`, {
      headers: secret("TMDB_TOKEN") ? { Authorization: `Bearer ${secret("TMDB_TOKEN")}` } : {},
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!r.ok) throw new Error(`TMDB respondió ${r.status}`);
    return r.json();
  },seconds).finally(()=>pendingMetadata.delete(cacheKey));
  pendingMetadata.set(cacheKey,request);
  return request;
}

export async function seasonMetadata(id:number,season:number,imdb?:string,title?:string){
  const fromCinemeta=cinemetaImdb(id);
  if(fromCinemeta)return cinemetaSeason(fromCinemeta,season);
  if(!await catalogHasTmdb()){
    const identifier=imdb || (title&&await cinemetaLegacyId("tv",id,title));
    return identifier?cinemetaSeason(identifier,season):{episodes:[]};
  }
  const path=`tv/${id}/season/${season}`;
  const primary=await tmdb(path,{},60);
  return completeEpisodeText(primary,language=>tmdb(path,{language},60),async episodes=>{
    if(!episodes.some(needsEpisodeText)||!await catalogHasTvdb())return episodes;
    const identifier=imdb||await tmdb(`tv/${id}/external_ids`).then(value=>value.imdb_id).catch(()=>undefined);
    return enrichTvdbEpisodes(identifier,season,episodes);
  });
}

export async function titleLogo(type:"tv"|"movie", id:number){
  const imdb=cinemetaImdb(id);
  if(imdb)return cinemetaLogo(type,imdb);
  if(!await catalogHasTmdb())return null;
  const {logos}=await tmdb(`${type}/${id}/images`,{include_image_language:"es,en,null"},604800);
  if(!Array.isArray(logos))return null;
  const languageRank=(code:unknown)=>code==="es"?0:code==="en"?1:2;
  const logo=logos.filter(item=>/^\/[a-z0-9_.-]+\.png$/i.test(item?.file_path||"")&&item.width>=120)
    .sort((a,b)=>languageRank(a.iso_639_1)-languageRank(b.iso_639_1)||
      (b.vote_count||0)-(a.vote_count||0)||(b.width||0)-(a.width||0))[0];
  return logo?`https://image.tmdb.org/t/p/w500${logo.file_path}`:null;
}
export function normalize(
  x: any,
  type: "tv" | "movie",
  platform?: Platform,
): Media {
  return {
    id: x.id,
    tmdbId:x.id,
    type,
    title: x.title || x.name || x.original_title || x.original_name,
    overview: x.overview,
    poster: x.poster_path
      ? `https://image.tmdb.org/t/p/w500${x.poster_path}`
      : "",
    backdrop: x.backdrop_path
      ? `https://image.tmdb.org/t/p/w1280${x.backdrop_path}`
      : "",
    year: (x.release_date || x.first_air_date || "").slice(0, 4),
    releaseDate:x.release_date||x.first_air_date||undefined,
    rating: x.vote_average || 0,
    voteCount: x.vote_count,
    keywords: (x.keywords?.keywords??x.keywords?.results)?.map((item:any)=>item.name),
    alternateTitles:(x.alternative_titles?.titles??x.alternative_titles?.results)?.map((item:any)=>item.title),
    platform,
    genres: x.genre_ids || x.genres?.map((g: any) => g.id),
    imdb: x.external_ids?.imdb_id,
    originalLanguage: x.original_language,
    originalTitle:x.original_title||x.original_name,
    seasons: x.seasons,
    runtime: x.runtime,
    cast: x.credits?.cast?.slice(0,12).map((c:any)=>c.name),
    directors: x.credits?.crew?.filter((c:any)=>c.job === "Director").map((c:any)=>c.name),
  };
}
function searchKey(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

async function searchTitles(type: "tv" | "movie" | "multi", query: string, page: number) {
  const args = {query, page: String(page), include_adult: "false"};
  const responses = await Promise.allSettled(
    ["es-MX", "en-US"].map(language => tmdb(`search/${type}`, {...args, language})),
  );
  const available = responses.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  if (!available.length) {
    const failure = responses.find(result => result.status === "rejected");
    throw failure?.reason || new Error("No se pudo buscar en TMDB");
  }

  const matches=new Map<string,any>();
  const add=(rows:any[])=>{for(const item of rows||[]){
    const kind=type==="multi"?item.media_type:type;
    if(kind==="movie"||kind==="tv")matches.set(`${kind}:${item.id}`,{...item,media_type:kind});
  }};
  available.forEach(response=>add(response.results));
  const score=(item:any)=>fuzzyTitleScore(query,[item.title,item.name,item.original_title,item.original_name]);
  // TMDB does not reliably correct misspellings. If its first pass has no
  // close title, query useful words separately and rank their merged results.
  if(page===1&&![...matches.values()].some(item=>score(item)>=.76)){
    const probes=titleSearchProbes(query);
    const recovered=await Promise.allSettled(probes.map(async probe=>{
      const responses=await Promise.allSettled(["es-MX","en-US"].map(language=>tmdb(`search/${type}`,{query:probe,page:"1",include_adult:"false",language})));
      return responses.flatMap(result=>result.status==="fulfilled"?result.value.results||[]:[]);
    }));
    recovered.forEach(result=>{if(result.status==="fulfilled")add(result.value);});
  }
  const ranked=[...matches.values()].map(media=>({media,score:score(media)}))
    .filter(item=>!catalogProgram(normalize(item.media,item.media.media_type)))
    .sort((a,b)=>b.score-a.score);
  return {
    results: ranked.filter(item=>item.score>=.68).map(item=>item.media),
    totalPages: Math.min(500, Math.max(...available.map(result => result.total_pages || 0))),
  };
}

export async function catalog(
  platform: Platform,
  type: "tv" | "movie",
  page = 1,
  region = "MX",
  facet = "Inicio",
  search = "",
) {
  if (!await catalogHasTmdb())
    return { items: demoFor(platform, type), demo: true, totalPages: 1 };
  const providers = await tmdb(`watch/providers/${type}`, {
    watch_region: region,
  });
  const ids = providers.results
    .filter((p: any) => names[platform].test(p.provider_name))
    .map((p: any) => p.provider_id);
  if (!ids.length) return { items: [], demo: false, totalPages: 0 };
  if (search.trim()) {
    const result = await searchTitles(type, search.trim(), page);
    const matches: Media[] = [];
    // Bound concurrency to five metadata requests at a time.
    for (let offset = 0; offset < result.results.length; offset += 5) {
      const batch = await Promise.all(
        result.results.slice(offset, offset + 5).map(async (x: any) => {
          const availability = await tmdb(`${type}/${x.id}/watch/providers`);
          const regional = availability.results?.[region];
          return [...(regional?.flatrate || []), ...(regional?.ads || [])].some((p: any) =>
            ids.includes(p.provider_id),
          )
            ? normalize(x, type, platform)
            : null;
        }),
      );
      matches.push(...(batch.filter(Boolean) as Media[]));
    }
    return { items: matches.filter(item=>!catalogProgram(item)), demo: false, totalPages: result.totalPages };
  }
  const extras: Record<string, string> = {};
  const companies: Record<string, string> = {
    Disney: "Walt Disney Pictures",
    PIXAR: "Pixar",
    MARVEL: "Marvel Studios",
    "STAR WARS": "Lucasfilm",
    "NATIONAL GEOGRAPHIC": "National Geographic",
    STAR: "20th Century",
    Hulu: "Hulu",
    "Amazon MGM": "Amazon MGM Studios",
    HBO: "HBO",
    "max originals": "HBO Max",
    DC: "DC Entertainment",
    "Warner Bros.": "Warner Bros. Pictures",
    discovery: "Discovery",
    "Paramount+ Originals": "Paramount",
    SHOWTIME: "Showtime",
    CBS: "CBS Studios",
    Nickelodeon: "Nickelodeon",
    MTV: "MTV",
    "Comedy Central": "Comedy Central",
  };
  if (facet==="K-dramas"&&type!=="tv")return {items:[],demo:false,totalPages:0};
  Object.assign(extras,discoveryFilters(type,facet));
  const releaseDate=type==="tv"?"first_air_date.lte":"primary_release_date.lte";
  extras[releaseDate]=new Date().toISOString().slice(0,10);
  if (companies[facet]) {
    const found = await tmdb("search/company", { query: companies[facet] });
    const companyIds = found.results
      .filter((c: any) =>
        c.name.toLowerCase().includes(companies[facet].toLowerCase()),
      )
      .slice(0, 5)
      .map((c: any) => c.id);
    if (!companyIds.length) return { items: [], demo: false, totalPages: 0 };
    extras.with_companies = companyIds.join("|");
  }
  const data = await tmdb(`discover/${type}`, {
    watch_region: region,
    with_watch_providers: ids.join("|"),
    with_watch_monetization_types: "flatrate|ads",
    include_adult: "false",
    page: String(page),
    ...extras,
  });
  return {
    items: data.results.filter((x:any)=>!x.adult).map((x: any) => ({
      ...normalize(x, type, platform),
      brands: companies[facet] ? [facet] : [],
    })).filter((item:Media)=>!catalogProgram(item)),
    demo: false,
    totalPages: Math.min(data.total_pages,500),
  };
}
function discoveryFilters(type: Media["type"], facet: string){
  const extras: Record<string,string> = {};
  const genres: Record<string, string> = {
    Acción: type === "tv" ? "10759" : "28",
    Drama: "18",
    Comedia: "35", Animación: "16", Documentales: "99", Misterio: "9648",
    Familia: "10751", Crimen: "80",
    Aventura: type === "tv" ? "10759" : "12",
    Fantasía: type === "tv" ? "10765" : "14",
    Romance: type === "tv" ? "18" : "10749",
    Suspenso: type === "tv" ? "9648" : "53",
    Terror: type === "tv" ? "9648" : "27",
    "Ciencia ficción": type === "tv" ? "10765" : "878",
    Historia:"36", Música:"10402", Guerra:type==="tv"?"10768":"10752", "Guerra y política":"10768",
    Western:"37", Infantil:"10762",
    Telenovela:"10766",
  };
  if(facet==="Historias reales")extras.with_keywords="9672";
  if(facet==="De temporada"){
    const current=seasonalCollection();
    if(current.keywords)extras.with_keywords=current.keywords;
    if(current.genres)extras.with_genres=current.genres;
  }
  if(facet==="Giros inesperados")extras.with_genres="9648,53";
  if(facet==="Realidades extrañas")extras.with_genres="10765,9648";
  if (facet === "K-dramas") {
    extras.with_origin_country = "KR";
    extras.with_original_language = "ko";
    extras.with_genres = "18";
  }
  if (facet === "Anime") extras.with_original_language = "ja";
  if (facet === "Anime") extras.with_genres = "16";
  if (genres[facet]) extras.with_genres = genres[facet];
  if (facet === "K-dramas") extras["vote_count.gte"]="15";
  if (facet === "Mejor valoradas") {extras.sort_by="vote_average.desc";extras["vote_count.gte"]="200";}
  if (facet === "Novedades populares")
    extras.sort_by =
      type === "tv" ? "first_air_date.desc" : "primary_release_date.desc";
  return extras;
}
export async function discoverCatalog(type: Media["type"], page: number, facet="", mexicoOnly=false) {
  const westernTv=type==="tv"&&wantsWesternTv(facet);
  if(mexicoOnly&&!await catalogHasTmdb())throw Error("El catálogo de México no está disponible.");
  if(!await catalogHasTmdb())return cinemetaDiscovery(type,page,facet).then(result=>({
    ...result,items:result.items.filter(item=>curatedTv(item,facet)),
  })).catch(error=>{
    if(facet||page!==1)throw error;
    return {items:demo.filter(media=>media.type===type),totalPages:1,demo:true};
  });
  if(facet==="Palma de Oro"&&!mexicoOnly){
    // Cannes award archive, matched to the corresponding TMDB movie IDs.
    const winners=[915935,497828,496243,505192];
    const entries=await Promise.allSettled(winners.map(id=>tmdb(`movie/${id}`)));
    return {items:entries.flatMap(entry=>entry.status==="fulfilled"&&!entry.value.adult?
      [normalize(entry.value,"movie")]:[]),totalPages:1,demo:false};
  }
  const data=await tmdb(`discover/${type}`,{
    include_adult:"false",
    sort_by:"popularity.desc",
    page:String(page),
    [type==="tv"?"first_air_date.lte":"primary_release_date.lte"]:new Date().toISOString().slice(0,10),
    ...discoveryFilters(type,facet),
    ...(mexicoOnly?{watch_region:"MX",with_watch_monetization_types:"flatrate|free|ads|rent|buy"}:{}),
    ...(type==="tv"&&hasTmdb()?{without_genres:facet==="Telenovela"?"10763,10764,10767":"10763,10764,10767,10766"}:{}),
    ...(westernTv&&facet!=="Telenovela"?{with_origin_country:westernTvCountries}:{}),
  },3600);
  return {
    items:data.results.filter((item:any)=>!item.adult).map((item:any)=>normalize(item,type))
      .filter((item:Media)=>curatedTv(item,facet)),
    totalPages:Math.min(data.total_pages,500),
    demo:false,
  };
}
export async function relatedTitles(type:Media["type"],id:number):Promise<Media[]> {
  const imdb=cinemetaImdb(id);
  if(imdb)return cinemetaRelated(type,imdb);
  if(!await catalogHasTmdb())return [];
  const [seed,response]=await Promise.all([tmdb(`${type}/${id}`),tmdb(`${type}/${id}/recommendations`)]);
  const source=normalize(seed,type);
  return Array.isArray(response.results)?response.results.filter((item:any)=>item.adult===false&&item.poster_path)
    .map((item:any)=>normalize(item,type)).filter((item:Media)=>!catalogProgram(item)&&recommendationGenreAffinity(source,item)>0)
    .sort((a:Media,b:Media)=>recommendationGenreAffinity(source,b)-recommendationGenreAffinity(source,a)).slice(0,40):[];
}

export async function detail(type: "tv" | "movie", id: number, savedImdb?:string, title?:string) {
  const imdb=cinemetaImdb(id);
  if(imdb)return cinemetaDetail(type,imdb,id);
  if (!await catalogHasTmdb()) {
    const m = demo.find((x) => x.type === type && x.id === id);
    const lookupTitle=title || m?.title;
    const identifier=savedImdb || (lookupTitle&&await cinemetaLegacyId(type,id,lookupTitle));
    if(identifier)return cinemetaDetail(type,identifier,id);
    if (!m) throw new Error("Título no encontrado");
    return { ...m, demo: true };
  }
  return normalize(
    await tmdb(`${type}/${id}`, { append_to_response: "external_ids,credits" },type==="tv"?120:21600),
    type,
  );
}

export async function searchCatalog(query: string, page: number, region = "MX", titleOnly=false) {
  query=canonicalTitle(query);
  const genreCategories=titleOnly?[]:genreSearchCategories(query);
  if(genreCategories.length){
    const groups=await Promise.all(genreCategories.map(async category=>{
      const result=await discoverCatalog(category.type,page,category.facet,await catalogHasTmdb());
      return {items:result.items.map((media:Media)=>({media,checked:false,services:[]})),totalPages:result.totalPages};
    }));
    return {items:groups.flatMap(group=>group.items),totalPages:Math.max(page,...groups.map(group=>group.totalPages)),region};
  }
  if(!await catalogHasTmdb()){
    const term=searchKey(query);
    const sample=page===1&&term&&searchKey(playbackExample.title).includes(term)?[playbackExample]:[];
    const remote=await cinemetaSearch(query,page).catch(error=>{
      if(sample.length)return {items:[],totalPages:1};
      throw error;
    });
    const items=[...sample,...remote.items].filter(media=>!catalogProgram(media)).map(media=>({media,checked:false,services:[]}));
    return {items,totalPages:remote.totalPages,region};
  }
  const aliasQuery = page === 1 && /^(little women|las hermanas)$/i.test(query);
  const [main, alias] = await Promise.all([
    searchTitles("multi", query, page),
    aliasQuery ? searchTitles("tv", "작은 아씨들", 1).catch(() => null) : null,
  ]);
  const koreanSeries = alias?.results.find(x => x.original_name === "작은 아씨들" && x.first_air_date?.startsWith("2022"));
  const candidates = koreanSeries
    ? [koreanSeries, ...main.results.filter(x => x.media_type !== "tv" || x.id !== koreanSeries.id)]
    : main.results;
  const filtered=candidates.map(raw=>({raw,media:normalize(raw,raw.media_type)})).filter(item=>!catalogProgram(item.media));
  const items=[];
  for(let index=0;index<filtered.length;index+=5){
    const batch=await Promise.all(filtered.slice(index,index+5).map(async ({raw,media})=>{
    const path=[raw.media_type,raw.id,"watch/providers"].join("/");
    const availability=await tmdb(path).catch(()=>null);
    const providers=availability?.results?.[region];
    const options:[string,any[]][]=[["Suscripción",providers?.flatrate||[]],["Con anuncios",providers?.ads||[]],["Gratis",providers?.free||[]],["Renta",providers?.rent||[]],["Compra",providers?.buy||[]]];
    return {
      media,checked:availability!==null,originalTitle:raw.original_name||raw.original_title,
      link:typeof providers?.link==="string"&&providers.link.startsWith("https://www.themoviedb.org/")?providers.link:undefined,
      services:options.flatMap(([mode,list])=>list.map(service=>({
        name:service.provider_name,mode,
        platform:(Object.keys(names) as Platform[]).find(key=>names[key].test(service.provider_name)),
      }))),
    };
    }));
    items.push(...batch);
  }
  return {items,totalPages:main.totalPages,region};
}

