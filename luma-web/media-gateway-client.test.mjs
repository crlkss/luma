import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {mediaGatewayClient} from "./media-gateway-client.ts";

const app=new URL("https://app.example.org/luma/");
const gateway="https://media.example.org";
const id="a".repeat(48);
const mediaPath=`/v1/media/${id}/index.m3u8`;
const session={profile:"00000000-0000-0000-0000-000000000001",token:"b".repeat(48)};
const query={key:"tv:45:1:2",type:"tv",tmdbId:45,imdb:"tt1234567",season:1,episode:2};
const signal=new AbortController().signal;

test("the installed web app reads the deployment configuration and prepares a compatible source",async()=>{
  const requests=[];
  const client=mediaGatewayClient(async (address,options)=>{
    requests.push([String(address),options]);
    if(requests.length===1)return Response.json({origin:gateway});
    if(requests.length===2)return Response.json({sources:[
      {id,path:mediaPath,name:"Biblioteca",prepare:true},
      {id,path:mediaPath.replace(id,"c".repeat(48)),name:"Respuesta inválida"},
      {id,path:"https://untrusted.example/test",name:"Respuesta inválida"},
    ]});
    if(String(address).endsWith("index.m3u8"))return new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvideo.m3u8");
    if(String(address).endsWith("video.m3u8"))return new Response("#EXTM3U\n#EXTINF:2,\nseg.m4s");
    if(String(address).endsWith("seg.m4s")){
      assert.equal(options.headers.Range,"bytes=0-1");
      return new Response(new Uint8Array(2),{status:206,headers:{"Content-Range":"bytes 0-1/1000"}});
    }
    return Response.json({ready:true});
  },app);
  const {sources}=await client.managedSources(query,session,signal);
  assert.equal(sources.length,1);
  assert.equal(sources[0].webPlayback,"compat-hls");
  const file=await client.prepareGatewaySource(sources[0],signal);
  assert.deepEqual(file,{url:gateway+mediaPath,type:"application/x-mpegURL"});
  assert.deepEqual(requests.map(([url])=>url),[
    app.href+"media-gateway.json",gateway+"/v1/resolve",gateway+mediaPath.replace("index.m3u8","prepare"),
    gateway+mediaPath,gateway+mediaPath.replace("index.m3u8","video.m3u8"),gateway+mediaPath.replace("index.m3u8","seg.m4s"),
  ]);
  assert.equal(requests[0][1].mode,"same-origin");
  assert.equal(requests[0][1].headers,undefined);
  assert.equal(requests[1][1].redirect,"error");
  assert.equal(requests[1][1].referrerPolicy,"strict-origin");
  assert.equal(requests[1][1].headers.Authorization,"Bearer "+session.token);
  const {viewer,...body}=JSON.parse(requests[1][1].body);
  assert.match(viewer,/^[0-9a-f-]{36}$/);
  assert.deepEqual(body,{
    profile:session.profile,key:query.key,id:"tt1234567:1:2",tmdb:"tmdb:45:1:2",
  });
  assert.equal(requests[2][1].headers,undefined);
});

test("an unconfigured app or an insecure gateway never receives a profile token",async()=>{
  for(const origin of [null,"http://media.example.org","https://media.example.org/anything","https://user@media.example.org"]){
    let calls=0;
    const client=mediaGatewayClient(async (_address,options)=>{
      calls++;
      assert.equal(options.headers,undefined);
      return Response.json({origin});
    },app);
    await assert.rejects(client.managedSources(query,session,signal),/PROXY-CONFIG/);
    assert.equal(calls,1);
  }
});

test("a private link must match the approved gateway and invitation",async()=>{
  const code="c".repeat(48);
  const inviteHash=createHash("sha256").update(code+"\n"+gateway).digest("hex");
  const requests=[];
  const fetcher=async (url,options)=>{
    requests.push(String(url));
    if(String(url)===app.href+"media-gateway.json")return Response.json({inviteHash});
    assert.equal(options.headers["X-Luma-Access"],code);
    assert.equal(options.headers.Authorization,"Bearer "+session.token);
    return Response.json({sources:[]});
  };
  const wrong=mediaGatewayClient(fetcher,app,undefined,()=>({origin:"https://other.example.org",code}));
  await assert.rejects(wrong.managedSources(query,session,signal),/PROXY-CONFIG/);
  assert.deepEqual(requests.splice(0),[app.href+"media-gateway.json"]);
  const intended=mediaGatewayClient(fetcher,app,undefined,()=>({origin:gateway,code}));
  assert.equal(await intended.connect(signal),gateway);
  await intended.managedSources(query,session,signal);
  assert.deepEqual(requests,[app.href+"media-gateway.json",gateway+"/v1/resolve"]);
});

test("a blocked HTTPS request identifies the proxy connection in the playback diagnosis",async()=>{
  const client=mediaGatewayClient(async()=>{throw new TypeError("Load failed");},app,gateway);
  await assert.rejects(client.managedSources(query,session,signal),/PROXY-RED/);
});
test("private invitation can be pasted in the installed app and verified without transmitting credentials",async()=>{
  const code="c".repeat(48),inviteHash=createHash("sha256").update(code+"\n"+gateway).digest("hex");
  const calls=[];
  const client=mediaGatewayClient(async (url,options)=>{
    calls.push(String(url));
    assert.equal(options.headers,undefined);
    if(String(url)===app.href+"media-gateway.json")return Response.json({inviteHash});
    assert.equal(String(url),gateway+"/health");
    return Response.json({ready:true});
  },app,undefined,()=>undefined,()=>{});
  const link=app.href+"#"+new URLSearchParams({origen:gateway,proxy:code});
  assert.equal(await client.importInvite(link,signal),gateway);
  assert.deepEqual(calls,[app.href+"media-gateway.json",gateway+"/health"]);
  await assert.rejects(client.importInvite("https://wrong.example/#proxy="+code,signal),/enlace privado/);
});
