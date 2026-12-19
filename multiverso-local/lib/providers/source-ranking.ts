import {identity as httpIdentity} from "../http-source.cjs";
import {compareSources} from "../source-ranking";
import type {ResolveRequest} from "../luma/connect";
import type {Source} from "../types";

export function kindOf(url: string): Source["kind"] {
  const path = new URL(url).pathname.toLowerCase();
  return path.endsWith(".m3u8")
    ? "hls"
    : path.endsWith(".mpd")
      ? "dash"
      : "http";
}
export function rankSources(sources:Source[],maxQuality=2160,preferredLanguage?:string,type:ResolveRequest["type"]="movie") {
 const ordered = sources.filter(source => source.kind !== "torrent" || source.infoHash)
   .sort((a,b) => compareSources(a,b,type,maxQuality,preferredLanguage));
 const unique=new Map<string,Source>();
 for(const s of ordered){
  // Never strip signed URL parameters or collapse different files in a season pack.
  const key=s.kind==="torrent"?`${s.infoHash?.toLowerCase()}:${s.fileIdx ?? s.filename ?? "auto"}`:httpIdentity(s);
  const old=unique.get(key);
  if(old){old.trackers=[...new Set([...(old.trackers||[]),...(s.trackers||[])])];old.origins=[...new Set([...(old.origins||[old.provider]),...(s.origins||[s.provider])])];old.subtitles=[...new Map([...(old.subtitles||[]),...(s.subtitles||[])].map(t=>[t.url,t])).values()];old.languages=[...new Set([...(old.languages||[]),...(s.languages||[])])];old.audioHint??=s.audioHint;old.edition??=s.edition;if(s.seeders!==undefined)old.seeders=Math.max(old.seeders??0,s.seeders);}
  else unique.set(key,{...s,origins:s.origins||[s.provider]});
 }
 return [...unique.values()].sort((a,b)=>compareSources(a,b,type,maxQuality,preferredLanguage));
}
