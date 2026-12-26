import type {Media,Platform} from "../types";
import {seasonalCollection} from "../home-discovery";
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
    popularity:x.popularity,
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

export function discoveryFilters(type: Media["type"], facet: string){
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
  if (facet === "Anime") {extras.with_genres = "16";extras["vote_count.gte"]="15";}
  if (genres[facet]) extras.with_genres = genres[facet];
  if (facet === "K-dramas") extras["vote_count.gte"]="35";
  if (facet === "Mejor valoradas") {extras.sort_by="vote_average.desc";extras["vote_count.gte"]="200";}
  if (facet === "Novedades populares")
    extras.sort_by =
      type === "tv" ? "first_air_date.desc" : "primary_release_date.desc";
  return extras;
}

export const catalogCompanies: Record<string, string> = {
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
