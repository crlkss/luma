import type {Media} from "../types";
import {catalogProgram} from "./catalog-programs";
import {titleMatcher} from "./catalog-search";

type Entry=[0|1,number,string,string,string,number,string,string,string,number[],
  string[]?,string[]?,string[]?,string?,string?,number?];
let indexed:Promise<Media[]>|undefined;

export function readTitleIndex(){
  if(typeof document==="undefined")return Promise.resolve([]);
  return indexed??=fetch(new URL("luma-title-index.v1.json",document.baseURI),{cache:"no-cache"})
    .then(response=>{
      if(!response.ok)throw new Error("Índice de títulos no disponible");
      return response.json() as Promise<Entry[]>;
    }).then(entries=>entries.map(([tv,id,title,originalTitle,year,rating,poster,backdrop,originalLanguage,genres,
      alternateTitles,keywords,cast,synopsisTerms,imdb,voteCount]):Media=>({
      id,tmdbId:id,type:tv?"tv":"movie",title,originalTitle:originalTitle||undefined,year,
      rating:rating/10,poster:poster?"https://image.tmdb.org/t/p/w342"+poster:"",
      backdrop:backdrop?"https://image.tmdb.org/t/p/w1280"+backdrop:"",
      originalLanguage,genres,overview:"",alternateTitles,keywords,cast,synopsisTerms,imdb:imdb||undefined,voteCount,
    })).filter(media=>!catalogProgram(media)))
    .catch(()=>{indexed=undefined;return [];});
}

export function matchIndexedTitles(query:string,titles:Media[],limit=20){
  const match=titleMatcher(query);
  return titles.map(media=>({media,score:match([media.title,media.originalTitle])}))
    .filter(({score})=>score>=.79)
    .sort((a,b)=>b.score-a.score).slice(0,limit);
}
