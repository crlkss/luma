import assert from "node:assert/strict";
import {test} from "node:test";
import type {Media,Progress} from "../lib/types";
import {lumineRequest,lumineTaste} from "../lib/luma/lumine-request";
import {distinctShelf,shelfKeys} from "../lib/luma/shelf-previews";
import {rankMexicanTitles,recommendationSignals} from "../lib/luma/taste-ranking";
import {retrieveRecommendationPool,shufflePlan} from "../lib/luma/mexican-recommendations";

const clock=Date.parse("2026-12-19T12:00:00Z");
const series=(id:number,title:string,originalLanguage:string,genres:number[],overview=""):Media=>({
  id,type:"tv",title,originalLanguage,genres,overview,poster:"cover",backdrop:"",year:"2024",rating:8,
});
const watched=(media:Media,updatedAt:string,episode=1):Progress=>({
  key:`tv:${media.id}:1:${episode}`,media,seconds:2200,duration:2400,updatedAt,
});
const beauty=series(51,"Belleza verdadera","ko",[18,35],"En un instituto, el primer amor de una estudiante se cruza con un secreto y una nueva pareja.");
const romance=series(52,"Amor en el instituto","ko",[18,35],"Dos estudiantes viven su primer amor. Una chica esconde un secreto de su pareja.");
const investigation=series(53,"Investigadores de Seúl","ko",[18,80,9648],"Un detective sigue pistas para resolver un asesinato.");
const police=series(54,"Patrulla nocturna","en",[18,80,9648],"La policía investiga un asesinato y a un criminal.");
const similarPolice=series(55,"Turno de detectives","en",[18,80,9648],"Un detective de la policía reúne pistas sobre un crimen.");

test("recent K-drama sessions outrank many episodes of an older detective show",()=>{
  const episodes=Array.from({length:25},(_,index)=>watched(police,"2026-04-15",index+1));
  const taste=recommendationSignals([...episodes,watched(beauty,"2026-12-18")],[],[],clock);
  assert.equal(lumineTaste(taste)[0],"K-dramas");
  assert.equal(shufflePlan(taste,0)[0].feed.facet,"K-dramas");
  assert.equal(rankMexicanTitles([similarPolice,investigation,romance],taste)[0]?.id,romance.id);
  assert.deepEqual(rankMexicanTitles([similarPolice,investigation,romance],taste,{anchor:beauty}).map(media=>media.id),[romance.id]);
});

test("Lumine carries genre and exclusions through follow-ups and recognizes earlier titles",()=>{
  const initial=lumineRequest("Recomiéndame K-dramas de romance, sin crímenes",[]);
  assert(initial.suggestions);
  const history=[{role:"user" as const,text:initial.prompt},{role:"assistant" as const,text:"Encontré una.",items:[romance]}];
  const follow=lumineRequest("Dame más opciones",history);
  assert(follow.prompt.includes("sin crímenes"));
  assert(follow.exclude.has("tv:"+romance.id));
  assert.equal(lumineRequest("¿De qué trata la primera?",history).reference?.id,romance.id);
  assert.equal(lumineRequest("Algo parecido a Belleza verdadera pero sin crimen",history).subject,"Belleza verdadera");
  const taste=recommendationSignals([],[],[],clock);
  assert.deepEqual(rankMexicanTitles([investigation,similarPolice,romance],taste,{prompt:initial.prompt}).map(media=>media.id),[romance.id]);
});

test("collections reuse the same identities and keep upcoming titles out",()=>{
  const shared={...romance,imdb:"tt1234567"};
  const translated={...shared,id:950,originalTitle:"High School Romance"};
  const upcoming={...investigation,releaseDate:"2999-01-01"};
  assert.deepEqual(distinctShelf([translated,upcoming,investigation,investigation],shelfKeys([shared])),[investigation]);
});

test("a focused K-drama request looks beyond the first regional page",async()=>{
  const original=globalThis.fetch;
  const requested:string[]=[];
  try{
    globalThis.fetch=(async input=>{
      const params=new URL(String(input),"https://luma.example").searchParams;
      const page=params.get("page")??"";
      requested.push(page);
      assert.equal(params.get("region"),"MX");
      assert.equal(params.get("facet"),"K-dramas");
      return Response.json({items:[page==="1"?investigation:romance],totalPages:4});
    }) as typeof fetch;
    const pool=await retrieveRecommendationPool([{type:"tv",facet:"K-dramas"}],new AbortController().signal);
    assert.deepEqual(requested.sort(),["1","2"]);
    assert.deepEqual(pool,[investigation,romance]);
  }finally{globalThis.fetch=original;}
});

test("a recent partially watched drama replaces an old binge and an old watchlist",()=>{
  const episodes=Array.from({length:80},(_,index)=>watched(police,"2026-10-01",index+1));
  const latest={...watched(beauty,"2026-12-19T11:40:00Z"),seconds:300,duration:3600};
  const taste=recommendationSignals([...episodes,latest],[],[police],clock);
  assert.equal(taste.positive[0].media.id,beauty.id);
  assert(!taste.positive.some(seed=>seed.media.id===police.id));
  assert.equal(rankMexicanTitles([similarPolice,investigation,romance],taste)[0]?.id,romance.id);
});

test("adult animation stays separate from family animation",()=>{
  const adult=series(400,"Space satire","en",[16,35,10765],"Adult animation about space and black comedy.");
  const similar=series(401,"Galactic parody","en",[16,35,10765],"Adult animation, space satire and alien adventure.");
  const kids=series(402,"Space children","en",[16,35,10751],"Family adventure and space.");
  const signals=recommendationSignals([watched(adult,"2026-12-18")],[],[],clock);
  assert.deepEqual(rankMexicanTitles([kids,similar],signals,{anchor:adult}).map(media=>media.id),[similar.id]);
  const hidden=recommendationSignals([watched(adult,"2026-12-18")],[],[],clock,new Set(["tv:401"]));
  assert.equal(rankMexicanTitles([similar],hidden).length,0);
});

test("compact int8 embeddings preserve signed values and reject invalid vectors",async()=>{
  const {decodeEmbedding}=await import("../lib/luma/semantic-recommendations");
  const original=Int8Array.from({length:128},(_,index)=>index===0?-127:index===1?127:0);
  const encoded=Buffer.from(original.buffer).toString("base64");
  const decoded=decodeEmbedding(encoded);
  assert.ok(decoded);
  assert.deepEqual(decoded.values,original);
  assert.equal(decodeEmbedding("invalid"),undefined);
  assert.equal(decodeEmbedding(Array(128).fill(0)),undefined);
  assert.deepEqual(decodeEmbedding(Array.from(original))?.values,original);
});
