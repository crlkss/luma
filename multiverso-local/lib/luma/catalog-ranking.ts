import type {Media} from "../types";
import {canonicalTitle,genreSearchCategories,mediaGenreLabels,titleMatcher} from "./catalog-search";

export const searchFieldWeights={
  exact:100,title:85,alternate:75,genre:60,keyword:45,cast:35,synopsis:15,
} as const;
type Field=keyof typeof searchFieldWeights;
type FieldMatch={field:Field;weight:number;quality:number};

const normalize=(text:string)=>text.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu," ").trim();
const genreGroups:Record<string,number[]>={
  "Suspenso":[53,9648],"Romance":[10749],"Acción":[28,10759],"Aventura":[12,10759],
  "Ciencia ficción":[878,10765],"Fantasía":[14,10765],"Guerra y política":[10768],
};

export function matchesGenreIntent(media:Media,categories:ReturnType<typeof genreSearchCategories>){
  return categories.some(({type,facet})=>{
    if(type!==media.type)return false;
    const language=media.originalLanguage?.split("-")[0];
    if(facet==="Anime")return language==="ja"&&!!media.genres?.includes(16);
    if(facet==="K-dramas")return language==="ko"&&!!media.genres?.includes(18)&&!media.genres.includes(10766);
    if(facet==="Telenovela")return !!media.genres?.includes(10766);
    const labels=mediaGenreLabels(media,30);
    return labels.some(label=>labelCategories(label).some(candidate=>candidate.type===type&&candidate.facet===facet))||
      !!genreGroups[facet]?.some(id=>media.genres?.includes(id));
  });
}

export function catalogPopularity(media:Media){
  const votes=Math.max(0,media.voteCount??0);
  const popularity=Math.max(0,media.popularity??0);
  return Math.min(25,Math.log1p(votes)*2.25+Math.log1p(popularity)*.75)+Math.min(2,Math.max(0,media.rating||0)/5);
}

export function titleSearchRank(query:string,media:Media,match:FieldMatch){
  const words=normalize(query).split(" ").filter(Boolean);
  const broad=words.length===1;
  // For a short token, a strong partial match with substantial audience evidence can outrank an obscure exact title.
  const titleField=["exact","title","alternate"].includes(match.field);
  const relevance=match.weight*(broad&&titleField?.6:1)*match.quality;
  return relevance+catalogPopularity(media)*(broad&&titleField?1:.28);
}

const categoriesByLabel=new Map<string,ReturnType<typeof genreSearchCategories>>();
const metadataCache=new WeakMap<Media,{keywords:string[];cast:string[];labels:string[]}>();
function labelCategories(label:string){
  let value=categoriesByLabel.get(label);
  if(!value){value=genreSearchCategories(label);categoriesByLabel.set(label,value);}
  return value;
}

export function catalogFieldMatcher(query:string){
  const normalized=normalize(query);
  const title=titleMatcher(query,false);
  const genres=genreSearchCategories(query);
  const canonical=normalize(canonicalTitle(query));
  const tokens=normalized.split(" ");
  const words=[...new Set(tokens.filter(word=>word.length>=4))];
  function matchNames(values:string[]){
    const anchored=[];
    for(const value of values){
      if(value===normalized)return 1;
      const phrase=" "+value+" ";
      if(phrase.includes(" "+normalized+" "))return .98;
      if(words.some(word=>phrase.includes(" "+word+" ")||word.length>=5&&phrase.includes(" "+word.slice(0,3))))
        anchored.push(value);
    }
    return anchored.length?title(anchored):0;
  }
  const result=(field:Field,quality:number):FieldMatch=>({field,weight:searchFieldWeights[field],quality});
  return (media:Media):FieldMatch|undefined=>{
    if(!normalized)return;
    const main=normalize(media.title);
    if(main===normalized)return result("exact",1);
    const primary=title([media.title]);
    if(primary>=.77)return result("title",primary);
    const alias=canonical!==normalized&&main===canonical?1:
      title([media.originalTitle,...(media.alternateTitles??[])]);
    if(alias>=.77)return result("alternate",alias);

    let indexed=metadataCache.get(media);
    if(!indexed){
      indexed={keywords:[...(media.keywords??[]),...(media.brands??[])].map(normalize),
        cast:(media.cast??[]).map(normalize),labels:mediaGenreLabels(media,30)};
      metadataCache.set(media,indexed);
    }
    const {labels}=indexed;
    const labelScore=title(labels);
    const category=genres.some(({type,facet})=>type===media.type&&(
      labels.some(label=>labelCategories(label).some(candidate=>candidate.facet===facet&&candidate.type===type)) ||
      (genreGroups[facet]?.some(id=>media.genres?.includes(id))??false)
    ));
    if(category||labelScore>=.9)return result("genre",category?1:labelScore);
    const keyword=matchNames(indexed.keywords);
    if(keyword>=.89)return result("keyword",keyword);
    const cast=matchNames(indexed.cast);
    if(cast>=.88)return result("cast",cast);
    if(!words.length)return;
    const synopsis=" "+(media.synopsisTerms??normalize(media.overview||""))+" ";
    if(words.every(word=>synopsis.includes(" "+word+" ")))return result("synopsis",1);
  };
}

export function compareCatalogMatches(a:FieldMatch,b:FieldMatch){
  return b.weight-a.weight||b.quality-a.quality;
}
