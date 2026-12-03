import type {Source} from "../types";
import {trackLabel} from "../track-language.cjs";

type SourceDetails = Pick<Source,"provider"|"name"|"kind"|"edition"|"quality"|"languages"|"seeders">;

export function playbackSourceLabel(source:SourceDetails) {
  const provider = (source.provider || "Fuente").trim() || "Fuente";
  const release = (source.name || "").replace(/\s+/g," ").trim();
  const languages = Array.from(new Set((source.languages || []).map(trackLabel))).filter(name=>name!=="Sin identificar");
  const transport = source.kind === "torrent" ? "P2P" : source.kind === "hls" ? "HLS" :
    source.kind === "dash" ? "DASH" : source.kind === "http" ? "HTTP" : "";
  const metadata = [transport,source.edition,source.quality ? source.quality+"p" : "",...languages,
    source.kind==="torrent"&&Number.isFinite(source.seeders) ? source.seeders+" semillas" : ""].filter(Boolean);
  return {title:provider,meta:metadata.join(" · "),release: release.toLowerCase()===provider.toLowerCase()?"":release};
}
