import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {sonarrSubtitles,readSonarrSubtitle} from "../lib/sonarr-subtitles";

test("Sonarr pairs sidecars by exact episode and media file and isolates the configured library",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"prisma-sonarr-test-"));
 for(const [name,value] of Object.entries({
   SONARR_URL:"http://localhost:8989",
   SONARR_API_KEY:"fake-test-only",
   SONARR_SUBTITLE_ROOT:root,
   SONARR_SUBTITLE_PATH_PREFIX:"/series",
 }))process.env[name]=value;
 try{
   const caption="1\n00:00:01,000 --> 00:00:02,000\nHola";
   await Promise.all([
     writeFile(path.join(root,"Episode 1.mkv"),"controlled fixture"),
     writeFile(path.join(root,"Episode 1.es-MX.srt"),caption),
     writeFile(path.join(root,"Episode 1.es-ES.forced.srt"),caption),
     writeFile(path.join(root,"Episode 10.es.srt"),caption),
   ]);
   t.mock.method(globalThis,"fetch",async (input:URL,init?:RequestInit)=>{
     assert.equal(init?.redirect,"error");
     assert.equal(new Headers(init?.headers).get("X-Api-Key"),"fake-test-only");
     if(input.pathname.endsWith("/series"))return Response.json([{id:12,imdbId:"tt42"}]);
     if(input.pathname.endsWith("/episode")){
       assert.equal(input.searchParams.get("seriesId"),"12");
       return Response.json([{seasonNumber:1,episodeNumber:1,episodeFileId:3},{seasonNumber:1,episodeNumber:2,episodeFileId:4}]);
     }
     return Response.json({seriesId:12,path:input.pathname.endsWith("/3")?"/series/Episode 1.mkv":"/series/../outside.mkv"});
   });
   const signal=AbortSignal.timeout(1000);
   const list=await sonarrSubtitles("tt42",1,1,signal);
   assert.equal(list.length,2);
   const latin=list.find(item=>item.language==="es-419");
   assert.ok(latin);
   assert.match(await readSonarrSubtitle(latin.id)||"",/^WEBVTT/);
   assert.equal(list.find(item=>item.language==="es-ES")?.forced,true);
   assert.deepEqual(await sonarrSubtitles("tt42",1,2,signal),[]);
   assert.deepEqual(await sonarrSubtitles("tt42",1,10,signal),[]);
   assert.equal(await readSonarrSubtitle("upstream/path"),undefined);
 }finally{
   for(const key of ["SONARR_URL","SONARR_API_KEY","SONARR_SUBTITLE_ROOT","SONARR_SUBTITLE_PATH_PREFIX"])delete process.env[key];
   await rm(root,{recursive:true,force:true});
 }
});
