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

export function librarySources(key:string, priority:number): Source[] {
  return (editions.get(key)||[]).map(entry=>{
    const http=contract(entry.url,entry.origin,{resourceId:entry.id,requestHeaders:entry.requestHeaders});
    return {
      id:entry.id, name:entry.name, provider:libraryProvider.name, providerId:entry.origin, priority, url:entry.url, http,
      kind:http.format==="hls"||http.format==="dash"?http.format:"http",
      quality:entry.quality, sizeBytes:entry.sizeBytes, languages:entry.languages, subtitles:entry.subtitles,
    };
  });
}
