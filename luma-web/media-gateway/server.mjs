import {createServer} from "node:http";
import {createReadStream} from "node:fs";
import {mkdir,readFile,realpath,rm,stat} from "node:fs/promises";
import {join,resolve} from "node:path";
import {createHash,randomBytes,timingSafeEqual} from "node:crypto";
import {pipeline} from "node:stream/promises";
import {setTimeout as delay} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {authorizedHeaders,MediaError,openUpstream,rangeFor,readBounded,sourceUrl} from "./upstream.mjs";
import {generatedBytes,prepareFile,sizeLimit} from "./convert.mjs";
import {rewritePlaylist} from "./hls.mjs";

const mib=1024*1024;
const fragmentLimit=48*mib;
const playlistLimit=mib;
const handle=()=>randomBytes(24).toString("hex");
const tokenPattern=/^[a-f0-9]{48}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const profilePattern=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const keyPattern=/^(?:movie|tv):\d{1,14}(?::\d{1,4}:\d{1,5})?$/;
const stremioPattern=/^(?:tt\d{7,12}|tmdb:\d{1,12})(?::\d{1,4}:\d{1,5})?$/;
const localAsset=/^(?:index\.m3u8|track-(?:video|audio[0-7])\.m3u8|init-(?:video|audio[0-7])(?:-\d+)?\.mp4|segment-(?:video|audio[0-7])-\d{6,8}\.m4s)$/;
const playlistType="application/vnd.apple.mpegurl";
const knownTypes=new Set([playlistType,"video/mp2t","video/mp4","audio/mp4","audio/aac",
  "audio/mpeg","audio/ac3","audio/eac3","video/iso.segment","audio/iso.segment","text/vtt"]);
const fallbackMime=path=>path.endsWith(".m3u8")?playlistType:path.endsWith(".mp4")?"video/mp4":
  path.endsWith(".m4s")?"video/iso.segment":path.endsWith(".ts")?"video/mp2t":
  path.endsWith(".vtt")?"text/vtt":"application/octet-stream";
const json=(res,status,body)=>{
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8"});
  res.end(JSON.stringify(body));
};

export function loadConfig(raw){
  const origins=new Set((raw.origins??[]).map(value=>{
    const origin=new URL(value);
    if(origin.protocol!=="https:"||origin.origin!==value)throw new Error("Configura orígenes HTTPS exactos.");
    return origin.origin;
  }));
  if(!origins.size)throw new Error("Faltan los orígenes web de Luma.");
  const names=values=>new Set((values??[]).map(value=>{
    if(typeof value!=="string"||!/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(value))throw new Error("Configura nombres de dominio exactos.");
    return value;
  }));
  const sources=(raw.sources??[]).slice(0,32).map(group=>{
    const policy={hosts:names(group.hosts),publicHttp:names(group.publicHttp),upgradeHttp:names(group.upgradeHttp)};
    policy.httpRedirects=new Map((group.httpRedirects??[]).map(({from,to})=>[from,names(to)]));
    policy.torboxMedia=group.torboxMedia===true;
    const addon=group.manifest?sourceUrl(group.manifest,policy):undefined;
    const clientHost=group.clientManifestHost;
    if(clientHost&&(!policy.hosts.has(clientHost)||!["plus.nuvehub.app","debrid.nuvehub.app","deluxe.nuvehub.app","www.primerlatino.com"].includes(clientHost)))throw new Error("Complemento de usuario no permitido.");
    if(addon&&(addon.protocol!=="https:"||!addon.pathname.endsWith("/manifest.json")))
      throw new Error("El complemento debe tener un manifiesto HTTPS.");
    if(!/^[\p{L}\p{N} .+_-]{1,45}$/u.test(group.name??""))
      throw new Error("El proveedor necesita un nombre visible.");
    const profiles=new Set((group.profiles??[]).filter(value=>typeof value==="string"&&profilePattern.test(value)));
    if(!clientHost&&(addon||group.allProfiles!==true)&&!profiles.size)throw new Error("Asigna los perfiles autorizados de cada proveedor.");
    return {name:group.name,policy,addon,clientHost,profiles,allProfiles:!addon&&group.allProfiles===true,
      headers:authorizedHeaders(group.headers),items:group.items??{}};
  });
  if(raw.accessHash!==undefined&&(typeof raw.accessHash!=="string"||!hashPattern.test(raw.accessHash)))
    throw new Error("Código de acceso inválido.");
  return {origins,sources,workspace:resolve(raw.workspace??"./work"),
    accessHash:raw.accessHash?Buffer.from(raw.accessHash,"hex"):undefined,
    maxFileBytes:Math.max(64,Math.min(32768,Number(raw.maxFileMiB)||2048))*mib,
    maxOutputBytes:Math.max(64,Math.min(16384,Number(raw.maxOutputMiB)||2048))*mib,
    threads:Math.max(1,Math.min(2,Number(raw.threads)||2)),
    maxConversions:Math.max(1,Math.min(2,Number(raw.maxConversions)||2)),
    maxStored:Math.max(1,Math.min(3,Number(raw.maxStored)||3)),
    maxSpoolBytes:Math.max(16,Math.min(32768,Number(raw.maxSpoolMiB)||Number(raw.maxFileMiB)||2048))*mib,
    clientRemux:raw.clientRemux===true};
}

export async function verifyProfile(profile,token,signal){
  if(!profilePattern.test(profile)||!tokenPattern.test(token))return false;
  const result=await fetch("https://simmoxdguvnigzulgpbf.supabase.co/rest/v1/rpc/luma_profile",{
    method:"POST",redirect:"error",cache:"no-store",signal,
    headers:{apikey:"sb_publishable_bzm0bq9HzD9hIUbseKdmTQ_0MtnKUBV","Content-Type":"application/json"},
    body:JSON.stringify({request:{action:"profile-card-get",profileId:profile,target:profile,token}}),
  });
  return result.ok&&(await result.json()).card?.id===profile;
}

function candidate(item,group){
  if(typeof item?.url!=="string")return;
  try{
    const url=sourceUrl(item.url,group.policy);
    const mime=String(item.mimeType??item.behaviorHints?.mimeType??"").toLowerCase();
    const filename=String(item.behaviorHints?.filename??"");
    const description=[item.name,item.description,item.title,filename].filter(value=>typeof value==="string").join(" ");
    if(/^Primer Latino$/i.test(group.name)&&/\bactualiza tu plan para reproducir\b/i.test(description))return;
    if(/\.mpd$/i.test(url.pathname)||mime.includes("dash+xml"))return;
    if(/\.m3u8?$/i.test(url.pathname)&&!/\.m3u8$/i.test(url.pathname)&&item.mode!=="hls")return;
    const hls=item.mode==="hls"||mime.includes("mpegurl")||/\.m3u8$/i.test(url.pathname)||/\.m3u8$/i.test(filename);
    if(!hls&&/\.(html?|json|xml|zip)$/i.test(url.pathname))return;
    const definition=Number((String(item.quality??"")+" "+description)
      .match(/(?:^|\D)(480|720|1080|1440|2160)(?:p\d{0,2}\b|\b)/i)?.[1])||(/\b(?:4K|UHD)\b/i.test(description)?2160:undefined);
    const file=item.mode==="file"||/\.(mkv|mp4|m4v|webm|mov|avi|ts|mpg|wmv|flv|mxf|ogv)$/i.test(url.pathname)||
      /\S+\.(?:mkv|mp4|m4v|webm|mov|avi)(?=\s|$)/i.test(description);
    const avc=/\b(?:avc|h[ .]?264|x264)\b/i.test(description);
    const needsTranscode=/\b(?:av01|av1|vp9|vp09|mpeg[ -]?2)\b/i.test(description);
    return {url:url.href,mode:hls?"hls":file?"file":"auto",quality:definition,provider:group.name,avc,needsTranscode,
      headers:authorizedHeaders(item.behaviorHints?.proxyHeaders?.request??item.headers)};
  }catch{return;}
}

async function upstreamCandidates(group,key,ids,type,signal,upstream){
  const items=Array.isArray(group.items[key])?group.items[key].slice(0,8):[];
  const unique=new Map();
  const add=entry=>{
    const source=candidate(entry,group);
    if(source&&!unique.has(source.url))unique.set(source.url,source);
  };
  items.forEach(add);
  let lastError;
  for(const id of group.addon?ids:[]){
    const endpoint=new URL(group.addon.href);
    endpoint.pathname=endpoint.pathname.slice(0,-"manifest.json".length)+
      `stream/${type}/${encodeURIComponent(id).replaceAll("%3A",":")}.json`;
    try{
      const reply=await upstream(endpoint.href,group.policy,{headers:group.headers,signal});
      const received=JSON.parse(await readBounded(reply.stream,playlistLimit));
      if(Array.isArray(received.streams))received.streams.slice(0,25).forEach(add);
      if(unique.size)break;
      lastError=undefined;
    }catch(error){lastError=error;}
  }
  if(!unique.size&&lastError)throw lastError;
  return [...unique.values()].sort((a,b)=>compatibilityOrder(b)-compatibilityOrder(a)).slice(0,5);
}

function compatibilityOrder(source){
  return (source.mode==="hls"?4:0)+(source.avc?2:0)+(source.quality===1080?1:0)-(source.quality>1080?2:0);
}

function clientRange(req){
  const range=req.headers.range;
  if(range!==undefined&&(!/^bytes=(?:\d{1,12}-\d{0,12}|-\d{1,12})$/.test(range)))
    throw new MediaError("RANGO_INVALIDO",416);
  return range;
}

// Supply a real bounded range when a media server sends the complete
// representation. Large non-seekable files use the conversion path instead.
async function* sliceBytes(input,start,length){
  let skip=start,left=length;
  for await(const chunk of input){
    if(skip>=chunk.length){skip-=chunk.length;continue;}
    const part=chunk.subarray(skip,skip+left);
    skip=0;left-=part.length;
    yield part;
    if(!left)return;
  }
  throw new MediaError("RANGO_INCOMPLETO");
}

async function relaySegment(req,res,reply,range,signal){
  try {
    const mime=String(reply.headers["content-type"]??"").split(";",1)[0].toLowerCase();
    if(/^(?:text\/(?!vtt)|application\/(?:json|xml))/.test(mime))
      throw new MediaError("RESPUESTA_NO_MULTIMEDIA",415);
    let bytes=Number(reply.headers["content-length"]);
    let materialized;
    if(reply.status===200&&range&&!Number.isSafeInteger(bytes)){
      materialized=await readBounded(reply.stream,fragmentLimit);
      bytes=materialized.length;
    }
    const headers={"Content-Type":knownTypes.has(mime)?mime:fallbackMime(reply.url.pathname)};
    let status=reply.status,body=reply.stream;
    if(status===416){
      const invalidRange=String(reply.headers["content-range"]??"");
      res.writeHead(416,/^bytes \*\/\d{1,13}$/.test(invalidRange)?{"Content-Range":invalidRange}:{});
      res.end();
      return;
    }
    if(status===206){
      const match=/^bytes (\d{1,13})-(\d{1,13})\/(\d{1,13})$/.exec(String(reply.headers["content-range"]??""));
      const expected=match&&rangeFor(range,Number(match[3]));
      const length=match?Number(match[2])-Number(match[1])+1:0;
      if(!expected||expected.start!==Number(match[1])||expected.end!==Number(match[2])||length>fragmentLimit||
        Number.isFinite(bytes)&&bytes!==length)throw new MediaError("RANGO_ORIGEN_INVALIDO");
      headers["Content-Range"]=match[0];
      headers["Content-Length"]=length;
      headers["Accept-Ranges"]="bytes";
    }else if(range){
      const wanted=Number.isSafeInteger(bytes)&&rangeFor(range,bytes);
      if(!wanted){
        res.writeHead(416,Number.isSafeInteger(bytes)?{"Content-Range":`bytes */${bytes}`}:{});
        res.end();
        return;
      }
      const length=wanted.end-wanted.start+1;
      if(wanted.start>fragmentLimit||length>fragmentLimit)throw new MediaError("RANGO_SIN_SOPORTE",416);
      status=206;
      headers["Content-Range"]=`bytes ${wanted.start}-${wanted.end}/${bytes}`;
      headers["Content-Length"]=length;
      headers["Accept-Ranges"]="bytes";
      body=materialized?[materialized.subarray(wanted.start,wanted.end+1)]:sliceBytes(reply.stream,wanted.start,length);
    }else if(Number.isFinite(bytes)){
      if(bytes>fragmentLimit)throw new MediaError("SEGMENTO_SUPERA_LIMITE",413);
      headers["Content-Length"]=bytes;
    }
    res.writeHead(status,headers);
    if(req.method==="HEAD")res.end();
    else await pipeline(body,sizeLimit(fragmentLimit),res,{signal});
  }finally{reply.stream.destroy();}
}

async function fileAsset(req,res,file,name,signal){
  const {size}=await stat(file).catch(()=>{throw new MediaError("SEGMENTO_NO_DISPONIBLE",404);});
  const range=clientRange(req);
  const wanted=range?rangeFor(range,size):undefined;
  const headers={"Content-Type":fallbackMime(name),"Accept-Ranges":"bytes"};
  if(range&&!wanted){
    res.writeHead(416,{...headers,"Content-Range":`bytes */${size}`});
    res.end();
    return;
  }
  if(wanted)headers["Content-Range"]=`bytes ${wanted.start}-${wanted.end}/${size}`;
  headers["Content-Length"]=wanted?wanted.end-wanted.start+1:size;
  res.writeHead(wanted?206:200,headers);
  if(req.method==="HEAD")res.end();
  else await pipeline(createReadStream(file,wanted),res,{signal});
}

export function mediaGateway(config,{checkProfile=verifyProfile,upstream=openUpstream,catalogFetch=fetch}={}){
  const sessions=new Map();
  const quota=new Map();
  let active=0,lookups=0,running=0,resourceCount=0;
  function allowed(key,count){
    const now=Date.now();
    let bucket=quota.get(key);
    if(!bucket||bucket.until<=now){bucket={until:now+60_000,count:0};quota.set(key,bucket);}
    return ++bucket.count<=count;
  }
  function createSession(owner,source,policy,preferred,viewer){
    const now=Date.now();
    for(const existing of sessions.values()){
      if(existing.owner===owner&&existing.viewer===viewer&&existing.source.url===source.url&&existing.policy===policy&&existing.preferred===preferred&&
        !existing.error&&now-existing.created<6*3600_000){
        existing.touched=now;
        return existing;
      }
    }
    while(sessions.size>=180){
      const idle=[...sessions.values()].find(item=>!item.job&&!item.readers);
      if(!idle)throw new MediaError("SERVICIO_OCUPADO",503);
      void discard(idle);
    }
    const session={id:handle(),owner,source,policy,preferred,viewer,touched:now,created:now,readers:0,
      resources:new Map(),paths:new Map()};
    sessions.set(session.id,session);
    return session;
  }
  async function startConversion(session){
    if(session.job)return;
    if(session.viewer){
      const previous=[...sessions.values()].filter(s=>s!==session&&s.owner===session.owner&&s.viewer===session.viewer&&s.job);
      await Promise.all(previous.map(discard));
      if(!sessions.has(session.id))throw new MediaError("SESION_NO_DISPONIBLE",404);
      if(session.job)return;
    }
    if(running>=config.maxConversions)throw new MediaError("SERVICIO_OCUPADO",503);
    const usesStorage=s=>!s.relayHls&&(s.folder||s.job);
    const stored=[...sessions.values()].filter(usesStorage);
    if(stored.length>=config.maxStored){
      const expired=stored.filter(s=>s.ended&&!s.readers&&Date.now()-s.touched>45_000).sort((a,b)=>a.touched-b.touched)[0];
      if(!expired)throw new MediaError("SERVICIO_OCUPADO",503);
      await discard(expired);
      if(session.job)return;
      if(running>=config.maxConversions||[...sessions.values()].filter(usesStorage).length>=config.maxStored)
        throw new MediaError("SERVICIO_OCUPADO",503);
    }
    // The global limit also bounds switches and simultaneous devices on one profile.
    session.job=new AbortController();
    const deadline=setTimeout(()=>session.job.abort(),3*3600_000);
    running++;
    session.work=(async()=>{
      await prepareFile(session,config,upstream);
      if(session.relayHls&&session.folder){
        try{await rm(session.folder,{recursive:true,force:true});session.folder=undefined;}
        catch{/* The session cleanup can retry without blocking playback. */}
      }
    })().catch(error=>{
      session.error??=error instanceof MediaError?error.message:"CONVERSION_FALLIDA";
    }).finally(()=>{clearTimeout(deadline);running--;session.ended=true;});
  }
  function pathFor(session,url,playlist){
    const key=String(playlist)+url;
    let id=session.paths.get(key);
    if(!id){
      if(session.paths.size>=12000||resourceCount>=36000)throw new MediaError("HLS_SUPERA_LIMITE",413);
      id=handle();
      session.paths.set(key,id);
      session.resources.set(id,{url,playlist});
      resourceCount++;
    }
    return `/v1/media/${session.id}/r/${id}${playlist?".m3u8":""}`;
  }
  async function discard(session){
    if(!sessions.delete(session.id))return;
    resourceCount-=session.resources.size;
    session.job?.abort();
    await session.work;
    if(session.folder)await rm(session.folder,{recursive:true,force:true}).catch(()=>{});
  }
  let sweeping=false;
  const cleanup=setInterval(async()=>{
    if(sweeping)return;
    sweeping=true;
    try{
      const now=Date.now();
      for(const [key,row] of quota)if(row.until<=now)quota.delete(key);
      for(const session of sessions.values()){
        if(!session.readers&&(now-session.created>6*3600_000||now-session.touched>(session.job?180_000:45*60_000))){
          await discard(session);
        }else if(session.output&&!session.ended&&await generatedBytes(session.output)>config.maxOutputBytes){
          session.job.abort();
          session.error="MEDIO_SUPERA_LIMITE";
        }
      }
    }finally{sweeping=false;}
  },10000);
  cleanup.unref();

  const server=createServer(async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    const origin=req.headers.origin;
    if(req.url==="/health"||req.method==="OPTIONS")console.info(JSON.stringify({event:"web-connection",route:req.url==="/health"?"health":"preflight",origin:origin&&config.origins.has(origin)?"allowed":origin?"denied":"navigation"}));
    if(origin&&config.origins.has(origin)){
      res.setHeader("Access-Control-Allow-Origin",origin);
      res.setHeader("Vary","Origin");
      res.setHeader("Access-Control-Allow-Methods","GET, HEAD, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type, Range, X-Luma-Access");
      res.setHeader("Access-Control-Expose-Headers","Content-Length, Content-Range, Accept-Ranges");
      if(req.headers["access-control-request-private-network"]==="true")
        res.setHeader("Access-Control-Allow-Private-Network","true");
    }else if(origin){json(res,403,{code:"ORIGEN_WEB_NO_AUTORIZADO"});return;}
    const client=new AbortController();
    res.on("close",()=>client.abort());
    let session,reading=false,lookupKey;
    const started=Date.now();
    try{
      if(!req.url?.startsWith("/")||req.url.length>1024)throw new MediaError("RUTA_INVALIDA",400);
      const url=new URL(req.url,"http://local.invalid");
      if(req.method==="OPTIONS"&&origin&&url.pathname.startsWith("/v1/")){
        res.writeHead(204);res.end();return;
      }
      if(url.pathname==="/health"&&req.method==="GET"){json(res,200,{ready:true});return;}
      if(url.pathname==="/v1/catalog"&&req.method==="GET"&&origin){
        const path=url.searchParams.get("path")||"";
        if(!/^(?:(?:discover|watch\/providers)\/(?:movie|tv)|search\/(?:company|multi|movie|tv))$/.test(path)||!allowed("catalog:"+req.socket.remoteAddress,120))
          throw new MediaError("CATALOGO_SOLICITUD_INVALIDA",400);
        const filters=new Set(["path","language","page","sort_by","watch_region","with_watch_monetization_types","with_watch_providers","with_companies","query","with_genres","without_genres","with_keywords","with_original_language","with_origin_country","vote_count.gte","first_air_date.lte","primary_release_date.lte"]);
        const upstream=new URL("https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-catalog");
        upstream.searchParams.set("source","tmdb");
        for(const [key,value] of url.searchParams){
          if(!filters.has(key)||value.length>150||upstream.searchParams.has(key))throw new MediaError("CATALOGO_SOLICITUD_INVALIDA",400);
          upstream.searchParams.set(key,value);
        }
        const response=await catalogFetch(upstream,{redirect:"error",signal:AbortSignal.any([client.signal,AbortSignal.timeout(6500)])});
        if(!response.ok)throw new MediaError("CATALOGO_NO_DISPONIBLE",502);
        const body=await readBounded(response.body,1024*1024);
        res.setHeader("Content-Type","application/json; charset=utf-8");
        res.setHeader("Cache-Control","public, max-age=180");
        res.end(body);return;
      }
      if(url.pathname==="/v1/resolve"&&req.method==="POST"&&origin){
        const code=req.headers["x-luma-access"];
        if(config.accessHash&&(typeof code!=="string"||!tokenPattern.test(code)||
          !timingSafeEqual(config.accessHash,createHash("sha256").update(code).digest())))
          throw new MediaError("INVITACION_REQUERIDA",403);
        if(lookups>=16||!allowed("connect:"+req.socket.remoteAddress,90))throw new MediaError("SERVICIO_OCUPADO",503);
        lookups++;
        try{
          const token=/^Bearer ([a-f0-9]{48})$/.exec(String(req.headers.authorization??""))?.[1]??"";
          const query=JSON.parse(await readBounded(req,32768).catch(()=>{throw new MediaError("SOLICITUD_INVALIDA",400);}));
          const {profile,key}=query??{};
          lookupKey=typeof key==="string"&&keyPattern.test(key)?key:undefined;
          if(typeof profile!=="string"||!profilePattern.test(profile)||typeof key!=="string"||(!keyPattern.test(key)&&key!=="live:0"))
            throw new MediaError("SOLICITUD_INVALIDA",400);
          const signal=AbortSignal.any([client.signal,AbortSignal.timeout(12_000)]);
          if(!token||!await checkProfile(profile,token,signal))throw new MediaError("PERFIL_REQUERIDO",401);
          if(!allowed("profile:"+profile,20))throw new MediaError("LIMITE_DE_CONSULTAS",429);
          const channel=key==="live:0"?query.channel:undefined;
          if(key==="live:0"&&(!channel||typeof channel.id!=="string"||!/^[a-z0-9_:-]{1,150}$/i.test(channel.id)||
             typeof channel.type!=="string"||!/^[a-z0-9_-]{1,24}$/i.test(channel.type)||typeof channel.provider!=="string"))
            throw new MediaError("SOLICITUD_INVALIDA",400);
          const ids=channel?[channel.id]:[...new Set([query.id,query.tmdb].filter(id=>typeof id==="string"&&stremioPattern.test(id)))];
          const type=channel?.type??(key.startsWith("tv:")?"series":"movie");
          const preferred=typeof query.language==="string"?query.language.toLowerCase().slice(0,12):"";
          const personal=Array.isArray(query.providers)?query.providers.slice(0,4):[];
          const groups=config.sources.flatMap(group=>{
            if(channel&&group.name.toLowerCase()!==channel.provider.replace(/ · TV$/i,"").toLowerCase())return [];
            if(group.clientHost){
              const entry=personal.find(item=>{
                try{
                  const address=new URL(item?.manifest);
                  return address.protocol==="https:"&&address.hostname===group.clientHost&&
                    !address.port&&!address.username&&!address.password&&!address.hash&&
                    address.pathname.endsWith("/manifest.json")&&!address.pathname.includes("/../");
                }catch{return false;}
              });
              if(!entry)return [];
              try{
                return [{...group,addon:sourceUrl(entry.manifest,group.policy)}];
              }catch{return [];}
            }
            return group.allProfiles||group.profiles.has(profile)?[group]:[];
          });
          const streamUpdates=req.headers.accept?.includes("application/x-ndjson");
          const candidates=[],leases=new Map();
          const viewer=typeof query.viewer==="string"&&profilePattern.test(query.viewer)?query.viewer:undefined;
          const rank=()=>{
            const ordered=[...candidates].sort((a,b)=>compatibilityOrder(b.source)-compatibilityOrder(a.source));
            const represented=new Set(),first=[],extra=[];
            for(const entry of ordered){
              (represented.has(entry.group)?extra:first).push(entry);
              represented.add(entry.group);
            }
            return [...first,...extra].slice(0,10).map(({source,group})=>{
              const key=group.name+"\n"+source.url;
              if(leases.has(key))return leases.get(key);
              const lease=createSession(profile,source,group.policy,preferred,viewer);
              const result={id:lease.id,path:`/v1/media/${lease.id}/index.m3u8`,name:group.name,
                quality:source.quality?Math.min(source.quality,1080):undefined,prepare:source.mode!=="hls",clientRemux:config.clientRemux&&source.mode!=="hls"&&!source.needsTranscode};
              leases.set(key,result);return result;
            });
          };
          if(streamUpdates)res.writeHead(200,{"Content-Type":"application/x-ndjson; charset=utf-8","X-Accel-Buffering":"no"});
          const feeds=await Promise.allSettled(groups.map(async group=>{
            const found=await upstreamCandidates(group,key,ids,type,signal,upstream);
            for(const source of found)candidates.push({source,group});
            if(streamUpdates&&found.length&&!client.signal.aborted)res.write(JSON.stringify({sources:rank(),done:false})+"\n");
            return found;
          }));
          client.signal.throwIfAborted();
          const sources=rank();
          console.info(JSON.stringify({event:"resolve",key:lookupKey??"live",ms:Date.now()-started,providers:groups.map((group,index)=>({name:group.name,count:feeds[index].status==="fulfilled"?feeds[index].value.length:null})),count:sources.length}));
          const result={sources,unavailable:feeds.filter(feed=>feed.status==="rejected").length};
          if(streamUpdates)res.end(JSON.stringify({...result,done:true})+"\n");else json(res,200,result);
        }catch(error){
          if(error instanceof SyntaxError)throw new MediaError("SOLICITUD_INVALIDA",400);
          throw error;
        }finally{lookups--;}
        return;
      }
      const route=/^\/v1\/media\/([a-f0-9]{48})\/(prepare|index\.m3u8|[a-z0-9.-]+|r\/[a-f0-9]{48}(?:\.m3u8)?)$/.exec(url.pathname);
      session=route&&sessions.get(route[1]);
      if(!session)throw new MediaError("SESION_NO_DISPONIBLE",404);
      if(Date.now()-session.created>6*3600_000)throw new MediaError("SESION_CADUCADA",410);
      const name=route[2];
      if(name==="prepare"){
        if(req.method!=="POST"||!origin)throw new MediaError("METODO_INVALIDO",405);
        session.touched=Date.now();
        if(session.error)throw new MediaError(session.error,415);
        const relayRange=()=>session.rangeResource?pathFor(session,new URL(session.rangeResource).href,false).split("/").slice(-2).join("/"):undefined;
        if(session.relayHls){json(res,200,{ready:true,rangePath:relayRange()});return;}
        await startConversion(session);
        const checkReady=()=>session.relayHls||session.output&&stat(join(session.output,"index.m3u8")).then(()=>true,()=>false);
        let ready=await checkReady();
        // A short, cancellable wait avoids repeated browser round trips without starting extra conversions.
        const waitUntil=Date.now()+600;
        while(!ready&&!session.error&&!session.ended&&Date.now()<waitUntil){
          await delay(50,undefined,{signal:client.signal});
          ready=await checkReady();
        }
        if(session.error)throw new MediaError(session.error,415);
        let rangePath=session.relayHls?relayRange():undefined;
        if(ready&&!session.relayHls){
          const list=await readFile(join(session.output,"track-video.m3u8"),"utf8").catch(()=>"");
          const segment=list.split(/\r?\n/).find(line=>/^segment-video-\d{6,8}\.m4s$/.test(line));
          if(segment)rangePath=segment;
        }
        json(res,ready?200:202,{ready:!!ready,rangePath});
        return;
      }
      if(req.method!=="GET"&&req.method!=="HEAD")throw new MediaError("METODO_INVALIDO",405);
      if(active>=96||session.readers>=12)throw new MediaError("SERVICIO_OCUPADO",503);
      active++;session.readers++;reading=true;session.touched=Date.now();
      const signal=AbortSignal.any([client.signal,AbortSignal.timeout(40_000)]);
      if(name==="raw"&&config.clientRemux&&session.source.mode!=="hls"){
        const range=clientRange(req);
        const match=range&&/^bytes=(\d+)-(\d+)$/.exec(range);
        if(!match||Number(match[2])-Number(match[1])+1>4*mib||Number(match[2])<Number(match[1]))
          throw new MediaError("RANGO_INVALIDO",416);
        const reply=await upstream(session.source.url,session.policy,{headers:session.source.headers,range,signal});
        if(reply.status!==206){reply.stream.destroy();throw new MediaError("RANGO_SIN_SOPORTE",416);}
        await relaySegment(req,res,reply,range,signal);
        return;
      }
      if(session.source.mode!=="hls"||session.job&&!session.relayHls){
        if(!localAsset.test(name)||!session.output)throw new MediaError("SEGMENTO_NO_DISPONIBLE",404);
        await fileAsset(req,res,join(session.output,name),name,signal);
        return;
      }
      const resource=name==="index.m3u8"?{url:session.source.url,playlist:true}:
        name.startsWith("r/")?session.resources.get(name.slice(2).replace(/\.m3u8$/,"")):undefined;
      if(!resource)throw new MediaError("SEGMENTO_NO_DISPONIBLE",404);
      const auth=new URL(session.source.url).origin===new URL(resource.url).origin?session.source.headers:undefined;
      const range=resource.playlist?undefined:clientRange(req);
      if(resource.playlist){
        const cached=session.playlistCache?.get(resource.url);
        let data;
        if(cached&&cached.expires>Date.now())data=cached.data;
        else{
          const opening=session.openingPlaylists?.get(resource.url);
          session.openingPlaylists?.delete(resource.url);
          if(opening&&opening.expires>Date.now())data=rewritePlaylist(opening.text,opening.url,session.policy,(target,playlist)=>pathFor(session,target,playlist));
          else{
            const reply=await upstream(resource.url,session.policy,{headers:auth,range,signal});
            const manifest=await readBounded(reply.stream,playlistLimit);
            data=rewritePlaylist(manifest.toString("utf8"),reply.url,session.policy,(target,playlist)=>pathFor(session,target,playlist));
          }
          if(Buffer.byteLength(data)<=128*1024){
            // Only retain a short startup copy per authorized session. Live
            // media playlists are deliberately refreshed at a subsecond rate.
            session.playlistCache??=new Map();
            if(session.playlistCache.size>=4)session.playlistCache.delete(session.playlistCache.keys().next().value);
            const stable=data.includes("#EXT-X-ENDLIST")||data.includes("#EXT-X-STREAM-INF:");
            session.playlistCache.set(resource.url,{data,expires:Date.now()+(stable?2000:400)});
          }
        }
        res.writeHead(200,{"Content-Type":playlistType,"Content-Length":Buffer.byteLength(data)});
        res.end(req.method==="HEAD"?undefined:data);
      }else{
        const reply=await upstream(resource.url,session.policy,{headers:auth,range,signal});
        await relaySegment(req,res,reply,range,signal);
      }
    }catch(error){
      if(req.url==="/v1/resolve"||req.url?.endsWith("/prepare"))console.info(JSON.stringify({event:req.url==="/v1/resolve"?"resolve-error":"prepare-error",key:lookupKey,provider:session?.source.provider,code:error instanceof MediaError?error.message:"SERVICIO_MULTIMEDIA_NO_DISPONIBLE",ms:Date.now()-started}));
      if(res.headersSent){res.destroy();return;}
      if(!client.signal.aborted)json(res,error instanceof MediaError?error.status:502,
        {code:error instanceof MediaError?error.message:"SERVICIO_MULTIMEDIA_NO_DISPONIBLE"});
    }finally{
      if(reading){active--;session.readers--;}
    }
  });
  server.requestTimeout=15_000;
  server.headersTimeout=10_000;
  server.on("close",()=>{clearInterval(cleanup);for(const session of sessions.values())void discard(session);});
  return server;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const config=loadConfig(JSON.parse(await readFile(process.env.LUMA_MEDIA_CONFIG??"./sources.json","utf8")));
  await mkdir(config.workspace,{recursive:true});
  config.workspace=await realpath(config.workspace);
  const server=mediaGateway(config);
  server.listen(Number(process.env.PORT)||8080,"0.0.0.0",()=>console.log("Pasarela de Luma disponible"));
  for(const name of ["SIGINT","SIGTERM"])process.once(name,()=>server.close());
}
