import type {ProviderConfig} from "../types";
export type SyncedProvider=Pick<ProviderConfig,"id"|"kind"|"name"|"url"|"enabled"|"priority"|"addonPlatform"|"addonTmdbStreams">;
export type ProviderMap=Record<string,SyncedProvider>;
export function syncedProvider(raw:ProviderConfig):SyncedProvider|undefined{
 if(!raw||typeof raw!=="object"||typeof raw.id!=="string"||typeof raw.name!=="string"||raw.name.length>80||typeof raw.url!=="string"||typeof raw.enabled!=="boolean"||!Number.isInteger(raw.priority)||raw.priority<0||raw.priority>10||raw.kind!=="stremio"||!raw.url||!/^([a-f0-9-]{36}|legacy-[0-9]+|luma-[a-z0-9-]+)$/i.test(raw.id)||!raw.name)return;
 try{const url=new URL(raw.url);if(url.protocol!=="https:"||url.username||url.password||url.hash||!url.pathname.endsWith("/manifest.json")||url.href.length>3000)return;
 return {id:raw.id,kind:"stremio",name:raw.name,url:url.href,enabled:raw.enabled,priority:raw.priority,...(raw.addonPlatform?{addonPlatform:raw.addonPlatform}:{}),...(raw.addonTmdbStreams!==undefined?{addonTmdbStreams:raw.addonTmdbStreams}:{})};}catch{return;}
}
export function providerMap(rows:ProviderConfig[]):ProviderMap{const result:ProviderMap={};for(const row of rows){const value=syncedProvider(row);if(value)result[value.id]=value;}return result;}
const canonical=(value:SyncedProvider|undefined)=>value?JSON.stringify([value.id,value.kind,value.name,value.url,value.enabled,value.priority,value.addonPlatform??null,value.addonTmdbStreams??null]):"";
export function providerChanges(current:ProviderMap,baseline:ProviderMap){const changes:Record<string,SyncedProvider|null>={};for(const id of new Set([...Object.keys(current),...Object.keys(baseline)]))if(canonical(current[id])!==canonical(baseline[id]))changes[id]=current[id]??null;return changes;}
export function sameProviderMap(a:ProviderMap,b:ProviderMap){return Object.keys(providerChanges(a,b)).length===0;}
