"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {retrieveRecommendationPool,seedFeed,type MexicanFeed} from "@/lib/luma/mexican-recommendations";
import {rankMexicanTitles,recommendationSignals,titleAliases} from "@/lib/luma/taste-ranking";
import {relatedCandidates} from "@/lib/luma/related-candidates";
import {semanticCandidates} from "@/lib/luma/semantic-recommendations";
import {readTitleIndex} from "@/lib/luma/title-index";
import {readHiddenRecommendations} from "@/lib/luma/recommendation-feedback";
import {PosterShelf,PosterSkeleton} from "./PrismaCatalog";

const empty:Media[]=[];

export default function RecommendationShelves({profile,progress,notes,watchlist,onOpen,excluded,onPreview,suspended=false}:{
  profile:string;progress:Progress[];notes:WatchNote[];watchlist:Media[];onOpen:(media:Media)=>void;
  excluded:ReadonlySet<string>;onPreview:(media:Media[])=>void;suspended?:boolean;
}){
  const [near,setNear]=useState(false);
  const [loading,setLoading]=useState(false);
  const [pool,setPool]=useState<{plan:string;items:Media[];semantic?:ReadonlyMap<string,number>;signals?:ReturnType<typeof recommendationSignals>;anchors?:ReturnType<typeof recommendationSignals>["positive"]}>({plan:"",items:[]});
  const anchor=useRef<HTMLDivElement>(null);
  const [hidden,setHidden]=useState(()=>readHiddenRecommendations(profile));
  useEffect(()=>{const refresh=()=>setHidden(readHiddenRecommendations(profile));window.addEventListener("luma:recommendation-feedback",refresh);return()=>window.removeEventListener("luma:recommendation-feedback",refresh);},[profile]);
  const signature=JSON.stringify([
    progress.slice(0,650).map(row=>[row.key,Math.floor((Date.parse(row.updatedAt)||0)/86400000),row.seconds>=90, row.seconds>=120,
      row.duration>0?Math.floor(Math.min(1,row.seconds/row.duration)*10):0]),
    notes.map(note=>[note.key,note.rating]),watchlist.map(media=>mediaKey(media)),[...hidden].sort()
  ]);
  const snapshot=useRef<{signature:string;signals:ReturnType<typeof recommendationSignals>}|undefined>(undefined);
  if(!snapshot.current||(!suspended&&snapshot.current.signature!==signature)){
    snapshot.current={signature,signals:recommendationSignals(progress,notes,watchlist,Date.now(),hidden)};
  }
  const signals=snapshot.current.signals;
  const [metadata,setMetadata]=useState<ReadonlyMap<string,Media>>(new Map());
  const published=useRef("");
  const completed=useRef<{plan:string;signals:typeof signals}|undefined>(undefined);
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
    if(!near||suspended||(completed.current?.plan===plan&&completed.current.signals===signals))return;
    const run=new AbortController();
    setLoading(true);
    const feeds=JSON.parse(plan) as MexicanFeed[];
    void Promise.all([retrieveRecommendationPool(feeds,run.signal).catch(()=>[]),semanticCandidates(signals,run.signal),relatedCandidates(signals,run.signal),readTitleIndex()]).then(([items,neighbors,related,indexed])=>{
      if(!run.signal.aborted){
        const index=new Map(indexed.map(media=>[mediaKey(media),media]));
        setMetadata(index);
        const enrich=(media:Media)=>{const hit=index.get(mediaKey(media));return hit?{...hit,...media,keywords:media.keywords?.length?media.keywords:hit.keywords,synopsisTerms:media.synopsisTerms||hit.synopsisTerms,voteCount:media.voteCount??hit.voteCount,popularity:media.popularity??hit.popularity}:media;};
        setPool({plan,items:[...items,...related,...neighbors.items].map(enrich),semantic:neighbors.scores,signals,anchors});
        completed.current={plan,signals};
      }
    }).catch(()=>{}).finally(()=>{if(!run.signal.aborted)setLoading(false);});
    return()=>run.abort();
  },[near,plan,signals,suspended]);

  const rows=useMemo(()=>{
    if(!pool.items.length)return [];
    const used=new Set([...excluded,...hidden]);
    const settledSignals=pool.signals??signals;
    const settledAnchors=pool.anchors??anchors;
    const marked=(items:Media[])=>{
      for(const media of items)for(const key of titleAliases(media))used.add(key);
      return items;
    };
    const more=settledAnchors.flatMap(({media})=>{
      const indexed=metadata.get(mediaKey(media));
      const anchor=indexed?{...indexed,...media,keywords:media.keywords?.length?media.keywords:indexed.keywords,synopsisTerms:media.synopsisTerms||indexed.synopsisTerms}:media;
      const items=rankMexicanTitles(pool.items,settledSignals,{anchor,excluded:used,limit:10});
      if(items.length<3)return [];
      return [{id:mediaKey(media),title:titleAliases(media).some(key=>settledSignals.seen.has(key))?
        `Porque viste ${media.title}`:`Si te gusta ${media.title}`,items:marked(items)}];
    });
    const main=marked(rankMexicanTitles(pool.items,settledSignals,{excluded:used,limit:12,semantic:pool.semantic}));
    return [
      ...(main.length?[{id:"for-you",title:settledAnchors.length?"Para ti":"Descubre en México",items:main}]:[]),
      ...more,
    ];
  },[pool,signals,anchors,excluded,metadata,hidden]);
  useEffect(()=>{
    const items=rows.length?rows.flatMap(row=>row.items):empty;
    const key=items.map(media=>mediaKey(media)).join("|");
    if(key===published.current)return;
    published.current=key;onPreview(items);
  },[rows,onPreview]);
  return <div ref={anchor} className="prisma-recommendations">
    {loading&&!rows.length&&<section className="prisma-shelf"><header><h2>Para ti</h2></header><PosterSkeleton rail/></section>}
    {rows.map(row=><PosterShelf key={row.id} title={row.title} items={row.items} onOpen={onOpen}/>)}
  </div>;
}
