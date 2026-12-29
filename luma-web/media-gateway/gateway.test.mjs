import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Readable} from "node:stream";
import {setTimeout as wait} from "node:timers/promises";
import {promisify} from "node:util";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {loadConfig,mediaGateway} from "./server.mjs";
import {publicAddress,redirectTarget,sourceUrl} from "./upstream.mjs";

const exec=promisify(execFile);
const webOrigin="https://crlkss.github.io";
const profile="11111111-1111-1111-1111-111111111111";
const token="a".repeat(48);
const upstreamVideo="https://media.example.org/extensionless";
const fixture=new URL("../../luma-android/app/src/androidTest/assets/validation-compat.mkv",import.meta.url);

test("only configured public destinations are eligible",()=>{
  assert.equal(publicAddress("10.1.0.1"),false);
  assert.equal(publicAddress("100.64.0.1"),false);
  assert.equal(publicAddress("192.168.1.1"),false);
  assert.equal(publicAddress("169.254.169.254"),false);
  assert.equal(publicAddress("8.8.8.8"),true);
  const policy={hosts:new Set(["media.example.org"]),publicHttp:new Set()};
  const privatePolicy={...policy,httpRedirects:new Map([["media.example.org",new Set(["8.8.8.8","127.0.0.1"])]])};
  const origin=new URL("https://media.example.org/file");
  assert.equal(redirectTarget("http://8.8.8.8/a",origin,privatePolicy).hostname,"8.8.8.8");
  for(const bad of ["http://127.0.0.1/a","http://8.8.8.8:8080/a","http://8.8.8.8/a?secret=1"])
    assert.throws(()=>redirectTarget(bad,origin,privatePolicy));
  assert.throws(()=>sourceUrl("http://8.8.8.8/a",privatePolicy));
  assert.throws(()=>redirectTarget("http://8.8.8.8/a",new URL("https://another.example.org"),privatePolicy));
  assert.throws(()=>sourceUrl("https://nexus-296.snam.tb-cdn.io/v",policy));
  const debrid={...policy,torboxMedia:true};
  assert.equal(sourceUrl("https://nexus-296.snam.tb-cdn.io/v",debrid).hostname,"nexus-296.snam.tb-cdn.io");
  assert.throws(()=>sourceUrl("https://nexus-296.snam.tb-cdn.io.example.org/v",debrid));
  assert.throws(()=>sourceUrl("https://other.example.org/video.mp4",policy),/ORIGEN_NO_AUTORIZADO/);
  assert.throws(()=>sourceUrl("http://media.example.org/video.mp4",policy),/ORIGEN_REQUIERE_HTTPS/);
  assert.throws(()=>sourceUrl("https://media.example.org:8080/video.mp4",policy),/ORIGEN_NO_AUTORIZADO/);
});

test("gateway authorizes media sessions, rewrites HLS and returns honest ranges",async()=>{
  const contents=Buffer.from("0123456789");
  const invitation="b".repeat(48);
  const accessHash=createHash("sha256").update(invitation).digest("hex");
  const config=loadConfig({origins:[webOrigin],accessHash,sources:[{name:"Test HLS",profiles:[profile],
    hosts:["media.example.org","cdn.example.org"],items:{"movie:32":[{url:upstreamVideo,headers:{Authorization:"Bearer private-origin"},mode:"hls"}]}}]});
  let manifestRequests=0;
  function upstream(url,_policy,options){
    if(url===upstreamVideo){
      manifestRequests++;
      assert.equal(options.headers.authorization,"Bearer private-origin");
      return {stream:Readable.from([Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg.ts?token=private-cdn\n#EXT-X-ENDLIST")]),
        url:new URL("https://cdn.example.org/path/manifest.txt?token=private-cdn"),status:200,headers:{}};
    }
    assert.equal(url,"https://cdn.example.org/path/seg.ts?token=private-cdn");
    assert.equal(options.headers,undefined);
    return {stream:Readable.from([contents]),url:new URL(url),status:200,
      headers:{"content-type":"video/mp2t"}};
  }
  await withServer(config,upstream,async base=>{
    assert.equal((await resolveSource(base,"movie:32")).status,403);
    assert.equal((await resolveSource(base,"movie:32",webOrigin,"bad",invitation)).status,401);
    assert.equal((await resolveSource(base,"movie:32","https://unapproved.example",token,invitation)).status,403);
    const response=await resolveSource(base,"movie:32",webOrigin,token,invitation);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("access-control-allow-origin"),webOrigin);
    const {sources:[source]}=await response.json();
    const retry=await resolveSource(base,"movie:32",webOrigin,token,invitation);
    assert.equal((await retry.json()).sources[0].id,source.id);
    const preflight=await fetch(base+"/v1/resolve",{method:"OPTIONS",headers:{
      Origin:webOrigin,"Access-Control-Request-Private-Network":"true",
    }});
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get("access-control-allow-private-network"),"true");
    const manifest=await fetch(base+source.path);
    const text=await manifest.text();
    assert.equal(manifest.status,200);
    const repeated=await fetch(base+source.path);
    assert.equal(await repeated.text(),text);
    assert.equal(manifestRequests,1,"the playback request reuses the already-read VOD playlist");
    assert.doesNotMatch(text,/private-|media\.example|cdn\.example/);
    const segment=text.split("\n").find(line=>line.startsWith("/v1/media/"));
    assert.ok(segment);
    const chunk=await fetch(base+segment,{headers:{Range:"bytes=2-4"}});
    assert.equal(chunk.status,206);
    assert.equal(chunk.headers.get("content-range"),"bytes 2-4/10");
    assert.equal(await chunk.text(),"234");
    const invalid=await fetch(base+segment,{headers:{Range:"bytes=25-"}});
    assert.equal(invalid.status,416);
    assert.equal(invalid.headers.get("content-range"),"bytes */10");
  });
});

test("a long MKV starts publishing HLS before the origin finishes sending it",async()=>{
  const workspace=await mkdtemp(join(tmpdir(),"luma-progressive-test-"));
  try{
    const input=join(workspace,"fixture.mkv");
    await exec("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=320x180:r=25:d=24","-c:v","libx264",
      "-preset","ultrafast","-g","100","-b:v","4000k","-minrate","4000k","-maxrate","4000k","-bufsize","4000k",
      "-x264-params","nal-hrd=cbr","-threads","2",input],{timeout:15000,windowsHide:true});
    const content=await readFile(input);
    assert.ok(content.length>6*1024*1024);
    const config=loadConfig({origins:[webOrigin],workspace,sources:[{name:"Test progresivo",profiles:[profile],
      hosts:["media.example.org"],items:{"movie:34":[{url:upstreamVideo,mode:"file"}]}}]});
    let release;
    const tail=new Promise(resolve=>{release=resolve;});
    function upstream(url){
      async function* inputBytes(){
        const first=5*1024*1024;
        for(let offset=0;offset<first;offset+=65536)yield content.subarray(offset,offset+65536);
        await tail;
        yield content.subarray(first);
      }
      return {stream:Readable.from(inputBytes()),url:new URL(url),status:200,headers:{"content-length":String(content.length)}};
    }
    await withServer(config,upstream,async base=>{
      try{
        const {sources:[source]}=await (await resolveSource(base,"movie:34")).json();
        const status=base+source.path.replace("index.m3u8","prepare");
        let ready=false;
        for(let attempt=0;attempt<100;attempt++){
          const result=await fetch(status,{method:"POST",headers:{Origin:webOrigin}});
          if(result.status===200){ready=true;break;}
          assert.equal(result.status,202,await result.text());
          await wait(75);
        }
        assert.ok(ready,"HLS debe quedar disponible mientras el origen aún no ha enviado el final");
        const playlist=await (await fetch(base+source.path.replace("index.m3u8","track-video.m3u8"))).text();
        assert.match(playlist,/segment-video-\d+\.m4s/);
        assert.doesNotMatch(playlist,/EXT-X-ENDLIST/);
      }finally{release();}
    });
  }finally{await rm(workspace,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
});

test("an extensionless MKV without range support plays as H.264 and AAC HLS",async()=>{
  const workspace=await mkdtemp(join(tmpdir(),"luma-gateway-test-"));
  try{
    const contents=await readFile(fixture);
    const config=loadConfig({origins:[webOrigin],workspace,sources:[{name:"Test MKV",profiles:[profile],
      hosts:["media.example.org"],items:{"movie:33":[{url:upstreamVideo}]}}]});
    let fileReads=0;
    function upstream(url,_policy,options){
      assert.equal(url,upstreamVideo);
      assert.equal(options.range,undefined);
      fileReads++;
      return {stream:Readable.from([contents]),url:new URL(url),status:200,
        headers:{"content-type":"application/octet-stream","content-length":String(contents.length)}};
    }
    await withServer(config,upstream,async base=>{
      const response=await resolveSource(base,"movie:33");
      const {sources:[source]}=await response.json();
      assert.equal(source.prepare,true);
      const status=base+source.path.replace("index.m3u8","prepare");
      for(let attempt=0;attempt<120;attempt++){
        const result=await fetch(status,{method:"POST",headers:{Origin:webOrigin}});
        if(result.status===200)break;
        assert.equal(result.status,202,await result.text());
        await wait(125);
      }
      assert.equal(fileReads,1);
      const result=await exec("ffprobe",["-v","error","-show_entries","stream=codec_name,pix_fmt","-of","json",base+source.path],
        {encoding:"utf8",timeout:15000,windowsHide:true});
      const streams=JSON.parse(result.stdout).streams;
      assert.ok(streams.some(stream=>stream.codec_name==="h264"&&stream.pix_fmt==="yuv420p"));
      assert.ok(streams.some(stream=>stream.codec_name==="aac"));
    });
  }finally{await rm(workspace,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
});

async function withServer(config,upstream,run){
  const server=mediaGateway(config,{upstream,checkProfile:async (who,secret)=>who===profile&&secret===token});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try{await run(`http://127.0.0.1:${server.address().port}`);}
  finally{await new Promise(resolve=>server.close(resolve));}
}

function resolveSource(base,key,origin=webOrigin,secret=token,access){
  return fetch(base+"/v1/resolve",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+secret,"Content-Type":"application/json",
    ...(access?{"X-Luma-Access":access}:{})},
    body:JSON.stringify({key,profile})});
}
test("convertir HLS MPEG-2 a H.264/AAC y entregar el rango solicitado de un segmento",async()=>{
  const workspace=await mkdtemp(join(tmpdir(),"luma-convert-hls-"));
  try{
    const segment=join(workspace,"fixture.ts");
    await exec("ffmpeg",["-v","error","-f","lavfi","-i","testsrc2=s=320x180:r=25",
      "-f","lavfi","-i","sine","-t","4","-c:v","mpeg2video","-c:a","mp2","-threads","2","-f","mpegts",segment]);
    const media=await readFile(segment);
    const root="https://media.example.org/";
    const config=loadConfig({origins:[webOrigin],workspace,sources:[{name:"HLS",profiles:[profile],
      hosts:["media.example.org"],items:{"movie:33":[{url:root+"master.m3u8"}]}}]});
    const upstream=async url=>{
      const data=url.endsWith("master.m3u8")?Buffer.from('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="mp2v,mp4a.40.34"\nvideo.m3u8'):
        url.endsWith("video.m3u8")?Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST"):media;
      return {url:new URL(url),headers:{},stream:Readable.from([data]),status:200};
    };
    await withServer(config,upstream,async base=>{
      const {sources:[source]}=await(await resolveSource(base,"movie:33")).json();
      const dir=base+source.path.replace(/index\.m3u8$/,"");
      let ready=false;
      for(let i=0;i<80;i++){
        const r=await fetch(dir+"prepare",{method:"POST",headers:{Origin:webOrigin}});
        if(r.status===200){ready=true;break;}
        assert.equal(r.status,202,await r.text());await wait(100);
      }
      assert.ok(ready);
      const list=await(await fetch(dir+"track-video.m3u8")).text();
      const file=list.split(/\r?\n/).find(line=>line.endsWith(".m4s"));
      const partial=await fetch(dir+file,{headers:{Range:"bytes=0-1"}});
      assert.equal(partial.status,206);
      assert.match(partial.headers.get("content-range"),/^bytes 0-1\/\d+$/);
      assert.equal((await partial.arrayBuffer()).byteLength,2);
      const result=await exec("ffprobe",["-v","error","-show_entries","stream=codec_name","-of","json",dir+"index.m3u8"]);
      const streams=JSON.parse(result.stdout).streams;
      assert.ok(streams.some(x=>x.codec_name==="aac")&&streams.some(x=>x.codec_name==="h264"));
    });
  }finally{await rm(workspace,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
});
test("users supply only an approved manifest for their own authenticated request",async()=>{
  const config=loadConfig({origins:[webOrigin],sources:[{name:"Nuve+",clientManifestHost:"plus.nuvehub.app",
    hosts:["plus.nuvehub.app","media.example.org"]}]});
  const requests=[];
  const upstream=async url=>{
    requests.push(url);
    return {url:new URL(url),headers:{},status:200,stream:Readable.from([Buffer.from(JSON.stringify({streams:[{url:upstreamVideo}]}))])};
  };
  await withServer(config,upstream,async base=>{
    const resolve=(providers,secret=token)=>fetch(base+"/v1/resolve",{method:"POST",
      headers:{Origin:webOrigin,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
      body:JSON.stringify({profile,key:"movie:33",id:"tt1234567",providers})});
    assert.equal((await resolve([{manifest:"https://plus.nuvehub.app/my-account/manifest.json"}],"bad")).status,401);
    assert.equal((await(await resolve([{manifest:"https://evil.example/manifest.json"}])).json()).sources.length,0);
    assert.equal(requests.length,0);
    const result=await(await resolve([{manifest:"https://plus.nuvehub.app/my-account/manifest.json"}])).json();
    assert.equal(result.sources.length,1);
    assert.equal(requests.length,1);
    assert.match(requests[0],/^https:\/\/plus\.nuvehub\.app\/my-account\/stream\/movie\/tt1234567\.json$/);
    assert.doesNotMatch(JSON.stringify(result),/my-account/);
    assert.equal((await(await resolve([])).json()).sources.length,0);
  });
});
test("hybrid proxy relays only a bounded range from an authorized session",async()=>{
  const config=loadConfig({origins:[webOrigin],clientRemux:true,sources:[{name:"Example",profiles:[profile],
    hosts:["media.example.org"],items:{"movie:33":[{url:upstreamVideo,mode:"file"}]}}]});
  const upstream=async(url,policy,options)=>{
    assert.equal(options.range,"bytes=0-1");
    return {url:new URL(url),headers:{"content-range":"bytes 0-1/10000000","content-length":"2"},status:206,stream:Readable.from([Buffer.from([1,2])])};
  };
  await withServer(config,upstream,async base=>{
    const {sources:[source]}=await(await resolveSource(base,"movie:33")).json();
    assert.equal(source.clientRemux,true);
    const raw=base+source.path.replace("index.m3u8","raw");
    const r=await fetch(raw,{headers:{Range:"bytes=0-1"}});
    assert.equal(r.status,206);
    assert.equal(r.headers.get("content-range"),"bytes 0-1/10000000");
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()),Uint8Array.from([1,2]));
    assert.equal((await fetch(raw,{headers:{Range:"bytes=0-9999999"}})).status,416);
    assert.equal((await fetch(raw)).status,416);
  });
});

test("streaming delivers a fast provider before a slow provider and retains its lease",async()=>{
  const config=loadConfig({origins:[webOrigin],sources:[
    {name:"Fast",profiles:[profile],hosts:["media.example.org"],items:{"movie:33":[{url:upstreamVideo}]}},
    {name:"Slow",clientManifestHost:"plus.nuvehub.app",hosts:["plus.nuvehub.app","media.example.org"]}
  ]});
  let release;const blocked=new Promise(resolve=>{release=resolve;});
  const upstream=async url=>{
    await blocked;
    return {url:new URL(url),headers:{},status:200,stream:Readable.from([Buffer.from(JSON.stringify({streams:[{url:"https://media.example.org/other.mp4"}]}))])};
  };
  await withServer(config,upstream,async base=>{
    try{
      const response=await fetch(base+"/v1/resolve",{method:"POST",headers:{Origin:webOrigin,Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/x-ndjson"},body:JSON.stringify({profile,key:"movie:33",id:"tt1234567",providers:[{manifest:"https://plus.nuvehub.app/my-account/manifest.json"}]})});
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      const first=await reader.read();const early=JSON.parse(first.value.trim());
      assert.equal(early.done,false);assert.equal(early.sources[0].name,"Fast");
      release();let tail="";while(true){const part=await reader.read();if(part.done)break;tail+=part.value;}
      const final=JSON.parse(tail.trim().split("\n").at(-1));assert.equal(final.done,true);assert.equal(final.sources.length,2);assert.equal(final.sources.find(source=>source.name==="Fast").id,early.sources[0].id);
    }finally{release();}
  });
});

test("catalog relay exposes only public metadata routes to the approved web origin",async()=>{
  const requests=[];
  const config=loadConfig({origins:[webOrigin],sources:[]});
  const server=mediaGateway(config,{catalogFetch:async (url,options)=>{
    requests.push([String(url),options]);return Response.json({results:[{id:1}],total_pages:8});
  }});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const base=`http://127.0.0.1:${server.address().port}/v1/catalog`;
  try{
    assert.equal((await fetch(base+"?path=discover%2Ftv",{headers:{Origin:"https://evil.example"}})).status,403);
    assert.equal((await fetch(base+"?path=https%3A%2F%2Fevil.example",{headers:{Origin:webOrigin}})).status,400);
    assert.equal((await fetch(base+"?path=discover%2Fmovie&token=secret",{headers:{Origin:webOrigin}})).status,400);
    const response=await fetch(base+"?path=discover%2Ftv&watch_region=MX&page=2",{headers:{Origin:webOrigin}});
    assert.equal(response.status,200);assert.equal(response.headers.get("access-control-allow-origin"),webOrigin);
    assert.equal((await response.json()).total_pages,8);assert.equal(requests.length,1);
    const target=new URL(requests[0][0]);assert.equal(target.hostname,"simmoxdguvnigzulgpbf.supabase.co");assert.equal(target.searchParams.get("source"),"tmdb");assert.equal(target.searchParams.get("page"),"2");assert.equal(requests[0][1].redirect,"error");
  }finally{await new Promise(resolve=>server.close(resolve));}
});
