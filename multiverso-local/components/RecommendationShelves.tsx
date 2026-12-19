"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {recommendationRows,tasteSeeds} from "@/lib/recommendations";
import {mexicanPage,seedFeed,similarInMexico} from "@/lib/luma/mexican-recommendations";
import {PosterShelf} from "./PrismaCatalog";

export default function RecommendationShelves({progress,notes,watchlist,onOpen}:{
  progress:Progress[];notes:WatchNote[];watchlist:Media[];onOpen:(media:Media)=>void;
}){
  const [near,setNear]=useState(false);
  const [suggestions,setSuggestions]=useState<Media[][]>([]);
  const anchor=useRef<HTMLDivElement>(null);
  const seeds=useMemo(()=>tasteSeeds(progress,notes,watchlist),[progress,notes,watchlist]);
  const seedRef=useRef(seeds);
  seedRef.current=seeds;
  const keys=seeds.map(seed=>mediaKey(seed.media)).join(",");

  useEffect(()=>{
    const node=anchor.current;
    if(!node)return;
    if(typeof IntersectionObserver==="undefined"){setNear(true);return;}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();setNear(true);}
    },{rootMargin:"350px"});
    observer.observe(node);
    return()=>observer.disconnect();
  },[]);

  useEffect(()=>{
    if(!near||!keys)return;
    setSuggestions([]);
    const run=new AbortController();
    const pending=new Map<string,Promise<{items:Media[]}>>();
    void Promise.all(seedRef.current.map(async ({media})=>{
      const feed=seedFeed(media);
      const key=feed.type+":"+feed.facet;
      if(!pending.has(key)){
        pending.set(key,mexicanPage(feed,1,run.signal).catch(()=>({items:[]})));
      }
      const page=await pending.get(key)!;
      return similarInMexico(media,page.items);
    })).then(rows=>{if(!run.signal.aborted)setSuggestions(rows);});
    return()=>run.abort();
  },[keys,near]);

  const rows=useMemo(()=>recommendationRows(seeds,suggestions,progress),[seeds,suggestions,progress]);
  return <div ref={anchor} className="prisma-recommendations">
    {rows.map(row=><PosterShelf key={row.id} title={row.title} items={row.items} onOpen={onOpen}/>)}
  </div>;
}
