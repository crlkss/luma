import type {Media} from "../types";

const editorialTvGenres=new Set([10763,10764,10766,10767]);
const programGenres=/^(?:talk[ -]?show|reality[ -]?tv|game[ -]?show|news|livestream|live tv|awards show|special event)$/i;
export function catalogProgram(media:Media){
  return media.type==="tv"&&!!media.genres?.some(id=>editorialTvGenres.has(id));
}
export function catalogProgramGenres(genres:unknown){
  return Array.isArray(genres)&&genres.some(genre=>typeof genre==="string"&&programGenres.test(genre.trim()));
}
