import {trackLanguage} from "../track-language.cjs";
import type {ProviderLookup} from "../http-adapter";

type PlexKey = string | number;
type PlexStream = {streamType?: number; language?: string; languageCode?: string; languageTag?: string; displayTitle?: string};
type PlexEntry = {
  ratingKey?: PlexKey; title?: string; year?: number; type?: string; index?: number; parentIndex?: number;
  Guid?: {id?: string}[]; guid?: string;
  Media?: {width?: number; height?: number; videoResolution?: string; Part?: {key?: string; size?: number; Stream?: PlexStream[]}[]}[];
};
export type PlexResponse = {MediaContainer?: {Hub?: {Metadata?: PlexEntry[]}[]; Metadata?: PlexEntry[]; Directory?: object[]}};

export const plexPart = /^\/library\/parts\/[0-9]{1,16}\/(?:[0-9]{1,16}\/)?[\w.-]{1,100}\.(?:mp4|mkv|webm|m4v|mov|ts)$/i;
const metadataKey = (item: PlexEntry) => /^\d{1,16}$/.test(String(item.ratingKey??"")) ? String(item.ratingKey) : undefined;
const normalize = (title?: string) => (title||"").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9\u00c0-\uffff]+/g," ").trim();

export function plexMatches(data: PlexResponse, query: ProviderLookup) {
  const container=data.MediaContainer;
  const rows = [...(container?.Metadata||[]), ...(container?.Hub||[]).flatMap(hub=>hub.Metadata||[])];
  const titles = new Set([query.title,...(query.alternateTitles||[])].map(normalize).filter(Boolean));
  const ids = [query.imdb&&`imdb://${query.imdb}`,/^[0-9]{1,9}$/.test(query.key.split(":")[1]||"")&&`tmdb://${query.key.split(":")[1]}`].filter(Boolean);
  const candidates = rows.filter(row=>row.type===(query.type==="tv"?"show":"movie")&&metadataKey(row));
  const external = (row: PlexEntry) => [row.guid,...(row.Guid||[]).map(guid=>guid.id)].filter(value=>/^(?:tmdb|imdb):\/\//.test(value||""));
  const exact = [...new Set(candidates.filter(row=>external(row).some(id=>ids.includes(id??""))).map(metadataKey))];
  if(exact.length)return exact.slice(0,4);
  const titleYear = [...new Set(candidates.filter(row=>query.year && Number(row.year)===query.year && titles.has(normalize(row.title)) &&
    !external(row).some(id=>ids.some(known=>String(known).split(":")[0]===id?.split(":")[0]))).map(metadataKey))];
  return titleYear.length===1 ? titleYear : [];
}

export function plexChild(data: PlexResponse, type: "season"|"episode", index: number, season?: number) {
  const candidates = (data.MediaContainer?.Metadata||[]).filter(row=>row.type===type&&Number(row.index)===index&&
    (season===undefined||row.parentIndex===undefined||Number(row.parentIndex)===season));
  return candidates.length===1 ? metadataKey(candidates[0]) : undefined;
}

export function plexEditions(data: PlexResponse, id: string, label: string) {
  const entry = data.MediaContainer?.Metadata?.find(row=>metadataKey(row)===id&&(row.type==="movie"||row.type==="episode"));
  const options = (entry?.Media||[]).flatMap(media=>{
    const part = media.Part?.length===1 ? media.Part[0] : undefined;
    if (!part?.key || !plexPart.test(part.key)) return [];
    const languages = [...new Set((part.Stream||[]).filter(stream=>Number(stream.streamType)===2)
      .map(stream=>trackLanguage(stream.languageTag||stream.languageCode||stream.language,stream.displayTitle))
      .filter(code=>code!=="und"))];
    const height=Number(media.height)||Number(media.videoResolution)||0, width=Number(media.width)||0;
    const quality=width>=3840||height>=2160?2160:width>=1920||height>=1080?1080:width>=1280||height>=720?720:height||undefined;
    return [{key:part.key, name:`${label}${quality?` · ${quality}p`:""}`, quality, languages,
      sizeBytes:Number(part.size)>0?Number(part.size):undefined}];
  });
  return [...new Map(options.map(option=>[option.key,option])).values()].slice(0,8);
}
