import { cached } from "./db";
import {gatewayRead,gatewayStatus} from "./catalog-gateway";
import { enrichTvdbEpisodes, tvdbDetail } from "./tvdb";
import type { Media } from "./types";
import {cinemetaImdb, cinemetaArtwork as artwork, normalizeCinemeta as normalize,
  cinemetaFacets as facets, cinemetaEpisodes as episodes, genreId, stremioType, type CinemetaItem as Meta} from "./cinemeta-format";
import {fuzzyTitleScore} from "./luma/catalog-search";
import {catalogProgram} from "./luma/catalog-programs";

const root = "https://v3-cinemeta.strem.io";
const catalogSize = 50;
const searchSize = 20;
const imdbPattern = /^tt\d{7,10}$/;
const curated = ["Historias reales", "De temporada"];
const pending = new Map<string, Promise<unknown>>();

export {cinemetaImdb} from "./cinemeta-format";

async function get<T>(resource: string, ttl: number, validate: (value: T) => boolean): Promise<T> {
  const existing = pending.get(resource);
  if (existing) return existing as Promise<T>;
  const request = cached(`cinemeta:v1:${resource}`, async () => {
    if((await gatewayStatus()).cinemeta){
      const shared=await gatewayRead("cinemeta",decodeURIComponent(resource)).then(async response=>
        response.ok?await response.json() as T:undefined).catch(()=>undefined);
      if(shared!==undefined&&validate(shared))return shared;
    }
    const signal = AbortSignal.timeout(6500);
    const options = { signal, cache: "no-store", redirect: "manual" } as const;
    let response = await fetch(`${root}/${resource}.json`, options);
    for (let hop = 0; hop < 2 && [301,302,303,307,308].includes(response.status); hop++) {
      const target = new URL(response.headers.get("location") || "", response.url);
      if (![root, "https://cinemeta-catalogs.strem.io"].includes(target.origin) || target.username || target.password) {
        throw new Error("Cinemeta redirigió a un servidor desconocido.");
      }
      response = await fetch(target, options);
    }
    if (!response.ok) throw new Error(`Cinemeta respondió ${response.status}.`);
    const value = await response.json() as T;
    if (!validate(value)) throw new Error("Cinemeta devolvió una respuesta inesperada.");
    return value;
  }, ttl).finally(() => pending.delete(resource));
  pending.set(resource, request);
  return request;
}

async function meta(type: Media["type"], imdb: string) {
  if (!imdbPattern.test(imdb)) throw new Error("Identificador de catálogo no válido.");
  const result = await get<{meta: Meta}>(`meta/${stremioType(type)}/${imdb}`, 21600, value => value?.meta?.id === imdb);
  return result.meta;
}

export async function cinemetaTrailer(type: Media["type"], imdb: string) {
  const { trailers } = await meta(type, imdb);
  return Array.isArray(trailers) ? trailers.find(item =>
    item?.type === "Trailer" && /^[\w-]{11}$/.test(item.source || ""))?.source : undefined;
}

export async function cinemetaDetail(type: Media["type"], imdb: string, id?: number) {
  const [item, spanish] = await Promise.all([meta(type, imdb), tvdbDetail(type, imdb)]);
  const media = normalize(item, type);
  if (!media) throw new Error("Título no encontrado.");
  const seasons = new Map<number, number>();
  if (type === "tv") for (const episode of episodes(item)) seasons.set(episode.season_number, (seasons.get(episode.season_number) || 0) + 1);
  const title = spanish?.title || media.title;
  const overview = spanish?.overview || media.overview;
  return { ...media, title, overview, metadataSource: title !== media.title || overview !== media.overview ? "tvdb" as const : undefined, id: id ?? media.id,
    seasons: type === "tv" ? [...seasons].map(([season_number, episode_count]) => ({
      season_number, episode_count, name: season_number ? `Temporada ${season_number}` : "Especiales",
    })) : undefined,
  };
}

export async function cinemetaSeason(imdb: string, season: number) {
  const primary = episodes(await meta("tv", imdb)).filter(episode => episode.season_number === season);
  return { episodes: await enrichTvdbEpisodes(imdb, season, primary, true) };
}

export async function cinemetaLogo(type: Media["type"], imdb: string) {
  return artwork((await meta(type, imdb)).logo) || null;
}

async function catalog(type: Media["type"], id: string, page: number, extra: string, limit: number) {
  const from = (page - 1) * limit;
  const args = [extra, from ? `skip=${from}` : ""].filter(Boolean).join("&");
  const { metas } = await get<{ metas: Meta[] }>(`catalog/${stremioType(type)}/${id}${args ? "/" + args : ""}`, 1800, value => Array.isArray(value?.metas));
  return { metas, totalPages: Math.min(500, metas.length >= limit ? page + 1 : page) };
}

export async function cinemetaDiscovery(type: Media["type"], page: number, facet: string) {
  if (facet === "Palma de Oro" && type === "movie" && page === 1) {
    const winners = await Promise.allSettled(["tt17009710", "tt7322224", "tt6751668", "tt8075192"].map(imdb => cinemetaDetail(type, imdb)));
    return { items: winners.flatMap(item => item.status === "fulfilled" ? [item.value] : []), totalPages: 1, demo: false };
  }
  if (curated.includes(facet)) return { items: [], totalPages: 0, demo: false };
  const genre = facets[facet];
  const collection = facet === "Mejor valoradas" ? "imdbRating" : facet === "Novedades populares" ? "year" : "top";
  const extra = collection === "year" ? `genre=${new Date().getFullYear()}` : genre ? `genre=${encodeURIComponent(genre)}` : "";
  const { metas, totalPages } = await catalog(type, collection, page, extra, catalogSize);
  const filtered = facet === "Anime" ? metas.filter(item => /\bJapan\b/i.test(item.country || "")) :
    facet === "K-dramas" ? metas.filter(item => /\b(korea|south korea|republic of korea)\b/i.test(item.country||"")) : metas;
  return { items: filtered.flatMap(item => normalize(item, type) || []), totalPages, demo: false };
}

export async function cinemetaSearch(query: string, page: number) {
  if (page > 1) return { items: [], totalPages: 1 };
  const search=(term:string)=>Promise.allSettled((["movie", "tv"] as const).map(async type=>{
    const {metas}=await catalog(type,"top",1,`search=${encodeURIComponent(term)}`,searchSize);
    return metas.flatMap(item=>normalize(item,type)||[]);
  }));
  const results=await search(query);
  const available=results.flatMap(result=>result.status==="fulfilled"?[result.value]:[]);
  if(!available.length)throw new Error("Cinemeta no pudo completar la búsqueda.");
  const main=available.flat();
  const score=(media:Media)=>fuzzyTitleScore(query,[media.title,media.originalTitle]);
  let items=main;
  if(!main.some(media=>score(media)>=.76)){
    const words=query.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim().split(" ").filter(word=>word.length>=3);
    const probes=words.length>1?words.slice(0,2):words.length===1&&words[0].length>=5?[words[0].slice(0,-1),words[0].slice(1)]:[];
    const recovered=await Promise.all(probes.map(term=>search(term)));
    items=[...items,...recovered.flatMap(rows=>rows.flatMap(result=>result.status==="fulfilled"?result.value:[]))
      .filter(media=>score(media)>=.72)];
  }
  items=[...new Map(items.filter(media=>!catalogProgram(media)).map(media=>[`${media.type}:${media.imdb||media.id}`,media])).values()]
    .sort((a,b)=>score(b)-score(a));
  // Cinemeta search returns at most 20 results per type, independent of the catalog pagination.
  return { items, totalPages: 1 };
}

export function cinemetaLegacyId(type: Media["type"], id: number, title: string) {
  return cached(`cinemeta:legacy:${type}:${id}`, async () => {
    const { metas } = await catalog(type, "top", 1, `search=${encodeURIComponent(title)}`, searchSize);
    const options = metas.filter(item => imdbPattern.test(item.id)).slice(0, 5);
    const replies = await Promise.allSettled(options.map(item => meta(type, item.id)));
    for (const result of replies) {
      if (result.status === "fulfilled" && Number(result.value.moviedb_id) === id) return result.value.id;
    }
    if (replies.length && replies.every(result => result.status === "rejected")) throw new Error("No se pudo consultar la ficha.");
    return null;
  }, 1800);
}

export async function cinemetaRelated(type: Media["type"], imdb: string) {
  const genre = (await meta(type, imdb)).genres?.find(value => genreId(value,type)!==undefined);
  if (!genre) return [];
  const { metas } = await catalog(type, "top", 1, `genre=${encodeURIComponent(genre)}`, catalogSize);
  return metas.filter(item => item.id !== imdb).flatMap(item => normalize(item, type) || []).slice(0, 20);
}




