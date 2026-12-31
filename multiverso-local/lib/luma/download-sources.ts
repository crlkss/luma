import type {ProviderConfig,Source} from "../types";

const nuveDebrid=/nuve[\s._-]*debrid/i;
const forbidden=/primer\s*latino|nuve[\s._-]*(?:plus|deluxe|supporter)/i;
const debridIds=new Set(["943f5671-9627-433f-87db-1f11b8bb4209","943f5671-9627-433f-87db-1f11b8bb4206","943f5671-9627-433f-87db-1f11b8bb4212"]);
export function downloadProvider(provider:Pick<ProviderConfig,"name"|"kind">){
  return !forbidden.test(provider.name)&&(/torbox|aiostreams|torrentio|torrent|prowlarr/i.test(provider.name)||nuveDebrid.test(provider.name)||provider.kind==="prowlarr");
}
export function offlineProvider(source:Source){
  const identity=[source.provider,source.name,...(source.origins??[])].join(" ");
  if(forbidden.test(identity))return undefined;
  if(nuveDebrid.test(identity)||source.providerId==="943f5671-9627-433f-87db-1f11b8bb4212")return "Nuve Debrid";
  if(/torbox/i.test(identity)||debridIds.has(source.providerId??""))return "TorBox";
}
export function offlineHeaders(source:Source){
  const headers=source.webRequestHeaders??source.http?.requestHeaders??(source as Source&{requestHeaders?:Record<string,string>}).requestHeaders??{};
  return Object.fromEntries(Object.entries(headers).filter(([name,value])=>/^(accept|accept-language|user-agent|referer|origin)$/i.test(name)&&typeof value==="string"&&!/[\r\n]/.test(value)));
}
export function downloadableSource(source:Source){
  const identity=[source.provider,source.name,...(source.origins??[])].join(" ");
  if(forbidden.test(identity)||/nuve/i.test(identity)&&!nuveDebrid.test(identity))return false;
  if(source.kind==="torrent")return /^magnet:\?xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.test(source.url)||/^[a-f0-9]{40}$/i.test(source.infoHash??"");
  if(source.kind!=="http"||!offlineProvider(source))return false;
  if(source.http?.expiresAt&&source.http.expiresAt<=Date.now()+5000)return false;
  try{const url=new URL(source.url);return !forbidden.test(url.hostname)&&url.protocol==="https:"&&!url.username&&!url.password&&!/\.(?:m3u8|mpd)$/i.test(url.pathname);}catch{return false;}
}
export function downloadAddress(source:Source){
  if(!downloadableSource(source))throw Error("No hay un archivo directo autorizado disponible.");
  if(source.kind==="torrent"&&!/^magnet:/i.test(source.url))return "magnet:?xt=urn:btih:"+source.infoHash;
  return source.url;
}
export function fastestDownload(sources:Source[]){
  const score=(source:Source)=>source.kind==="http"?1e9-(source.latency??500):(source.seeders??0)*1e6/Math.max(1,(source.sizeBytes??1e9)/1e9);
  return sources.filter(source=>downloadableSource(source)&&!(source.kind==="torrent"&&source.episodePack)).sort((a,b)=>score(b)-score(a)||a.priority-b.priority)[0];
}
