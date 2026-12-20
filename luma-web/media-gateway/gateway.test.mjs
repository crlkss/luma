import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Readable} from "node:stream";
import {setTimeout as wait} from "node:timers/promises";
import {promisify} from "node:util";
import {once} from "node:events";
import {test} from "node:test";
import {loadConfig,mediaGateway} from "./server.mjs";
import {publicAddress,sourceUrl} from "./upstream.mjs";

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
  assert.throws(()=>sourceUrl("https://other.example.org/video.mp4",policy),/ORIGEN_NO_AUTORIZADO/);
  assert.throws(()=>sourceUrl("http://media.example.org/video.mp4",policy),/ORIGEN_REQUIERE_HTTPS/);
  const upgraded=sourceUrl("http://media.example.org/video.mp4?signature=test",{
    ...policy,upgradeHttp:new Set(["media.example.org"]),
  });
  assert.equal(upgraded.href,"https://media.example.org/video.mp4?signature=test");
  assert.throws(()=>sourceUrl("https://media.example.org:8080/video.mp4",policy),/ORIGEN_NO_AUTORIZADO/);
});

test("gateway authorizes media sessions, rewrites HLS and returns honest ranges",async()=>{
  const contents=Buffer.from("0123456789");
  const config=loadConfig({origins:[webOrigin],sources:[{name:"Test HLS",profiles:[profile],
    hosts:["media.example.org","cdn.example.org"],items:{"movie:32":[{url:upstreamVideo,headers:{Authorization:"Bearer private-origin"},mode:"hls"}]}}]});
  function upstream(url,_policy,options){
    if(url===upstreamVideo){
      assert.equal(options.headers.authorization,"Bearer private-origin");
      return {stream:Readable.from([Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg.ts?token=private-cdn\n#EXT-X-ENDLIST")]),
        url:new URL("https://cdn.example.org/path/manifest.txt?token=private-cdn"),status:200,headers:{}};
    }
    assert.equal(url,"https://cdn.example.org/path/seg.ts?token=private-cdn");
    assert.equal(options.headers,undefined);
    return {stream:Readable.from([contents]),url:new URL(url),status:200,
      headers:{"content-type":"video/mp2t","content-length":String(contents.length)}};
  }
  await withServer(config,upstream,async base=>{
    assert.equal((await resolveSource(base,"movie:32",webOrigin,"bad")).status,401);
    assert.equal((await resolveSource(base,"movie:32","https://unapproved.example",token)).status,403);
    const response=await resolveSource(base,"movie:32");
    assert.equal(response.status,200);
    assert.equal(response.headers.get("access-control-allow-origin"),webOrigin);
    const {sources:[source]}=await response.json();
    const manifest=await fetch(base+source.path);
    const text=await manifest.text();
    assert.equal(manifest.status,200);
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

test("the local gateway requires an invitation as well as a valid profile",async()=>{
  const code="b".repeat(48);
  const config=loadConfig({origins:[webOrigin],accessHash:createHash("sha256").update(code).digest("hex")});
  await withServer(config,undefined,async base=>{
    async function resolveWith(code,authorization=token){
      return fetch(base+"/v1/resolve",{method:"POST",headers:{Origin:webOrigin,Authorization:"Bearer "+authorization,
        "Content-Type":"application/json",...(code?{"X-Luma-Access":code}:{})},
        body:JSON.stringify({key:"movie:1",profile})});
    }
    const noInvite=await resolveWith();
    assert.equal(noInvite.status,403);
    assert.equal((await noInvite.json()).code,"INVITACION_REQUERIDA");
    assert.equal((await resolveWith(code,"c".repeat(48))).status,401);
    assert.equal((await resolveWith(code)).status,200);
    const preflight=await fetch(base+"/v1/resolve",{method:"OPTIONS",headers:{
      Origin:webOrigin,"Access-Control-Request-Private-Network":"true",
    }});
    assert.equal(preflight.headers.get("access-control-allow-private-network"),"true");
  });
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
      if(options.range)assert.equal(options.range,"bytes=0-2047");
      else fileReads++;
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
  }finally{await rm(workspace,{recursive:true,force:true});}
});

test("an authorized addon can resolve an episode by TMDB when IMDb has no sources",async()=>{
  const config=loadConfig({origins:[webOrigin],sources:[{name:"Test addon",profiles:[profile],
    hosts:["media.example.org"],manifest:"https://media.example.org/installation/manifest.json"}]});
  const paths=[];
  function upstream(address){
    const url=new URL(address);
    paths.push(url.pathname);
    const streams=url.pathname.endsWith("/tmdb:45:1:2.json")?[{url:"https://media.example.org/playlist.m3u8"}]:[];
    return {stream:Readable.from([Buffer.from(JSON.stringify({streams}))]),url,status:200,headers:{}};
  }
  await withServer(config,upstream,async base=>{
    const response=await resolveSource(base,"tv:45:1:2",webOrigin,token,{
      id:"tt1234567:1:2",tmdb:"tmdb:45:1:2",
    });
    assert.equal(response.status,200);
    const reply=await response.json();
    assert.equal(reply.sources.length,1);
    assert.equal(reply.sources[0].prepare,false);
    assert.deepEqual(paths,[
      "/installation/stream/series/tt1234567:1:2.json","/installation/stream/series/tmdb:45:1:2.json",
    ]);
  });
});

async function withServer(config,upstream,run){
  const server=mediaGateway(config,{upstream,checkProfile:async (who,secret)=>who===profile&&secret===token});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try{await run(`http://127.0.0.1:${server.address().port}`);}
  finally{await new Promise(resolve=>server.close(resolve));}
}

function resolveSource(base,key,origin=webOrigin,secret=token,identifiers){
  return fetch(base+"/v1/resolve",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+secret,"Content-Type":"application/json"},
    body:JSON.stringify({key,profile,...identifiers})});
}
