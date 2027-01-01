import type {Source} from "@/lib/types";
import {familyRequest} from "@/lib/luma/family-client";
import {providerChanges,sameProviderMap,type ProviderMap} from "@/lib/luma/provider-sync";

export type SourceRequest={
  key:string;
  type:string;
  imdb?:string;
  tmdbId?:number;
  title:string;
  year?:number;
  alternateTitles?:string[];
  season?:number;
  episode?:number;
  maxQuality:number;
  preferredLanguage?:string;
  purpose?:"download";
};
type SourceResult={sources:Source[];errors:{provider:string;message:string}[]};


function profileHeaders(){try{const profile=localStorage.getItem("multiverso-profile");return profile?{"X-Luma-Profile":profile}:{};}catch{return {};}}
export async function api(path: string, body?: unknown, method?: string) {
  const r = await fetch(`/api/${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: {...profileHeaders(),...(body?{"Content-Type":"application/json"}:{})} as HeadersInit,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "No se pudo completar la operación");
  return d;
}
export async function resolveFast(body:SourceRequest,onSources:(sources:Source[])=>void,signal?:AbortSignal){
 const operationId=crypto.randomUUID();
 const response=await fetch("/api/resolve",{signal,method:"POST",headers:{...profileHeaders(),"Content-Type":"application/json",Accept:"application/x-ndjson","X-Prisma-Operation":operationId} as HeadersInit,body:JSON.stringify(body)});
 if(!response.ok)throw new Error("No se pudieron consultar las fuentes");
 const reader=response.body?.getReader();if(!reader)throw new Error("No se recibió respuesta");
 const decoder=new TextDecoder();let buffer="",result:SourceResult={sources:[],errors:[]};
 while(true){const {done,value}=await reader.read();buffer+=decoder.decode(value,{stream:!done});const lines=buffer.split("\n");buffer=lines.pop()||"";if(done&&buffer.trim())lines.push(buffer);for(const line of lines){if(!line.trim())continue;const update=JSON.parse(line);if(update.error)throw new Error(update.error);if(update.sources)update.sources=update.sources.map((source:Source)=>({...source,operationId}));result=update;if(update.sources?.length)onSources(update.sources);}if(done)break;}
 return result;
}
export function currentSources(sources:Source[]){
 const minimum=Date.now()+5000;
 return sources.filter(source=>!source.http?.expiresAt||source.http.expiresAt>minimum);
}

const providerSyncs=new Map<string,Promise<boolean>>();
export function syncAccountProviders(profile:string,importLegacy=false){
 const pending=providerSyncs.get(profile);if(pending)return pending;
 const task=(async()=>{
   let local=await api("provider-account",{profile,operation:"read"}) as {current:ProviderMap;baseline:ProviderMap};
   const initial=local.current;
   if(importLegacy&&!Object.keys(local.current).length&&!Object.keys(local.baseline).length){
     let remote:ProviderMap|undefined;
     try{remote=(await familyRequest("providers-sync",{profileId:profile,changes:{}})).providers;}catch{
       local=await api("provider-account",{profile,operation:"read",importLegacy:true});
       return !sameProviderMap(initial,local.current);
     }
     if(remote&&!Object.keys(remote).length)local=await api("provider-account",{profile,operation:"read",importLegacy:true});
   }
   const result=await familyRequest("providers-sync",{profileId:profile,changes:providerChanges(local.current,local.baseline)});
   if(!result.providers)return false;
   const changed=!sameProviderMap(initial,result.providers);
   const applied=await api("provider-account",{profile,operation:"apply",expected:local.current,providers:result.providers});
   return Boolean(applied.applied&&changed);
 })().finally(()=>providerSyncs.delete(profile));
 providerSyncs.set(profile,task);return task;
}
