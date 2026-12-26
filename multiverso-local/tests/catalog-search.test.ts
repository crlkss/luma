import assert from "node:assert/strict";
import {catalogProgram,curatedHome,curatedTv} from "../lib/luma/catalog-programs";
import {canonicalTitle,fuzzyTitleScore,genreSearchCategories} from "../lib/luma/catalog-search";
import {matchIndexedTitles} from "../lib/luma/title-index";
import {catalogFieldMatcher} from "../lib/luma/catalog-ranking";
import {rankMexicanTitles,recommendationSignals,titleAliases} from "../lib/luma/taste-ranking";
import {shufflePlan} from "../lib/luma/mexican-recommendations";
import {findTitles,rankCatalogHits} from "../lib/luma/find-title";
import type {Media} from "../lib/types";

const title=(name:string,language:string,genres:number[],id=1):Media=>({
  id,type:"tv",title:name,originalLanguage:language,genres,rating:8,year:"2024",poster:"cover",backdrop:"",overview:"",
});

for(const q of ["k drama","kdrama","k-drama","K-DRAMAS","series coreanas"]){
  assert.deepEqual(genreSearchCategories(q).map(row=>row.facet),["K-dramas"]);
}
assert.deepEqual(genreSearchCategories("películas de acción").map(row=>row.type),["movie"]);
assert.deepEqual(genreSearchCategories("La historia sin fin"),[]);
assert(fuzzyTitleScore("one pice",["One Piece"])>.89);
assert(fuzzyTitleScore("el metanlist",["El mentalista","The Mentalist"])>.8);
assert(fuzzyTitleScore("intestellar",["Interestelar","Interstellar"])>.85);
assert(fuzzyTitleScore("beaking bda",["Breaking Bad"])>.85);
assert(fuzzyTitleScore("el avtaar",["Avatar"])>.75);
assert(fuzzyTitleScore("atack titan",["Attack on Titan"])>.85);
assert(fuzzyTitleScore("princesa mononke",["La princesa Mononoke"])>.85);
assert(fuzzyTitleScore("piratas caribe",["Piratas del Caribe"])>.90);
assert(fuzzyTitleScore("dark dark",["Dark"])<.6);
assert.equal(matchIndexedTitles("strager thigns",[
  title("Cosas extrañas","es",[18],9),
  {...title("Fenómenos extraños","en",[18],42),originalTitle:"Stranger Things"},
])[0]?.media.id,42);
assert.equal(canonicalTitle("boku no hero"),"My Hero Academia");
assert(fuzzyTitleScore("mentalsita",["El mentalista"])>.85);
assert(catalogProgram(title("Sturm der Liebe","de",[18])));
assert(catalogProgram(title("MBC 베스트극장","ko",[18])));
assert(catalogProgram(title("The Tonight Show Starring Jimmy Fallon","en",[10767])));
assert(!catalogProgram(title("Detective Conan","ja",[16,9648])));
assert(!curatedTv(title("Soap serial","de",[18,10766])));
assert(curatedTv(title("Telenovela mexicana","es",[18,10766]),"Telenovela"));
assert(curatedTv(title("El juego del calamar","ko",[18]),"K-dramas"));
assert(!curatedTv(title("Off-topic","en",[18]),"K-dramas"));

const actionMatch=catalogFieldMatcher("acción");
const weighted=[
  {...title("La noche fría","es",[],7),overview:"Se enfrentan a una acción inesperada"},
  {...title("Sierra verde","es",[],6),cast:["Acción"]},
  {...title("El día rojo","es",[],5),keywords:["acción"]},
  {...title("La colina","es",[10759],4)},
  {...title("A toda máquina","es",[],3),alternateTitles:["Acción"]},
  {...title("Acción de medianoche","es",[10759],2)},
  {...title("Acción","es",[],1)},
];
assert.deepEqual(weighted.map(item=>actionMatch(item)?.weight),[15,35,45,60,75,85,100]);
assert.deepEqual(rankCatalogHits("accion",weighted.map(media=>({media,checked:false,services:[]}))).map(hit=>hit.media.id),
  [4,2]);
const games=[{...title("Juegos","es",[],90),type:"movie" as const,voteCount:4},
  {...title("Los juegos del hambre","en",[28,12],91),type:"movie" as const,voteCount:22000,popularity:70}];
assert.equal(rankCatalogHits("juegos",games.map(media=>({media,checked:false,services:[]})))[0]?.media.id,91);
const anime=[title("Anime","en",[18],92),{...title("One Piece","ja",[16,10759],93),voteCount:5000},
  {...title("La princesa Mononoke","ja",[16],94),type:"movie" as const,voteCount:8000}];
assert.deepEqual(rankCatalogHits("anime",anime.map(media=>({media,checked:false,services:[]}))).map(hit=>hit.media.id),[94,93]);
assert.equal(catalogFieldMatcher("tom cruise")({...weighted[0],cast:["Tom Cruise"]})?.field,"cast");
assert.equal(catalogFieldMatcher("viaje temporal")({...weighted[0],synopsisTerms:"viaje misterioso temporal ciudad"})?.field,"synopsis");
assert(!curatedHome({...title("Recep İvedik 8 - Bölüm 1: Veresiye","tr",[35]),type:"movie"}));
assert(!curatedHome({...title("Estreno futuro","en",[35]),type:"movie",releaseDate:"2999-01-01"}));
assert(curatedHome({...title("Película mexicana","es",[35]),type:"movie"}));
const seed=title("Mi anime","ja",[16,10759],800);
const liked=title("Otro anime","ja",[16,10759],801);
const elsewhere=title("Comedia occidental","en",[35],802);
const seen=title("Anime ya visto","ja",[16,10759],803);
const profile=recommendationSignals([seed,seen].map(media=>({key:"tv:"+media.id,media,
  seconds:1000,duration:1100,updatedAt:"2026-12-12T00:00:00Z"})),[],[seed],Date.parse("2026-12-19"));
assert.equal(shufflePlan(profile,0)[0].feed.facet,"Anime");
assert.notDeepEqual(shufflePlan(profile,0),shufflePlan(profile,1));
assert.deepEqual(rankMexicanTitles([seen,elsewhere,liked],profile,{shuffle:true}).map(item=>item.id),[801,802]);
assert(!rankMexicanTitles([liked],profile,{shuffle:true,excluded:new Set(titleAliases(liked))}).length);

async function integration(){
  const original=globalThis.fetch;
  try{
    const calls:string[]=[];
    globalThis.fetch=(async (input)=>{
      const url=new URL(String(input),"https://luma.example");
      const q=url.searchParams.get("q")||"";
      calls.push(url.pathname+" "+q);
      if(url.pathname==="/api/discovery"){
        const facet=url.searchParams.get("facet");
        if(facet==="Anime")return Response.json({items:url.searchParams.get("type")==="tv"?anime:[],totalPages:4});
        assert.equal(facet,"K-dramas");
        return Response.json({items:[title("El juego del calamar","ko",[18]),title("논스톱","ko",[18],2)],totalPages:4});
      }
      const media=q==="piece"||q==="pice"||q==="one"?title("One Piece","ja",[16]):q==="space"?title("Space Rangers","en",[10759]):null;
      return Response.json({items:media?[{media,checked:false,services:[]}]:[],totalPages:1});
    }) as typeof fetch;
    assert.deepEqual((await findTitles("k-drama",1,new AbortController().signal)).items.map(hit=>hit.media.title),["El juego del calamar"]);
    assert.deepEqual((await findTitles("anime",1,new AbortController().signal)).items.map(hit=>hit.media.id),[94,93]);
    assert(!calls.includes("/api/search anime"));
    assert.deepEqual((await findTitles("one pice",1,new AbortController().signal)).items.map(hit=>hit.media.title),["One Piece"]);
    assert.deepEqual((await findTitles("space ranegers",1,new AbortController().signal)).items.map(hit=>hit.media.title),["Space Rangers"]);
    assert(calls.includes("/api/search space"));
  }finally{globalThis.fetch=original;}
}
void integration().then(()=>console.log("Erratas, géneros y filtros comprobados."));
