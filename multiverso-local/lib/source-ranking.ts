import type {Source} from "./types";
import {hasMultiAudio,releaseAudioHint,russianEdition} from "./language-search";
import {trackLanguage,trackLanguagePriority} from "./track-language.cjs";

export function playbackHealthScore(health:Source["playbackHealth"]){
  if(!health||health.samples<2)return 0;
  const confidence=Math.min(1,health.samples/6);
  const margin=health.margin;
  const capacity=margin&&margin>0?(margin<1.15?-80:Math.min(35,(margin-1.15)*24)):0;
  return confidence*((health.success-.65)*165+capacity);
}

export function compareSources(a: Source, b: Source, type: "movie" | "tv", maxQuality = 2160, language?:string) {
  const score = (source: Source) => {
    const seeds = source.seeders;
    const torrent = source.kind === "torrent";
    const availability = !torrent ? 85 : seeds === 0 ? -290 : seeds == null ? -65 : 0;
    const swarm = !torrent || !seeds ? 0 : Math.min(320, Math.round(36 * Math.log2(seeds + 1)));

    const text = `${source.name} ${source.filename || ""}`;
    const poorCapture = /(?:^|[\s._-])(?:cam|hdcam|telesync|telecine|hdts)(?:$|[\s._-])/i.test(text);
    const cleanRelease = /\b(?:blu[ ._-]?ray|bdrip|web[ ._-]?(?:dl|rip))\b/i.test(text);
    const resolution = source.quality ?? 0;
    const quality = resolution > maxQuality ? -24 : resolution >= 1080 ? 32 : resolution >= 720 ? 12 : -5;
    const sizePenalty = Math.min(70, Math.max(0, (source.sizeBytes || 0) / 1024 ** 3 - 4) * 3);
    const fastStart = type === "tv" && torrent && source.sizeBytes
      ? Math.min(85, Math.max(0, source.sizeBytes / 1024 ** 3 - 0.8) * 16)
      : 0;
    const indexedEpisode = type === "tv" && torrent && (source.fileIdx ?? -1) >= 0 ? 32 : 0;
    // Announced seeds are only an estimate, especially for large episode packs.
    const base=availability + swarm + quality + indexedEpisode + (cleanRelease ? 12 : 0) - (poorCapture ? 240 : 0) - sizePenalty - fastStart;
    const hint=seeds!==0&&!poorCapture?releaseAudioHint(source,language):0;
    const multi=seeds!==0&&!poorCapture&&hasMultiAudio(source)?(torrent?65:25):0;
    const spanish=source.subtitles?.some(track=>trackLanguagePriority("es",trackLanguage(track.lang,track.label))>0);
    return base+multi+(source.identityMatched?34:0)+(spanish?24:0)+playbackHealthScore(source.playbackHealth)+
      ((resolution>=720||!resolution)?1:.6)*(hint===3?155:hint===2?100:0);
  };
  return Number(a.kind==="torrent"&&a.seeders===0)-Number(b.kind==="torrent"&&b.seeders===0) ||
    (a.kind==="torrent"&&b.kind==="torrent"?russianEdition(a,language)-russianEdition(b,language):0) ||
    (score(b) + (b.priority || 0)*12) - (score(a) + (a.priority || 0)*12);
}

export function sourceOrigin(source:Source){
  return source.http?.providerId||source.providerId||source.provider.trim().toLowerCase();
}

export function isNuveSource(source:Source){
  return sourceOrigin(source)==="943f5671-9627-433f-87db-1f11b8bb4197"||/^nuve\s*\+/i.test(source.provider);
}

export function preferredRecoverySource(sources:readonly Source[],failed?:Source){
  return (!failed||!isNuveSource(failed)?sources.find(isNuveSource):undefined)??diversifySources(sources,failed)[0];
}

/** Try one edition per provider before spending more probes on the same origin. */
export function diversifySources(sources:readonly Source[],previous?:Source){
  const groups=new Map<string,Source[]>();
  for(const source of sources){
    const key=sourceOrigin(source);
    const group=groups.get(key);
    if(group)group.push(source);else groups.set(key,[source]);
  }
  const previousGroup=previous&&groups.get(sourceOrigin(previous));
  const ordered=[...groups.values()].filter(group=>group!==previousGroup);
  if(previousGroup)ordered.push(previousGroup);
  const result:Source[]=[];
  for(let i=0;ordered.some(group=>i<group.length);i++){
    for(const group of ordered)if(group[i])result.push(group[i]);
  }
  return result;
}
