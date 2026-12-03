"use strict";

const http=require("node:http");
const https=require("node:https");
const dns=require("node:dns");
const net=require("node:net");
const {randomUUID,createHash}=require("node:crypto");
const sax=require("sax");
const {setTimeout:wait}=require("node:timers/promises");
const {contract,signedExpiry,identity}=require("./http-source.cjs");

const sampleBytes=64*1024;
const manifestBytes=1024*1024;
const probeBytes=2*1024*1024;
const redirectCodes=new Set([301,302,303,307,308]);

const {problem,statusError}=require("./http-problem.cjs");

function privateIp(value){
 const ip=value.toLowerCase().replace(/^\[|\]$/g,"").split("%")[0];
 if(net.isIPv4(ip)){
   const [a,b]=ip.split(".").map(Number);
   return a===0||a===10||a===127||a>=224||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||
     (a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19));
 }
 // Keep IPv4-mapped, unspecified, loopback and other non-global v6 scopes internal.
 return !/^[23][0-9a-f]{3}:/.test(ip)||ip.startsWith("2001:db8:");
}
function destination(input,previous){
 let url;
 try{url=new URL(input,previous);}catch{throw problem("invalid-format");}
 if(!["http:","https:"].includes(url.protocol)||url.username||url.password||
    (previous?.protocol==="https:"&&url.protocol!=="https:"))throw problem("provider-restriction");
 return url;
}
function open(url,config,range,signal,agents){
 const initialOrigin=config.access.requestOrigin;
 const permitPrivate=config.access.allowPrivate&&url.origin===initialOrigin;
 const bare=url.hostname.replace(/^\[|\]$/g,"");
 const policy=address=>permitPrivate||!privateIp(address);
 if(net.isIP(bare)&&!policy(bare))return Promise.reject(problem("provider-restriction"));
 const client=url.protocol==="https:"?https:http;
 return new Promise((resolve,reject)=>{
   const request=client.get(url,{signal,agent:agents[permitPrivate?"private":"public"][url.protocol],
     headers:{...(url.origin===initialOrigin?config.requestHeaders:{}),"accept-encoding":"identity",...(range?{range}:{})},
     lookup(host,options,callback){
       dns.lookup(host,{all:true},(error,addresses)=>{
         if(error)return callback(error);
         if(!addresses.length||addresses.some(entry=>!policy(entry.address)))return callback(problem("provider-restriction"));
         if(options.all)return callback(null,addresses);
         callback(null,addresses[0].address,addresses[0].family);
       });
     },
   },resolve);
   request.once("error",reject);
 });
}
async function get(config,url,range,signal,agents){
 const redirects=[];
 for(let n=0;n<=5;n++){
   signal.throwIfAborted();
   const expiry=signedExpiry(url);
   if((config.expiresAt&&Date.now()>=config.expiresAt)||(expiry&&Date.now()>=expiry))throw problem("expired");
   let response;
   try{response=await open(url,config,range,signal,agents);}catch(error){
     if(signal.aborted)throw signal.reason;
     if(error.reason)throw error;
     throw problem("connection-failed");
   }
   const status=response.statusCode;
   if(redirectCodes.has(status)){
     const location=response.headers.location;
     response.destroy();
     if(!location||n===5)throw problem("redirect-invalid",status);
     redirects.push(status);
     url=destination(location,url);
     continue;
   }
   if(status!==200&&status!==206){
     const retry=String(response.headers["retry-after"]||"");
     const error=config.renewal==="catalog-resolve-v1"&&[404,410].includes(status)&&
       response.headers["x-prisma-link-status"]==="expired"?problem("expired",status):statusError(status);
     if(status===429)error.retryMs=/^\d+$/.test(retry)?Number(retry)*1000:Math.max(0,Date.parse(retry)-Date.now())||0;
     response.destroy();throw error;
   }
   return {response,url,status,redirects};
 }
 throw problem("redirect-invalid");
}

function partial(response,range){
 if(response.statusCode!==206)return null;
 const request=/^bytes=(\d+)-(\d*)$/.exec(range||"");
 const reported=/^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(response.headers["content-range"]||"");
 const length=response.headers["content-length"];
 if(!request||!reported)throw problem("incomplete-response",206);
 const start=Number(reported[1]),end=Number(reported[2]),total=reported[3]==="*"?null:Number(reported[3]);
 const count=end-start+1;
 if(![start,end,count].every(Number.isSafeInteger)||start!==Number(request[1])||count<=0||
    (request[2]&&end>Number(request[2]))||(total!==null&&(!Number.isSafeInteger(total)||end>=total))||
    (length!==undefined&&Number(length)!==count))throw problem("incomplete-response",206);
 return count;
}
async function bytes(response,limit,{complete=false,expected=null,first}={}){
 const chunks=[];
 let length=0;
 try{
   for await(const chunk of response){
     if(!length&&chunk.length)first?.();
     if(complete&&length+chunk.length>limit)throw problem("probe-limit");
     const part=chunk.subarray(0,limit-length);
     chunks.push(part);length+=part.length;
     if(!complete&&length===limit)break;
   }
 }catch(error){if(error.reason)throw error;throw problem("incomplete-response",response.statusCode);}
 finally{if(!response.complete)response.destroy();}
 if(expected!==null&&length!==expected)throw problem("incomplete-response",response.statusCode);
 if(!length)throw problem("incomplete-response",response.statusCode);
 return Buffer.concat(chunks,length);
}

async function readPlaybackPrefix(response,limit,signal,first){
 const head=[];
 let size=0;
 const iterator=response.iterator({destroyOnReturn:false});
 for await(const chunk of iterator){
   signal.throwIfAborted();
   if(!size)first();
   head.push(chunk);size+=chunk.length;
   if(size>=limit)break;
 }
 if(!size)throw problem("incomplete-response",response.statusCode);
 return Buffer.concat(head,size);
}

function formatOf(data){
 if(data.subarray(0,4).equals(Buffer.from([26,69,223,163])))
   return data.subarray(4,96).includes(Buffer.from("webm"))?"webm":"mkv";
 const box=data.subarray(4,8).toString("ascii");
 if(["ftyp","moov","mdat","free","styp","wide"].includes(box))return "mp4";
 const text=data.subarray(0,8192).toString("utf8").replace(/^\uFEFF/,"").trimStart();
 if(/^#EXTM3U(?:\s|$)/.test(text))return "hls";
 if(/^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<MPD(?:\s|>)/i.test(text))return "dash";
 if(/^<(?:!doctype\s+html|html|head|body)\b/i.test(text))return "html";
 return "unknown";
}
// A fast-start MP4 has all track tables before the first media box.
function hasMp4Header(data){
 for(let offset=0,haveMoov=false;offset+8<=data.length;){
   let size=data.readUInt32BE(offset),header=8;
   const type=data.toString("ascii",offset+4,offset+8);
   if(size===1){
     if(offset+16>data.length)return false;
     const extended=data.readBigUInt64BE(offset+8);
     if(extended>BigInt(Number.MAX_SAFE_INTEGER))return false;
     size=Number(extended);
     header=16;
   }
   if(type==="moof")return false;
   if(type==="mdat")return haveMoov&&offset+header<data.length&&(!size||size>header);
   if(size<header||offset+size>data.length)return false;
   if(type==="moov")haveMoov=size>header;
   offset+=size;
 }
 return false;
}
function manifestText(data,kind){
 if(formatOf(data)!==kind)throw problem("invalid-format");
 return data.toString("utf8");
}
function hls(text,base,route){
 let nextManifest=false;
 return text.split(/\r?\n/).map(line=>{
   const value=line.trim();
   if(!value)return line;
   if(value.includes("{$"))throw problem("invalid-format");
   if(value.startsWith("#")){
     if(/^#EXT-X-CONTENT-STEERING:/i.test(value))throw problem("provider-restriction");
     if(/^#EXT-X-(?:SESSION-)?KEY:/i.test(value)&&
       (/\bMETHOD=(?!NONE\b|AES-128\b)/i.test(value)||/KEYFORMAT="(?!identity")/i.test(value)))throw problem("provider-restriction");
     if(value.startsWith("#EXT-X-STREAM-INF:"))nextManifest=true;
     const nested=/^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|IMAGE-STREAM-INF|RENDITION-REPORT):/.test(value);
     return line.replace(/\bURI="([^"]+)"/g,(_,uri)=>`URI="${route(destination(uri,base),nested?"hls":null)}"`);
   }
   const target=destination(value,base);
   const kind=nextManifest||/\.m3u8$/i.test(target.pathname)?"hls":null;
   nextManifest=false;
   return route(target,kind);
 }).join("\n");
}
function xmlEscape(value){return String(value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");}
function dash(text,target,entry){
 const parser=sax.parser(true);
 const root=entry.dashRoot;
 const bad=()=>{throw problem("provider-restriction");};
 const validate=value=>{
   // DASH references are confined to the manifest's own origin and directory.
   const url=destination(value,target);
   if(url.origin!==root.origin||!url.pathname.startsWith(root.pathname))bad();
   return url;
 };
 let out="",baseText=null;
 parser.ondoctype=bad;
 parser.onerror=()=>{throw problem("invalid-format");};
 parser.onopentag=tag=>{
   const name=tag.name.split(":").at(-1).toLowerCase();
   if(["contentprotection","location","patchlocation","utctiming"].includes(name))bad();
   if(name==="baseurl")baseText="";
   out+="<"+tag.name;
   for(const [key,value] of Object.entries(tag.attributes)){
     if(/^xlink:|^xml:base$/i.test(key))bad();
     if(/^(media|initialization|sourceURL|index|bitstreamSwitching)$/i.test(key)){
       validate(value);
       if(/^(?:[a-z]+:|\/)/i.test(value))bad();
     }
     out+=" "+key+'="'+xmlEscape(value)+'"';
   }
   out+=">";
 };
 const append=value=>{if(baseText!==null)baseText+=value;else out+=xmlEscape(value);};
 parser.ontext=append;
 parser.oncdata=append;
 parser.onclosetag=name=>{
   if(name.split(":").at(-1).toLowerCase()==="baseurl"){
     const base=validate(baseText.trim());
     if(!base.pathname.endsWith("/")||base.search)bad();
     const relative=base.pathname.slice(root.pathname.length);
     out+=relative?xmlEscape(relative):"./";
     baseText=null;
   }
   out+="</"+name+">";
 };
 try{parser.write(text).close();}catch(error){if(error.reason)throw error;throw problem("invalid-format");}
 return out;
}

function sourceContract(source){
 const supplied=source.http||{};
 return contract(source.url,supplied.providerId||source.id,{
   ...supplied,allowPrivate:supplied.access?.allowPrivate===true,
 });
}

function accessSession(source,lifetime,initialSignal,renew,log,agents){
 let current=sourceContract(source),version=0,attempted=-1,interruptedVersion=-1,pending;
 const root=()=>destination(current.url);
 const emit=(outcome,reason,ms)=>log({outcome,reason,ms});
 const canRenew=()=>current.renewal==="catalog-resolve-v1"&&!!current.resourceId&&typeof renew==="function";
 async function refresh(observed){
   if(version!==observed)return;
   if(!canRenew())throw problem("expired-no-renewal");
   if(!pending){
     if(attempted===version)throw problem("renewal-exhausted");
     attempted=version;
     const start=performance.now(),previous=current;
     emit("retry","expired");
     pending=Promise.resolve().then(async()=>{
       const result=await renew(previous,AbortSignal.any([lifetime,...(initialSignal?[initialSignal]:[]),AbortSignal.timeout(6500)]));
       lifetime.throwIfAborted();
       if(!result)throw problem("renewal-unavailable");
       const next=sourceContract(result);
       // A catalog may rotate CDNs and credentials for the same rendition. It cannot change the resource identity.
       if(next.providerId!==previous.providerId||next.resourceId!==previous.resourceId||next.renewal!==previous.renewal||
          (previous.format!=="unknown"&&next.format!=="unknown"&&next.format!==previous.format)||
          (new URL(previous.url).protocol==="https:"&&new URL(next.url).protocol!=="https:")||
          (next.access.allowPrivate&&(!previous.access.allowPrivate||next.access.requestOrigin!==previous.access.requestOrigin))||
          (next.expiresAt&&next.expiresAt<=Date.now())||next.url===previous.url)
         throw problem("renewal-resource-mismatch");
       current=next;version++;
       emit("renewed","expired",Math.round(performance.now()-start));
     }).catch(error=>{
       const reason=error.reason||"renewal-unavailable";
       emit("definitive",reason,Math.round(performance.now()-start));
       throw problem(reason);
     }).finally(()=>{pending=undefined;});
   }
   return pending;
 }
 async function request(target,range,signal,onRefresh){
   const observed=target.revision??version;
   const started=performance.now();
   const address=()=>target.root?root():target.url;
   try{return await get(current,address(),range,signal,agents);}
   catch(error){
     signal.throwIfAborted();
     if(error.reason==="connection-failed"){
       emit("interruption","connection-failed");
       emit("retry","connection-failed");
       await wait(180,undefined,{signal});
       const result=await get(current,address(),range,signal,agents);
       emit("recovered","connection-failed",Math.round(performance.now()-started));
       return result;
     }
     if(error.reason!=="expired")throw error;
     if(interruptedVersion!==observed){interruptedVersion=observed;emit("interruption","expired");}
     await withSignal(refresh(observed),signal);
     signal.throwIfAborted();
     const replacement=await onRefresh?.(version);
     if(!target.root&&!replacement)throw problem("reload-required",409);
     const result=await get(current,replacement||address(),range,signal,agents);
     emit("recovered","expired",Math.round(performance.now()-started));
     return result;
   }
 }
 return {request,version:()=>version,emit,
   valid(url){return [current.expiresAt,signedExpiry(root()),signedExpiry(url)].every(expiry=>!expiry||Date.now()<expiry);},
   activate(){initialSignal=undefined;}};
}
function withSignal(promise,signal){
 return new Promise((resolve,reject)=>{
   const cancel=()=>reject(signal.reason);
   signal.addEventListener("abort",cancel,{once:true});
   if(signal.aborted)cancel();
   promise.then(resolve,reject).finally(()=>signal.removeEventListener("abort",cancel));
 });
}
const interrupted=["reload-required","connection-failed","incomplete-response","timeout"];
const mayResume=(range,error)=>["random-access","segments"].includes(range)&&interrupted.includes(error?.reason);
exports.recoveryMessage=(error,range)=>{
 const reason=error?.reason;
 if(reason==="access-refused"||reason==="authentication-required")return "El proveedor rechazó el acceso a esta fuente.";
 if(reason?.startsWith("renewal-")||reason?.startsWith("expired"))return "Caducó el enlace y el proveedor no entregó una renovación válida.";
 if(range==="limited-seek"&&interrupted.includes(reason))return "La fuente se interrumpió y no permite volver a esa posición.";
 return "La fuente HTTP dejó de entregar vídeo. Se conserva tu posición.";
};

// Limit the wait for the next upstream data. A slow downstream consumer can
// pause the relay without counting that period as an upstream stall.
function idleDeadline(ms){
 const controller=new AbortController();
 let timer;
 const suspend=()=>clearTimeout(timer);
 const arm=()=>{
   suspend();
   if(!controller.signal.aborted)timer=setTimeout(()=>controller.abort(problem("timeout")),ms);
 };
 arm();
 return {signal:controller.signal,arm,suspend};
}

async function transferRange(entry,target,upstream,range,count,res,signal,onChunk,idle,prefix){
 const header=upstream.headers["content-range"];
 const [,start,end,total]=/^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(header)||[];
 const etag=upstream.headers.etag;
 let sent=0;
 const send=async chunk=>{
   idle?.suspend();
   signal.throwIfAborted();
   sent+=chunk.length;
   onChunk?.(chunk);
   if(!res.write(chunk))await require("node:events").once(res,"drain",{signal});
   idle?.arm();
 };
 const transfer=async(stream,head)=>{
   try{
     idle?.arm();
     if(head)await send(head);
     for await(const chunk of stream)await send(chunk);
   }finally{if(!stream.complete)stream.destroy();}
   if(count!==null&&sent!==count)throw problem("incomplete-response");
 };
 try{await transfer(upstream,prefix);}
 catch(error){
   signal.throwIfAborted();
   // Only join ranges proven to be from the same byte representation.
   if(!start||total==="*"||!/^"[^"]+"$/.test(etag||"")||sent>=count)throw error;
   const began=performance.now();
   entry.session.emit("interruption","incomplete-response");
   entry.session.emit("retry","incomplete-response");
   const resume=`bytes=${Number(start)+sent}-${end}`;
   const refreshed=await entry.session.request(target,resume,signal);
   const next=refreshed.response;
   try{
     if(partial(next,resume)!==count-sent||next.headers.etag!==etag||
        next.headers["content-range"]?.split("/").at(-1)!==total)throw problem("representation-changed");
     await transfer(next);
     entry.session.emit("recovered","incomplete-response",Math.round(performance.now()-began));
   }finally{if(!next.complete)next.destroy();}
 }
 res.end();
}

exports.create=function create({playbackIdleMs=30000}={}){
 const entries=new Map(),verifiedFiles=new Map();
 // Authorized private origins never share a pool with untrusted public destinations.
 const agentOptions={keepAlive:true,maxFreeSockets:2,maxTotalSockets:16,timeout:15000};
 const agents=Object.fromEntries(["private","public"].map(scope=>[
   scope,{'http:':new http.Agent(agentOptions),'https:':new https.Agent(agentOptions)},
 ]));
 let startup,base;
 const server=http.createServer((req,res)=>void serve(req,res));
 async function listening(){
   startup??=new Promise((resolve,reject)=>{
     server.once("error",reject);
     server.listen(0,"127.0.0.1",()=>{
       base="http://127.0.0.1:"+server.address().port;
       server.unref();resolve();
     });
   });
   return startup;
 }
 async function serve(req,res){
   if(!req.url?.startsWith("/")||req.url.startsWith("//")){res.writeHead(404).end();return;}
   let route;
   try{route=new URL(req.url,"http://local");}catch{res.writeHead(404).end();return;}
   const [,token,type,...parts]=route.pathname.split("/");
   const entry=entries.get(token);
   if(!entry||req.method!=="GET"||route.origin!=="http://local"||req.headers.host!==new URL(base).host||req.headers.origin||req.headers["sec-fetch-site"]==="cross-site"){res.writeHead(404).end();return;}
   const client=new AbortController();
   res.once("close",()=>client.abort());
   const idle=entry.probing||entry.fragments?null:idleDeadline(playbackIdleMs);
   const deadline=idle?.signal||AbortSignal.timeout(entry.probing?8500:30000);
   const signal=AbortSignal.any([entry.lifetime,client.signal,deadline]);
   let upstream,abortOpening;
   const requestedAt=entry.onTransfer?performance.now():0;
   try{
     if(type==="ebml"&&entry.sample&&entry.probing){
       const data=entry.sample;
       res.writeHead(206,{"content-type":"application/octet-stream","content-length":data.length,"content-range":`bytes 0-${data.length-1}/${entry.sampleTotal||"*"}`});
       res.end(data);return;
     }
     if(type==="sample.mp4"&&entry.mp4Sample&&entry.probing){
       const data=entry.mp4Sample;
       const range=req.headers.range;
       const requested=/^bytes=(\d+)-(\d*)$/.exec(range||"");
       const start=requested?Number(requested[1]):0;
       const end=requested?.[2]?Math.min(data.length-1,Number(requested[2])):data.length-1;
       if((range&&!requested)||start>end){
         res.writeHead(416,{"content-range":`bytes */${data.length}`}).end();return;
       }
       res.writeHead(requested?206:200,{"content-type":"video/mp4","content-length":end-start+1,
         "accept-ranges":"bytes",...(requested?{"content-range":`bytes ${start}-${end}/${data.length}`}:{})});
       res.end(data.subarray(start,end+1));return;
     }
     let target;
     if(type==="dash-segment"&&entry.dashRoot){
       const url=new URL(parts.join("/")+route.search,entry.dashRoot);
       if(url.origin!==entry.dashRoot.origin||!url.pathname.startsWith(entry.dashRoot.pathname))throw problem("provider-restriction");
       target={url,kind:null,revision:entry.dashRootRevision,dashRelative:parts.join("/")+route.search};
     }else if(type==="dash-segment"&&parts[0]==="index.mpd")target=entry.routes.get("root");
     else target=entry.routes.get(type);
     if(type==="dash-segment"&&parts.join("/")==="index.mpd")target=entry.routes.get("root");
     if(!target&&entry.revision>0&&type.startsWith("r"))throw problem("reload-required",409);
     if(!target)throw problem(entry.dashReload?"reload-required":"provider-restriction",entry.dashReload?409:undefined);
     const localResource=base+route.pathname;
     const warm=entry.warmSegment;
     if(warm?.name===type){
       entry.warmSegment=undefined;
       const range=req.headers.range;
       if((!range||range==="bytes=0-")&&warm.expires>Date.now()&&warm.revision===entry.session.version()&&
          entry.session.valid(target.url)){
         const size=warm.data.length;
         res.writeHead(range?206:200,{"cache-control":"no-store","content-type":warm.mime,"content-length":size,
           ...(range?{"content-range":`bytes 0-${size-1}/${size}`}:{})});
         entry.subtitleAudio?.remember(localResource,warm.data);
         res.end(warm.data);return;
       }
     }
     const range=!target.kind||!["hls","dash"].includes(target.kind)?req.headers.range:undefined;
     if(range&&!/^bytes=\d+-\d*$/.test(range))throw problem("range-unsatisfiable",416);
     const cached=entry.manifests.get(target.url.href);
     const opening=entry.openingManifests.get(target.url.href);
     entry.openingManifests.delete(target.url.href);
     const reusable=opening&&opening.until>Date.now()&&opening.revision===entry.session.version()&&
       entry.session.valid(target.url)&&entry.session.valid(opening.url)?opening:null;
     if(reusable)entry.onManifestReuse?.();
     const prepared=target.root&&range==="bytes=0-"&&!entry.probing?entry.takeOpeningResponse?.():null;
     const received=cached||reusable?null:prepared?.got||await entry.session.request(target,range,signal,async revision=>{
       if(revision!==entry.revision){
         entry.revision=revision;
         entry.invalidate();
       }
       if(target.dashRelative&&entry.dashFingerprint){
         // DASH can keep its decoder only if the refreshed timeline and segment template are identical.
         if(entry.dashCheck?.revision!==revision){
           const began=entry.dashFingerprint;
           const promise=(async()=>{
             const task=AbortSignal.any([entry.lifetime,AbortSignal.timeout(6500)]);
             const fresh=await entry.session.request({root:true},undefined,task);
             const raw=await bytes(fresh.response,manifestBytes,{complete:true});
             if(createHash("sha256").update(raw).digest("hex")!==began)return null;
             const root=new URL(".",fresh.url);
             entry.dashRoot=root;entry.dashRootRevision=revision;
             return root;
           })();
           entry.dashCheck={revision,promise};
         }
         const root=await withSignal(entry.dashCheck.promise,signal);
         if(root){
           const next=new URL(target.dashRelative,root);
           if(next.origin===root.origin&&next.pathname.startsWith(root.pathname))return next;
         }
       }
       if(!target.root&&entry.dashRoot){entry.dashRoot=undefined;entry.dashReload=true;}
     });
     upstream=received?.response;
     if(prepared){
       abortOpening=()=>upstream.destroy();
       signal.addEventListener("abort",abortOpening,{once:true});
       signal.throwIfAborted();
       entry.onOpeningReuse?.();
     }
     const count=upstream?partial(upstream,range):null;
     if(target.root&&!target.kind&&received&&!entry.probing&&entry.representationRevision!==entry.session.version()){
       const next=upstream.headers.etag;
       const previous=entry.validator;
       entry.validator=next;entry.representationRevision=entry.session.version();
       if(count!==null&&/^bytes=[1-9]/.test(range||"")&&(!previous||previous!==next||previous.startsWith("W/")))
         throw problem("reload-required",409);
     }
     if(entry.fragments&&entry.seekable&&received&&received.status!==206&&range)
       throw problem("donor-seek-unavailable");
     if(target.kind==="hls"||target.kind==="dash"){
       idle?.arm();
       const raw=cached||reusable?.data||await bytes(upstream,manifestBytes,{complete:true});
       upstream?.destroy();
       const effective=received?.url||reusable?.url||target.url;
       if(target.kind==="dash"){
         entry.dashRoot=new URL(".",effective);entry.dashRootRevision=entry.session.version();entry.dashReload=false;
         entry.dashFingerprint=createHash("sha256").update(raw).digest("hex");
       }
       const text=manifestText(raw,target.kind);
       const clean=target.kind==="hls"?hls(text,effective,(url,kind)=>entry.add(url,kind)):dash(text,effective,entry);
       if(target.kind==="hls"&&entry.reuseManifest&&entry.probing&&
          raw.length<sampleBytes&&entry.vodManifests.size<4&&/^#EXT-X-ENDLIST\s*$/m.test(text)&&
          !(cached?entry.forbidRootManifestReuse:forbidsManifestReuse(upstream?.headers))){
         entry.vodManifests.set(target.url.href,{data:raw,url:effective});
       }
       if(target.kind==="hls"){
         if(target.root){
           entry.hlsAudio=require("./hls-audio.cjs").alternatives(clean);
           entry.subtitleAudio?.master(entry.hlsAudio);
         }else entry.subtitleAudio?.playlist(localResource,clean);
       }
       res.writeHead(200,{"content-type":target.kind==="hls"?"application/vnd.apple.mpegurl":"application/dash+xml",
         "cache-control":"no-store"}).end(clean);
       return;
     }
     const headers={"cache-control":"no-store"};
     for(const name of ["content-type","content-length","content-range","accept-ranges"])if(upstream.headers[name])headers[name]=upstream.headers[name];
     res.writeHead(received.status,headers);
     if(entry.probing||entry.fragments){
       let transferred=0,firstByteAt;
       for await(const chunk of upstream){
         if(entry.onTransfer&&firstByteAt===undefined)firstByteAt=performance.now();
         signal.throwIfAborted();
         const bucket=entry.probing?"remaining":"fragmentsRemaining";
         if(entry[bucket]<chunk.length)throw problem(entry.probing?"probe-limit":"donor-fragment-limit");
         entry[bucket]-=chunk.length;
         transferred+=chunk.length;
         if(!res.write(chunk))await require("node:events").once(res,"drain",{signal});
       }
       if(count!==null&&count!==transferred)throw problem("incomplete-response",206);
       res.end();
       if(entry.onTransfer&&firstByteAt!==undefined)entry.onTransfer({bytes:transferred,
         firstByteMs:Math.round(firstByteAt-requestedAt),transferMs:Math.round(performance.now()-firstByteAt),status:received.status});
     }else{
       const length=Number(upstream.headers["content-length"]);
       const full=received.status===200&&!range||received.status===206&&range==="bytes=0-"&&
         Number(upstream.headers["content-range"]?.split("/")[1])===count;
       const capture=full&&entry.subtitleAudio?.receives(localResource)&&
         !/(?:^|,)\s*no-store\b/i.test(upstream.headers["cache-control"]||"");
       let chunks=capture?[]:null,total=0;
       await transferRange(entry,target,upstream,range,count??(Number.isSafeInteger(length)?length:null),res,signal,
         capture?chunk=>{
           total+=chunk.length;
           if(total>512*1024)chunks=null;
           chunks?.push(chunk);
         }:undefined,idle,prepared?.prefix);
       if(chunks)entry.subtitleAudio.remember(localResource,Buffer.concat(chunks,total));
     }
   }catch(error){
     if(!client.signal.aborted&&!entry.lifetime.aborted){
       entry.lastError=error.reason?error:deadline.aborted?problem("timeout"):problem("incomplete-response");
       if(!entry.probing){
         entry.failure={error:entry.lastError,at:Date.now()};
         const outcome=entry.lastError.reason==="reload-required"?"segment-reopen":
           mayResume(entry.range,entry.lastError)?"interruption":"definitive";
         entry.session.emit(outcome,entry.lastError.reason);
       }
       if(!res.headersSent)res.writeHead(error.httpStatus>=400?error.httpStatus:502).end();
       else res.destroy();
     }
   }finally{
     if(abortOpening)signal.removeEventListener("abort",abortOpening);
     idle?.suspend();
     if(upstream&&!upstream.complete)upstream.destroy();
   }
 }

 async function prepare(source,signal,lifetime=signal,{requireVideo=true,fragments=false,reuseOpeningResponse=false,decode,probeEbml,renew,log=()=>{},onRecovery=()=>{},onTransfer,onOpeningReuse,onManifestReuse}={}){
   const config=sourceContract(source);
   const session=accessSession(source,lifetime,signal,renew,onRecovery,agents);
   const begin=performance.now();
   const sampleSignal=new AbortController();
   const sampleTimer=setTimeout(()=>sampleSignal.abort(problem("timeout")),6500);
   const cancelSample=()=>sampleSignal.abort(signal.reason);
   signal.addEventListener("abort",cancelSample,{once:true});
   if(signal.aborted)cancelSample();
   const sampleTask=AbortSignal.any([lifetime,sampleSignal.signal]);
   const mayKeep=!!(reuseOpeningResponse&&requireVideo&&!fragments&&["unknown","mkv","webm","mp4"].includes(config.format));
   const bounded=`bytes=0-${sampleBytes-1}`;
   let range= ["hls","dash"].includes(config.format)?undefined:mayKeep?"bytes=0-":bounded;
   let upstream,entry;
   try{
     const target={url:destination(config.url),root:true};
     let got;
     try{got=await session.request(target,range,sampleTask);}
     catch(error){
       if(!mayKeep||![400,416].includes(error.httpStatus))throw error;
       range=bounded;
       got=await session.request(target,range,sampleTask);
     }
     upstream=got.response;
     const sampleRevision=session.version();
     const expected=partial(upstream,range);
     let firstBytesMs;
     const first=()=>{firstBytesMs=Math.round(performance.now()-begin);};
     const fullSize=Number(upstream.headers["content-range"]?.split("/").at(-1));
     const keep=range==="bytes=0-"&&expected!==null&&expected===fullSize&&fullSize>sampleBytes;
     const prefix=keep?await readPlaybackPrefix(upstream,sampleBytes,sampleTask,first):null;
     const data=prefix?prefix.subarray(0,sampleBytes):await bytes(upstream,sampleBytes,{
       expected:expected===null?null:Math.min(expected,sampleBytes),first,
     });
     clearTimeout(sampleTimer);
     const mime=String(upstream.headers["content-type"]||"").split(";")[0].trim().toLowerCase();
     const sniffed=formatOf(data);
     const byMime={"video/mp4":"mp4","audio/mp4":"mp4","video/webm":"webm","video/x-matroska":"mkv","text/html":"html"};
     const format=sniffed==="unknown"?(byMime[mime]||sniffed):sniffed;
     if(format==="html")throw problem("invalid-format");
     const manifest=format==="hls"||format==="dash";
     if(fragments&&!manifest&&expected===null)throw problem("donor-seek-unavailable");
     const rangeStatus=manifest?"segments":expected!==null?"random-access":range?"limited-seek":"unknown";
     log({status:got.status,format,range:rangeStatus,ms:firstBytesMs,bytes:data.length,
       mime:/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)?mime:undefined,
       length:upstream.headers["content-length"]===undefined?undefined:Number(upstream.headers["content-length"]),redirects:got.redirects.length});

     await listening();
     signal.throwIfAborted();lifetime.throwIfAborted();
     const token=randomUUID(),routes=new Map(),manifests=new Map(),ids=new Map();
     const closed=new AbortController();
     const lease=AbortSignal.any([closed.signal,lifetime]);
     let serial=0;
     entry={session,onTransfer,onOpeningReuse,onManifestReuse,subtitleAudio:requireVideo&&!fragments&&format==="hls"?require("./hls-subtitle-buffer.cjs").createAudioBuffer():undefined,revision:session.version(),representationRevision:session.version(),validator:upstream.headers.etag,range:rangeStatus,
       reuseManifest:reuseOpeningResponse&&requireVideo&&!fragments,
       forbidRootManifestReuse:forbidsManifestReuse(upstream.headers),
       vodManifests:new Map(),openingManifests:new Map(),
       invalidate(){for(const key of routes.keys())if(key.startsWith("r")&&!key.startsWith("root"))routes.delete(key);ids.clear();manifests.clear();this.vodManifests.clear();this.openingManifests.clear();this.warmSegment=undefined;this.hlsAudio=undefined;this.subtitleAudio?.clear();},
       lifetime:lease,routes,manifests,remaining:probeBytes,probing:true,fragments,fragmentsRemaining:24*1024*1024,seekable:rangeStatus==="random-access",
       add(url,kind){
         const key=url.href+"|"+(kind||"");
         if(!ids.has(key)){
           if(ids.size>=4096)throw problem("probe-limit");
           const name="r"+(serial++)+(kind==="hls"?".m3u8":pathExtension(url.pathname));
           ids.set(key,name);routes.set(name,{url,kind});
         }
         return base+"/"+token+"/"+ids.get(key);
       },
     };
     routes.set("root",{url:got.url,kind:manifest?format:null,root:true});
     // If EOF was observed, reuse the manifest during verification only.
     if(manifest&&upstream.complete&&data.length<sampleBytes)manifests.set(got.url.href,data);
     entries.set(token,entry);
     const release=()=>{
       entries.delete(token);lease.removeEventListener("abort",release);entry.dropOpeningResponse?.();closed.abort();
     };
     lease.addEventListener("abort",release,{once:true});
     entry.release=release;
     const url=base+"/"+token+(format==="dash"?"/dash-segment/index.mpd":"/root"+pathExtensionFor(format));
     if(format!=="dash")routes.set("root"+pathExtensionFor(format),routes.get("root"));
     const etag=upstream.headers.etag;
     const total=upstream.headers["content-range"]?.split("/").at(-1);
     const stableKey=!manifest&&sniffed!=="unknown"&&expected!==null&&/^"[^"]+"$/.test(etag||"")&&/^\d+$/.test(total||"")?
       createHash("sha256").update(JSON.stringify([identity(source),got.url.href,format,etag,total])).update(data).digest("hex"):null;
     const remembered=stableKey&&verifiedFiles.get(stableKey);
     const cached=!!remembered&&remembered.expires>Date.now();
     let metadata=cached?remembered.metadata:null;
     if(!metadata&&(format==="mkv"||format==="webm")&&probeEbml){
       entry.sample=data;
       entry.sampleTotal=Number(upstream.headers["content-range"]?.split("/").at(-1)||upstream.headers["content-length"])||null;
       try{metadata=await probeEbml(base+"/"+token+"/ebml",signal);}
       catch(error){signal.throwIfAborted();if(entry.lastError?.httpStatus>=400)throw entry.lastError;}
       finally{entry.sample=null;}
     }
     if(!metadata&&sniffed==="mp4"&&hasMp4Header(data)){
       entry.mp4Sample=data;
       try{
         const sample=await decode(base+"/"+token+"/sample.mp4",format,signal);
         if(Number(sample?.format?.duration)>0&&sample.streams?.length&&
            sample.streams.every(track=>track.codec_type&&track.codec_name&&track.codec_name!=="unknown")&&
            (!requireVideo||sample.streams.some(track=>track.codec_type==="video"&&track.height>0)))
           metadata=sample;
       }catch{signal.throwIfAborted();}
       finally{entry.mp4Sample=null;}
     }
     if(!metadata)metadata=await decode(url,format,signal);
     signal.throwIfAborted();
     if(requireVideo&&!metadata?.streams?.some(track=>track.codec_type==="video"))throw problem("invalid-format");
     if(!metadata?.streams?.length)throw problem("invalid-format");
     if(stableKey&&!cached&&session.version()===sampleRevision){
       if(verifiedFiles.size>=48)verifiedFiles.delete(verifiedFiles.keys().next().value);
       verifiedFiles.set(stableKey,{metadata,expires:Date.now()+300000});
     }
     if(prefix&&!manifest&&!upstream.destroyed&&session.version()===sampleRevision){
       const openingTimer=setTimeout(()=>entry.dropOpeningResponse(),2400);
       openingTimer.unref();
       let available=true;
       entry.dropOpeningResponse=()=>{
         clearTimeout(openingTimer);
         if(available){available=false;upstream.destroy();}
       };
       entry.takeOpeningResponse=()=>{
         if(!available||upstream.destroyed||session.version()!==sampleRevision||!session.valid(got.url))return null;
         available=false;clearTimeout(openingTimer);
         return {got,prefix};
       };
     }else if(prefix)upstream.destroy();
     if(entry.vodManifests.size&&session.version()===sampleRevision){
       const root=manifests.get(got.url.href);
       if(root&&!forbidsManifestReuse(upstream.headers))entry.vodManifests.set(got.url.href,{data:root,url:got.url});
       const until=Date.now()+2400;
       for(const [key,value] of entry.vodManifests){
         entry.openingManifests.set(key,{...value,until,revision:sampleRevision});
       }
     }
     entry.vodManifests.clear();
     entry.probing=false;session.activate();manifests.clear();
     return {url,format,range:rangeStatus,metadata,totalBytes:Number.isSafeInteger(fullSize)&&fullSize>0?fullSize:undefined,
       firstBytesMs,cached,verifyMs:Math.round(performance.now()-begin),release,
       usable:()=>!lease.aborted&&session.valid(got.url)&&session.version()===sampleRevision&&!entry.failure,
       editionKey:()=>session.version()===sampleRevision?stableKey:null,
       bufferedSubtitleAudio:(position,language)=>entry.subtitleAudio?.sample(position,language),
       async warmAudio(language,position,signal){
         const hlsAudio=require("./hls-audio.cjs");
         const chosen=hlsAudio.choose(entry.hlsAudio||[],language);
         if(!chosen||entry.fragments||!Number.isFinite(position))return false;
         const revision=session.version();
         const request=async address=>fetch(address,{signal,redirect:"error"});
         const playlist=await request(chosen.url);
         if(!playlist.ok){await playlist.body?.cancel();return false;}
         const data=await playlist.text();
         if(data.length>manifestBytes)return false;
         const segment=hlsAudio.segmentAt(data,position);
         if(!segment||session.version()!==revision)return false;
         const url=new URL(segment);
         const [,leaseId,name]=url.pathname.split("/");
         const target=routes.get(name);
         if(url.origin!==base||leaseId!==token||!target||target.kind||!session.valid(target.url))return false;
         if(entry.warmSegment?.name===name&&entry.warmSegment.expires>Date.now())return true;
         const response=await session.request(target,undefined,signal);
         if(response.status!==200||session.version()!==revision||
            /(?:^|,)\s*(?:no-store|no-cache)\b/i.test(response.response.headers["cache-control"]||"")||
            response.response.headers.vary==="*"){
           response.response.destroy();return false;
         }
         const media=await bytes(response.response,512*1024,{complete:true});
         signal.throwIfAborted();
         entry.warmSegment={name,data:media,revision,expires:Date.now()+20000,
           mime:String(response.response.headers["content-type"]||"application/octet-stream")};
         return true;
       },

       promote(){entry.fragments=false;},
       failure:()=>entry.failure?.error,
       clearRecovery(){entry.failure=undefined;},
       async prepareRecovery(signal){
         if(!manifest)return;
         // Prime the refreshed manifest before reopening. DASH may try a cached initialization path first.
         const response=await fetch(url,{signal,redirect:"error"});
         if(!response.ok){await response.body?.cancel();throw entry.failure?.error||statusError(response.status);}
         await response.arrayBuffer();
       },
       takeRecovery(){
         const pending=entry.failure;
         if(!pending||Date.now()-pending.at>60000||!mayResume(entry.range,pending.error))return null;
         entry.failure=undefined;
         return pending.error.reason;
       },
     };
   }catch(error){
     entry?.release();
     if(signal.aborted)throw signal.reason;
     if(sampleSignal.signal.aborted&&!entry)throw problem("timeout");
     throw entry?.lastError||error;
   }finally{
     clearTimeout(sampleTimer);
     signal.removeEventListener("abort",cancelSample);
     if(upstream&&!upstream.complete&&!entry?.takeOpeningResponse)upstream.destroy();
   }
 }
 return {prepare,close(){for(const entry of entries.values())entry.release();verifiedFiles.clear();for(const pool of Object.values(agents))for(const agent of Object.values(pool))agent.destroy();server.closeAllConnections();server.close();},active:()=>entries.size};
};

function pathExtension(pathname){return /\.[a-z0-9]{1,6}$/i.exec(pathname)?.[0]||".bin";}
function forbidsManifestReuse(headers){
 return /(?:^|[,\s])(?:no-store|no-cache|max-age\s*=\s*"?0)(?=[,\s"]|$)/i.test(String(headers?.["cache-control"]||""));
}
function pathExtensionFor(format){return format==="hls"?".m3u8":"."+format;}
exports.formatOf=formatOf;
exports.statusError=statusError;
exports.problem=problem;
