import {readFile,writeFile} from "node:fs/promises";

const endpoint="https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-catalog";
const popular=[
  ["movie",30,{}],["tv",30,{}],
  ["movie",6,{watch_region:"MX",with_watch_monetization_types:"flatrate|free|ads|rent|buy"}],
  ["tv",6,{watch_region:"MX",with_watch_monetization_types:"flatrate|free|ads|rent|buy"}],
  ["movie",5,{sort_by:"vote_average.desc","vote_count.gte":"900"}],
  ["tv",5,{sort_by:"vote_average.desc","vote_count.gte":"350"}],
  ["tv",5,{with_original_language:"ja",with_genres:"16"}],
  ["tv",5,{with_original_language:"ko",with_genres:"18"}],
];
const historical=[
  ["movie",24,{sort_by:"vote_count.desc"}],["tv",24,{sort_by:"vote_count.desc"}],
  ...["1980-01-01","1990-01-01","2000-01-01","2010-01-01","2020-01-01"].flatMap(start=>{
    const end=String(Number(start.slice(0,4))+9)+"-12-31";
    return [["movie",3,{"primary_release_date.gte":start,"primary_release_date.lte":end,sort_by:"vote_count.desc"}],
      ["tv",3,{"first_air_date.gte":start,"first_air_date.lte":end,sort_by:"vote_count.desc"}]];
  }),
];
const semantic=[
  ...["movie","tv"].flatMap(type=>[["en",12],["es",8],["fr",4],["pt",4]].map(([language,pages])=>[type,pages,{with_original_language:language,sort_by:"vote_count.desc","vote_count.gte":"40"}])),
  ["tv",22,{with_original_language:"ja",with_genres:"16",sort_by:"vote_count.desc","vote_count.gte":"25"}],
  ["tv",20,{with_original_language:"ko",with_genres:"18",sort_by:"vote_count.desc","vote_count.gte":"20"}],
  ...[16,35,80,18,10765,9648].map(genre=>["tv",8,{with_original_language:"en",with_genres:String(genre),sort_by:"vote_count.desc","vote_count.gte":"30"}]),
  ...[16,28,35,27,878,10749,53,12].map(genre=>["movie",8,{with_original_language:"en",with_genres:String(genre),sort_by:"vote_count.desc","vote_count.gte":"50"}]),
];
const output=new URL("../multiverso-local/public/luma-title-index.v1.json",import.meta.url);
const semanticMode=process.argv.includes("--semantic");
const extend=process.argv.includes("--extend")||semanticMode;
const requests=(semanticMode?semantic:extend?historical:popular).flatMap(([type,pages,filters])=>Array.from({length:pages},(_,index)=>({type,
  query:{source:"tmdb",path:"discover/"+type,language:"es-MX",sort_by:"popularity.desc",page:String(index+1),
    ...filters},
})));
const previous=JSON.parse(await readFile(output,"utf8").catch(error=>{
  if(error.code==="ENOENT"&&!extend)return "[]";
  throw error;
}));
const prior=new Map(previous.map(row=>[(row[0]?"tv:":"movie:")+row[1],row]));
const titles=extend?new Map(prior):new Map();
let errors=0;
for(let offset=0;offset<requests.length;offset+=5){
  await Promise.all(requests.slice(offset,offset+5).map(async ({type,query})=>{
    try{
      const response=await fetch(endpoint+"?"+new URLSearchParams(query),{signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw Error(String(response.status));
      const {results}=await response.json();
      for(const item of results){
        const title=item.name||item.title;
        const original=item.original_name||item.original_title;
        if(item.adult||!title||!item.poster_path||!Number.isSafeInteger(item.id))continue;
        if(type==="tv"&&item.genre_ids?.some(id=>[10763,10764,10767].includes(id)))continue;
        const key=type+":"+item.id;
        if(titles.has(key)){
          const existing=titles.get(key);
          if(!existing[13]&&item.overview){existing[13]=item.overview.slice(0,700);existing[15]=item.vote_count||0;}
          continue;
        }
        titles.set(key,[type==="tv"?1:0,item.id,title,original===title?"":original||"",
          (item.first_air_date||item.release_date||"").slice(0,4),Math.round((item.vote_average||0)*10),
          item.poster_path,item.backdrop_path||"",item.original_language||"",item.genre_ids||[],...(prior.get(key)?.slice(10)??[[],[],[],(item.overview||"").slice(0,700),"",item.vote_count||0])]);
      }
    }catch(error){
      errors++;
      console.warn(type+" page "+query.page+": "+error.message);
    }
  }));
}
if(titles.size<1000)throw Error("El índice no se reemplazó: solo se obtuvieron "+titles.size+" títulos.");
await writeFile(output,JSON.stringify([...titles.values()])+"\n","utf8");
console.log(titles.size+" fichas indexadas, "+errors+" páginas sin respuesta.");
