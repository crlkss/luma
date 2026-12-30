"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {retrieveRecommendationPool,seedFeed,type MexicanFeed} from "@/lib/luma/mexican-recommendations";
import {rankMexicanTitles,recommendationSignals,titleAliases} from "@/lib/luma/taste-ranking";
import {relatedCandidates} from "@/lib/luma/related-candidates";
import {semanticCandidates} from "@/lib/luma/semantic-recommendations";
import {readHiddenRecommendations,hideRecommendation} from "@/lib/luma/recommendation-feedback";
import {PosterShelf,PosterSkeleton} from "./PrismaCatalog";

const empty:Media[]=[];

export default function RecommendationShelves({profile,progress,notes,watchlist,onOpen,excluded,onPreview}:{
  profile:string;progress:Progress[];notes:WatchNote[];watchlist:Media[];onOpen:(media:Media)=>void;
  excluded:ReadonlySet<string>;onPreview:(media:Media[])=>void;
}){
  const [near,setNear]=useState(false);
  const [loading,setLoading]=useState(false);
  const [pool,setPool]=useState<{plan:string;items:Media[];semantic?:ReadonlyMap<string,number>}>({plan:"",items:[]});
  const anchor=useRef<HTMLDivElement>(null);
  const [hidden,setHidden]=useState(()=>readHiddenRecommendations(profile));
  const signals=useMemo(()=>recommendationSignals(progress,notes,watchlist,Date.now(),hidden),[progress,notes,watchlist,hidden]);
  const anchors=useMemo(()=>{
    const families=new Set<string>();
    return signals.positive.filter(({media,weight})=>{
      const feed=seedFeed(media);
      const key=feed.type+":"+feed.facet;
      if(weight<.65||families.has(key))return false;
      families.add(key);
      return true;
    }).slice(0,3);
  },[signals]);
  const plan=useMemo(()=>{
    const preferred=anchors.map(({media})=>seedFeed(media));
    const basics:MexicanFeed[]=[{type:"movie",facet:""},{type:"tv",facet:""}];
    return JSON.stringify([...new Map([...preferred,...basics].map(feed=>[feed.type+":"+feed.facet,feed])).values()].slice(0,5));
  },[anchors]);

  useEffect(()=>{
    const node=anchor.current;
    if(!node)return;
    if(typeof IntersectionObserver==="undefined"){setNear(true);return;}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();setNear(true);}
    },{rootMargin:"720px"});
    observer.observe(node);
    return()=>observer.disconnect();
  },[]);

  useEffect(()=>{
    if(!near)return;
    const run=new AbortController();
    setLoading(true);
    const feeds=JSON.parse(plan) as MexicanFeed[];
    void Promise.all([retrieveRecommendationPool(feeds,run.signal,items=>{if(items.length>=6&&!run.signal.aborted)setPool({plan,items});}).catch(()=>[]),semanticCandidates(signals,run.signal),relatedCandidates(signals,run.signal)]).then(([items,neighbors,related])=>{
      if(!run.signal.aborted)setPool({plan,items:[...items,...related,...neighbors.items],semantic:neighbors.scores});
    }).catch(()=>{}).finally(()=>{if(!run.signal.aborted)setLoading(false);});
    return()=>run.abort();
  },[near,plan,signals]);

  const rows=useMemo(()=>{
    if(!pool.items.length||pool.plan!==plan)return [];
    const used=new Set(excluded);
    const marked=(items:Media[])=>{
      for(const media of items)for(const key of titleAliases(media))used.add(key);
      return items;
    };
    const main=marked(rankMexicanTitles(pool.items,signals,{excluded:used,limit:12,semantic:pool.semantic}));
    const more=anchors.flatMap(({media})=>{
      const items=rankMexicanTitles(pool.items,signals,{anchor:media,excluded:used,limit:10,semantic:pool.semantic});
      if(items.length<4)return [];
      return [{id:mediaKey(media),title:titleAliases(media).some(key=>signals.seen.has(key))?
        `Porque viste ${media.title}`:`Si te gusta ${media.title}`,items:marked(items)}];
    });
    return [
      ...(main.length?[{id:"for-you",title:anchors.length?"Para ti":"Descubre en México",items:main}]:[]),
      ...more,
    ];
  },[pool,plan,signals,anchors,excluded]);
  useEffect(()=>{onPreview(rows.length?rows.flatMap(row=>row.items):empty);},[rows,onPreview]);
  return <div ref={anchor} className="prisma-recommendations">
    {loading&&!rows.length&&<section className="prisma-shelf"><header><h2>Para ti</h2></header><PosterSkeleton rail/></section>}
    {rows.map(row=><PosterShelf key={row.id} title={row.title} items={row.items} onOpen={onOpen} onHide={media=>setHidden(hideRecommendation(profile,media))}/>)}
  </div>;
}
