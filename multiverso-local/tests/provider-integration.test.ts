import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { ConfiguredProvider } from "../lib/providers";
import type { ProviderConfig, Source } from "../lib/types";
import {normalizeAddonStream} from "../lib/providers";
import {resourceUrl,supports} from "../lib/stremio";
import {NextRequest} from "next/server";
import {POST} from "../app/api/[...path]/route";
import {db,providerHealth,put} from "../lib/db";
import {defaultProviders,getProviders} from "../lib/default-providers";
import {resolveSources} from "../lib/providers";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";

test("a configured Nuvio HTTPS addon contributes to ordinary playback",async()=>{
  const directory=mkdtempSync(join(tmpdir(),"luma-nuvio-addon-test-"));
  const previousDirectory=process.env.MULTIVERSO_DATA_DIR;
  const previousFetch=globalThis.fetch;
  const manifest={id:"luma.nuvio.fixture",name:"Vídeo abierto",types:["movie"],resources:[{name:"stream",idPrefixes:["tmdb:"]}]};
  const calls:string[]=[];
  const clip="https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";
  process.env.MULTIVERSO_DATA_DIR=directory;
  globalThis.fetch=async input=>{
    const url=new URL(String(input));
    if(url.pathname==="/dns-query")return Response.json({Answer:[{type:1,data:"1.1.1.1"}]});
    assert.equal(url.hostname,"example.test");
    if(url.pathname==="/plugins/manifest.json")return Response.json({name:"Plugins",scrapers:[{filename:"sample.js"}]});
    assert.equal(url.search,"?config=locale%2Blatam");
    calls.push(url.pathname);
    if(url.pathname==="/fixture/manifest.json")return Response.json(manifest);
    assert.equal(decodeURIComponent(url.pathname),"/fixture/stream/movie/tmdb:987654321.json");
    return Response.json({streams:[{url:clip,title:"Vídeo abierto 720p"}]});
  };
  const id=randomUUID();
  const base={id,kind:"stremio",addonPlatform:"nuvio",name:"",enabled:true,priority:6};
  const install=(url:string)=>POST(new NextRequest("http://localhost/api/provider",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...base,url}),
  }));
  try {
    for (const provider of defaultProviders)await put("providers",provider.id,{...provider,enabled:false});
    const plugins=await install("https://example.test/plugins/manifest.json");
    assert.equal(plugins.status,400);
    assert.match((await plugins.json()).error,/repositorio de plugins/);
    assert.ok(!(await getProviders()).some(p=>p.id===id));

    const added=await install("nuvio://example.test/fixture/manifest.json?config=locale%2Blatam");
    assert.equal(added.status,200,await added.text());
    assert.equal((await getProviders()).find(p=>p.id===id)?.name,"Vídeo abierto");
    const query={key:"movie:987654321",type:"movie" as const};
    const result=await resolveSources(query);
    assert.deepEqual(result.errors,[]);
    assert.deepEqual(result.sources.map(source=>[source.url,source.http?.providerId]),[[clip,id]]);
    assert.deepEqual(calls,["/fixture/manifest.json","/fixture/manifest.json","/fixture/stream/movie/tmdb%3A987654321.json"]);

    const active=(await getProviders()).find(p=>p.id===id)!;
    await put("providers",id,{...active,enabled:false});
    assert.deepEqual((await resolveSources(query)).sources,[]);
  } finally {
    const state=globalThis as typeof globalThis&{multiversoLocalDb?:{close():void};httpHealth?:{close():void}};
    providerHealth()?.close();
    db().close();
    delete state.httpHealth;
    delete state.multiversoLocalDb;
    globalThis.fetch=previousFetch;
    if(previousDirectory===undefined)delete process.env.MULTIVERSO_DATA_DIR;
    else process.env.MULTIVERSO_DATA_DIR=previousDirectory;
    rmSync(directory,{recursive:true,force:true});
  }
});

test("CineHack catalogs use catalog IDs and preserve exact episode IDs through the configured manifest",()=>{
  const manifest={resources:["catalog","meta","stream"],types:["movie","series","anime"],idPrefixes:["tt","ch:"]};
  assert.equal(supports(manifest,"catalog","series","ch-recientes-series"),true);
  assert.equal(supports(manifest,"stream","series","ch-example-series"),false);
  const base="https://addontb.cinehack.net/fixture/manifest.json";
  const id="ch:series:3:9";
  assert.equal(supports(manifest,"stream","series",id),true);
  assert.equal(resourceUrl(base,"stream","series",id),
    "https://addontb.cinehack.net/fixture/stream/series/ch%3Aseries%3A3%3A9.json");
  const config:ProviderConfig={id:"fixture",name:"CineHack",kind:"stremio",enabled:true,priority:5,url:base};
  const video={url:"https://example.test/play?signature=a%2Bb",format:"hls",languages:["spa","eng"],
    subtitles:[{url:"https://example.test/es.vtt",lang:"es"}]};
  const [playable]=normalizeAddonStream(video,config,0);
  assert.equal(playable.kind,"hls");
  assert.equal(playable.url,video.url);
  assert.deepEqual(playable.languages,["es","en"]);
  assert.equal(playable.subtitles?.length,1);
  assert.deepEqual(normalizeAddonStream({...video,title:"Solo JC Player"},config,1),[]);
  assert.deepEqual(normalizeAddonStream({externalUrl:"https://example.test/external"},config,2),[]);
});

test("HTTP catalogs preserve signed URLs and reject mismatched episodes", async () => {
  const hash = "a".repeat(40);
  const info = "d6:lengthi123e4:name6:sample12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaae";
  const fileHash = createHash("sha1").update(info).digest("hex");
  let mismatch = false;
  const queries:string[]=[];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/v1/indexer") {
      res.end(JSON.stringify([{id:1,name:"DivxTotal",enable:true,protocol:"torrent",capabilities:{categories:[{id:8000}]}},{id:2,enable:true,protocol:"torrent"},{id:3,enable:true,protocol:"usenet"}]));
      return;
    }
    if (url.pathname === "/api/v1/search") {
      assert.equal(req.headers["x-api-key"], "fixture-key");
      const query=url.searchParams.get("query")!;
      assert.equal(url.searchParams.get("limit"),"120");
      const indexer=url.searchParams.get("indexerIds");
      assert.ok(indexer==="1"||indexer==="2");
      if(indexer==="2"){res.writeHead(502).end();return;}
      assert.equal(url.searchParams.has("categories"),false);
      queries.push(query);
      if(query!=="Prueba"){
        res.end("[]");
        return;
      }
      res.end(JSON.stringify([
        {title:"Prueba S01E02",magnetUrl:"magnet:?xt=urn:btih:"+hash+"&tr="+encodeURIComponent("udp://tracker.example.test:80/announce")},
        {title:"Prueba S01E02",downloadUrl:"magnet:?xt=urn:btih:"+"A".repeat(32)},
        {title:"Prueba S01E02 1080p WEB-DL Latino",downloadUrl:"/1/download",seeders:50},
        {title:"Prueba S01E02",downloadUrl:"/untrusted"},
        {title:"Prueba S02E02 2160p",magnetUrl:"magnet:?xt=urn:btih:"+"b".repeat(40)},
        {title:"Prueba: La película 1080p",magnetUrl:"magnet:?xt=urn:btih:"+"c".repeat(40)},
      ]));
      return;
    }
    if(url.pathname==="/1/download"){
      const tracker="https://tracker.example.test/announce";
      res.end(`d8:announce${tracker.length}:${tracker}4:info${info}e`);
      return;
    }
    assert.equal(url.searchParams.get("episode"),"2");
    res.end(JSON.stringify({key:mismatch?"tv:99999999999:1:3":"tv:99999999999:1:2",streams:[{url:"https://example.test/video.m3u8?sig=a%2Bz",title:"Español latino"}]}));
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const address=server.address() as {port:number};
  const config:ProviderConfig={id:"test",name:"Test",enabled:true,priority:5,kind:"catalog-http",url:"http://127.0.0.1:"+address.port};
  const request={key:"tv:99999999999:1:2",type:"tv" as const,season:1,episode:2,title:"Pruéba (2010)"};
  const previous=process.env.PROWLARR_API_KEY;
  try{
    const direct=await new ConfiguredProvider(config).resolve(request);
    assert.equal(direct[0].url,"https://example.test/video.m3u8?sig=a%2Bz");
    assert.equal(direct[0].kind,"hls");
    mismatch=true;
    await assert.rejects(new ConfiguredProvider(config).resolve(request),/otro título o episodio/);
    process.env.PROWLARR_API_KEY="fixture-key";
    const p2p=await new ConfiguredProvider({...config,kind:"prowlarr"}).resolve(request);
    assert.equal(p2p[0]?.infoHash,fileHash,`Consultas: ${queries.join(" | ")}`);
    assert.deepEqual(p2p[0].trackers,["tracker:https://tracker.example.test/announce"]);
    assert.deepEqual(p2p[0].languages,["es","es-419"]);
    assert.equal(p2p[0].seeders,50);
    assert.deepEqual(p2p.find(source=>source.infoHash===hash)?.trackers,["tracker:udp://tracker.example.test:80/announce"]);
    assert.ok(p2p.some(source=>source.infoHash==="0".repeat(40)));
    assert.equal(p2p.length,3);
    assert.deepEqual(queries,["Pruéba (2010) Temporada 1","Prueba Temporada 1","Prueba 1ª Temporada","Prueba"]);
    assert.ok(p2p.every(source=>source.episodePack));
  }finally{
    if(previous===undefined)delete process.env.PROWLARR_API_KEY;
    else process.env.PROWLARR_API_KEY=previous;
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});

test("the public WebStreamrMBG switches hosts after 504 and preserves custom manifests",async()=>{
  const {StremioProvider}=await import("../lib/providers");
  const {webStreamrMbgDefault:mbg}=await import("../lib/default-providers");
  const {mkdtempSync,rmSync}=await import("node:fs");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const directory=mkdtempSync(join(tmpdir(),"prisma-webstreamr-test-"));
  const oldDirectory=process.env.MULTIVERSO_DATA_DIR;
  const originalFetch=globalThis.fetch;
  const calls:string[]=[];
  const request={key:"tv:1877:1:1",type:"tv" as const,imdb:"tt0852863",season:1,episode:1};
  const config:ProviderConfig={id:mbg.id,name:"WebStreamrMBG",enabled:true,priority:6,kind:"stremio",url:mbg.stable+mbg.path};
  let failWith=504;
  process.env.MULTIVERSO_DATA_DIR=directory;
  globalThis.fetch=async input=>{
    const url=new URL(String(input));
    if(url.pathname==="/dns-query")return Response.json({Answer:[{type:1,data:"1.1.1.1"}]});
    if(url.pathname.endsWith("/manifest.json"))
      return Response.json({id:"webstreamr-mbg",types:["series"],resources:["stream"],idPrefixes:["tt","tmdb:"]});
    calls.push(url.origin);
    if(url.origin===mbg.stable)return new Response("",{status:failWith});
    return Response.json({streams:[{url:"https://example.test/audio.mp4",title:"Español"}]});
  };
  try{
    const result=await new StremioProvider(config).resolve(request);
    assert.equal(result[0]?.url,"https://example.test/audio.mp4");
    assert.deepEqual(calls,[mbg.stable,mbg.fallback]);
    calls.length=0;
    failWith=403;
    await assert.rejects(new StremioProvider(config).resolve({...request,key:"tv:1877:1:2",episode:2}),/HTTP 403/);
    assert.ok(calls.length>0);
    assert.ok(calls.every(origin=>origin===mbg.stable));
    calls.length=0;
    failWith=504;
    await assert.rejects(new StremioProvider({...config,url:mbg.stable+"/custom/manifest.json"}).resolve(request),/504/);
    assert.deepEqual(calls,[mbg.stable,mbg.stable]);
  }finally{
    globalThis.fetch=originalFetch;
    if(oldDirectory===undefined)delete process.env.MULTIVERSO_DATA_DIR;
    else process.env.MULTIVERSO_DATA_DIR=oldDirectory;
    const state=globalThis as typeof globalThis&{multiversoLocalDb?:{close():void}};
    state.multiversoLocalDb?.close();
    delete state.multiversoLocalDb;
    rmSync(directory,{recursive:true,force:true});
  }
});

test("PenguPlay sign-in clips are not treated as playable sources",async()=>{
  const {StremioProvider}=await import("../lib/providers");
  const {mkdtempSync,rmSync}=await import("node:fs");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const directory=mkdtempSync(join(tmpdir(),"prisma-penguplay-test-"));
  const oldDirectory=process.env.MULTIVERSO_DATA_DIR;
  const originalFetch=globalThis.fetch;
  const config:ProviderConfig={id:"pengu-fixture",name:"PenguPlay",enabled:true,priority:5,kind:"stremio",url:"https://example.test/manifest.json"};
  let signedIn=false;
  process.env.MULTIVERSO_DATA_DIR=directory;
  globalThis.fetch=async input=>{
    const url=new URL(String(input));
    if(url.pathname==="/dns-query")return Response.json({Answer:[{type:1,data:"1.1.1.1"}]});
    if(url.pathname==="/manifest.json")return Response.json({id:"com.penguplay",types:["series"],resources:["stream"]});
    return Response.json({streams:[{title:"You must sign in",url:"https://example.test/notice.mp4"},
      ...(signedIn?[{title:"Episodio",url:"https://example.test/episode.m3u8"}]:[])]});
  };
  try{
    const provider=new StremioProvider(config);
    const request={key:"tv:1877:1:1",type:"tv" as const,imdb:"tt0852863",season:1,episode:1};
    await assert.rejects(provider.resolve(request),/después de iniciar sesión/);
    signedIn=true;
    const result=await provider.resolve({...request,key:"tv:1877:1:2",episode:2});
    assert.deepEqual(result.map((source:Source)=>[source.url,source.kind]),[["https://example.test/episode.m3u8","hls"]]);
  }finally{
    globalThis.fetch=originalFetch;
    if(oldDirectory===undefined)delete process.env.MULTIVERSO_DATA_DIR;
    else process.env.MULTIVERSO_DATA_DIR=oldDirectory;
    const state=globalThis as typeof globalThis&{multiversoLocalDb?:{close():void}};
    state.multiversoLocalDb?.close();
    delete state.multiversoLocalDb;
    rmSync(directory,{recursive:true,force:true});
  }
});

test("HTTP Stremio connector returns an empty list on a 502",async()=>{
  const {StremioProvider}=await import("../lib/providers");
  const previous=globalThis.fetch;
  const streamHost=`stream-502-${Date.now()}.example.test`;
  const calls:string[]=[];
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input));
    if(url.pathname==="/dns-query")return Response.json({Answer:[{type:1,data:"1.1.1.1"}]});
    const headers=new Headers(init?.headers);
    assert.match(headers.get("User-Agent")||"",/Chrome\//);
    assert.equal(headers.get("Referer"),url.origin+"/");
    calls.push(url.pathname);
    if(url.hostname==="manifest-502.example.test")return new Response(null,{status:502});
    if(url.pathname==="/manifest.json")return Response.json({id:"fixture-502",types:["series"],
      resources:["stream"],idPrefixes:["tt","tmdb:"]});
    return new Response(null,{status:502});
  };
  const config:ProviderConfig={id:"fixture",name:"Fixture · HTTP",kind:"stremio",
    url:"https://manifest-502.example.test/manifest.json",enabled:true,priority:5};
  const request={key:"tv:47:1:2",type:"tv" as const,imdb:"tt0000047",season:1,episode:2};
  try{
    assert.deepEqual(await new StremioProvider(config).resolve(request),[]);
    assert.deepEqual(await new StremioProvider(config).resolve(request),[]);
    assert.deepEqual(await new StremioProvider({...config,url:`https://${streamHost}/manifest.json`}).resolve(request),[]);
    assert.deepEqual(calls.map(path=>decodeURIComponent(path)),["/manifest.json","/manifest.json","/stream/series/tt0000047:1:2.json"]);
  }finally{globalThis.fetch=previous;}
});

test("an active swarm ranks above HTTP and a torrent with no seeds falls behind it",async()=>{
  const {compareSources}=await import("../lib/source-ranking");
  const mk=(kind:"http"|"torrent",seeders?:number)=>({id:kind,name:kind,provider:"fixture",kind,url:"https://example.test/video",priority:5,seeders});
  const direct=mk("http");
  const zero=mk("torrent",0);
  const healthy=mk("torrent",300);
  assert.deepEqual([direct,zero,healthy].sort((a,b)=>compareSources(a,b,"tv")),[healthy,direct,zero]);
});

test("language discovery distinguishes Spanish variants and uses swarm health within HD",async()=>{
  const {languageSearchWords,releaseAudioHint}=await import("../lib/language-search");
  const {compareSources}=await import("../lib/source-ranking");
  assert.deepEqual(languageSearchWords("es-MX"),["latino","lat","dual"]);
  assert.deepEqual(languageSearchWords("es-ES"),["castellano","esp","spanish"]);
  assert.equal(releaseAudioHint({name:"Release MULTI SUBS"},"es-419"),0);
  assert.equal(releaseAudioHint({name:"Release",languages:["es-ES"]},"es-419"),0);
  assert.equal(releaseAudioHint({name:"Release",audioHint:"es"},"es-419"),2);
  const mk=(id:string,quality:number,seeders:number,name=id,languages?:string[])=>({
    id,name,provider:"fixture",kind:"torrent" as const,url:`magnet:${id}`,priority:5,seeders,quality,languages,
  });
  const latin=mk("latin",1080,15,"Release DUAL",["es-419"]);
  const healthy=mk("healthy",1080,180);
  const highRes=mk("4k",2160,40);
  const dead=mk("dead",1080,0,"Release Latino",["es-419"]);
  assert.deepEqual([dead,healthy,highRes,latin].sort((a,b)=>compareSources(a,b,"tv",1080,"es-419")),[latin,healthy,highRes,dead]);
});

test("both transports start before a slow candidate completes",async()=>{
  const {firstVerifiedByTransport}=await import("../lib/racing.cjs");
  const {setTimeout:wait}=await import("node:timers/promises");
  for(const fast of ["http","torrent"]){
    const visited:string[]=[];
    const match=await firstVerifiedByTransport([{kind:"http"},{kind:"torrent"}],async(item,signal)=>{
      visited.push(item.kind);
      await wait(item.kind===fast?10:1000,undefined,{signal});
      return item.kind;
    });
    assert.equal(match,fast);
    assert.deepEqual(visited,["http","torrent"]);
  }
});

test("Russian-only editions rank below multilingual sources unless Russian is requested",async()=>{
  const {compareSources}=await import("../lib/source-ranking");
  const base={id:"a",url:"magnet:?test",kind:"torrent" as const,quality:1080,priority:5};
  const russian={...base,name:"Release RUS 1080p",provider:"RuTor",seeders:400,languages:["ru"]};
  const multi={...base,name:"Release DUAL 1080p",provider:"RuTor",seeders:24,languages:["ru","ja"]};
  const generic={...base,name:"Release 1080p",provider:"Knaben",seeders:40};
  assert.ok(compareSources(multi,russian,"tv",1080,"ja")<0);
  assert.ok(compareSources(generic,russian,"tv",1080,"es-419")<0);
  assert.ok(compareSources(russian,generic,"tv",1080,"ru")<0);
});

test("personal Stremio manifests preserve resource access and reject Nuvio scripts", async () => {
  const { parseManifestUrl, resourceUrl, validateManifest } = await import("../lib/stremio");
  const url = parseManifestUrl(" stremio://addon.example/config%2Fpersonal/manifest.json?access=fixture ");
  assert.equal(url.protocol, "https:");
  assert.equal(
    resourceUrl(url.href, "stream", "series", "tt100:1:2"),
    "https://addon.example/config%2Fpersonal/stream/series/tt100%3A1%3A2.json?access=fixture",
  );
  const manifest = { id: "addon.example", types: ["movie", "series"], resources: [{ name: "stream" }] };
  assert.doesNotThrow(() => validateManifest(manifest));
  assert.throws(
    () => validateManifest({ ...manifest, behaviorHints: { configurationRequired: true } }),
    /enlace personal/,
  );
  assert.throws(() => validateManifest({ name: "Nuvio", scrapers: [{filename:"asset.js"}] }), /Nuvio/);
  assert.throws(() => parseManifestUrl("https://user:password@addon.example/manifest.json"), /credenciales/);
});

test("upgrades Primer Latino media for Desktop without replacing other HTTP sources", () => {
  const config = {id:"primer",name:"Primer Latino",url:"https://www.primerlatino.com/private/manifest.json",kind:"stremio",enabled:true,priority:5} as const;
  const url = "http://media.example.com/video.mkv?token=a%2Fb&sig=1+2";
  const secure = "https://media.example.com/video.mkv?token=a%2Fb&sig=1+2";
  const [source] = normalizeAddonStream({url},config,0);
  assert.equal(source.url,secure);
  assert.equal(source.addonStream?.url,secure);
  assert.equal(normalizeAddonStream({url:secure},config,0)[0].url,secure);
  assert.equal(normalizeAddonStream({url},{...config,url:"https://other.example.com/manifest.json"},0)[0].url,url);
});
