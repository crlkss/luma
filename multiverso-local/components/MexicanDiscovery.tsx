"use client";

import {useEffect,useRef,useState} from "react";
import {type Media} from "@/lib/types";
import type {HomeDiscoveryCategory} from "@/lib/home-discovery";
import {distinctShelf,shelfKeys} from "@/lib/luma/shelf-previews";
import {mexicanPage,varietyFeeds} from "@/lib/luma/mexican-recommendations";
import {CatalogContinuation,PosterShelf} from "./PrismaCatalog";

export default function MexicanDiscovery({onOpen,onBrowse,reserved,featuredFeeds}:{
  reserved:ReadonlySet<string>;featuredFeeds:ReadonlySet<string>;
  onOpen:(media:Media)=>void;onBrowse:(category:HomeDiscoveryCategory)=>void;
}){
  const feeds=useRef([...varietyFeeds].sort((a,b)=>Number(featuredFeeds.has(a.type+":"+a.facet))-Number(featuredFeeds.has(b.type+":"+b.facet)))).current;
  const [rows,setRows]=useState<{category:HomeDiscoveryCategory;items:Media[]}[]>([]);
  const [state,setState]=useState({loading:false,error:"",more:true,step:0});
  const active=useRef<AbortController|null>(null);
  const visited=useRef(new Set<string>());
  const offset=useRef(0);
  const cursor=useRef(0);
  const exhausted=useRef(new Set<number>());
  useEffect(()=>()=>active.current?.abort(),[]);

  async function next(){
    if(active.current||exhausted.current.size===feeds.length)return;
    const run=new AbortController();
    active.current=run;
    setState(previous=>({...previous,loading:true,error:""}));
    const added:typeof rows=[];
    try{
      let attempts=0;
      while(added.length<2&&attempts++<3&&exhausted.current.size<feeds.length){
        const jobs:{slot:number;index:number;page:number;feed:typeof feeds[number]}[]=[];
        for(let scanned=0;scanned<feeds.length&&jobs.length<2;scanned++){
          const slot=cursor.current++;
          const index=(slot+offset.current)%feeds.length;
          if(exhausted.current.has(index))continue;
          jobs.push({slot,index,page:1+Math.floor(slot/feeds.length),feed:feeds[index]});
        }
        const results=await Promise.allSettled(jobs.map(job=>mexicanPage(job.feed,job.page,run.signal)));
        if(run.signal.aborted)return;
        for(const [n,result] of results.entries()){
          const {slot,index,page,feed}=jobs[n];
          if(result.status==="rejected")continue;
          if(page>=result.value.totalPages)exhausted.current.add(index);
          const items=distinctShelf(result.value.items,new Set([...visited.current,...reserved]),12);
          if(items.length<3)continue;
          for(const key of shelfKeys(items))visited.current.add(key);
          const special=feed.facet==="Anime"||feed.facet==="K-dramas";
          const title=special?feed.facet:`${feed.facet} · ${feed.type==="tv"?"Series":"Películas"}`;
          added.push({category:{...feed,id:`mexico-${slot}`,title},items});
        }
        if(results.length&&results.every(result=>result.status==="rejected")){cursor.current-=jobs.length;throw Error("Catálogo no disponible");}
      }
      setRows(previous=>[...previous,...added]);
      setState(previous=>({step:previous.step+1,loading:false,error:"",more:exhausted.current.size<feeds.length}));
    }catch(error){
      if(!run.signal.aborted){
        if(added.length)setRows(previous=>[...previous,...added]);
        setState(previous=>({...previous,loading:false,error:"No se pudieron cargar más colecciones de México."}));
      }
    }finally{if(active.current===run)active.current=null;}
  }

  return <>
    {rows.map(({category,items})=><PosterShelf key={category.id} title={category.title} items={items}
      onOpen={onOpen} onMore={()=>onBrowse(category)}/>)}
    <CatalogContinuation autoTv more={state.more} loading={state.loading} error={state.error} load={()=>void next()} page={state.step} unit="colecciones"/>
  </>;
}
