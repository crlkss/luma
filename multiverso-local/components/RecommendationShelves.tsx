"use client";

import {useEffect,useRef,useState} from "react";
import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {recommendationRows,tasteSeeds} from "@/lib/recommendations";
import {PosterShelf} from "./PrismaCatalog";

export default function RecommendationShelves({progress,notes,watchlist,onOpen}:{
  progress:Progress[]; notes:WatchNote[]; watchlist:Media[]; onOpen:(media:Media)=>void;
}){
  const [near,setNear]=useState(false);
  const [results,setResults]=useState<Record<string,Media[]>>({});
  const anchor=useRef<HTMLDivElement>(null);
  const seeds=tasteSeeds(progress,notes,watchlist);
  const keys=seeds.map(seed=>mediaKey(seed.media)).join(",");

  useEffect(()=>{
    if(!anchor.current)return;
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

  const rows=recommendationRows(seeds,seeds.map(seed=>results[mediaKey(seed.media)]??[]),progress);
  return <div ref={anchor} className="prisma-recommendations">
    {rows.map(row=><PosterShelf key={row.id} title={row.title} items={row.items} onOpen={onOpen}/>)}
  </div>;
}
