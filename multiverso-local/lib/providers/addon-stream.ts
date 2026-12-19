import {primerMediaUrl} from "../stremio-presets";
import {contract as mediaContract} from "../http-source.cjs";
import {sourceMetadata} from "../source-metadata";
import {httpUrl} from "../security";
import {trackLanguage} from "../track-language.cjs";
import {cineHackExternal,isCineHackManifest} from "../cinehack";
import type {ProviderConfig,Source} from "../types";
import {kindOf} from "./source-ranking";

export function normalizeAddonStream(s:any,c:ProviderConfig,i:number,latency=0,externalSubs:any[]=[],renewable=false):Source[] {
 if(!s||isCineHackManifest(c.url)&&cineHackExternal(s))return [];
 const infoHash=typeof s.infoHash==="string"&&/^[a-f0-9]{40}$/i.test(s.infoHash)?s.infoHash:undefined;
 const fileIdx=Number.isInteger(s.fileIdx)&&s.fileIdx>=0?s.fileIdx:undefined;
 if(c.kind==="stremio"&&c.url){
   const manifest=URL.canParse(c.url)?new URL(c.url):undefined;
   if(manifest?.protocol==="https:"&&["primerlatino.com","www.primerlatino.com"].includes(manifest.hostname)){
     const secure=primerMediaUrl(s.url);
     if(secure)s={...s,url:secure.href};
   }
 }
 let direct=false;
 if(typeof s.url==="string"){try{httpUrl(s.url);direct=true;}catch{}}
 if(!direct&&!infoHash)return [];
 const metadata=sourceMetadata(s);
 const access=direct?mediaContract(s.url,c.id,{
   format:s.format,
   resourceId:s.resourceId??s.id,
   renewal:renewable&&typeof s.resourceId==="string"&&s.resourceId?"catalog-resolve-v1":undefined,
   requestHeaders:s.behaviorHints?.proxyHeaders?.request??(c.kind==="catalog-http"?s.requestHeaders:undefined),
   expiresAt:s.expiresAt??s.behaviorHints?.expiresAt,
   allowPrivate:c.kind==="catalog-http"&&!!c.url&&new URL(c.url).origin===new URL(s.url).origin,
 }):undefined;
 const declaredLanguages=Array.isArray(s.languages)?s.languages.filter((code:unknown)=>typeof code==="string"&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(code)).map((code:string)=>trackLanguage(code)).slice(0,12):[];
 const declaredQuality=Number(s.quality);
 return [{...metadata,languages:[...new Set([...metadata.languages||[],...declaredLanguages])],
   ...(Number.isInteger(declaredQuality)&&declaredQuality>=144&&declaredQuality<=4320?{quality:declaredQuality}:{}),id:`${c.id}:${i}`,name:s.title||s.name||c.name,provider:c.name,priority:c.priority,latency,
   ...(access?{http:access}:{}),
   url:direct?s.url:`magnet:?xt=urn:btih:${infoHash}`,infoHash,fileIdx,
   addonStream:{...(s.infoHash!==undefined?{infoHash:s.infoHash}:{}),...(s.url!==undefined?{url:s.url}:{}),...(s.fileIdx!==undefined?{fileIdx:s.fileIdx}:{})},
   kind:direct?(access?.format==="hls"||access?.format==="dash"?access.format:kindOf(s.url)):"torrent",availability:direct?"direct":metadata.seeders?"peers":"unknown",
   subtitles:[...(s.subtitles||[]),...externalSubs].flatMap((t:any)=>{try{httpUrl(t.url);return [{url:t.url,lang:t.lang||"und",label:t.lang||"Subtítulo"}]}catch{return []}})
 }];
}
