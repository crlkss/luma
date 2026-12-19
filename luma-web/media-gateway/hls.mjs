import {MediaError,sourceUrl} from "./upstream.mjs";

const plainTags=new Set([
  "EXTM3U","EXT-X-VERSION","EXT-X-TARGETDURATION","EXT-X-MEDIA-SEQUENCE","EXT-X-DISCONTINUITY-SEQUENCE",
  "EXT-X-PLAYLIST-TYPE","EXT-X-INDEPENDENT-SEGMENTS","EXT-X-ENDLIST","EXT-X-DISCONTINUITY","EXT-X-GAP",
  "EXT-X-PROGRAM-DATE-TIME","EXT-X-BYTERANGE","EXT-X-START","EXT-X-SKIP","EXT-X-PART-INF",
]);
const resourceTags=new Map([
  ["EXT-X-MEDIA",true],["EXT-X-I-FRAME-STREAM-INF",true],["EXT-X-RENDITION-REPORT",true],
  ["EXT-X-MAP",false],["EXT-X-PART",false],["EXT-X-PRELOAD-HINT",false],
]);

// Keep the standard playback tags and replace every playable URI. Ignore
// vendor metadata and session data so they cannot leak upstream addresses.
export function rewritePlaylist(text,origin,policy,pathFor) {
  const lines=text.replace(/^\uFEFF/,"").split(/\r?\n/);
  if(lines[0]?.trim()!=="#EXTM3U"||lines.length>15000)throw new MediaError("HLS_MANIFIESTO_INVALIDO");
  let variant=false;
  const rewrite=(value,playlist)=>{
    if(!value||value.includes("{")||value.includes("}"))throw new MediaError("HLS_URL_INVALIDA");
    const target=sourceUrl(new URL(value,origin).href,policy);
    return pathFor(target.href,playlist||/\.m3u8$/i.test(target.pathname));
  };
  return lines.flatMap(raw=>{
    const line=raw.trim();
    if(!line)return [];
    if(!line.startsWith("#")){
      const path=rewrite(line,variant);
      variant=false;
      return [path];
    }
    const separator=line.indexOf(":");
    const tag=line.slice(1,separator<0?undefined:separator);
    if(tag==="EXT-X-KEY"||tag==="EXT-X-SESSION-KEY"){
      if(tag==="EXT-X-KEY"&&line.slice(separator+1)==="METHOD=NONE")return [];
      throw new MediaError("HLS_PROTEGIDO",415);
    }
    if(tag==="EXTINF")return [line.split(",",1)[0]+","];
    if(tag==="EXT-X-STREAM-INF"){
      if(line.includes("://")||line.includes("URI="))throw new MediaError("HLS_MANIFIESTO_INVALIDO");
      variant=true;
      return [line];
    }
    if(resourceTags.has(tag)){
      let rewritten=false;
      const value=line.replace(/([:,])URI="([^"]+)"/g,(_all,prefix,address)=>{
        rewritten=true;
        return prefix+'URI="'+rewrite(address,resourceTags.get(tag))+'"';
      });
      if(value.includes("://")||!rewritten&&(tag!=="EXT-X-MEDIA"||line.includes("URI=")))
        throw new MediaError("HLS_URL_INVALIDA");
      return [value];
    }
    if(plainTags.has(tag)&&!line.includes("://"))return [line];
    return [];
  }).join("\n")+"\n";
}
