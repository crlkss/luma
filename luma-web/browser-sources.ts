import {downloadProvider,downloadableSource} from "@/lib/luma/download-sources";
import type {Media, ProviderConfig, Source} from "@/lib/types";
import type {AddonResource,WebProvider} from "./stremio-settings";
import {cinemetaImdb} from "@/lib/cinemeta-format";
import {browserImdb} from "./browser-catalog";
import {isPrimerLatino,primerMediaUrl} from "@/lib/stremio-presets";
import type {MediaSession} from "./media-gateway-client";
import {isAppleMobile} from "./external-player";

function isPrimer(config:WebProvider,url?:URL){
  return isPrimerLatino(config.id,config.name)||
    !!url&&["primerlatino.com","www.primerlatino.com"].includes(url.hostname);
}

export const libraryProvider:ProviderConfig = {
  id:"luma-open-library",name:"Luma · Cine abierto",url:"",kind:"catalog-http",
  enabled:true,priority:6,builtin:true,setupNote:"Obras con licencia abierta.",
};

export function httpsUrl(input:unknown) {
  try {
    if (typeof input!=="string"||input.length>4500) return undefined;
    const url = new URL(input);
    if (url.protocol==="https:"&&!url.username&&!url.password) return url;
  } catch {}
}

function sourceKind(url:URL):Source["kind"]|undefined {
  if (/\.m3u8$/i.test(url.pathname)) return "hls";
  if (/\.mpd$/i.test(url.pathname)) return "dash";
  if (/\.(mp4|m4v|mov|webm)$/i.test(url.pathname)) return "http";
}

function subtitleList(value:unknown):NonNullable<Source["subtitles"]> {
  if(!Array.isArray(value))return [];
  return value.slice(0,240).flatMap(item=>{
    const url=httpsUrl(item?.url);
    return url?[{url:url.href,lang:String(item.lang||"und").slice(0,20),
      label:String(item.label||item.movieReleaseName||item.subtitleFileName||"").slice(0,140)}]:[];
  });
}
export const openSubtitles:WebProvider={
  id:"luma-opensubtitles-v3",name:"OpenSubtitles",url:"https://opensubtitles-v3.strem.io/manifest.json",
  kind:"stremio",addonPlatform:"stremio",enabled:true,priority:5,builtin:true,
  addonResources:["subtitles"],addonTypes:["movie","series"],addonPrefixes:["tt"],
  setupNote:"Subtítulos en varios idiomas.",
};
export function manifestUrl(value:unknown) {
  const url=typeof value==="string"?httpsUrl(value.trim().replace(/^stremio:\/\//i,"https://")):undefined;
  if(!url)throw Error("Pega un enlace HTTPS o stremio:// del complemento.");
  if(!url.pathname.endsWith("/manifest.json"))url.pathname=url.pathname.replace(/\/$/,"")+"/manifest.json";
  url.hash="";
  return url;
}

function isNuve(config:WebProvider,url:URL){
  return config.id==="943f5671-9627-433f-87db-1f11b8bb4197"||/^nuve\s*\+/i.test(config.name)||
    url.hostname==="plus.nuvehub.app"||url.hostname.startsWith("plus.")&&url.hostname.endsWith(".nuvehub.app");
}

const stringList=(value:unknown):string[]|undefined=>Array.isArray(value)?value.filter(item=>typeof item==="string"):undefined;
function declaredResources(value:unknown):AddonResource[] {
  if(!Array.isArray(value))throw Error("El servidor no devolvió un manifiesto Stremio válido.");
  return value.flatMap((item):AddonResource[]=>{
    if(typeof item==="string")return [item];
    return item&&typeof item.name==="string"?[{name:item.name,types:stringList(item.types),idPrefixes:stringList(item.idPrefixes)}]:[];
  });
}
function addonType(config:WebProvider,id:string,types:string[],wanted="stream"){
  if(!config.addonResources)return wanted==="stream"?types[0]:undefined;
  const allowed=(type:string,resource:AddonResource)=>{
    const name=typeof resource==="string"?resource:resource.name;
    const resourceTypes=typeof resource==="string"?config.addonTypes:resource.types;
    const prefixes=typeof resource==="string"?config.addonPrefixes:resource.idPrefixes;
    return name===wanted&&(!resourceTypes?.length||resourceTypes.includes(type))
      &&(!prefixes?.length||prefixes.some(prefix=>id.startsWith(prefix)));
  };
  return types.find(type=>config.addonResources!.some(resource=>allowed(type,resource)));
}

export function personalMediaProviders(providers:WebProvider[]){
  const hosts=new Set(["plus.nuvehub.app","debrid.nuvehub.app","deluxe.nuvehub.app","www.primerlatino.com"]);
  const seen=new Set<string>();
  return providers.flatMap(provider=>{
    if(!provider.enabled||provider.kind!=="stremio")return [];
    const url=httpsUrl(provider.url);
    if(!url||!hosts.has(url.hostname)||url.port||url.hash||!url.pathname.endsWith("/manifest.json")||seen.has(url.hostname))return [];
    seen.add(url.hostname);
    return [{manifest:url.href}];
  });
}

export function browserSources(fetcher:typeof fetch) {
  async function request(url:URL,signal:AbortSignal,timeoutMs=6500) {
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),timeoutMs);
    const cancel=()=>controller.abort(signal.reason);
    if(signal.aborted)cancel();
    signal.addEventListener("abort",cancel,{once:true});
    try {
      let response:Response;
      try {response=await fetcher(url,{signal:controller.signal,credentials:"omit",referrerPolicy:"no-referrer"});}
      catch{
        if(signal.aborted)throw signal.reason;
        throw Error(controller.signal.aborted?"El complemento agotó el tiempo de espera.":"El navegador no pudo acceder al servidor. Revisa el enlace y si admite CORS.");
      }
      if(!response.ok)throw Error(response.status===401||response.status===403?
        "El complemento requiere un enlace personal válido.":`El servidor del complemento respondió ${response.status}.`);
      try{return {data:await response.json(),url:response.url};}
      catch{throw Error("El complemento no devolvió una respuesta JSON válida.");}
    } finally {
      clearTimeout(timeout);signal.removeEventListener("abort",cancel);
    }
  }
  async function inspect(value:unknown,signal:AbortSignal) {
    const address=manifestUrl(value);
    const {data,url}=await request(address,signal);
    const resources=declaredResources(data?.resources);
    if(typeof data?.name!=="string"||!data.name.trim()||!resources.length)
      throw Error("El servidor no devolvió un manifiesto Stremio válido.");
    if(data.behaviorHints?.configurationRequired)
      throw Error("Abre la configuración del complemento y copia el enlace que genera para tu cuenta.");
    const final=httpsUrl(url);
    return {url:final?.pathname.endsWith("/manifest.json")?final.href:address.href,manifest:data,
      name:data.name.trim().slice(0,80),addonResources:resources,addonTypes:stringList(data.types),
      addonPrefixes:stringList(data.idPrefixes),addonCatalogs:Array.isArray(data.catalogs)&&data.catalogs.length>0};
  }
  async function addon(config:WebProvider,resource:string,type:string,id:string,signal:AbortSignal,extra?:Record<string,string>,download=false) {
    if(resource==="manifest")return (await request(manifestUrl(config.url),signal)).data;
    if(!["catalog","meta","stream","subtitles"].includes(resource)||!type||typeof id!=="string"||!id)
      throw Error("Recurso del complemento no válido.");
    const url=manifestUrl(config.url);
    const args=Object.entries(extra||{}).map(([key,value])=>encodeURIComponent(key)+"="+encodeURIComponent(value));
    url.pathname=url.pathname.replace(/manifest\.json$/,[
      resource,encodeURIComponent(type),encodeURIComponent(id).replaceAll("%3A",":"),
      ...(args.length?[args.join("&")]:[]),
    ].join("/")+".json");
    const {data}=await request(url,signal,resource==="stream"?11500:6500);
    if(resource!=="stream")return data;
    const entries:any[]=Array.isArray(data?.streams)?data.streams.slice(0,100):[];
    const nuve=isNuve(config,url);
    const primer=isPrimer(config,url);
    let requiresHeaders=0, insecure=0, planNotices=0;
    const sources=entries.flatMap((stream:any,index:number)=>{
      const description=[stream?.name,stream?.description||stream?.title].filter(item=>typeof item==="string"&&item.trim())
        .join(" · ").replace(/\s+/g," ").trim();
      if(download&&!stream?.url&&typeof stream?.infoHash==="string"&&/^[a-f0-9]{40}$/i.test(stream.infoHash)){
        const hash=stream.infoHash.toLowerCase();
        return [{id:config.id+":"+index,name:description||config.name,url:"magnet:?xt=urn:btih:"+hash,kind:"torrent",infoHash:hash,fileIdx:stream.fileIdx,provider:config.name,providerId:config.id,priority:config.priority} satisfies Source];
      }
      if(primer&&/\bactualiza tu plan para reproducir\b/i.test(description)){
        planNotices++;
        return [];
      }
      const name=description.slice(0,180)||config.name;
      const streamUrl=typeof stream?.url==="string"?stream.url:"";
      const external=typeof navigator!=="undefined"&&isAppleMobile(navigator.userAgent,navigator.platform,navigator.maxTouchPoints);
      let directAddress:URL|undefined;
      if(external&&/^http:\/\//i.test(streamUrl)){try{directAddress=new URL(streamUrl);}catch{}}
      const upgradedHttp=!external&&primer&&/^http:\/\//i.test(streamUrl);
      const address=httpsUrl(stream?.url)||(directAddress&&!directAddress.username&&!directAddress.password?directAddress:undefined)||(primer?primerMediaUrl(stream?.url):undefined);
      if(!address){
        if(typeof stream?.url==="string"&&stream.url.startsWith("http://"))insecure++;
        return [];
      }
      const headers=stream?.behaviorHints?.proxyHeaders?.request;
      const requestHeaders=Object.entries(headers??{});
      const supportedHeaders=requestHeaders.every(([name,value])=>
        (download?["accept","accept-language","authorization","user-agent","referer","origin"]:["accept","accept-language","authorization"]).includes(name.toLowerCase())&&
        typeof value==="string"&&value.length<=4096&&!/[\r\n\0]/.test(value));
      if(!supportedHeaders){requiresHeaders++;return [];}
      const webRequestHeaders=requestHeaders.length?Object.fromEntries(requestHeaders) as Record<string,string>:undefined;
      const filename=typeof stream.behaviorHints?.filename==="string"?stream.behaviorHints.filename:undefined;
      const mime=String(stream.behaviorHints?.mimeType||stream.mimeType||"").split(";")[0].trim().toLowerCase();
      const format=/mpegurl/.test(mime)?"hls":mime==="application/dash+xml"?"dash":
        sourceKind(address)||(filename?sourceKind(new URL(encodeURIComponent(filename),"https://example.invalid/")):undefined)||
        (mime==="video/mp4"?"http":undefined);
      const matroska=/\.(mkv|webm)$/i.test(address.pathname)||/\.(mkv|webm)$/i.test(filename||"")||
        /\S+\.(?:mkv|webm)(?=\s|$)/i.test(description);
      const multiAudio=/\b(?:dual|multi[ -]?audio|multi)\b/i.test(name+" "+(filename||""));
      if(webRequestHeaders&&(format==="hls"||format==="dash")){requiresHeaders++;return [];}
      const knownNative=/\.(mp4|m4v|mov)$/i.test(address.pathname)||/\.(mp4|m4v|mov)$/i.test(filename||"")||mime==="video/mp4";
      const webPlayback=format==="hls"||format==="dash"?undefined:matroska||mime==="video/x-matroska"||mime==="video/matroska"?"matroska":
        (webRequestHeaders||nuve&&!knownNative||primer&&!knownNative||multiAudio||!format&&!knownNative)?"probe-matroska":undefined;
      if(!download&&stream.behaviorHints?.notWebReady&&!format&&!webPlayback)return [];
      const edition=[name,filename,stream.resolution,stream.quality].filter(value=>typeof value==="string"||typeof value==="number").join(" ");
      const quality=Number(edition.match(/(?:^|[^\d])(480|720|1080|1440|2160)(?:p\d{0,2}\b|\b)/i)?.[1])||(/\b(?:4K|UHD)\b/i.test(edition)?2160:undefined);
      return [{id:`${config.id}:${index}`,name,url:address.href,kind:format||"http",provider:primer?"Primer Latino":config.name,
        providerId:config.id,priority:config.priority,quality,filename,webPlayback,webRequestHeaders,
        webUrlUpgraded:upgradedHttp||undefined,subtitles:subtitleList(stream.subtitles),
        availability:"direct"} satisfies Source];
    });
    const skipped=[
      planNotices?`Primer Latino requiere otro plan para ${planNotices===1?"una edición":planNotices+" ediciones"}`:"",
      requiresHeaders?requiresHeaders+" con cabeceras que el reproductor web no puede enviar":"",
      insecure?insecure+" sin HTTPS":"",
      !sources.length&&entries.length&&entries.every(stream=>!!stream?.infoHash)?"El complemento devolvió torrents. La web necesita video por HTTPS.":"",
    ].filter(Boolean);
    const message=skipped.length?skipped.join(" · "):entries.length&&!sources.length?
      "El complemento devolvió enlaces externos o fuentes para un reproductor nativo.":"";
    return {sources,message,externalOnly:entries.some((entry:any)=>!!entry?.externalUrl)&&!sources.length};
  }
  async function resolve(query:{purpose?:"download";key:string;imdb?:string;tmdbId?:number;type:Media["type"];season?:number;episode?:number;maxQuality?:number;preferredLanguage?:string},
    signal:AbortSignal,session?:MediaSession,providers:WebProvider[]=[],onEarly?:(sources:Source[])=>void) {
    const catalogId=Number(query.key.split(":")[1]);
    const tmdbId=query.tmdbId??catalogId;
    const imdb=query.imdb||cinemetaImdb(catalogId)||await browserImdb(query.type,tmdbId,signal).catch(()=>undefined);
    signal.throwIfAborted();
    const suffix=query.type==="movie"?"":query.season!==undefined&&query.episode!==undefined?`:${query.season}:${query.episode}`:undefined;
    const ids=suffix===undefined?[]:[imdb?imdb+suffix:undefined,Number.isFinite(tmdbId)&&tmdbId>0?`tmdb:${tmdbId}${suffix}`:undefined].filter((id):id is string=>Boolean(id));
    const types=query.type==="movie"?["movie"]:["series","anime"];
    const results:Source[]=[];
    const errors:{provider:string;message:string}[]=[];
    const seen=new Set<string>();
    await Promise.all(providers.filter(provider=>provider.enabled&&provider.kind==="stremio"&&provider.url&&(query.purpose!=="download"||downloadProvider(provider))).map(async provider=>{
      try{
        for(const id of ids){
          const type=addonType(provider,id,types);
          if(!type)continue;
          const reply=await addon(provider,"stream",type,id,signal,undefined,query.purpose==="download");
          if(reply.sources.length){
            const eligible=(reply.sources as Source[]).filter(source=>query.purpose!=="download"||downloadableSource(source)&&source.kind==="http");
            for(const source of eligible){if(!seen.has(source.url)){seen.add(source.url);results.push(source);}}
            if(eligible.length){onEarly?.([...results].sort((a,b)=>b.priority-a.priority));return;}
          }
          if(reply.message)errors.push({provider:provider.name,message:reply.message});
        }
      }catch(error){if(!signal.aborted)errors.push({provider:provider.name,message:error instanceof Error?error.message:"El complemento no respondi�."});}
    }));
    signal.throwIfAborted();
    return {sources:results.sort((a,b)=>b.priority-a.priority),errors,done:true};
  }
  async function subtitles(imdb:string,season:string|null,episode:string|null,providers:WebProvider[],signal:AbortSignal,
    onTracks?:(items:NonNullable<Source["subtitles"]>)=>void){
    if(!/^tt\d{7,10}$/.test(imdb)||(season!==null||episode!==null)&&
       (!/^\d{1,4}$/.test(season||"")||!/^\d{1,5}$/.test(episode||"")))return [];
    const id=season===null?imdb:`${imdb}:${season}:${episode}`;
    const types=season===null?["movie"]:["series","anime"];
    const seen=new Set<string>();
    const work=providers.flatMap(config=>{
      const type=config.enabled&&config.kind==="stremio"&&config.url&&addonType(config,id,types,"subtitles");
      if(!type||seen.has(config.url))return [];
      seen.add(config.url);
      return [addon(config,"subtitles",type,id,signal).then(reply=>{
        const items=subtitleList(reply?.subtitles);
        if(items.length&&!signal.aborted)onTracks?.(items);
        return items;
      })];
    });
    const replies=await Promise.allSettled(work);
    if(signal.aborted)throw signal.reason;
    const items=replies.flatMap(reply=>reply.status==="fulfilled"?reply.value:[]);
    if(!items.length&&replies.length&&replies.every(reply=>reply.status==="rejected"))
      throw Error("Los proveedores de subtítulos no respondieron.");
    return [...new Map(items.map(item=>[item.url,item])).values()];
  }
  return {addon,inspect,resolve,subtitles};
}
