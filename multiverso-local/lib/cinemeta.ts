import { cached } from "./db";
import {gatewayRead,gatewayStatus} from "./catalog-gateway";
import { enrichTvdbEpisodes, tvdbDetail } from "./tvdb";
import type { Episode, Media } from "./types";

const root = "https://v3-cinemeta.strem.io";
const imdbBase = 100_000_000_000;
const catalogSize = 50;
const searchSize = 20;
const imdbPattern = /^tt\d{7,10}$/;

type Video = { id?: string; name?: string; season: number; episode: number; description?: string; thumbnail?: string; released?: string; runtime?: string };
type Meta = {
  id: string; name: string; description?: string; year?: string; releaseInfo?: string;
  poster?: string; background?: string; logo?: string; imdbRating?: string;
  runtime?: string; country?: string; genres?: string[]; cast?: string[]; director?: string[];
  trailers?: {source?:string;type?:string}[];
  adult?: boolean; videos?: Video[]; moviedb_id?: number | string;
};

const genreIds: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Biography: 36, Comedy: 35,
  Crime: 80, Documentary: 99, Drama: 18, Family: 10751, Fantasy: 14,
  History: 36, Horror: 27, Mystery: 9648, Romance: 10749, "Sci-Fi": 878,
  Thriller: 53, War: 10752, Western: 37,
};
const facets: Record<string, string> = {
  "Acción": "Action", "Aventura": "Adventure", "Animación": "Animation", "Anime": "Animation",
  "Crimen": "Crime", "Ciencia ficción": "Sci-Fi", "Comedia": "Comedy",
  "Documentales": "Documentary", "Drama": "Drama", "Familia": "Family",
  "Fantasía": "Fantasy", "Giros inesperados": "Thriller", "Misterio": "Mystery",
  "Realidades extrañas": "Sci-Fi", "Romance": "Romance", "Suspenso": "Thriller",
  "Terror": "Horror",
};
const curated = ["Historias reales", "De temporada", "K-dramas"];
const pending = new Map<string, Promise<unknown>>();
const stremioType = (type: Media["type"]) => type === "tv" ? "series" : "movie";

export function cinemetaImdb(id: number) {
  if (!Number.isSafeInteger(id) || id <= imdbBase || id >= imdbBase + 10_000_000_000) return null;
  return `tt${String(id - imdbBase).padStart(7, "0")}`;
}

function artwork(value?: string) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

function genreId(genre: string, type: Media["type"]) {
  if (type === "tv") {
    if (genre === "Action" || genre === "Adventure") return 10759;
    if (genre === "Sci-Fi" || genre === "Fantasy") return 10765;
  }
  return genreIds[genre];
}

function normalize(meta: Meta, type: Media["type"]): Media | undefined {
  if (!imdbPattern.test(meta?.id) || !meta.name || meta.adult || meta.genres?.includes("Adult")) return;
  return {
    id: imdbBase + Number(meta.id.slice(2)),
    imdb: meta.id,
    type,
    title: meta.name,
    overview: meta.description || "",
    poster: artwork(meta.poster),
    backdrop: artwork(meta.background),
    year: String(meta.year || meta.releaseInfo || "").slice(0, 4),
    rating: Number(meta.imdbRating) || 0,
    runtime: parseInt(meta.runtime || "", 10) || undefined,
    genres: [...new Set(meta.genres?.map(genre => genreId(genre, type)).filter(Boolean))],
    cast: meta.cast?.slice(0, 12),
    directors: meta.director || undefined,
  };
}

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

function episodes(item: Meta) {
  return [...new Map((item.videos || []).flatMap((video): [string, Episode][] => {
    const { season, episode } = video;
    if (!Number.isSafeInteger(season) || season < 0 || !Number.isSafeInteger(episode) || episode <= 0) return [];
    return [[`${season}:${episode}`, {
      id: season * 100_000 + episode,
      name: video.name || `Episodio ${episode}`,
      episode_number: episode,
      season_number: season,
      overview: video.description || "",
      still_path: null,
      thumbnail: artwork(video.thumbnail) || undefined,
      air_date: video.released?.slice(0, 10),
      runtime: parseInt(video.runtime || "", 10) || undefined,
    }]];
  })).values()].sort((a,b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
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
  const filtered = facet === "Anime" ? metas.filter(item => /\bJapan\b/i.test(item.country || "")) : metas;
  return { items: filtered.flatMap(item => normalize(item, type) || []), totalPages, demo: false };
}

export async function cinemetaSearch(query: string, page: number) {
  if (page > 1) return { items: [], totalPages: 1 };
  const results = await Promise.allSettled((["movie", "tv"] as const).map(async type => {
    const { metas } = await catalog(type, "top", 1, `search=${encodeURIComponent(query)}`, searchSize);
    return metas.flatMap(item => normalize(item, type) || []);
  }));
  const available = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  if (!available.length) throw new Error("Cinemeta no pudo completar la búsqueda.");
  const items = Array.from({length: Math.max(...available.map(result => result.length))},
    (_, index) => available.flatMap(result => result[index] || [])).flat();
  const folded = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  items.sort((a,b) => Number(folded(b.title) === folded(query)) - Number(folded(a.title) === folded(query)));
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
  const genre = (await meta(type, imdb)).genres?.find(value => Object.hasOwn(genreIds, value));
  if (!genre) return [];
  const { metas } = await catalog(type, "top", 1, `genre=${encodeURIComponent(genre)}`, catalogSize);
  return metas.filter(item => item.id !== imdb).flatMap(item => normalize(item, type) || []).slice(0, 20);
}




