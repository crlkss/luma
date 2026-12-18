"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {recommendationRows,tasteSeeds} from "@/lib/recommendations";
import {PosterShelf} from "./PrismaCatalog";
import {curateForTaste,curatorCandidate,summarizeTaste} from "@/lib/luma/curator";
import {LoaderCircle,Sparkles} from "lucide-react";

export default function RecommendationShelves({progress,notes,watchlist,onOpen}:{
  progress:Progress[]; notes:WatchNote[]; watchlist:Media[]; onOpen:(media:Media)=>void;
}){
  const [near,setNear]=useState(false);
  const [results,setResults]=useState<Record<string,Media[]>>({});
  const [curated,setCurated]=useState<Media[]>([]);
  const [curating,setCurating]=useState(false);
  const [curatorMessage,setCuratorMessage]=useState("");
  const anchor=useRef<HTMLDivElement>(null);
  const seeds=useMemo(()=>near?tasteSeeds(progress,notes,watchlist):[],[near,progress,notes,watchlist]);
  const keys=useMemo(()=>seeds.map(seed=>mediaKey(seed.media)).join(","),[seeds]);

  useEffect(()=>{
    if(!anchor.current)return;
    if(typeof IntersectionObserver==="undefined"){setNear(true);return;}
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      setNear(true);
    },{rootMargin:"350px"});
    observer.observe(anchor.current);
    return()=>observer.disconnect();
  },[]);

  useEffect(()=>{
    if(!near||!keys)return;
    const run=new AbortController();
    async function load(){
      for(const key of keys.split(",")){
        if(run.signal.aborted)return;
        const [type,id]=key.split(":");
        try{
          const response=await fetch(`/api/recommendations/${type}/${id}`,{signal:run.signal});
          if(!response.ok)continue;
          const {items}=await response.json();
          if(!run.signal.aborted&&Array.isArray(items))setResults(previous=>({...previous,[key]:items}));
        }catch{if(run.signal.aborted)return;}
      }
    }
    void load();
    return()=>run.abort();
  },[near,keys]);

  const rows=useMemo(()=>seeds.length?recommendationRows(seeds,seeds.map(seed=>results[mediaKey(seed.media)]??[]),progress):[],
    [seeds,results,progress]);
  const candidates=useMemo(()=>{
    const unique=new Map<string,Media>();
    for(const row of rows)for(const item of row.items){
      if(item.id<1||item.live||unique.has(mediaKey(item)))continue;
      unique.set(mediaKey(item),item);
    }
    return [...unique.values()].slice(0,60);
  },[rows]);
  async function makeShelf(){
    if(curating)return;
    if(candidates.length<8){setCuratorMessage("Necesito algunas recomendaciones más para elegir una buena mezcla. Valora o termina un par de títulos y vuelve a intentarlo.");return;}
    const taste=summarizeTaste(progress,notes,watchlist);
    if(!taste.genres.length){setCuratorMessage("Aún no conozco tus gustos. Marca como favorita o termina una película o serie y vuelve a probar.");return;}
    setCurating(true);setCuratorMessage("");
    try{
      const pool=candidates.map(curatorCandidate);
      const keys=await curateForTaste(taste,pool);
      const byKey=new Map(candidates.map(item=>[mediaKey(item),item]));
      const ordered=keys.map(key=>byKey.get(key)).filter((item):item is Media=>!!item);
      if(ordered.length<6)throw new Error("No encontré suficientes títulos distintos para armar la sección.");
      setCurated(ordered);
      setCuratorMessage("Tu sección quedó lista.");
    }catch(error){
      setCuratorMessage(error instanceof Error?error.message:"No se pudo crear tu sección ahora.");
    }finally{setCurating(false);}
  }
  return <div ref={anchor} className="prisma-recommendations">
    {rows.map(row=><PosterShelf key={row.id} title={row.title} items={row.items} onOpen={onOpen}/>)}
    {curated.length>0&&<PosterShelf title="Elegido para ti" items={curated} onOpen={onOpen}/>}
    <div className="luma-curator-action">
      <button type="button" className="secondary luma-curator-button" onClick={()=>void makeShelf()} disabled={curating||!near}
        aria-busy={curating}>
        {curating?<LoaderCircle size={18} className="luma-curator-spinner"/>:<Sparkles size={18}/>}
        {curating?"Preparando tu sección…":curated.length?"Otra mezcla para mí":"Crear mi sección"}
      </button>
      {curatorMessage&&<p className="luma-curator-message" role="status" aria-live="polite">{curatorMessage}</p>}
    </div>
  </div>;
}
