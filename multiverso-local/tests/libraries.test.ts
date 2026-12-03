import assert from "node:assert/strict";
import {mkdtempSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {test} from "node:test";
import {NextRequest} from "next/server";
import {db} from "../lib/db";
import {plexSources, savePlex} from "../lib/plex";
import {GET as openPlex} from "../app/api/plex-playback/route";
import {POST} from "../app/api/[...path]/route";

process.env.MULTIVERSO_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),"luma-libraries-"));

test("Plex matches exact access, forwards range privately and rejects changed part paths", async ()=>{
  const token="SamplePlexToken123", original=globalThis.fetch;
  const calls:string[]=[];
  globalThis.fetch=async (input,init)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,"https://plex.example.invalid");
    const headers=new Headers(init?.headers);
    assert.equal(headers.get("x-plex-token"),token);
    assert.equal(init?.redirect,"error");
    calls.push(url.pathname);
    switch(url.pathname){
      case "/library/sections":return Response.json({MediaContainer:{Directory:[{key:"1"}]}});
      case "/hubs/search":return Response.json({MediaContainer:{Hub:[{Metadata:[
        {ratingKey:"11",type:"show",title:"La serie",year:2020,Guid:[{id:"tmdb://81"}]},
        {ratingKey:"99",type:"show",title:"La serie",year:2020,Guid:[{id:"tmdb://99"}]},
      ]}]}});
      case "/library/metadata/11/children":return Response.json({MediaContainer:{Metadata:[{ratingKey:"12",type:"season",index:2}]}});
      case "/library/metadata/12/children":return Response.json({MediaContainer:{Metadata:[
        {ratingKey:"13",type:"episode",parentIndex:2,index:7}, {ratingKey:"14",type:"episode",parentIndex:3,index:7},
      ]}});
      case "/library/metadata/13":return Response.json({MediaContainer:{Metadata:[{ratingKey:"13",type:"episode",Media:[
        {height:1080,Part:[{key:"/library/parts/4/755/file.mkv",size:1050,Stream:[{streamType:2,languageTag:"es-419"},{streamType:2,languageTag:"ja"}]}]},
        {height:2160,Part:[{key:"https://example.invalid/library/parts/6/755/file.mkv"}]},
      ]}]}});
      case "/library/parts/4/755/file.mkv":
        assert.equal(headers.get("range"),"bytes=16-31");
        return new Response(new Uint8Array(16),{status:206,headers:{"Content-Type":"video/x-matroska","Content-Range":"bytes 16-31/1050"}});
      default:throw new Error("Petición inesperada");
    }
  };
  try{
    await savePlex("https://plex.example.invalid",token);
    const sources=await plexSources({type:"tv",key:"tv:81:2:7",title:"La serie",year:2020,season:2,episode:7},"http://127.0.0.1");
    assert.equal(sources.length,1);
    assert.deepEqual(sources[0].languages,["es-419","ja"]);
    assert.equal(sources[0].quality,1080);
    assert.ok(!JSON.stringify(sources).includes(token));
    const privateMedia=await openPlex(new Request(sources[0].url,{headers:{Range:"bytes=16-31"}}));
    assert.equal(privateMedia.status,206);
    await privateMedia.arrayBuffer();
    assert.equal((await openPlex(new Request(sources[0].url.replace("file.mkv","redacted.mkv")))).status,403);
    assert.equal(calls.filter(item=>item.includes("/parts/")).length,1);
  }finally{globalThis.fetch=original;}
});

test("playback facts stay in the profile sync outbox and survive a save without metrics", async ()=>{
  db().prepare("INSERT INTO cloud_profiles(id,locked) VALUES('sample',0)").run();
  const media={id:77,type:"movie",title:"Prueba",overview:"",poster:"",backdrop:"",rating:0,year:"2008"};
  const record={profile:"sample",key:"movie:77",seconds:3,duration:10,media};
  const playback={transport:"http",width:1920,height:1080,codec:"h264",audio:["es-419","en"],subtitles:["es"]};
  const save=(body:object)=>POST(new NextRequest("http://127.0.0.1/api/progress",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
  }));
  assert.equal((await save({...record,playback:{...playback,url:"https://sensitive.invalid",token:"not-for-sync"}})).status,200);
  assert.equal((await save({...record,seconds:8})).status,200);
  const row=db().prepare("SELECT data FROM cloud_outbox WHERE namespace='progress:sample'").get();
  const outgoing=JSON.parse(String(row?.data));
  assert.equal(outgoing.seconds,8);
  assert.deepEqual(outgoing.playback,playback);
  assert.equal(outgoing.playback.url,undefined);
});
