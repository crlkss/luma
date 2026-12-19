import {readFile,writeFile,rename} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";

const token=process.env.TMDB_TOKEN;
const key=process.env.TMDB_API_KEY;
if(!token&&!key)throw Error("Configura el acceso de lectura de TMDB para enriquecer el índice.");
const file=new URL("../multiverso-local/public/luma-title-index.v1.json",import.meta.url);
const temporary=new URL("./title-index-enrichment.tmp",import.meta.url);
const titles=JSON.parse(await readFile(file,"utf8"));
const clean=value=>typeof value==="string"?value.trim().slice(0,125):"";
const terms=value=>[...new Set((value??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
  .split(/[^\p{L}\p{N}]+/u).filter(word=>word.length>=4))].sort().slice(0,90).join(" ");
const strings=(values,limit)=>[...new Set(values.map(clean).filter(Boolean))].slice(0,limit);
const markets=["MX","ES","AR","CO","CL","US","GB","CA"];
async function read(entry){
  const [tv,id,title,original]=entry;
  const url=new URL("https://api.themoviedb.org/3/"+(tv?"tv":"movie")+"/"+id);
  url.search=new URLSearchParams({language:"es-MX",append_to_response:"credits,keywords,alternative_titles,external_ids"});
  if(!token)url.searchParams.set("api_key",key);
  for(let attempt=0;attempt<3;attempt++){
    let response;
    try{
      response=await fetch(url,{headers:token?{Authorization:"Bearer "+token}:{},redirect:"error",signal:AbortSignal.timeout(8000)});
    }catch{await delay(600);continue;}
    if(response.status===429){
      await delay(Math.min(12_000,Math.max(2000,Number(response.headers.get("retry-after"))*1000||0)));
      continue;
    }
    if(response.status===401||response.status===403)throw Error("TMDB rechazó el acceso de lectura.");
    if(!response.ok)return entry;
    const data=await response.json();
    const alternate=data.alternative_titles?.titles??data.alternative_titles?.results??[];
    const aliases=strings(alternate.filter(row=>markets.includes(row.iso_3166_1)).map(row=>row.title)
      .filter(name=>name!==title&&name!==original),8);
    const keywords=strings((data.keywords?.keywords??data.keywords?.results??[]).map(row=>row.name),24);
    const cast=strings((data.credits?.cast??[]).map(row=>row.name),10);
    const imdb=data.external_ids?.imdb_id??data.imdb_id??"";
    return [...entry.slice(0,10),aliases,keywords,cast,terms(data.overview),imdb,Math.max(0,Number(data.vote_count)||0)];
  }
  return entry;
}
const pending=titles.map((row,index)=>({row,index})).filter(({row})=>row.length<16);
for(let offset=0;offset<pending.length;offset+=5){
  const group=pending.slice(offset,offset+5);
  await Promise.all([delay(510),...group.map(async ({row,index})=>{titles[index]=await read(row);})]);
  if(offset%200===195)console.log(Math.min(offset+5,pending.length)+" / "+pending.length);
}
const enriched=titles.filter(row=>row.length>=16).length;
if(enriched<titles.length*.90)throw Error("El índice se conservó; solo "+enriched+" fichas respondieron.");
await writeFile(temporary,JSON.stringify(titles)+"\n","utf8");
await rename(temporary,file);
console.log(enriched+" / "+titles.length+" fichas enriquecidas.");
