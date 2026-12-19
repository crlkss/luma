import assert from "node:assert/strict";
import {catalogProgram,curatedTv} from "../lib/luma/catalog-programs";
import {canonicalTitle,fuzzyTitleScore,genreSearchCategories} from "../lib/luma/catalog-search";
import {findTitles} from "../lib/luma/find-title";
import type {Media} from "../lib/types";

const title=(name:string,language:string,genres:number[],id=1):Media=>({
  id,type:"tv",title:name,originalLanguage:language,genres,rating:8,year:"2024",poster:"cover",backdrop:"",overview:"",
});

for(const q of ["k drama","kdrama","k-drama","K-DRAMAS","series coreanas"]){
  assert.deepEqual(genreSearchCategories(q).map(row=>row.facet),["K-dramas"]);
}
assert.deepEqual(genreSearchCategories("películas de acción").map(row=>row.type),["movie"]);
assert.deepEqual(genreSearchCategories("La historia sin fin"),[]);
assert.equal(canonicalTitle("one pice"),"One Piece");
assert.equal(canonicalTitle("el metanlist"),"El mentalista");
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

async function integration(){
  const original=globalThis.fetch;
  try{
    const calls:string[]=[];
    globalThis.fetch=(async (input)=>{
      const url=new URL(String(input),"https://luma.example");
      const q=url.searchParams.get("q")||"";
      calls.push(url.pathname+" "+q);
      if(url.pathname==="/api/discovery"){
        assert.equal(url.searchParams.get("facet"),"K-dramas");
        return Response.json({items:[title("El juego del calamar","ko",[18]),title("논스톱","ko",[18],2)],totalPages:4});
      }
      const media=q==="One Piece"?title("One Piece","ja",[16]):q==="space"?title("Space Rangers","en",[10759]):null;
      return Response.json({items:media?[{media,checked:false,services:[]}]:[],totalPages:1});
    }) as typeof fetch;
    assert.deepEqual((await findTitles("k-drama",1,new AbortController().signal)).items.map(hit=>hit.media.title),["El juego del calamar"]);
    assert.deepEqual((await findTitles("one pice",1,new AbortController().signal)).items.map(hit=>hit.media.title),["One Piece"]);
    assert.deepEqual((await findTitles("space ranegers",1,new AbortController().signal)).items.map(hit=>hit.media.title),["Space Rangers"]);
    assert(calls.includes("/api/search space"));
  }finally{globalThis.fetch=original;}
}
void integration().then(()=>console.log("Erratas, géneros y filtros comprobados."));
