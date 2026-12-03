import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {setTimeout as wait} from "node:timers/promises";
import {createRequire} from "node:module";
import {ConfiguredProvider,DirectProvider,normalizeAddonStream} from "../lib/providers";
import {open} from "../lib/http-health.cjs";
import {retryAfter} from "../lib/security";
const require=createRequire(import.meta.url);

const cfg={id:"catalog-fixture",kind:"catalog-http" as const,name:"Local catalog",enabled:true,priority:1,url:"http://127.0.0.1"};
test("configured HTTP catalog gets Wano's verified numbering, year and aliases independently of Stremio",async()=>{
 let query:URLSearchParams|undefined;
 const server=createServer((req,res)=>{
   query=new URL(req.url!,"http://local").searchParams;
   res.end(JSON.stringify({key:query.get("key"),streams:[{resourceId:"wan-1000",url:cfg.url+"/film.mkv",format:"mkv",
     languages:["ja","es-419"],quality:1080,requestHeaders:{"x-media-access":"fixture"}}]}));
 });
 await new Promise<void>(yes=>server.listen(0,"127.0.0.1",yes));
 try{
   const origin="http://127.0.0.1:"+(server.address() as import("node:net").AddressInfo).port;
   const numbering={season:21,episode:1000,absolute:1000,ordinal:109,titles:["ワンピース"],arcs:[],providers:[]};
   const rows=await new ConfiguredProvider({...cfg,url:origin}).resolve({
     key:"tv:37854:21:1000",type:"tv",title:"One Piece",year:1999,season:21,episode:1000,alternateTitles:["One Piece Wano"],
     numbering:{pending:Promise.resolve(numbering)},
   });
   assert.equal(query!.get("absolute"),"1000");
   assert.equal(query!.get("year"),"1999");
   assert.equal(query!.get("season"),"21");
   assert.equal(query!.get("episode"),"1000");
   assert.deepEqual(query!.getAll("alias"),["One Piece Wano","ワンピース"]);
   assert.equal(rows[0].http!.resourceId,"wan-1000");
   assert.deepEqual(rows[0].languages,["ja","es-419"]);
   assert.equal(rows[0].quality,1080);
 }finally{server.closeAllConnections();await new Promise<void>(yes=>server.close(()=>yes()));}
});

test("direct and Stremio adapters retain their own resource identity",async()=>{
 const direct=new DirectProvider({...cfg,kind:"direct",mediaKey:"movie:15",url:cfg.url+"/film.mp4"});
 assert.deepEqual(await direct.resolve({key:"movie:16",type:"movie"}),[]);
 const [own]=await direct.resolve({key:"movie:15",type:"movie"});
 assert.equal(own.http!.resourceId,cfg.id);
 const [addon]=normalizeAddonStream({id:"public-item",url:"https://example.invalid/index.m3u8",
   behaviorHints:{proxyHeaders:{request:{Referer:"https://example.invalid/"}}}},{...cfg,kind:"stremio",id:"addon-fixture"},0);
 assert.equal(addon.http!.providerId,"addon-fixture");
 assert.equal(addon.http!.format,"hls");
 assert.equal(addon.http!.access.allowPrivate,false);
 assert.equal(addon.http!.requestHeaders.referer,"https://example.invalid/");
});

test("SQLite remembers a verified resource across signed URL changes without storing URLs",()=>{
 let now=1_800_000_000_000;
 const store=open(":memory:",{now:()=>now});
 try{
   const [a]=normalizeAddonStream({id:"stable",url:"https://example.invalid/movie?signature=old",expiresAt:now+15000},cfg,0);
   const [b]=normalizeAddonStream({id:"stable",url:"https://example.invalid/movie?signature=new"},cfg,0);
   store.record("movie:1",a,{state:"available",format:"mkv",range:"random-access"});
   assert.equal(store.known("movie:1",b)?.state,"available");
   assert.equal(store.known("movie:1",b)?.verified_at,now);
   assert.equal(store.known("movie:2",b),undefined);
   now+=15001;
   assert.equal(store.known("movie:1",b),undefined);
   store.observe(cfg.id,"verify","temporary");
   store.observe(cfg.id,"verify","temporary");
   assert.equal(store.state(cfg.id,"verify")?.wait_until,0);
   store.observe(cfg.id,"verify","temporary");
   assert.ok(store.state(cfg.id,"verify")!.wait_until>now);
   store.observe("recovering","search","rate",{retryMs:retryAfter("80")});
   assert.equal(store.state("recovering","search")!.wait_until,now+80000);
   store.observe("restricted","search","access");
   assert.equal(store.state("restricted","search")!.wait_until,0);
   store.metric(cfg.id,"won",{format:"hls"});
   assert.equal((store.snapshot() as any).metrics[0].count,1);
 }finally{store.close();}
});

test("a late HTTP source retains capacity after a full list of peers",async()=>{
 const {start}=require("../desktop/app/startup-race.cjs");
 const peers=Array.from({length:16},(_,i)=>({kind:"torrent",url:"magnet:"+i,infoHash:(i+1).toString(16).padStart(40,"0")}));
 const http={kind:"hls",url:"https://example.invalid/show"};
 const race=start({position:{source:peers[0],audioLanguage:"es-419"},resolvePeer:(_source:unknown,signal:AbortSignal)=>wait(4000,null,{signal}),
   inspect:async()=>({streams:[{codec_type:"video",height:1080},{codec_type:"audio",tags:{language:"es-419"}}]})});
 race.add(peers);
 await wait(5);
 race.add([http]);race.seal();
 assert.equal((await race.result).source,http);
});

test("only opted-in HTTP catalogs may refresh their exact resource at the configured endpoint",async()=>{
  const reads:string[][]=[];
  let mismatch=false;
  const server=createServer((req,res)=>{
    const u=new URL(req.url!,"http://local");
    reads.push([u.pathname,u.searchParams.get("key")||"",u.searchParams.get("refresh")||"",u.searchParams.get("resource")||""]);
    res.end(JSON.stringify({key:u.searchParams.get("key"),renewal:"catalog-resolve-v1",streams:[{
      resourceId:mismatch?"other":"stable-id",url:"https://example.invalid/media.mp4?fixture=rotated",format:"mp4",
    }]}));
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const url="http://127.0.0.1:"+(server.address() as import("node:net").AddressInfo).port+"/catalog";
    const config={...cfg,url};
    const provider=new ConfiguredProvider(config);
    const original=await provider.resolve({key:"movie:22",type:"movie"});
    assert.equal(original[0].http?.renewal,"catalog-resolve-v1");
    const renewed=await provider.renew("movie:22","stable-id",AbortSignal.timeout(2000));
    assert.equal(renewed?.http?.resourceId,"stable-id");
    assert.deepEqual(reads[1],["/catalog","movie:22","1","stable-id"]);
    mismatch=true;
    assert.equal(await provider.renew("movie:22","stable-id",AbortSignal.timeout(2000)),null);
    assert.equal(await new ConfiguredProvider({...config,enabled:false}).renew("movie:22","stable-id",AbortSignal.timeout(2000)),null);
    assert.equal(reads.length,3);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
