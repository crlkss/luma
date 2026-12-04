import {trackLanguage} from "../track-language.cjs";

export const subsenseOrigin = "https://subsense.nepiraw.com";
const config = encodeURIComponent(JSON.stringify({
  languages:["es-419","es","en"], maxSubtitles:3, keepAss:false,
}));

export function subsenseRequest(imdb: string, season?: string, episode?: string) {
  if(!/^tt\d{7,10}$/.test(imdb))return;
  const series=season!==undefined||episode!==undefined;
  if(series&&(!/^\d{1,4}$/.test(season??"")||!/^\d{1,5}$/.test(episode??"")||!Number(episode)))return;
  const id=series?`${imdb}:${Number(season)}:${Number(episode)}`:imdb;
  return `${subsenseOrigin}/${config}/subtitles/${series?"series":"movie"}/${encodeURIComponent(id)}.json`;
}

export type SubSenseSubtitle = {
  id:string; source:"subsense"; url:string; language:string; release:string;
  fps?:number; forced?:boolean; hearingImpaired?:boolean; hashMatch?:false;
};

export function subsenseItems(response: unknown): SubSenseSubtitle[] {
  const subtitles=(response as {subtitles?:unknown}|null)?.subtitles;
  if(!Array.isArray(subtitles))return [];
  const seen=new Set<string>();
  const items:SubSenseSubtitle[]=[];
  for(const track of subtitles.slice(0,40)){
    if(!track||typeof track.url!=="string"||!/^https:\/\/[a-z0-9.-]+\//i.test(track.url)||
      track.url.length>5000||seen.has(track.url))continue;
    const language=trackLanguage(typeof track.lang==="string"?track.lang:undefined,typeof track.label==="string"?track.label:undefined);
    if(language==="und")continue;
    const release=[track.releaseName,track.fileName,track.label].find(value=>typeof value==="string"&&value.trim())?.slice(0,160);
    const tags=[track.label,release].filter(value=>typeof value==="string").join(" ");
    seen.add(track.url);
    items.push({id:`subsense:${track.url}`,source:"subsense",url:track.url,language,
      release:release?`${release} · SubSense`:"SubSense",
      fps:typeof track.fps==="number"&&Number.isFinite(track.fps)&&track.fps>0?track.fps:undefined,
      forced:track.forced===true||/\b(forced|signs.only|partial|forzados?)\b/i.test(tags),
      hearingImpaired:track.hearingImpaired===true||/\b(SDH|CC)\b/i.test(tags)});
  }
  return items;
}
