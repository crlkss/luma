import type {ProviderConfig, Source} from "../types";

const comparable=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim();
const liveType=/^(?:tv|channel|live|live[-_ ]?tv|iptv)$/i;
const liveLabel=/\b(?:iptv|live[ _-]?tv|tv[ _-]?(?:live|en vivo)|television[ _-]?en vivo|canales[ _-]?(?:en vivo|de tv))\b/;
const mexico=/\b(?:mexico|m[eé]xico|mx|mex|cdmx|mty|monterrey|puebla|tijuana|juarez|leon|merida|ciudad de mexico)\b/;
const guadalajara=/\b(?:gdl|guadalajara|jalisco|zapopan|tlaquepaque|tonala)\b/;
const zones=[
  [/\b(?:estados unidos|united states|usa|eeuu|us)\b/,"Estados Unidos"],
  [/\b(?:espana|spain)\b/,"España"],
  [/\b(?:argentina)\b/,"Argentina"],
  [/\b(?:colombia)\b/,"Colombia"],
  [/\b(?:chile)\b/,"Chile"],
  [/\b(?:peru)\b/,"Perú"],
  [/\b(?:venezuela)\b/,"Venezuela"],
  [/\b(?:ecuador)\b/,"Ecuador"],
  [/\b(?:brasil|brazil)\b/,"Brasil"],
  [/\b(?:centroamerica|guatemala|honduras|costa rica|panama|nicaragua|el salvador)\b/,"Centroamérica"],
  [/\b(?:latam|latinoamerica|latino)\b/,"Latinoamérica"],
] as const;
export function tvRegion(...labels:string[]){
  const text=comparable(labels.join(" ")).replace(/[_-]/g," ");
  if(guadalajara.test(text))return "Guadalajara · Jalisco";
  if(mexico.test(text))return "México";
  return zones.find(([pattern])=>pattern.test(text))?.[1]??"Otros canales";
}
export const tvSort=new Intl.Collator("es-MX",{sensitivity:"base",numeric:true});
export const sortTvRegions=(a:string,b:string)=>
  (["Guadalajara · Jalisco","México"].includes(a)?a==="México"?1:0:a==="Otros canales"?3:2)-
  (["Guadalajara · Jalisco","México"].includes(b)?b==="México"?1:0:b==="Otros canales"?3:2)||tvSort.compare(a,b);

export type LiveChannel = {id:string;name:string;logo?:string;region:string;group?:string;channelNumber?:string;
  provider:Pick<ProviderConfig,"id"|"name">;type?:string;stream?:Source};

export function liveCatalog(value:{id?:unknown;type?:unknown;name?:unknown}) {
  return typeof value.id==="string"&&value.id.length>0&&value.id.length<=300&&
    typeof value.type==="string"&&value.type.length<=50&&
    (liveType.test(value.type)||liveLabel.test(comparable(String(value.name??"")+" "+value.id)));
}
export function liveProvider(provider:ProviderConfig){
  return provider.kind==="stremio"&&provider.enabled&&!/^cinemeta|^opensubtitles/i.test(provider.name)&&Boolean(provider.url)&&provider.addonCatalogs!==false&&
    (provider.addonCatalogs===true||/nuve|primer latino|iptv|en vivo|tv live/i.test(provider.name));
}
export function liveHttps(value:unknown,base?:string){
  if(typeof value!=="string"||!value.trim()||value.length>4500)return;
  try{
    const url=new URL(value,base);
    if(url.protocol==="https:"&&!url.username&&!url.password)return url;
  }catch{}
}
function streamFor(value:string,channel:LiveChannel,base?:string):Source|undefined{
  const url=liveHttps(value,base);
  if(!url)return;
  const kind=/\.m3u8$/i.test(url.pathname)?"hls":/\.mpd$/i.test(url.pathname)?"dash":"http";
  const unknownContainer=kind==="http"&&!/\.(?:mp4|m4v|mov|webm|mkv)$/i.test(url.pathname);
  return {id:"live:"+channel.id,name:channel.name,kind,url:url.href,provider:channel.provider.name,priority:5,
    webPlayback:unknownContainer?"probe-matroska":undefined};
}
export function parseLivePlaylist(text:string,base?:string):LiveChannel[]{
  if(!/^\s*#EXTM3U\b/.test(text)||text.length>3_000_000||/^#EXT-X-/m.test(text))return [];
  const channels:LiveChannel[]=[];
  const seen=new Set<string>();
  const provider={id:"local-iptv",name:"Mi lista IPTV"};
  let pending:LiveChannel|undefined;
  let group:string|undefined;
  for(const rawLine of text.split(/\r?\n/)){
    const line=rawLine.trim();
    if(line.startsWith("#EXTINF:")){
      const split=line.match(/^#EXTINF:(?:[^",]|"[^"]*")*,(.*)$/);
      const name=split?.[1]?.trim().slice(0,130);
      group=line.match(/\bgroup-title="([^"]{1,100})"/i)?.[1];
      const logo=liveHttps(line.match(/\btvg-logo="([^"]+)"/i)?.[1],base)?.href;
      const number=line.match(/\btvg-chno="([\d.]{1,12})"/i)?.[1];
      pending=name?{id:String(channels.length),name,logo,provider,region:"",channelNumber:number}:undefined;
    }else if(line.startsWith("#EXTGRP:")&&pending)group=line.slice(8).trim().slice(0,100);
    else if(line&&!line.startsWith("#")&&pending){
      pending.group=group;
      pending.region=tvRegion(pending.name,group??"");
      const stream=streamFor(line,pending,base);
      if(stream&&!seen.has(stream.url)){seen.add(stream.url);channels.push({...pending,stream});}
      pending=undefined;
      if(channels.length>=2500)break;
    }
  }
  return channels;
}

export function addonLiveChannel(meta:any,catalog:{type:string;name?:string;id:string},provider:Pick<ProviderConfig,"id"|"name">):LiveChannel|undefined{
  const id=typeof meta?.id==="string"?meta.id:"";
  const name=typeof meta?.name==="string"?meta.name.trim().slice(0,130):"";
  if(!id||id.length>300||!name)return;
  const group=typeof meta.group==="string"?meta.group.slice(0,100):catalog.name;
  const location=[meta.city,meta.region,meta.country].filter((label):label is string=>typeof label==="string");
  const explicit=tvRegion(...location);
  const inferred=tvRegion(name,group??"",catalog.id);
  const region=explicit==="Otros canales"||explicit==="México"&&inferred==="Guadalajara · Jalisco"?inferred:explicit;
  return {id,name,type:typeof meta.type==="string"&&liveType.test(meta.type)?meta.type:catalog.type,
    logo:liveHttps(meta.logo||meta.poster)?.href,group,region,
    provider:{id:provider.id,name:provider.name}};
}
