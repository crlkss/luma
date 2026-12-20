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
