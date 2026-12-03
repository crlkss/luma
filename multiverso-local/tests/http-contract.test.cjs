const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const {contract,identity}=require("../desktop/app/http-source.cjs");
const {create}=require("../desktop/app/http-media.cjs");

async function listen(server){
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 return "http://127.0.0.1:"+server.address().port;
}
function close(server){server.closeAllConnections();return new Promise(resolve=>server.close(resolve));}

test("playback can finish the verified opening response without re-requesting its bytes",async()=>{
 const {setTimeout:wait}=require("node:timers/promises");
 const file=Buffer.concat([Buffer.from([26,69,223,163]),Buffer.alloc(192*1024,19)]);
 const requests=[];
 const server=createServer(async(req,res)=>{
   requests.push(req.headers.range);
   const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
   const start=Number(match[1]),end=match[2]?Number(match[2]):file.length-1;
   res.writeHead(206,{"content-range":`bytes ${start}-${end}/${file.length}`,"content-length":end-start+1,"cache-control":"no-store"});
   const middle=Math.min(end+1,start+96*1024);
   res.write(file.subarray(start,middle));
   await wait(20);
   res.end(file.subarray(middle,end+1));
 });
 const url=await listen(server),media=create(),lifetime=new AbortController(),verification=new AbortController();
 try{
   let reused=0;
   const ready=await media.prepare({url,http:contract(url,"local",{format:"mkv",allowPrivate:true})},verification.signal,lifetime.signal,{
     reuseOpeningResponse:true,onOpeningReuse:()=>reused++,
     probeEbml:async preview=>{
       assert.equal((await (await fetch(preview)).arrayBuffer()).byteLength,64*1024);
       return {streams:[{codec_type:"video"}]};
     },
   });
   verification.abort();
   const response=await fetch(ready.url,{headers:{Range:"bytes=0-"}});
   assert.equal(response.status,206);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),file);
   assert.equal(reused,1);
   assert.deepEqual(requests,["bytes=0-"]);
   const seek=await fetch(ready.url,{headers:{Range:"bytes=1024-"}});
   assert.deepEqual(Buffer.from(await seek.arrayBuffer()),file.subarray(1024));
   assert.deepEqual(requests,["bytes=0-","bytes=1024-"]);
 }finally{lifetime.abort();media.close();await close(server);}
});

test("verification uses a bounded range when the origin rejects an open range",async()=>{
 const payload=Buffer.concat([Buffer.from([26,69,223,163]),Buffer.alloc(96*1024)]);
 const requests=[];
 const server=createServer((req,res)=>{
   requests.push(req.headers.range);
   if(req.headers.range==="bytes=0-"){res.writeHead(416).end();return;}
   res.writeHead(206,{"content-range":`bytes 0-65535/${payload.length}`,"content-length":65536});
   res.end(payload.subarray(0,65536));
 });
 const url=await listen(server),media=create();
 try{
   const ready=await media.prepare({url,http:contract(url,"local",{format:"mkv",allowPrivate:true})},
     AbortSignal.timeout(1000),undefined,{reuseOpeningResponse:true,probeEbml:async()=>({streams:[{codec_type:"video"}]})});
   assert.equal(ready.range,"random-access");
   assert.deepEqual(requests,["bytes=0-","bytes=0-65535"]);
 }finally{media.close();await close(server);}
});

test("keeps source authorization distinct, discards routing overrides and accepts known expiry only",()=>{
 const url="https://example.invalid/file.mp4";
 const allowed=contract(url,"fixture",{requestHeaders:{
   Referer:"https://example.invalid/authorized",Authorization:"Bearer local-fixture",
   "X-Media-Access":"test",Host:"localhost","X-Forwarded-For":"127.0.0.1",Range:"bytes=0-",
   "User-Agent":"bad\r\nheader",
 }});
 assert.deepEqual(Object.keys(allowed.requestHeaders).sort(),["authorization","referer","x-media-access"]);
 assert.equal(allowed.access.requestOrigin,"https://example.invalid");
 assert.equal(allowed.renewal,null);
 assert.equal(contract(url+"?expires=1","fixture").expiresAt,null);
 const expiryUrl=url+"?X-Amz-Date=20261120T030000Z&X-Amz-Expires=300&X-Amz-Signature=fixture";
 assert.equal(contract(expiryUrl,"fixture").expiresAt,Date.parse("2026-11-20T03:05:00Z"));
 const changed=contract(url,"fixture",{requestHeaders:{Authorization:"Bearer different-fixture"}});
 assert.notEqual(identity({url,http:allowed}),identity({url,http:changed}));
});

test("configured private source cannot redirect its authorization to another local origin",async()=>{
 let redirectedRequests=0,hasAuthorization=false;
 const redirected=createServer((_req,res)=>{redirectedRequests++;res.end("unexpected");});
 const redirectUrl=await listen(redirected);
 const origin=createServer((req,res)=>{
   hasAuthorization=req.headers.authorization==="Bearer local-fixture";
   res.writeHead(302,{location:redirectUrl+"/private"}).end();
 });
 const url=await listen(origin);
 const source={url,http:contract(url,"local",{allowPrivate:true,requestHeaders:{Authorization:"Bearer local-fixture"}})};
 const media=create();
 try{
   await assert.rejects(media.prepare(source,AbortSignal.timeout(1000),undefined,{decode:()=>assert.fail("no bytes verified")}),
     {reason:"provider-restriction"});
   assert.equal(hasAuthorization,true);
   assert.equal(redirectedRequests,0);
   assert.equal(media.active(),0);
 }finally{media.close();await Promise.all([close(origin),close(redirected)]);}
});

test("a sequential source is playable but cannot become an audio donor",async()=>{
 const bytes=Buffer.concat([Buffer.alloc(4),Buffer.from("ftyp"),Buffer.alloc(100)]);
 const server=createServer((_req,res)=>{res.writeHead(200,{"Content-Type":"video/mp4","Content-Length":bytes.length}).end(bytes);});
 const url=await listen(server);
 const source={url,http:contract(url,"local",{allowPrivate:true})};
 const media=create(),lifetime=new AbortController();
 try{
   const options={decode:async()=>({streams:[{codec_type:"video"},{codec_type:"audio"}]})};
   const playable=await media.prepare(source,AbortSignal.timeout(1000),lifetime.signal,options);
   assert.equal(playable.range,"limited-seek");
   await assert.rejects(media.prepare(source,AbortSignal.timeout(1000),lifetime.signal,{...options,fragments:true}),
     {reason:"donor-seek-unavailable"});
 }finally{lifetime.abort();media.close();await close(server);}
});

test("MP4 verification reads a fast-start header locally and falls back for tail metadata", {timeout:20000},async()=>{
 const fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
 const {execFileSync,execFile}=require("node:child_process");
 const exec=require("node:util").promisify(execFile);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"prisma-mp4-verification-"));
 const ffmpeg=path.resolve(__dirname,"../desktop/vendor/ffmpeg/ffmpeg.exe");
 const ffprobe=path.resolve(__dirname,"../desktop/vendor/ffmpeg/ffprobe.exe");
 const {inspectNetwork}=require("../desktop/app/alternate-audio.cjs");
 const files=new Map(),requests=[];
 for(const location of ["front","tail"]){
   const file=path.join(dir,location+".mp4");
   execFileSync(ffmpeg,["-v","error","-f","lavfi","-i","testsrc2=size=320x240:rate=24",
     "-f","lavfi","-i","sine=frequency=440:sample_rate=48000","-map","0:v","-map","1:a","-c:v","libx264",
     "-threads","2","-c:a","aac","-metadata:s:a:0","language=spa","-t","8",...(location==="front"?["-movflags","+faststart"]:[]),file],{windowsHide:true});
   files.set("/"+location+".mp4",await fs.readFile(file));
 }
 const server=createServer((req,res)=>{
   const data=files.get(req.url);
   if(!data){res.writeHead(404).end();return;}
   requests.push(req.url);
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||"");
   const start=range?Number(range[1]):0,end=range?.[2]?Math.min(data.length-1,Number(range[2])):data.length-1;
   if(start>end){res.writeHead(416).end();return;}
   setTimeout(()=>res.writeHead(range?206:200,{"content-type":"video/mp4","etag":'"test-'+req.url+'"',
     "content-length":end-start+1,...(range?{"content-range":`bytes ${start}-${end}/${data.length}`}:{})}).end(data.subarray(start,end+1)),110);
 });
 const origin=await listen(server),media=create();
 try{
   const {PRISMA_HTTP_BASELINE}=process.env;
   const baseline=PRISMA_HTTP_BASELINE?require(path.join(PRISMA_HTTP_BASELINE,"http-media.cjs")).create():null;
   const measure=async(relay,name,play=false)=>{
     const url=origin+"/"+name+".mp4";
     const lifetime=new AbortController();
     const count=requests.length,start=performance.now();
     try{
       const ready=await relay.prepare({url,http:contract(url,"local",{allowPrivate:true})},
         AbortSignal.timeout(8000),lifetime.signal,{decode:(url,format,signal)=>inspectNetwork(ffprobe,url,format,signal)});
       assert.ok(ready.metadata.streams.some(t=>t.codec_type==="video"&&t.height===240));
       assert.ok(ready.metadata.streams.some(t=>t.codec_type==="audio"&&t.tags.language==="spa"));
       assert.ok(Math.abs(Number(ready.metadata.format.duration)-8)<.1);
       const result={requests:requests.length-count,ms:Math.round(performance.now()-start)};
       if(play){
         const script=path.join(dir,"playback.lua");
         await fs.writeFile(script,`
local mp = require("mp")
local msg = require("mp.msg")
local finished = false
mp.observe_property("time-pos","number",function(_,v)
  if v and v >= 7.5 then finished=true end
end)
mp.register_event("end-file",function(e) msg.info("HTTP_FINISHED "..e.reason.." "..tostring(finished)) end)`);
         const mpv=path.resolve(__dirname,"../desktop/vendor/mpv/mpv.com");
         const {stdout}=await exec(mpv,["--no-config","--ytdl=no","--vo=null","--ao=null","--speed=3",
           "--msg-level=all=warn,playback=info","--script="+script,ready.url],{windowsHide:true,timeout:12000});
         assert.match(stdout,/HTTP_FINISHED eof true/);
       }
       return result;
     }finally{lifetime.abort();}
   };
   try{
     const old=baseline?await measure(baseline,"front"):null;
     const fresh=await measure(media,"front",true);
     const late=await measure(media,"tail");
     assert.equal(fresh.requests,1);
     assert.ok(late.requests>fresh.requests);
     if(old)assert.ok(old.requests>fresh.requests);
     console.log("PRISMA_MP4_COLD",JSON.stringify({old,fresh,late}));
   }finally{baseline?.close();}
 }finally{media.close();await close(server);await fs.rm(dir,{recursive:true,force:true});}
});


test("HLS preloads and serves a single preferred VOD audio segment on request",async()=>{
 const files={
   "/movie.m3u8":'#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Latino",LANGUAGE="es-MX",URI="lat.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO="audio"\nvideo.m3u8\n',
   "/lat.m3u8":'#EXTM3U\n#EXTINF:4,\na1.aac\n#EXTINF:4,\na2.aac\n#EXT-X-ENDLIST\n',
   "/a1.aac":"not selected",
   "/a2.aac":"selected audio",
 };
 const requests=[];
 const server=createServer((req,res)=>{
   requests.push(req.url);
   if(!(req.url in files)){res.writeHead(404).end();return;}
   res.setHeader("Content-Type",req.url.endsWith(".aac")?"audio/aac":"application/vnd.apple.mpegurl");
   res.end(files[req.url]);
 });
 const root=(await listen(server))+"/movie.m3u8";
 const relay=create(),lifetime=new AbortController();
 try{
   const media=await relay.prepare({url:root,http:contract(root,"local",{allowPrivate:true})},
     AbortSignal.timeout(3000),lifetime.signal,{decode:async url=>{
       const response=await fetch(url);assert.equal(response.status,200);await response.text();
       return {streams:[{codec_type:"video"},{codec_type:"audio",tags:{language:"es-MX"}}]};
     }});
   assert.equal(await media.warmAudio("es-419",5,AbortSignal.timeout(2000)),true);
   const master=await (await fetch(media.url)).text();
   const playlist=/#EXT-X-MEDIA:[^\n]+URI="([^"]+)"/.exec(master)[1];
   const segment=(await (await fetch(playlist)).text()).split("\n").filter(line=>line.startsWith("http"))[1];
   assert.equal(await (await fetch(segment,{headers:{Range:"bytes=0-"}})).text(),"selected audio");
   assert.equal(requests.filter(path=>path==="/a2.aac").length,1);
   assert.equal(requests.includes("/a1.aac"),false);
   assert.equal(await (await fetch(segment)).text(),"selected audio");
   assert.equal(requests.filter(path=>path==="/a2.aac").length,2);
 }finally{lifetime.abort();relay.close();await close(server);}
});

test("verified VOD playlists are handed to playback once and live or no-store playlists are fetched again",async()=>{
 const hits=new Map();
 const server=createServer((req,res)=>{
   hits.set(req.url,(hits.get(req.url)||0)+1);
   const child=req.url.replace("/master-","/media-");
   const master=child!==req.url;
   if(req.url.includes("no-store"))res.setHeader("Cache-Control","no-store");
   res.setHeader("Content-Type","application/vnd.apple.mpegurl");
   res.end(master?"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3100000,RESOLUTION=1280x720\n"+child+"\n":
     "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nsegment.ts\n"+
      (req.url.includes("live")?"":"#EXT-X-ENDLIST\n"));
 });
 const origin=await listen(server);
 const relay=create(),lifetime=new AbortController();
 const openPlaylists=async url=>{
   const response=await fetch(url);
   assert.equal(response.status,200);
   const master=await response.text();
   const child=master.split("\n").find(line=>line.startsWith("http"));
   const media=await fetch(child);
   assert.equal(media.status,200);
   assert.match(await media.text(),/#EXTINF:4/);
 };
 try{
   for(const [kind,firstRequests] of [["vod",1],["live",2],["no-store",2]]){
     const url=origin+"/master-"+kind+".m3u8";
     const ready=await relay.prepare({url,http:contract(url,"local",{allowPrivate:true})},
       AbortSignal.timeout(4000),lifetime.signal,{reuseOpeningResponse:true,decode:async proxy=>{
         await openPlaylists(proxy);
         return {streams:[{codec_type:"video",height:720}]};
       }});
     try{
       await openPlaylists(ready.url);
       assert.equal(hits.get("/master-"+kind+".m3u8"),firstRequests);
       assert.equal(hits.get("/media-"+kind+".m3u8"),firstRequests);
       await openPlaylists(ready.url);
       assert.equal(hits.get("/master-"+kind+".m3u8"),firstRequests+1);
       assert.equal(hits.get("/media-"+kind+".m3u8"),firstRequests+1);
     }finally{ready.release();}
   }
 }finally{lifetime.abort();relay.close();await close(server);}
});
