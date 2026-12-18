import type {Media} from "../types";

export type CatalogGenreCategory={id:string;type:Media["type"];facet:string;title:string};

// The same labels power result tags, genre shortcuts and typo-tolerant search.
const movieGenres:Record<number,string>={28:"Acción",12:"Aventura",16:"Animación",35:"Comedia",80:"Crimen",99:"Documentales",18:"Drama",10751:"Familia",14:"Fantasía",36:"Historia",27:"Terror",10402:"Música",9648:"Misterio",10749:"Romance",878:"Ciencia ficción",10770:"Película de TV",53:"Suspenso",10752:"Guerra",37:"Western"};
const tvGenres:Record<number,string>={10759:"Acción y aventura",16:"Animación",35:"Comedia",80:"Crimen",99:"Documentales",18:"Drama",10751:"Familia",10762:"Infantil",9648:"Misterio",10765:"Ciencia ficción y fantasía",10766:"Telenovela",10768:"Guerra y política",37:"Western"};

export function mediaGenreLabels(media:Pick<Media,"type"|"genres"|"originalLanguage">){
  const map=media.type==="tv"?tvGenres:movieGenres;
  const labels=[...new Set((media.genres||[]).flatMap(id=>map[id]?[map[id]]:[]))];
  if(media.type==="tv"&&media.originalLanguage==="ko")labels.unshift("K-drama");
  if(media.type==="tv"&&media.originalLanguage==="ja"&&media.genres?.includes(16))labels.unshift("Anime");
  return [...new Set(labels)].slice(0,3);
}

const categoryRows:[Media["type"],string,string][]=[
  ["tv","Anime","Anime"],["movie","Anime","Anime · Películas"],["tv","K-dramas","K-dramas"],
  ["tv","Telenovela","Telenovelas"],
  ["movie","Acción","Acción · Películas"],["tv","Acción","Acción · Series"],
  ["movie","Aventura","Aventura · Películas"],["tv","Aventura","Aventura · Series"],
  ["movie","Animación","Animación · Películas"],["tv","Animación","Animación · Series"],
  ["movie","Comedia","Comedia · Películas"],["tv","Comedia","Comedia · Series"],
  ["movie","Crimen","Crimen · Películas"],["tv","Crimen","Crimen · Series"],
  ["movie","Documentales","Documentales · Películas"],["tv","Documentales","Documentales · Series"],
  ["movie","Drama","Drama · Películas"],["tv","Drama","Drama · Series"],
  ["movie","Familia","Familia · Películas"],["tv","Familia","Familia · Series"],
  ["movie","Fantasía","Fantasía · Películas"],["tv","Fantasía","Fantasía · Series"],
  ["movie","Historia","Historia · Películas"],["movie","Terror","Terror · Películas"],
  ["movie","Música","Música · Películas"],["movie","Misterio","Misterio · Películas"],["tv","Misterio","Misterio · Series"],
  ["movie","Romance","Romance · Películas"],["tv","Romance","Romance · Series"],
  ["movie","Ciencia ficción","Ciencia ficción · Películas"],["tv","Ciencia ficción","Ciencia ficción · Series"],
  ["movie","Suspenso","Suspenso · Películas"],["tv","Suspenso","Suspenso · Series"],
  ["movie","Guerra","Guerra · Películas"],["tv","Guerra y política","Guerra y política · Series"],
  ["movie","Western","Western · Películas"],["tv","Western","Western · Series"],
  ["tv","Infantil","Series infantiles"],
];
export const searchGenreCategories:CatalogGenreCategory[]=categoryRows.map(([type,facet,title],index)=>({id:`search-genre-${index}`,type,facet,title}));

const fold=(value:string)=>value.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const aliases:Record<string,string[]>={
  "anime":["anime","animacion japonesa"],"K-dramas":["kdrama","k drama","drama coreano","series coreanas","doramas","dorama"],
  "Detectives":["detective","detectives","policiaco","policiales"],
  "Acción":["accion","action","accion y aventura"],"Aventura":["aventura","adventure"],"Animación":["animacion","animation","dibujos animados"],
  "Comedia":["comedia","comedias","humor","comedy"],"Crimen":["crimen","criminal","crime"],
  "Documentales":["documental","documentales","documentary"],"Drama":["drama","dramas"],"Familia":["familia","familiar","family"],
  "Fantasía":["fantasia","fantasy"],"Historia":["historia","historicas","history"],"Terror":["terror","horror"],
  "Música":["musica","music"],"Misterio":["misterio","misterios","mystery"],"Romance":["romance","romantica","romantico"],
  "Ciencia ficción":["ciencia ficcion","ciencia-ficcion","scifi","sci fi","ficcion"],"Suspenso":["suspenso","thriller","thrillers"],
  "Guerra":["guerra","war"],"Guerra y política":["guerra y politica"],"Western":["western","vaqueros"],"Infantil":["infantil","ninos","kids"],
  "Telenovela":["telenovela","telenovelas","soap opera"],
};

export function genreSearchCategories(query:string):CatalogGenreCategory[]{
  const term=fold(query);
  if(!term)return [];
  const movieOnly=/\b(pelicula|peliculas|film|films|cine)\b/.test(term);
  const tvOnly=/\b(serie|series|show|shows|dorama|doramas)\b/.test(term);
  const aliasesFlat=Object.entries(aliases).flatMap(([facet,words])=>words.map(word=>({facet,word:fold(word)})));
  const found=aliasesFlat
    .filter(({word})=>term===word||(` ${term} `).includes(` ${word} `))
    .sort((a,b)=>b.word.length-a.word.length)[0];
  const fuzzy=found?undefined:aliasesFlat.map(entry=>({entry,score:fuzzyTitleScore(term,[entry.word])}))
    .filter(({entry,score})=>entry.word.length>=4&&score>=.78)
    .sort((a,b)=>b.score-a.score)[0]?.entry;
  if(!found&&!fuzzy)return [];
  const {facet}=(found||fuzzy)!;
  if(facet==="anime")return searchGenreCategories.filter(row=>row.facet==="Anime"&&(!movieOnly||row.type==="movie")&&(!tvOnly||row.type==="tv"));
  if(facet==="K-dramas")return searchGenreCategories.filter(row=>row.facet===facet);
  if(facet==="Detectives")return searchGenreCategories.filter(row=>["Crimen","Misterio"].includes(row.facet)&&(!movieOnly||row.type==="movie")&&(!tvOnly||row.type==="tv"));
  if(facet==="Guerra")return searchGenreCategories.filter(row=>["Guerra","Guerra y política"].includes(row.facet)&&(!movieOnly||row.type==="movie")&&(!tvOnly||row.type==="tv"));
  return searchGenreCategories.filter(row=>row.facet===facet&&(!movieOnly||row.type==="movie")&&(!tvOnly||row.type==="tv"));
}

export function fuzzyTitleScore(query:string,titles:unknown[]){
  const q=fold(query);
  if(!q)return 0;
  const candidates=titles.filter((value):value is string=>typeof value==="string"&&!!value).map(fold);
  let best=0;
  for(const title of candidates){
    if(title===q){best=Math.max(best,1);continue;}
    if(title.includes(q))best=Math.max(best,.98);
    if(q.includes(title)&&title.length>=4)best=Math.max(best,.9);
    const queryWords=q.split(" ").filter(Boolean),titleWords=title.split(" ").filter(Boolean);
    let total=0,weight=0;
    for(const word of queryWords){
      if(word.length<3){const hit=titleWords.includes(word)?1:0;total+=hit*word.length;weight+=word.length;continue;}
      const nearest=titleWords.reduce((score,item)=>Math.max(score,editSimilarity(word,item)),0);
      const wordWeight=Math.min(word.length,8);
      total+=nearest*wordWeight;weight+=wordWeight;
    }
    if(weight)best=Math.max(best,total/weight);
  }
  return best;
}

function editSimilarity(a:string,b:string){
  if(a===b)return 1;
  if(Math.abs(a.length-b.length)>2)return 0;
  let previous=Array.from({length:b.length+1},(_,index)=>index);
  for(let i=1;i<=a.length;i++){
    const current=[i];
    for(let j=1;j<=b.length;j++)current[j]=Math.min(current[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));
    previous=current;
  }
  return 1-previous[b.length]/Math.max(a.length,b.length);
}
