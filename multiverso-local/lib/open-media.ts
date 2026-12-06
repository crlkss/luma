import type {ProviderConfig, Source} from "./types";
import {contract} from "./http-source.cjs";
import index from "../media-library/index.json";

export const libraryId = "85987d65-2323-4289-9410-e6ee84dcac18";
export const libraryProvider: ProviderConfig = {
  id:libraryId, name:"Biblioteca HTTPS", kind:"direct", url:"", enabled:true, builtin:true, priority:5,
  setupNote:"Fuentes públicas verificadas por título y episodio.",
};

export const retiredLibraryIds = new Set([
  "943f5671-9627-433f-87db-1f11b8bb4207", "943f5671-9627-433f-87db-1f11b8bb4208",
]);

export const publicMediaIndex = index;
type Edition = Pick<Source,"id"|"name"|"url"|"quality"|"sizeBytes"|"languages"|"subtitles"> & {
  origin:string;
  requestHeaders?:Record<string,string>;
};
const editions = new Map<string,Edition[]>(Object.entries(index.titles));
const episodeAliases = new Map<string,string>(Object.entries(index.episodeAliases));
const imdbSeries = new Map<string,number>(Object.entries(index.imdbSeries));

export function libraryEpisodeKey(key:string, aliases:ReadonlyMap<string,string>):string|undefined {
  const canonical = /^tv:([1-9]\d*):[1-9]\d*:[1-9]\d*$/.exec(key);
  const alternate = /^tv:([1-9]\d*):absolute:[1-9]\d*$/.exec(aliases.get(key)||"");
  if(canonical && alternate?.[1]===canonical[1])return alternate[0];
}

export function librarySources(key:string, priority:number, imdb?:string): Source[] {
  const episode=/^tv:\d+:(\d+):(\d+)$/.exec(key);
  const seriesId=episode&&imdb?imdbSeries.get(imdb):undefined;
  const canonical=seriesId&&episode?`tv:${seriesId}:${episode[1]}:${episode[2]}`:key;
  const alternate=libraryEpisodeKey(canonical,episodeAliases);
  return (editions.get(key)||editions.get(canonical)||(alternate&&editions.get(alternate))||[]).map(entry=>{
    const http=contract(entry.url,entry.origin,{resourceId:entry.id,requestHeaders:entry.requestHeaders});
    return {
      id:entry.id, name:entry.name, provider:libraryProvider.name, providerId:entry.origin, priority, url:entry.url, http,
      kind:http.format==="hls"||http.format==="dash"?http.format:"http",
      quality:entry.quality, sizeBytes:entry.sizeBytes, languages:entry.languages, subtitles:entry.subtitles,
    };
  });
}
