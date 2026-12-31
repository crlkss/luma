import type {Source} from "@/lib/types";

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


export async function api(path: string, body?: unknown, method?: string) {
  const r = await fetch(`/api/${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "No se pudo completar la operación");
  return d;
}
export async function resolveFast(body:SourceRequest,onSources:(sources:Source[])=>void,signal?:AbortSignal){
 const operationId=crypto.randomUUID();
 const response=await fetch("/api/resolve",{signal,method:"POST",headers:{"Content-Type":"application/json",Accept:"application/x-ndjson","X-Prisma-Operation":operationId},body:JSON.stringify(body)});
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
