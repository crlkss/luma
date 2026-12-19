import type {Media} from "@/lib/types";

const endpoint="https://simmoxdguvnigzulgpbf.supabase.co/functions/v1/luma-curator";
export type LumineMessage={role:"user"|"assistant";text:string};
const movieGenres:Record<number,string>={28:"Acción",12:"Aventura",16:"Animación",35:"Comedia",80:"Crimen",99:"Documental",18:"Drama",10751:"Familia",14:"Fantasía",36:"Historia",27:"Terror",10402:"Música",9648:"Misterio",10749:"Romance",878:"Ciencia ficción",53:"Thriller",10752:"Bélica",37:"Western"};
const tvGenres:Record<number,string>={10759:"Acción y aventura",16:"Animación",35:"Comedia",80:"Crimen",99:"Documental",18:"Drama",10751:"Familia",10762:"Infantil",9648:"Misterio",10765:"Ciencia ficción y fantasía",10766:"Telenovela",10768:"Política y guerra",37:"Western"};

export type CuratorCandidate={key:string;title:string;type:Media["type"];year:string;genres:string[];language:string;rating:number;overview?:string};
export type LumineContext={goal:"suggest"|"title"|"chat";taste:string[];request:string};

export function curatorCandidate(media:Media):CuratorCandidate{
  const names=media.type==="movie"?movieGenres:tvGenres;
  return {
    key:`${media.type}:${media.id}`,
    title:media.title.slice(0,100),
    type:media.type,
    year:String(media.year||"").slice(0,4),
    genres:[...new Set((media.genres||[]).map(id=>names[id]).filter(Boolean))].slice(0,6),
    language:(media.originalLanguage||"").slice(0,5),
    overview:media.overview?.slice(0,440),
    rating:Number.isFinite(media.rating)?Math.max(0,Math.min(10,media.rating)):0,
  };
}

export async function chatWithLumine(history:LumineMessage[],candidates:CuratorCandidate[],signal:AbortSignal,context?:LumineContext){
  const response=await fetch(endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",referrerPolicy:"no-referrer",
    signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
    body:JSON.stringify({mode:"chat",history:history.slice(-8),candidates:candidates.slice(0,14),context}),
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||typeof data?.answer!=="string"||!data.answer.trim())throw new Error("Lumine no pudo responder.");
  const keys:string[]=Array.isArray(data.keys)?data.keys.filter((key:unknown):key is string=>typeof key==="string"):[];
  return {answer:data.answer as string,keys};
}

export async function replyAsLumine(ticket:string){
  const response=await fetch(endpoint,{
    method:"POST",headers:{"Content-Type":"application/json"},credentials:"omit",referrerPolicy:"no-referrer",
    signal:AbortSignal.timeout(20_000),keepalive:true,body:JSON.stringify({mode:"community",ticket}),
  });
  if(!response.ok)throw new Error("Lumine aún no pudo responder en el hilo.");
}
