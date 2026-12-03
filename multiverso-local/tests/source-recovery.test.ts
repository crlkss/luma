import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {test} from "node:test";
import {GET} from "../app/api/jellyfin-playback/route";
import {jellyfinSources} from "../lib/jellyfin-playback";
import {compareSources,preferredRecoverySource} from "../lib/source-ranking";
import type {Source} from "../lib/types";

const source=(id:string,patch:Partial<Source>={}):Source=>({id,provider:id,name:"1080p",kind:"http",url:"https://example.org/"+id,priority:5,...patch});

test("stable playback affects first choice and Nuve stays first during recovery",()=>{
  const stale=source("flaky",{priority:6,playbackHealth:{samples:6,success:.2,margin:.8}});
  const stable=source("stable",{playbackHealth:{samples:6,success:1,margin:2}});
  const nuve=source("nuve",{provider:"Nuve+"});
  const second=source("nuve2",{provider:"Nuve+"});
  assert.equal([stale,stable].sort((a,b)=>compareSources(a,b,"tv"))[0],stable);
  assert.equal(preferredRecoverySource([stable,nuve],stale),nuve);
  assert.equal(preferredRecoverySource([second,stable],nuve),stable);
  assert.equal(preferredRecoverySource([second],nuve),second);
});

test("Jellyfin selects the exact episode and relays authenticated ranges without returning its key",async()=>{
  const series="a".repeat(32),episode="b".repeat(32),edition="c".repeat(32);
  const key="fixture-private-key";
  const requests:string[]=[];
  const server=createServer((req,res)=>{
    requests.push(req.url??"");
    if(req.headers["x-emby-token"]!==key){res.writeHead(401).end();return;}
    const path=new URL(req.url??"/","http://localhost").pathname;
    const json=(value:unknown)=>res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(value));
    if(path==="/Items")json({Items:[{Id:series,Type:"Series",ProviderIds:{Tmdb:"100"}}]});
    else if(path===`/Shows/${series}/Episodes`)json({Items:[{Id:"d".repeat(32),IndexNumber:1,ParentIndexNumber:3},{Id:episode,IndexNumber:2,ParentIndexNumber:3}]});
    else if(path===`/Items/${episode}/PlaybackInfo`)json({MediaSources:[{Id:edition,Protocol:"File",Container:"mkv",MediaStreams:[
      {Type:"Video",Height:1080},{Type:"Audio",Language:"spa"},{Type:"Subtitle",IsExternal:true,Index:2,Codec:"srt",Language:"spa"}
    ]}]});
    else if(path===`/Videos/${episode}/stream`&&req.headers.range==="bytes=0-2")
      res.writeHead(206,{"Content-Type":"video/x-matroska","Content-Range":"bytes 0-2/140","Accept-Ranges":"bytes"}).end("mkv");
    else if(path.endsWith("/Subtitles/2/Stream.vtt"))res.writeHead(200,{"Content-Type":"text/plain"}).end("WEBVTT\n");
    else res.writeHead(404).end();
  }).listen(0,"127.0.0.1");
  await once(server,"listening");
  const address=server.address();
  assert.ok(address&&typeof address!=="string");
  const saved={...process.env};
  Object.assign(process.env,{JELLYFIN_URL:`http://127.0.0.1:${address.port}`,JELLYFIN_USER_ID:"e".repeat(32),JELLYFIN_API_KEY:key});
  try{
    const [result]=await jellyfinSources({key:"tv:100:3:2",type:"tv",season:3,episode:2},"http://127.0.0.1:3002");
    assert.ok(result?.identityMatched);
    assert.equal(result.quality,1080);
    assert.deepEqual(result.languages,["es"]);
    assert.ok(!JSON.stringify(result).includes(key));
    const response=await GET(new Request(result.url,{headers:{Range:"bytes=0-2"}}));
    assert.equal(response.status,206);
    assert.equal(response.headers.get("content-range"),"bytes 0-2/140");
    assert.equal(await response.text(),"mkv");
    assert.equal(await (await GET(new Request(result.subtitles![0].url))).text(),"WEBVTT\n");
    const bad=new URL(result.url);
    bad.searchParams.set("asset",bad.searchParams.get("asset")!.replace(episode,"f".repeat(32)));
    assert.equal((await GET(new Request(bad))).status,404);
    assert.equal(requests.filter(path=>path.includes("PlaybackInfo")).length,1);
  }finally{
    for(const name of ["JELLYFIN_URL","JELLYFIN_USER_ID","JELLYFIN_API_KEY"]){
      if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];
    }
    server.close();
  }
});
