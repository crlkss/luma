import {writeFile} from "node:fs/promises";

const endpoint="https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-catalog";
const groups=[
  ["movie",30,{}],["tv",30,{}],
  ["movie",6,{watch_region:"MX",with_watch_monetization_types:"flatrate|free|ads|rent|buy"}],
  ["tv",6,{watch_region:"MX",with_watch_monetization_types:"flatrate|free|ads|rent|buy"}],
  ["movie",5,{sort_by:"vote_average.desc","vote_count.gte":"900"}],
  ["tv",5,{sort_by:"vote_average.desc","vote_count.gte":"350"}],
  ["tv",5,{with_original_language:"ja",with_genres:"16"}],
  ["tv",5,{with_original_language:"ko",with_genres:"18"}],
];
const requests=groups.flatMap(([type,pages,filters])=>Array.from({length:pages},(_,index)=>({type,
  query:{source:"tmdb",path:"discover/"+type,language:"es-MX",sort_by:"popularity.desc",page:String(index+1),
    ...filters},
})));
const titles=new Map();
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
        if(titles.has(key))continue;
        titles.set(key,[type==="tv"?1:0,item.id,title,original===title?"":original||"",
          (item.first_air_date||item.release_date||"").slice(0,4),Math.round((item.vote_average||0)*10),
          item.poster_path,item.backdrop_path||"",item.original_language||"",item.genre_ids||[]]);
      }
    }catch(error){
      errors++;
      console.warn(type+" page "+query.page+": "+error.message);
    }
  }));
}
if(titles.size<1000)throw Error("El índice no se reemplazó: solo se obtuvieron "+titles.size+" títulos.");
const output=new URL("../multiverso-local/public/luma-title-index.v1.json",import.meta.url);
await writeFile(output,JSON.stringify([...titles.values()])+"\n","utf8");
console.log(titles.size+" fichas indexadas, "+errors+" páginas sin respuesta.");
