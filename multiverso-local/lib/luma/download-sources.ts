import type {ProviderConfig,Source} from "../types";

const forbidden=/nuve|primer\s*latino/i;
export function downloadProvider(provider:Pick<ProviderConfig,"name"|"kind">){
  return !forbidden.test(provider.name)&&(/torrentio|torbox|torrent|prowlarr/i.test(provider.name)||provider.kind==="prowlarr");
}
export function downloadableSource(source:Source){
  const identity=[source.provider,source.name,...(source.origins??[])].join(" ");
  if(forbidden.test(identity))return false;
  if(source.kind==="torrent")return /^magnet:\?xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.test(source.url)||/^[a-f0-9]{40}$/i.test(source.infoHash??"");
  if(source.kind!=="http"||!(/torbox/i.test(identity)||source.providerId==="943f5671-9627-433f-87db-1f11b8bb4209"||source.providerId==="943f5671-9627-433f-87db-1f11b8bb4206"))return false;
  if(Object.keys(source.webRequestHeaders??source.http?.requestHeaders??{}).some(name=>!["accept","accept-language"].includes(name.toLowerCase())))return false;
  if(source.http?.expiresAt&&source.http.expiresAt<=Date.now()+5000)return false;
  try{const url=new URL(source.url);return !forbidden.test(url.hostname)&&url.protocol==="https:"&&!url.username&&!url.password&&!/\.(?:m3u8|mpd)$/i.test(url.pathname);}catch{return false;}
}
export function downloadAddress(source:Source){
  if(!downloadableSource(source))throw Error("Solo se admiten fuentes Torrent y archivos HTTPS de TorBox.");
  if(source.kind==="torrent"&&!/^magnet:/i.test(source.url))return "magnet:?xt=urn:btih:"+source.infoHash;
  return source.url;
}

// Prefer immediately accessible files; rank peer sources by estimated transfer time.
export function fastestDownload(sources:Source[]){
  const score=(source:Source)=>source.kind==="http"
    ? 1e9-(source.latency??500)
    : (source.seeders??0)*1e6/Math.max(1,(source.sizeBytes??1e9)/1e9);
  return sources.filter(source=>downloadableSource(source)&&!(source.kind==="torrent"&&source.episodePack)).sort((a,b)=>score(b)-score(a)||a.priority-b.priority)[0];
}
