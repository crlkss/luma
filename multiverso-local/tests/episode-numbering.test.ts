import assert from "node:assert/strict";
import {test} from "node:test";
import {createServer} from "node:http";
import {buildEpisodeNumbering,knownEpisodeNumbering,knownImdbEpisodeSuffix} from "../lib/episode-numbering";
import {ConfiguredProvider,StremioProvider} from "../lib/providers";
import type {Source} from "../lib/types";
import {compatibleRelease,selectEpisodeFile} from "../desktop/app/episode-file.cjs";

const rows=Array.from({length:197},(_,index)=>({season_number:21,episode_number:892+index,
  air_date:index===108?"2021-11-21":null}));
const series={name:"One Piece",original_name:"ワンピース",seasons:[{season_number:21,name:"Wano Country Arc"}]};
const numbering=buildEpisodeNumbering(21,1000,series,{episodes:rows},[
  {provider:"kitsu",seriesId:12,episode:1000,airDate:"2021-11-21"},
  {provider:"tvdb",seriesId:81797,season:19,episode:100,order:"official",airDate:"2021-11-21"},
  {provider:"tvdb",seriesId:81797,season:99,episode:4,airDate:"2022-01-01"},
])!;

test("verified absolute, season-relative and external orders remain independent",()=>{
  assert.equal(numbering.absolute,1000);
  assert.equal(numbering.ordinal,109);
  assert.equal(numbering.providers.length,2);
  assert.equal(numbering.providers[1].season,19);
  for(const title of ["One Piece - 1000","One Piece [999-1001]","One Piece S21E109","One Piece 1000","One Piece Wano Country Arc"])
    assert.ok(compatibleRelease(title,21,1000,numbering),title);
  for(const title of ["One Piece - 1080p","One Piece - 2020","One Piece - 1001","One Piece - 999v2","Other Show - 1000"])
    assert.equal(compatibleRelease(title,21,1000,numbering),false,title);
  for(const [title,season,episode] of [["Serie A S03E05",3,5],["Serie B 2x03",2,3],["Serie C S02E03-E04",2,4],["Serie D Season 2",2,4]] as const)
    assert.ok(compatibleRelease(title,season,episode));
  const files=[{index:0,name:"Wano/One Piece - 999.mkv"},{index:1,name:"Wano/One Piece - 1000v2.mkv"},
    {index:2,name:"Wano/One Piece - 1001.mkv"}];
  assert.equal(selectEpisodeFile(files,{episodeNumbering:numbering,fileIdx:0},{season:21,episode:1000})?.index,1);
  const town=[{index:0,name:"Alola/Pokémon.S01E01.mkv"},{index:1,name:"Liga Índigo/Pokémon.S01E01.mkv"}];
  assert.equal(selectEpisodeFile(town,{fileIdx:0},{mediaId:60572,season:1,episode:1})?.index,1);
});

test("Prowlarr queries the absolute number and discards the neighbouring episodes",async()=>{
  const queries:string[]=[];
  const server=createServer((req,res)=>{
    const url=new URL(req.url!,"http://localhost");
    let results:unknown;
    if(url.pathname.endsWith("/indexer"))results=[{id:1,name:"Fixture",enable:true,protocol:"torrent"}];
    else{
      const query=url.searchParams.get("query")||"";
      queries.push(query);
      results=query==="One Piece 1000"?[999,1000,1001].map((episode,index)=>({
        title:`One Piece - ${episode}`,infoHash:String(index+1).repeat(40),seeders:10,
      })):[];
    }
    res.setHeader("Content-Type","application/json");res.end(JSON.stringify(results));
  });
  const key=process.env.PROWLARR_API_KEY;
  process.env.PROWLARR_API_KEY="fixture";
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const {port}=server.address() as {port:number};
    const provider=new ConfiguredProvider({id:"test",name:"Prowlarr",kind:"prowlarr",enabled:true,priority:5,url:`http://127.0.0.1:${port}`});
    const result=await provider.resolve({key:"tv:37854:21:1000",type:"tv",title:"One Piece",season:21,episode:1000,
      numbering:{current:numbering,pending:Promise.resolve(numbering)}});
    assert.ok(queries.includes("One Piece 1000"));
    assert.deepEqual(result.map(source=>source.name),["One Piece - 1000"]);
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    if(key===undefined)delete process.env.PROWLARR_API_KEY;else process.env.PROWLARR_API_KEY=key;
  }
});

test("Wano resolves an alternate addon ID and requires proof of the returned episode",async()=>{
  const order=knownEpisodeNumbering(37854,21,1000)!;
  assert.equal(knownEpisodeNumbering(37854,21,892)?.ordinal,1);
  assert.equal(order.ordinal,109);
  assert.equal(knownEpisodeNumbering(37854,21,1088)?.ordinal,197);
  assert.equal(knownEpisodeNumbering(37854,21,1089),undefined);
  assert.equal(knownEpisodeNumbering(37854,22,1089)?.ordinal,1);
  assert.equal(knownImdbEpisodeSuffix(37854,"tt0388629",21,1088),":22:3");
  assert.equal(knownImdbEpisodeSuffix(37854,"tt0388629",22,1089),":22:4");
  const wanted="[Release] One.Piece.-.1000v2.[1080p].mkv";
  const neighbour="[Release] One.Piece.-.1001.[1080p].mkv";
  assert.equal(selectEpisodeFile([{index:0,name:`Wano/${neighbour}`},{index:1,name:`Wano/${wanted}`}],
    {episodeNumbering:order,fileIdx:0},{season:21,episode:1000})?.index,1);
  const seen:string[]=[];
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async input=>{
    const url=new URL(String(input));
    if(url.pathname==="/dns-query")return Response.json({Answer:[{type:1,data:"1.1.1.1"}]});
    const path=decodeURIComponent(url.pathname);
    seen.push(path);
    const streams=path.includes(":21:109")?[
      {title:"One Piece Wano",url:"https://media.example/unlabelled.mp4"},
      {title:neighbour,infoHash:"a".repeat(40)},
      {title:wanted,infoHash:"b".repeat(40),behaviorHints:{filename:wanted}},
    ]:path.includes(":22:3")?[
      {title:"One Piece Egghead 1087-1096",infoHash:"d".repeat(40),behaviorHints:{filename:"One.Piece.E1088.Luffys.Dream.1080p.mkv"}},
      {title:"One Piece Egghead 1087-1096",infoHash:"e".repeat(40),behaviorHints:{filename:"One.Piece.E1089.1080p.mkv"}},
    ]:[{title:neighbour,infoHash:"c".repeat(40)}];
    return Response.json(path.endsWith("manifest.json")?
      {id:"fixture",resources:["stream"],types:["series"],idPrefixes:["tt"]}:{streams});
  };
  try{
    const provider=new StremioProvider({id:"wano",name:"Fixture Wano",kind:"stremio",enabled:true,priority:5,url:"https://wano-fixture.example/manifest.json"});
    const choices:Source[]=await provider.resolve({key:"tv:37854:21:1000",type:"tv",imdb:"tt0388629",season:21,episode:1000,
      numbering:{current:order,pending:Promise.resolve(null)}});
    assert.ok(seen.find(path=>path.includes("/stream/"))?.includes(":21:109"));
    assert.deepEqual(choices.map(choice=>choice.infoHash),["b".repeat(40)]);
    const end=knownEpisodeNumbering(37854,21,1088)!;
    const ending:Source[]=await provider.resolve({key:"tv:37854:21:1088",type:"tv",imdb:"tt0388629",season:21,episode:1088,
      numbering:{current:end,pending:Promise.resolve(null)}});
    assert.deepEqual(ending.map(choice=>choice.infoHash),["d".repeat(40)]);
    assert.equal(selectEpisodeFile([
      {index:0,name:"Egghead/One.Piece.E1089.1080p.mkv"},
      {index:1,name:"Egghead/One.Piece.E1088.Luffys.Dream.1080p.mkv"},
    ],{episodeNumbering:end,fileIdx:0},{mediaId:37854,season:21,episode:1088})?.index,1);
  }finally{globalThis.fetch=originalFetch;}
});

import {episodePosition,latestByTitle,uniqueLibraryTitles} from "../lib/watch-progress";
import type {Progress} from "../lib/types";

test("cross-platform resume follows actual playback time including Android fractional timestamps",()=>{
  const media={id:42,type:"tv" as const,title:"Series",overview:"",poster:"",backdrop:"",year:"2020",rating:8};
  const records:Progress[]=[
    {key:"tv:42:1:4",media,seconds:192.42,duration:3600,updatedAt:"2026-12-23T12:00:00.999Z"},
    {key:"tv:42:1:5",media,seconds:21.725,duration:3600,updatedAt:"2026-12-23T12:00:01Z"},
    {key:"tv:42:1:3",media,seconds:3599,duration:3600,updatedAt:"2026-12-23T12:00:00.990001Z"},
  ];
  const [latest]=latestByTitle(records);
  assert.equal(latest.key,"tv:42:1:5");
  assert.equal(latest.seconds,21.725);
});


test("profile activity and saved titles collapse episodes and preserve the latest exact position",()=>{
  const series={id:21,type:"tv" as const,title:"Fixture",year:"2020",poster:"",backdrop:"",overview:"",rating:0,imdb:"tt0000021"};
  const old={key:"tv:21:1:1",media:series,seconds:120,duration:1800,updatedAt:"2026-01-01T00:00:00Z"};
  const recent={key:"tv:99:2:9",media:{...series,id:99,tmdbId:21},seconds:640,duration:1800,updatedAt:"2026-01-02T00:00:00Z"};
  const other={...old,key:"tv:22:1:1",media:{...series,id:22,imdb:"tt0000022"}};
  const activity=latestByTitle([old,other,recent]);
  assert.equal(activity.length,2);
  assert.equal(activity[0].seconds,640);
  assert.deepEqual(episodePosition(activity[0]),{season:2,episode:9});
  assert.equal(uniqueLibraryTitles([series,recent.media,other.media],media=>media).length,2);
});
