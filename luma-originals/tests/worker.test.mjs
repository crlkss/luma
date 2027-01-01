import {test} from "node:test";
import assert from "node:assert/strict";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {fileURLToPath} from "node:url";
import {parseRange} from "../src/worker.mjs";
const addonToken="a".repeat(64),signingKey="b".repeat(64),key="media/"+"c".repeat(64)+".mp4";

test("range parser handles prefixes, suffixes and invalid requests",()=>{
 assert.deepEqual(parseRange("bytes=0-1",10),{start:0,end:1,length:2});
 assert.deepEqual(parseRange("bytes=-3",10),{start:7,end:9,length:3});
 assert.deepEqual(parseRange("bytes=8-500",10),{start:8,end:9,length:2});
 assert.deepEqual(parseRange("bytes=5-",10),{start:5,end:9,length:5});
 for(const range of ["bytes=10-","bytes=-0","bytes=4-2","bytes=0-1,3-4","bytes=9999999999999999-"])assert.equal(parseRange(range,10),false);
});
test("private R2 worker serves signed media ranges and validates catalog and lease",async()=>{
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:fileURLToPath(new URL("../src/worker.mjs",import.meta.url)),compatibilityDate:"2026-12-31",bindings:{ADDON_TOKEN:addonToken,MEDIA_SIGNING_KEY:signingKey},r2Buckets:["LIBRARY"]}));
 try{
  const bucket=await mf.getR2Bucket("LIBRARY");
  await bucket.put(key,"0123456789",{httpMetadata:{contentType:"video/mp4"}});
  await bucket.put("catalog/movie/tmdb:42.json",JSON.stringify({authorized:true,editions:[{key,filename:"test.mp4",quality:"720p",languages:["es"]}]}));
  const request=(path,init)=>mf.dispatchFetch(new URL(path,"https://library.example.test").href,init);
  assert.equal((await request("/health")).status,200);
  assert.equal((await request("/addon/wrong/manifest.json")).status,404);
  const manifest=await (await request(`/addon/${addonToken}/manifest.json`)).json();assert.equal(manifest.name,"Luma Originals");
  assert.deepEqual(await (await request(`/addon/${addonToken}/stream/movie/tmdb:99.json`)).json(),{streams:[]});
  const result=await (await request(`/addon/${addonToken}/stream/movie/tmdb:42.json`)).json();assert.equal(result.streams.length,1);
  const url=result.streams[0].url;assert.ok(!url.includes(addonToken));
  let r=await request(url,{method:"HEAD"});assert.equal(r.status,200);assert.equal(r.headers.get("content-length"),"10");assert.equal(r.headers.get("accept-ranges"),"bytes");
  r=await request(url,{headers:{Range:"bytes=0-1"}});assert.equal(r.status,206);assert.equal(r.headers.get("Content-Range"),"bytes 0-1/10");assert.equal(await r.text(),"01");
  r=await request(url,{headers:{Range:"bytes=0-1"}});assert.equal(r.status,206);assert.equal(r.headers.get("X-Luma-Cache"),"HIT");assert.equal(await r.text(),"01");
  r=await request(url,{headers:{Range:"bytes=-3"}});assert.equal(r.status,206);assert.equal(await r.text(),"789");
  r=await request(url,{headers:{Range:"bytes=10-"}});assert.equal(r.status,416);assert.equal(r.headers.get("Content-Range"),"bytes */10");
  r=await request(url,{headers:{Range:"bytes=3-5","If-Range":"\"wrong\""}});assert.equal(r.status,200);assert.equal(await r.text(),"0123456789");
  r=await request(url);assert.equal(r.status,200);const tag=r.headers.get("ETag");await r.text();
  assert.equal((await request(url,{headers:{"If-None-Match":tag}})).status,304);
  const tampered=new URL(url);tampered.searchParams.set("signature","d".repeat(64));assert.equal((await request(tampered)).status,403);
  await bucket.delete(key);assert.equal((await request(url)).status,404);
 }finally{await mf.dispose();}
});
