import {readLimitedJson} from "@/lib/luma/request-body";
import { NextRequest,NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { localRequest,httpUrl,privateAddress } from "@/lib/security";
import { subtitleVtt } from "@/lib/subtitles";
export const runtime="nodejs";
const cache=new Map<string,{text:string;until:number}>();
async function target(value:string){
 const url=httpUrl(value);
 if(["127.0.0.1","localhost","[::1]"].includes(url.hostname)&&url.port==="8090"&&url.pathname.startsWith("/subs/"))return url;
 const addresses=await lookup(url.hostname,{all:true});
 if(!addresses.length||addresses.some(a=>privateAddress(a.address)))throw new Error("Dirección de subtítulos no permitida");
 return url;
}
export async function POST(req:NextRequest){
 try{
  localRequest(req);const body=await readLimitedJson(req,16384);if(typeof body.url!=="string"||body.url.length>5000)throw new Error("URL inválida");
  const previous=cache.get(body.url);if(previous&&previous.until>Date.now())return new Response(previous.text,{headers:{"Content-Type":"text/vtt; charset=utf-8"}});
  let url=await target(body.url);const signal=AbortSignal.timeout(15000);let response:Response|undefined;
  for(let hop=0;hop<5;hop++){
   response=await fetch(url,{redirect:"manual",signal,headers:{Accept:"text/vtt,text/plain,*/*"}});
   if(![301,302,303,307,308].includes(response.status))break;
   const location=response.headers.get("location");await response.body?.cancel();if(!location)throw new Error("Redirección de subtítulos inválida");url=await target(new URL(location,url).href);response=undefined;
  }
  if(!response?.ok)throw new Error(`No se pudieron descargar los subtítulos (${response?.status||"redirecciones"})`);
  const reader=response.body?.getReader();if(!reader)throw new Error("Subtítulo vacío");const chunks:Uint8Array[]=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>3_000_000){await reader.cancel();throw new Error("Subtítulo demasiado grande");}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
  let decoded:string;try{decoded=new TextDecoder(bytes[0]===255&&bytes[1]===254?"utf-16le":bytes[0]===254&&bytes[1]===255?"utf-16be":"utf-8",{fatal:true}).decode(bytes);}catch{decoded=new TextDecoder("windows-1252").decode(bytes);}
  const text=subtitleVtt(decoded);if(cache.size>=32)cache.delete(cache.keys().next().value!);cache.set(body.url,{text,until:Date.now()+600000});
  return new Response(text,{headers:{"Content-Type":"text/vtt; charset=utf-8","Cache-Control":"no-store"}});
 }catch(e){return NextResponse.json({error:(e as Error).message},{status:400});}
}
