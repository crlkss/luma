import type {Media,Progress,WatchNote} from "@/lib/types";
import {catalogProgram} from "./catalog-programs";

const endpoint="https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-curator";
export type LumineMessage={role:"user"|"assistant";text:string};
const movieGenres:Record<number,string>={28:"Acción",12:"Aventura",16:"Animación",35:"Comedia",80:"Crimen",99:"Documental",18:"Drama",10751:"Familia",14:"Fantasía",36:"Historia",27:"Terror",10402:"Música",9648:"Misterio",10749:"Romance",878:"Ciencia ficción",53:"Thriller",10752:"Bélica",37:"Western"};
const tvGenres:Record<number,string>={10759:"Acción y aventura",16:"Animación",35:"Comedia",80:"Crimen",99:"Documental",18:"Drama",10751:"Familia",10762:"Infantil",9648:"Misterio",10765:"Ciencia ficción y fantasía",10766:"Telenovela",10768:"Política y guerra",37:"Western"};

export type CuratorCandidate={key:string;title:string;type:Media["type"];year:string;genres:string[];language:string;rating:number};
export type CuratorTaste={genres:{name:string;weight:number}[];types:Media["type"][];decades:number[]};

export function summarizeTaste(progress:Progress[],notes:WatchNote[],watchlist:Media[],now=Date.now()):CuratorTaste{
  const ratings=new Map(notes.map(note=>[note.key,note.rating]));
  const genreWeights=new Map<string,number>();
  const typeWeights=new Map<Media["type"],number>();
  const decadeWeights=new Map<number,number>();
  const signals=new Map<string,{media:Media;weight:number}>();
  const add=(media:Media,weight:number)=>{
    if(media.live||catalogProgram(media)||!Number.isFinite(weight)||weight<=0)return;
    const key=`${media.type}:${media.id}`;
    if(weight>(signals.get(key)?.weight||0))signals.set(key,{media,weight});
  };
  for(const record of progress){
    const completion=record.duration>0?Math.min(1,record.seconds/record.duration):0;
    if(completion<.2)continue;
    const rating=ratings.get(record.key)??ratings.get(`${record.media.type}:${record.media.id}`);
    if(rating!==null&&rating!==undefined&&rating<6)continue;
    const age=Math.max(0,now-Date.parse(record.updatedAt));
    const recency=Number.isFinite(age)?1/(1+age/15552000000):.35;
    add(record.media,(.5+completion+(rating||0)/10)*recency);
  }
  for(const media of watchlist){
    const rating=ratings.get(`${media.type}:${media.id}`);
    if(rating==null)add(media,.42);
    else if(rating>=7)add(media,.7+rating/10);
  }
  for(const {media,weight} of signals.values()){
    typeWeights.set(media.type,(typeWeights.get(media.type)||0)+weight);
    for(const id of media.genres||[]){
      const name=(media.type==="movie"?movieGenres:tvGenres)[id];
      if(name)genreWeights.set(name,(genreWeights.get(name)||0)+weight);
    }
    const year=Number(media.year);
    if(year>=1900&&year<=new Date(now).getFullYear()){
      const decade=Math.floor(year/10)*10;
      decadeWeights.set(decade,(decadeWeights.get(decade)||0)+weight);
    }
  }
  const genres=[...genreWeights].sort((a,b)=>b[1]-a[1]).slice(0,8);
  const maxGenre=genres[0]?.[1]||1;
  return {
    genres:genres.map(([name,weight])=>({name,weight:Number((weight/maxGenre).toFixed(2))})),
    types:[...typeWeights].sort((a,b)=>b[1]-a[1]).map(([type])=>type),
    decades:[...decadeWeights].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([decade])=>decade),
  };
}

export function curatorCandidate(media:Media):CuratorCandidate{
  const names=media.type==="movie"?movieGenres:tvGenres;
  return {
    key:`${media.type}:${media.id}`,
    title:media.title.slice(0,100),
    type:media.type,
    year:String(media.year||"").slice(0,4),
    genres:[...new Set((media.genres||[]).map(id=>names[id]).filter(Boolean))].slice(0,6),
    language:(media.originalLanguage||"").slice(0,5),
    rating:Number.isFinite(media.rating)?Math.max(0,Math.min(10,media.rating)):0,
  };
}

export async function curateForTaste(taste:CuratorTaste,candidates:CuratorCandidate[],signal?:AbortSignal,prompt=""):Promise<string[]>{
  const response=await fetch(endpoint,{
    method:"POST",
    headers:{"Content-Type":"application/json","Accept":"application/json"},
    body:JSON.stringify({taste,candidates:candidates.slice(0,60),...(prompt?{prompt:prompt.slice(0,240)}:{})}),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(14000)]):AbortSignal.timeout(14000),
    credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(typeof data?.error==="string"?data.error:"No se pudo crear tu sección ahora.");
  if(!Array.isArray(data?.keys))throw new Error("La respuesta de recomendaciones no era válida.");
  return data.keys.filter((key:unknown):key is string=>typeof key==="string").slice(0,18);
}

export async function chatWithLumine(history:LumineMessage[],candidates:CuratorCandidate[],signal:AbortSignal){
  const response=await fetch(endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",referrerPolicy:"no-referrer",
    signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
    body:JSON.stringify({mode:"chat",history:history.slice(-8),candidates:candidates.slice(0,14)}),
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||typeof data?.answer!=="string"||!data.answer.trim())throw new Error("Lumine no pudo responder.");
  return {answer:data.answer as string,keys:Array.isArray(data.keys)?data.keys as string[]:[]};
}

export async function replyAsLumine(ticket:string){
  const response=await fetch(endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",referrerPolicy:"no-referrer",
    signal:AbortSignal.timeout(20_000),keepalive:true,body:JSON.stringify({mode:"community",ticket}),
  });
  if(!response.ok)throw new Error("Lumine aún no pudo responder en el hilo.");
}
