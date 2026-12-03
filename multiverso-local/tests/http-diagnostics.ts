import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,readFile,writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {normalizeAddonStream,ConfiguredProvider,DirectProvider} from "../lib/providers";
import {createRequire} from "node:module";
const req=createRequire(import.meta.url);
const root=process.cwd();
const vendor=path.join(root,"desktop","vendor");
const ffmpeg=path.join(vendor,"ffmpeg","ffmpeg.exe");
const ffprobe=path.join(vendor,"ffmpeg","ffprobe.exe");
const mpv=path.join(vendor,"mpv","mpv.exe");
const {inspect,inspectNetwork}=req("../desktop/app/alternate-audio.cjs");
const {probe}=req("../desktop/app/ebml-probe.cjs");
const {needsVerification}=req("../desktop/app/startup-race.cjs");
const ms=(t:number)=>Math.round(performance.now()-t);

function sniff(bytes:Buffer){
 const text=bytes.subarray(0,1024).toString("utf8").replace(/^\uFEFF/,"").trimStart();
 if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163])))return bytes.includes(Buffer.from("webm"))?"webm":"mkv";
 if(bytes.subarray(4,8).toString()==="ftyp")return "mp4";
 if(/^#EXTM3U/.test(text))return "hls";
 if(/^(<\?xml[^>]*>\s*)?<MPD[\s>]/i.test(text))return "dash";
 if(/^<(?:!doctype\s+html|html|head|body)\b/i.test(text))return "html";
 return "unknown";
}
function failure(text:string){
 if(/extension.*(blocked|not in|mismatch)|allowed_segment_extensions|detected format.*extension|allowed_extensions/i.test(text))return "segment-extension";
 if(/(?:HTTP (?:error )?|Server returned )(400|403|404|416|502|504)/i.test(text))return "http-"+text.match(/(?:HTTP (?:error )?|Server returned )(400|403|404|416|502|504)/i)![1];
 if(/not on whitelist/i.test(text))return "protocol-policy";
 if(/context deadline exceeded|TimeoutError|AbortError/i.test(text))return "timeout";
 if(/partial file|end of file|truncat|ends prematurely|stream ends|unexpected EOF/i.test(text))return "partial-transfer";
 if(/invalid data|not Matroska/i.test(text))return "invalid-format";
 if(/cannot seek|moov atom not found/i.test(text))return "seek-or-moov";
 return "generic";
}
function child(exe:string,args:string[],timeout=9000,stdin?:string){
 return new Promise<{code:number|null;output:string;ms:number}>(resolve=>{
  const began=performance.now();
  const proc=spawn(exe,args,{signal:AbortSignal.timeout(timeout),windowsHide:true,stdio:["pipe","pipe","pipe"]});
  let output="";
  for(const pipe of [proc.stderr,proc.stdout])pipe.on("data",chunk=>{output=(output+chunk).slice(-20000);});
  proc.on("error",e=>{output+=e.name;});
  proc.stdin.on("error",()=>{});
  proc.stdin.end(stdin);
  proc.once("close",code=>resolve({code,output,ms:ms(began)}));
 });
}
async function sample(url:string,extra:Record<string,string>={}){
 const began=performance.now();
 const redirects:number[]=[];
 const options={headers:{range:"bytes=0-65535","accept-encoding":"identity",...extra},redirect:"manual" as const,signal:AbortSignal.timeout(6500)};
 for(let hop=0;hop<=4;hop++){
   const res=await fetch(url,options);
   const location=res.headers.get("location");
   if([301,302,303,307,308].includes(res.status)&&location){
     redirects.push(res.status);await res.body?.cancel();
     const next=new URL(location,url);
     if(next.origin!==new URL(url).origin)throw Error("Unexpected fixture redirect");
     url=next.href;continue;
   }
   const headersMs=ms(began);
   const reader=res.body?.getReader();
   const chunks:Buffer[]=[];
   let bytesMs:number|null=null,bytes=0,readError=false;
   try{
     while(reader&&bytes<65536){
       const part=await reader.read();
       if(part.done)break;
       if(!part.value.length)continue;
       bytesMs??=ms(began);bytes+=part.value.length;chunks.push(Buffer.from(part.value));
     }
   }catch{readError=true;}finally{await reader?.cancel().catch(()=>{});}
   const format=sniff(Buffer.concat(chunks));
   const length=res.headers.get("content-length"),contentRange=res.headers.get("content-range");
   const match=/^bytes 0-(\d+)\/(\d+|\*)$/.exec(contentRange||"");
   const valid=res.status===206&&!readError&&!!match&&Number(match[1])<65536&&
     (match[2]==="*"||Number(match[2])>Number(match[1]))&&bytes===Number(match[1])+1&&(!length||Number(length)===bytes);
   const range=["hls","dash","html"].includes(format)?"no-aplica":valid?"soportado":res.status===200?"ignorado":"desconocido";
   return {status:res.status,redirects,contentType:res.headers.get("content-type"),length,contentRange,range,format,headersMs,firstBytesMs:bytesMs,bytes,readError};
 }
 throw Error("Fixture redirect limit");
}
const repairing=!process.argv.includes("--legacy-probe");
async function main(){
 const tmp=await mkdtemp(path.join(os.tmpdir(),"prisma-fase3a-"));
 const media=["-hide_banner","-loglevel","error","-nostdin","-f","lavfi","-i","testsrc2=s=256x144:r=24:d=3","-f","lavfi","-i","sine=440:d=3","-c:v","libx264","-g","24","-c:a","aac","-shortest"];
 const make=(args:string[],file:string)=>execFileSync(ffmpeg,[...media,...args,file],{windowsHide:true,cwd:tmp});
 make([],"sample.mkv");make(["-c:v","libvpx-vp9","-c:a","libopus"],"sample.webm");make(["-movflags","+faststart"],"fast.mp4");make([],"tail.mp4");
 make(["-f","hls","-hls_time","1","-hls_list_size","0"],"playlist.m3u8");
 make(["-f","dash","-seg_duration","1"],"playlist.mpd");
 const mkv=await readFile(path.join(tmp,"sample.mkv"));
 const webm=await readFile(path.join(tmp,"sample.webm"));
 const fast=await readFile(path.join(tmp,"fast.mp4"));
 const tail=await readFile(path.join(tmp,"tail.mp4"));
 const hls=await readFile(path.join(tmp,"playlist.m3u8"),"utf8");
 const dash=await readFile(path.join(tmp,"playlist.mpd"));
 const requestHeaders={"referer":"http://127.0.0.1/fixture-reference","user-agent":"Prisma-Local-Fixture","x-prisma-fixture":"local-test"};
 const incoming:{path:string;headers:string[];client:string}[]=[];
 let base="";
 const server=createServer(async (request,response)=>{
   const uri=new URL(request.url||"/","http://local");
   let name=uri.pathname.slice(1);
   const protectedSegment=name.startsWith("auth/");
   if(protectedSegment)name=name.slice(5);
   incoming.push({path:name,headers:Object.entries(requestHeaders).filter(([key,value])=>request.headers[key]===value).map(([key])=>key),
     client:/Go-http/i.test(request.headers["user-agent"]||"")?"ebml":/Lavf/i.test(request.headers["user-agent"]||"")?"lavf":"other"});
   const fixtureUrl=base+"/needs-headers";
   const addon={url:fixtureUrl,title:"Fixture",behaviorHints:{notWebReady:true,proxyHeaders:{request:requestHeaders,response:{"x-fixture-response":"local"}}}};
   if(name==="catalog"){response.setHeader("Content-Type","application/json");response.end(JSON.stringify({key:uri.searchParams.get("key"),streams:[addon]}));return;}
   if(name==="slow-ebml"){setTimeout(()=>{if(!response.destroyed)response.writeHead(200,{"Content-Type":"video/x-matroska"}).end(mkv);},5300);return;}
   if(name==="stall"){setTimeout(()=>{if(!response.destroyed)response.end(mkv);},6800);return;}
   const error=/^status-(401|404|410|429)$/.exec(name);
   if(error){response.writeHead(Number(error[1])).end("fixture");return;}
   if(name==="redirect"){response.writeHead(302,{Location:"/extensionless"}).end();return;}
   if(name==="bad-400"){response.writeHead(400,{"Content-Type":"text/plain"}).end("bad request");return;}
   if(name==="denied"||name==="denied.mp4"||(protectedSegment||name==="auth-hls.m3u8"||name==="needs-headers")&&!Object.entries(requestHeaders).every(([key,val])=>request.headers[key]===val)){
     response.writeHead(403,{"Content-Type":"text/plain"}).end("access denied");return;
   }
   if(name==="html"){response.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><html>Fixture landing page</html>");return;}
   if(name==="unsupported"){response.writeHead(200,{"Content-Type":"text/plain"}).end("A plain fixture");return;}
   if(name==="truncated"||name==="bad-206"){
     const range=name==="truncated"?`bytes 0-65535/${mkv.length}`:`bytes 500-66035/${mkv.length}`;
     response.writeHead(206,{"Content-Type":"video/x-matroska","Content-Length":65536,"Content-Range":range});
     if(name==="truncated"){response.write(mkv.subarray(0,350));setTimeout(()=>response.destroy(),30);}
     else response.end(mkv.subarray(0,65536));
     return;
   }
   let data:Buffer|undefined,content="application/octet-stream";
   if(["sample.mkv","mkv-no-range","extensionless","needs-headers"].includes(name)){data=mkv;content=name==="extensionless"?content:"video/x-matroska";}
   else if(name==="sample.webm"){data=webm;content="video/webm";}
   else if(["fast.mp4","mp4-no-range"].includes(name)){data=fast;content="video/mp4";}
   else if(name==="tail.mp4"){data=tail;content="video/mp4";}
   else if(["playlist.m3u8","hls-extensionless","hls-bad-segments.m3u8","auth-hls.m3u8"].includes(name)){
     data=Buffer.from(name==="hls-bad-segments.m3u8"?hls.replace(/(playlist\d+)\.ts/g,"$1.bin"):
       name==="auth-hls.m3u8"?hls.replace(/(playlist\d+\.ts)/g,"auth/$1"):hls);
     content=name==="hls-extensionless"?content:"application/vnd.apple.mpegurl";
   }else if(name==="playlist.mpd"||name==="dash-extensionless"){data=dash;content=name==="playlist.mpd"?"application/dash+xml":content;}
   else if(/^(playlist\d+\.(ts|bin)|(?:init|chunk)-stream[\d-]+\.m4s)$/.test(name)){
     data=await readFile(path.join(tmp,name.replace(/\.bin$/,".ts"))).catch(()=>undefined);
     content=name.endsWith(".ts")?"video/mp2t":content;
   }
   if(!data){response.writeHead(404).end();return;}
   const requested=/^bytes=(\d+)-(\d*)$/.exec(request.headers.range||"");
   const ignores=name.endsWith("-no-range")||name.includes("extensionless")&&name!=="extensionless"||/\.m3u8$|\.mpd$/.test(name);
   const start=requested&&!ignores?Number(requested[1]):0;
   const end=requested&&requested[2]&&!ignores?Math.min(data.length-1,Number(requested[2])):data.length-1;
   response.writeHead(requested&&!ignores?206:200,{"Content-Type":content,"Content-Length":end-start+1,...(requested&&!ignores?{"Content-Range":`bytes ${start}-${end}/${data.length}`}:{})});
   response.end(data.subarray(start,end+1));
 });
 await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
 base="http://127.0.0.1:"+(server.address() as import("node:net").AddressInfo).port;
 const fake={id:"fixture",name:"Local fixture",kind:"catalog-http" as const,enabled:true,priority:1,url:base+"/catalog"};
 try{
   const controlUrl=base+"/needs-headers";
   const raw={url:controlUrl,behaviorHints:{notWebReady:true,proxyHeaders:{request:requestHeaders}}};
   const normalized=normalizeAddonStream(raw,fake,0)[0];
   const before=performance.now();
   const configured=(await new ConfiguredProvider(fake).resolve({key:"movie:1",type:"movie"}))[0];
   const catalogMs=ms(before);
   const own=await new DirectProvider({...fake,kind:"direct",url:controlUrl,mediaKey:"movie:1"}).resolve({key:"movie:1",type:"movie"});
   const electronPlayback=JSON.parse(JSON.stringify({source:configured,startupSources:[normalized]}));
   assert.equal(normalized.url,controlUrl);
   assert.equal(configured.url,normalized.url);
   assert.deepEqual(Object.keys(electronPlayback.source.http?.requestHeaders||{}),Object.keys(requestHeaders));
   assert.deepEqual(own[0].http?.requestHeaders,{});
   assert.equal(needsVerification({source:configured,automatic:true,sourcesPending:false,startupSources:[]}),false);
   const rows=[];
   const {create}=req("../desktop/app/http-media.cjs");
   const relay=create();
   const repaired:{name:string;result:string;format?:string;range?:string;bytesMs?:number;
     verifyMs:number;playing?:boolean;eof?:boolean;interruptions?:number;playMs?:number;status?:number}[]=[];
   const advance=async(name:string,url:string,expiresAt?:number)=>{
     const life=new AbortController();
     const needsHeaders=name==="needs-headers"||name==="auth-hls.m3u8";
     const source=normalizeAddonStream({...needsHeaders?raw:{},url,expiresAt},fake,0)[0];
     const since=performance.now();
     let ready;
     try{
       ready=await relay.prepare(source,AbortSignal.timeout(15000),life.signal,{
         decode:(address:string,format:string,task:AbortSignal)=>inspectNetwork(ffprobe,address,format,task),
         probeEbml:(address:string,task:AbortSignal)=>probe(ffprobe,address,task,65536),
       });
       const verifiedAt=ms(since);
       const began=performance.now();
       const done=await child(mpv,["--no-config","--ytdl=no","--vo=null","--ao=null","--untimed",
         "--term-playing-msg=PRISMA_PLAYING","--term-status-msg=PRISMA_POSITION=${time-pos}","--",ready.url]);
       const interruptions=(done.output.match(/Buffering|Underflow|partial file/gi)||[]).length;
       const eof=done.code===0&&/End of file/i.test(done.output);
       repaired.push({name,format:ready.format,range:ready.range,bytesMs:ready.firstBytesMs,verifyMs:verifiedAt,
         result:"verified",playing:done.output.includes("PRISMA_PLAYING"),eof,interruptions,playMs:ms(began)});
     }catch(error:any){
       repaired.push({name,result:error.reason||error.name,status:error.httpStatus,verifyMs:ms(since)});
     }finally{ready?.release();life.abort();}
   };
   for(const name of ["sample.mkv","sample.webm","mkv-no-range","fast.mp4","mp4-no-range","tail.mp4","extensionless","redirect","playlist.m3u8","hls-extensionless","hls-bad-segments.m3u8","playlist.mpd","dash-extensionless","html","unsupported","needs-headers","bad-400","denied","denied.mp4","bad-206","truncated"]){
     const url=base+"/"+name;
     if(repairing){await advance(name,url);continue;}
     const probeResult=await sample(url);
     const cutoff=incoming.length,started=performance.now();
     let actual:string,status:number|undefined;
     try{
       const result=await inspect(ffprobe,url,AbortSignal.timeout(9500));
       actual=result.streams.some((stream:any)=>stream.codec_type==="video")?"video":"no-video";
       actual+=result.probe==="ebml"?"/ebml":"/ffprobe";
     }catch(error:any){actual="failed";status=error.httpStatus;}
     const verifyMs=ms(started);
     const nativeRequests=incoming.slice(cutoff);
     const ff=await child(ffprobe,["-v","error","-protocol_whitelist","http,https,tcp,tls,crypto","-rw_timeout","7000000","-show_entries","format=format_name:stream=codec_type","-of","json",url]);
     let ffFormat;
     if(ff.code===0){try{ffFormat=JSON.parse(ff.output).format?.format_name;}catch{}}
     const playback=await child(mpv,["--no-config","--vo=null","--ao=null","--frames=2","--term-playing-msg=PRISMA_PLAYING","--",url]);
     rows.push({name,provider:name==="needs-headers"?"Catálogo HTTP / Stremio":"HTTP local",lookupMs:name==="needs-headers"?catalogMs:0,...probeResult,actual,verifyMs,statusFromPrisma:status,ffFormat,ffReason:ff.code===0?null:failure(ff.output),mpv:playback.output.includes("PRISMA_PLAYING")?"playing":"failed",playMs:playback.ms,
       sentHeaderNames:[...new Set(nativeRequests.flatMap(request=>request.headers))],fixtureRequiredNames:name==="needs-headers"?Object.keys(requestHeaders):[]});
   }
   if(repairing){
     const beforeExpiry=incoming.length;
     await advance("expired",base+"/sample.mkv",Date.now()-60_000);
     assert.equal(incoming.length,beforeExpiry);
     await advance("auth-hls.m3u8",base+"/auth-hls.m3u8");
     for(const status of [401,404,410,429])await advance("status-"+status,base+"/status-"+status);
     await advance("slow-ebml",base+"/slow-ebml");
     await advance("stall",base+"/stall");
     assert.equal(relay.active(),0);
     relay.close();
     if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(repaired,null,2));
     console.log(JSON.stringify(repaired));
     const row=(name:string)=>repaired.find(item=>item.name===name);
     for(const name of ["sample.mkv","sample.webm","mkv-no-range","fast.mp4","mp4-no-range","tail.mp4","extensionless","redirect",
       "playlist.m3u8","hls-extensionless","hls-bad-segments.m3u8","playlist.mpd","dash-extensionless","needs-headers","auth-hls.m3u8","slow-ebml"]){
       assert.equal(row(name)?.eof,true,name);
       assert.equal(row(name)?.interruptions,0,name);
     }
     for(const name of ["bad-206","truncated"])assert.equal(row(name)?.result,"incomplete-response",name);
     assert.equal(row("denied.mp4")?.status,403);
     assert.equal(row("bad-400")?.status,400);
     assert.equal(row("expired")?.result,"expired-no-renewal");
     for(const [status,reason] of [[401,"authentication-required"],[404,"not-found"],[410,"gone"],[429,"rate-limited"]] as const){
       assert.equal(row("status-"+status)?.result,reason);
     }
     assert.equal(row("stall")?.result,"timeout");
     return;
   }
   const headersControl=await sample(controlUrl,requestHeaders);
   const ffControl=await child(ffprobe,["-v","error","-headers",
     Object.entries(requestHeaders).map(([name,value])=>name+": "+value+"\r\n").join(""),
     "-show_entries","stream=codec_type","-of","json",controlUrl]);
   const mpvControl=await child(mpv,["--no-config","--vo=null","--ao=null","--frames=2",
     "--referrer="+requestHeaders.referer,"--user-agent="+requestHeaders["user-agent"],
     "--http-header-fields=X-Prisma-Fixture: "+requestHeaders["x-prisma-fixture"],
     "--term-playing-msg=PRISMA_PLAYING","--",controlUrl]);
   const headerControls={ffprobe:ffControl.code===0&&ffControl.output.includes("video"),
     mpv:mpvControl.output.includes("PRISMA_PLAYING")};
   assert.deepEqual(headerControls,{ffprobe:true,mpv:true});
   const binary=path.join(vendor,"prisma-mkv-probe.exe");
   const rawEbml=await child(binary,[],6000,JSON.stringify({url:base+"/truncated",maxBytes:65536}));
   const slow=await child(binary,[],7000,JSON.stringify({url:base+"/slow-ebml",maxBytes:65536}));
   const slowEbml={ms:slow.ms,reason:failure(slow.output)};
   assert.equal(slowEbml.reason,"timeout");
   assert.equal(headersControl.status,206);
   assert.equal(rows.find(row=>row.name==="needs-headers")?.statusFromPrisma,403);
   assert.equal(rows.find(row=>row.name==="mkv-no-range")?.actual,"video/ebml");
   assert.equal(rows.find(row=>row.name==="sample.mkv")?.range,"soportado");
   assert.equal(rows.find(row=>row.name==="bad-206")?.range,"desconocido");
   assert.equal(rows.find(row=>row.name==="sample.webm")?.actual,"video/ebml");
   assert.equal(rows.find(row=>row.name==="denied.mp4")?.statusFromPrisma,403);
   if(process.argv[2])await writeFile(process.argv[2],JSON.stringify({rows,headersControl,headerControls,rawEbmlClass:failure(rawEbml.output),slowEbml,headerFlow:{declared:Object.keys(requestHeaders),normalized:false,electronPayload:false}},null,2));
   console.log(JSON.stringify(rows.map(r=>[r.name,r.status,r.range,r.format,r.actual,r.ffReason,r.mpv,r.verifyMs])));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
