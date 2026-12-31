import assert from "node:assert/strict";
import test from "node:test";
import {browserSources} from "./browser-sources";
import type {WebProvider} from "./stremio-settings";

test("Primer Latino omite avisos de plan y prepara los MKV de enlaces sin extensión",async()=>{
  const provider:WebProvider={
    id:"primer-test",name:"Primer Latino",kind:"stremio",enabled:true,priority:6,
    url:"https://www.primerlatino.com/example/manifest.json",
  };
  const fetcher:typeof fetch=async()=>Response.json({streams:[
    {
      name:"Primer Latino · Exclusivo Premium Pro",
      description:"4K ".repeat(70)+"Actualiza tu plan para reproducir en 4K",
      url:"https://www.primerlatino.com/example/aviso.mp4",
    },{
      name:"Primer Latino · 1080p",
      description:"Vía Nitro: PLUS · Fuente ".repeat(7)+"Pelicula.mkv",
      url:"https://www.primerlatino.com/example/video",
    },
  ]});
  const result=await browserSources(fetcher).addon(provider,"stream","movie","tt0000001",new AbortController().signal);

  assert.equal(result.message,"Primer Latino requiere otro plan para una edición");
  assert.equal(result.sources.length,1);
  assert.equal(result.sources[0].url,"https://www.primerlatino.com/example/video");
  assert.equal(result.sources[0].quality,1080);
  assert.equal(result.sources[0].webPlayback,"matroska");
});


test("resolves direct sources without a gateway or synchronized profile",async()=>{
  const provider:WebProvider={id:"direct-test",name:"Direct",kind:"stremio",enabled:true,priority:5,url:"https://addon.example.org/manifest.json"};
  const calls:string[]=[];
  const fetcher:typeof fetch=async input=>{
    calls.push(String(input));
    return Response.json({streams:[{name:"1080p",url:"https://media.example.org/movie.mkv"}]});
  };
  const result=await browserSources(fetcher).resolve({key:"movie:2",type:"movie",imdb:"tt0000001"},new AbortController().signal,undefined,[provider]);
  assert.equal(result.sources[0].url,"https://media.example.org/movie.mkv");
  assert.deepEqual(calls,["https://addon.example.org/stream/movie/tt0000001.json"]);
});

test("offline resolution preserves a debrid direct URL even when its torrent hash is present",async()=>{
  const provider:WebProvider={id:"torbox-test",name:"TorBox",kind:"stremio",enabled:true,priority:5,url:"https://addon.example.org/manifest.json"};
  const fetcher:typeof fetch=async()=>Response.json({streams:[{name:"1080p",infoHash:"a".repeat(40),url:"https://media.example.org/fixture.mkv"}]});
  const result=await browserSources(fetcher).resolve({key:"movie:2",type:"movie",imdb:"tt0000001",purpose:"download"},new AbortController().signal,undefined,[provider]);
  assert.equal(result.sources.length,1);assert.equal(result.sources[0].kind,"http");assert.equal(result.sources[0].url,"https://media.example.org/fixture.mkv");
});
