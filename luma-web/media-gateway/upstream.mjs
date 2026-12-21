import {lookup} from "node:dns/promises";
import {isIPv4} from "node:net";
import http from "node:http";
import https from "node:https";

export class MediaError extends Error {
  constructor(code,status=502) {
    super(code);
    this.status=status;
  }
}

// Use IPv4 addresses that can be routed publicly. The connection uses this
// exact address while HTTPS still checks the certificate against the hostname.
export function publicAddress(address) {
  if(!isIPv4(address))return false;
  const [a,b,c]=address.split(".").map(Number);
  return a>0&&a<224&&a!==10&&a!==127&&
    !(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===192&&(b===0||b===168||b===88&&c===99))&&
    !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
}

export function sourceUrl(value,policy) {
  if(typeof value!=="string"||value.length>8192)throw new MediaError("ORIGEN_INVALIDO",403);
  let url;
  try{url=new URL(value);}catch{throw new MediaError("ORIGEN_INVALIDO",403);}
  const torboxNode=policy.torboxMedia&&url.protocol==="https:"&&/^nexus-[0-9]+\.snam\.tb-cdn\.io$/.test(url.hostname);
  if(url.username||url.password||url.port||url.hash||isIPv4(url.hostname)||!(policy.hosts.has(url.hostname)||torboxNode))
    throw new MediaError("ORIGEN_NO_AUTORIZADO",403);
  if(url.protocol==="http:"&&policy.upgradeHttp?.has(url.hostname))url.protocol="https:";
  if(url.protocol!=="https:"&&!(url.protocol==="http:"&&policy.publicHttp.has(url.hostname)&&!url.search))
    throw new MediaError("ORIGEN_REQUIERE_HTTPS",403);
  return url;
}

const forwardedHeaders=new Set(["accept","accept-language","authorization","cookie","referer","user-agent","x-api-key"]);
export function authorizedHeaders(value) {
  const headers={};
  for(const [name,entry] of Object.entries(value??{})){
    const key=name.toLowerCase();
    if(forwardedHeaders.has(key)&&typeof entry==="string"&&entry.length<=4096&&/^[\x20-\x7e\x80-\xff]*$/.test(entry))
      headers[key]=entry;
  }
  return headers;
}

async function connect(url,headers,signal) {
  const addresses=await lookup(url.hostname,{all:true,family:4});
  if(!addresses.length||addresses.some(({address})=>!publicAddress(address)))throw new MediaError("DNS_NO_AUTORIZADO",403);
  const address=addresses[0].address;
  return new Promise((resolve,reject)=>{
    const transport=url.protocol==="https:"?https:http;
    const request=transport.get(url,{
      signal,headers,agent:false,family:4,
      lookup:(_host,options,done)=>options.all?done(null,[{address,family:4}]):done(null,address,4),
    },resolve);
    request.setTimeout(12_000,()=>request.destroy(new MediaError("ORIGEN_TIMEOUT",504)));
    request.on("error",reject);
  });
}

// Cleartext media is opt-in per redirect edge. These targets cannot be
// submitted as initial sources and credentials are never forwarded across origins.
export function redirectTarget(location,current,policy) {
  const next=new URL(location,current);
  if(next.protocol==="http:"&&policy.httpRedirects?.get(current.hostname)?.has(next.hostname)){
    if(next.port||next.username||next.password||next.hash||next.search||
       isIPv4(next.hostname)&&!publicAddress(next.hostname))throw new MediaError("REDIRECCION_NO_AUTORIZADA",403);
    return next;
  }
  return sourceUrl(next.href,policy);
}

export async function openUpstream(target,policy,{headers,range,signal}={}) {
  let current=sourceUrl(target,policy);
  const credentialOrigin=current.origin;
  for(let hop=0;hop<=4;hop++){
    signal?.throwIfAborted();
    const permitted=credentialOrigin===current.origin&&current.protocol==="https:"?headers:undefined;
    const stream=await connect(current,{"accept-encoding":"identity",...permitted,...(range?{range}:{})},signal)
      .catch(error=>{if(error instanceof MediaError||signal?.aborted)throw error;throw new MediaError("ORIGEN_RED_O_TLS");});
    const {statusCode:status,headers:result}=stream;
    if([301,302,303,307,308].includes(status)){
      stream.destroy();
      if(!result.location||hop===4)throw new MediaError("REDIRECCION_INVALIDA");
      try{current=redirectTarget(result.location,current,policy);}
      catch{throw new MediaError("REDIRECCION_NO_AUTORIZADA",403);}
      continue;
    }
    if(status!==200&&status!==206&&status!==416){
      stream.destroy();
      throw new MediaError(status===401||status===403?"ORIGEN_DENEGADO":"ORIGEN_HTTP_"+status);
    }
    if(result["content-encoding"]&&result["content-encoding"]!=="identity"){
      stream.destroy();
      throw new MediaError("ORIGEN_CODIFICACION_INVALIDA");
    }
    return {stream,url:current,status,headers:result};
  }
}

export async function readBounded(stream,limit) {
  const chunks=[];
  let bytes=0;
  for await(const chunk of stream){
    bytes+=chunk.length;
    if(bytes>limit)throw new MediaError("RESPUESTA_DEMASIADO_GRANDE",413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,bytes);
}

export function rangeFor(value,size) {
  const match=typeof value==="string"&&/^bytes=(\d{1,12})?-(\d{1,12})?$/.exec(value);
  if(!match||(!match[1]&&!match[2]))return;
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(start>=0&&start<=end&&end<size)return {start,end};
}
