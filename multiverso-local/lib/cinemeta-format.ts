import type { Episode, Media } from "./types";
import {catalogProgramGenres,catalogProgramTitle} from "./luma/catalog-programs";

const imdbBase = 100_000_000_000;
const imdbPattern = /^tt\d{7,10}$/;

type Video = { id?: string; name?: string; season: number; episode: number; description?: string; thumbnail?: string; released?: string; runtime?: string };
export type CinemetaItem = {
  id: string; name: string; description?: string; year?: string; releaseInfo?: string; originalLanguage?:string;
  poster?: string; background?: string; logo?: string; imdbRating?: string;
  runtime?: string; country?: string; genres?: string[]; cast?: string[]; director?: string[];
  trailers?: {source?:string;type?:string}[];
  adult?: boolean; videos?: Video[]; moviedb_id?: number | string;
};

const genreIds: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Biography: 36, Comedy: 35,
  Crime: 80, Documentary: 99, Drama: 18, Family: 10751, Fantasy: 14,
  History: 36, Horror: 27, Mystery: 9648, Romance: 10749, "Sci-Fi": 878,
  Thriller: 53, War: 10752, Western: 37, Music:10402, "TV Movie":10770,
  Kids:10762,"War & Politics":10768,"Action & Adventure":10759,"Sci-Fi & Fantasy":10765,
  Soap:10766,
};
export const cinemetaFacets: Record<string, string> = {
  "Acción": "Action", "Aventura": "Adventure", "Animación": "Animation", "Anime": "Animation", "K-dramas":"Drama",
  "Crimen": "Crime", "Ciencia ficción": "Sci-Fi", "Comedia": "Comedy",
  "Documentales": "Documentary", "Drama": "Drama", "Familia": "Family",
  "Fantasía": "Fantasy", "Giros inesperados": "Thriller", "Misterio": "Mystery",
  "Realidades extrañas": "Sci-Fi", "Romance": "Romance", "Suspenso": "Thriller",
  "Terror": "Horror", "Telenovela":"Soap",
};
export const stremioType = (type: Media["type"]) => type === "tv" ? "series" : "movie";

export function cinemetaImdb(id: number) {
  if (!Number.isSafeInteger(id) || id <= imdbBase || id >= imdbBase + 10_000_000_000) return null;
  return `tt${String(id - imdbBase).padStart(7, "0")}`;
}

export function cinemetaArtwork(value?: string) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export function genreId(genre: string, type: Media["type"]) {
  if (type === "tv") {
    if (genre === "Action" || genre === "Adventure") return 10759;
    if (genre === "Sci-Fi" || genre === "Fantasy") return 10765;
  }
  return genreIds[genre];
}

function cinemetaLanguage(meta:CinemetaItem){
  if(meta.originalLanguage)return meta.originalLanguage;
  const country=meta.country||"";
  if(/\b(japan|japanese)\b/i.test(country)||/(?:^|[,\s])JP(?:[,\s]|$)/i.test(country))return "ja";
  if(/\b(korea|south korea|republic of korea)\b/i.test(country)||/(?:^|[,\s])KR(?:[,\s]|$)/i.test(country))return "ko";
  if(/\b(china|chinese)\b/i.test(country)||/(?:^|[,\s])CN(?:[,\s]|$)/i.test(country))return "zh";
  if(/\b(brazil|portugal)\b/i.test(country)||/(?:^|[,\s])(?:BR|PT)(?:[,\s]|$)/i.test(country))return "pt";
  if(/\b(france)\b/i.test(country)||/(?:^|[,\s])FR(?:[,\s]|$)/i.test(country))return "fr";
  if(/\b(germany|austria|switzerland)\b/i.test(country)||/(?:^|[,\s])(?:DE|AT|CH)(?:[,\s]|$)/i.test(country))return "de";
  if(/\b(italy)\b/i.test(country)||/(?:^|[,\s])IT(?:[,\s]|$)/i.test(country))return "it";
  if(/\b(mexico|argentina|brazil|chile|colombia|peru|uruguay|venezuela|ecuador|costa rica|panama|dominican republic|puerto rico|spain)\b/i.test(country)||/(?:^|[,\s])(?:MX|AR|BR|CL|CO|PE|UY|VE|EC|CR|PA|DO|PR|ES)(?:[,\s]|$)/i.test(country))return /\b(brazil)\b/i.test(country)||/(?:^|[,\s])BR(?:[,\s]|$)/i.test(country)?"pt":"es";
  if(/\b(united states|u\.s\.a\.|canada|united kingdom|ireland|netherlands|belgium|sweden|norway|denmark|finland|poland|czech|australia|new zealand)\b/i.test(country)||/(?:^|[,\s])(?:US|CA|GB|IE|NL|BE|SE|NO|DK|FI|PL|CZ|AU|NZ)(?:[,\s]|$)/i.test(country))return "en";
  return undefined;
}

export function normalizeCinemeta(meta: CinemetaItem, type: Media["type"]): Media | undefined {
  if (!imdbPattern.test(meta?.id) || !meta.name || meta.adult || meta.genres?.includes("Adult") || (type==="tv"&&(catalogProgramGenres(meta.genres)||catalogProgramTitle(meta.name,meta.genres)))) return;
  return {
    id: imdbBase + Number(meta.id.slice(2)),
    imdb: meta.id,
    tmdbId: /^[1-9][0-9]{0,8}$/.test(String(meta.moviedb_id))?Number(meta.moviedb_id):undefined,
    type,
    title: meta.name,
    overview: meta.description || "",
    poster: cinemetaArtwork(meta.poster),
    backdrop: cinemetaArtwork(meta.background),
    year: String(meta.year || meta.releaseInfo || "").slice(0, 4),
    rating: Number(meta.imdbRating) || 0,
    originalLanguage:cinemetaLanguage(meta),
    runtime: parseInt(meta.runtime || "", 10) || undefined,
    genres: [...new Set(meta.genres?.map(genre => genreId(genre, type)).filter(Boolean))],
    cast: meta.cast?.slice(0, 12),
    directors: meta.director || undefined,
  };
}

export function cinemetaEpisodes(item: CinemetaItem) {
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
      thumbnail: cinemetaArtwork(video.thumbnail) || undefined,
      air_date: video.released?.slice(0, 10),
      runtime: parseInt(video.runtime || "", 10) || undefined,
    }]];
  })).values()].sort((a,b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
}
