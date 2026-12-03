import assert from "node:assert/strict";
import {test} from "node:test";
import {rankSubtitleCandidates} from "../lib/subtitles";
import {findSpanishSubtitle,spanishTrack} from "../components/automatic-subtitles";

test("provisional choice prioritizes the verified file hash, language and full release metadata",()=>{
 const candidates=[
   {id:1,language:"es-419",release:"4K forced",downloads:9999},
   {id:2,language:"es-ES",hashMatch:true},
   {id:3,language:"es-419",release:"Title Season 02 WEB",fileName:"full.srt",fps:25},
   {id:4,language:"es-MX",hashMatch:true,fileName:"episode.vtt"},
 ];
 const ranked=rankSubtitleCandidates(candidates,"es-419",{name:"Title Season 02 WEB",fps:25});
 assert.deepEqual(ranked.map(item=>item.id),[4,3,1]);
});

test("automatic Spanish selection skips signs-only and respects the preferred variant",()=>{
 const tracks=[
   {id:1,lang:"en",title:"English"},
   {id:2,lang:"es-419",title:"Latino forced"},
   {id:3,lang:"spa",title:"Castellano"},
   {id:4,lang:"es-MX",title:"Español latino"},
 ];
 assert.equal(spanishTrack(tracks,"es-419")?.id,4);
 assert.equal(spanishTrack(tracks.slice(0,3),"es-419")?.id,3);
});

test("automatic download tries another Spanish variant if the first file is unavailable",async t=>{
 const downloaded:number[]=[];
 t.mock.method(globalThis,"fetch",async (url:string,options?:RequestInit)=>{
   if(options?.method!=="POST"){
     assert.match(url,/season=21&episode=1000/);
     assert.match(url,/languages=es%2Ces-419%2Ces-ES/);
     return Response.json({items:[
       {id:1,language:"en",hashMatch:true},
       {id:2,language:"es-419"},
       {id:3,language:"es-ES"},
     ]});
   }
   const {id}=JSON.parse(String(options.body));
   downloaded.push(id);
   return id===2?new Response(null,{status:404}):new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola");
 });
 const match=await findSpanishSubtitle({imdb:"tt0388629",playKey:"tv:37854:21:1000",
   preferred:"es-419",signal:new AbortController().signal});
 assert.deepEqual(downloaded,[2,3]);
 assert.equal(match?.candidate.language,"es-ES");
});


test("Spanish fallback keeps one same-language contender without downloading it before a mismatch",async t=>{
 const downloaded:number[]=[];
 t.mock.method(globalThis,"fetch",async (url:string,options?:RequestInit)=>{
   if(options?.method!=="POST")return Response.json({items:[
     {id:1,language:"es-MX",hashMatch:true,release:"Web A"},
     {id:2,language:"es-419",release:"Web B"},
     {id:3,language:"es-ES",release:"Blu-ray"},
     {id:4,language:"es-419",release:"Signs only forced"},
   ]});
   const {id}=JSON.parse(String(options.body));
   downloaded.push(id);
   return new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola");
 });
 const signal=new AbortController().signal;
 const match=await findSpanishSubtitle({imdb:"tt0388629",playKey:"movie:55",preferred:"es-419",signal});
 assert.equal(match?.candidate.id,1);
 assert.equal(match?.alternative?.id,2);
 assert.deepEqual(downloaded,[1]);
 assert.equal(spanishTrack([{lang:"es-MX",id:1},{lang:"es-MX",id:2,selected:true}],"es-419")?.id,2);
});
