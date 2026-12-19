"use client";

import {useEffect,useRef,useState} from "react";
import {mediaKey,type Media} from "@/lib/types";
import type {HomeDiscoveryCategory} from "@/lib/home-discovery";
import {mexicanPage,varietyFeeds} from "@/lib/luma/mexican-recommendations";
import {CatalogContinuation,PosterShelf} from "./PrismaCatalog";

export default function MexicanDiscovery({onOpen,onBrowse}:{
  onOpen:(media:Media)=>void;onBrowse:(category:HomeDiscoveryCategory)=>void;
}){
  const [rows,setRows]=useState<{category:HomeDiscoveryCategory;items:Media[]}[]>([]);
  const [state,setState]=useState({loading:false,error:"",more:true,step:0});
  const active=useRef<AbortController|null>(null);
  const visited=useRef(new Set<string>());
  const offset=useRef(Math.floor(Math.random()*varietyFeeds.length));
  const cursor=useRef(0);
  const exhausted=useRef(new Set<number>());
  useEffect(()=>()=>active.current?.abort(),[]);

  async function next(){
    if(active.current||exhausted.current.size===varietyFeeds.length)return;
    const run=new AbortController();
    active.current=run;
    setState(previous=>({...previous,loading:true,error:""}));
    const added:typeof rows=[];
    try{
      let attempts=0;
      while(added.length<2&&attempts++<4&&exhausted.current.size<varietyFeeds.length){
        const slot=cursor.current;
        const index=(slot+offset.current)%varietyFeeds.length;
        const page=1+Math.floor(slot/varietyFeeds.length);
        if(exhausted.current.has(index)){cursor.current++;continue;}
        const feed=varietyFeeds[index];
        const result=await mexicanPage(feed,page,run.signal);
        if(run.signal.aborted)return;
        cursor.current++;
        if(page>=result.totalPages)exhausted.current.add(index);
        const items=result.items.filter(item=>!visited.current.has(mediaKey(item))).slice(0,16);
        if(items.length<3)continue;
        for(const item of items)visited.current.add(mediaKey(item));
        const special=feed.facet==="Anime"||feed.facet==="K-dramas";
        const title=special?feed.facet:`${feed.facet} · ${feed.type==="tv"?"Series":"Películas"}`;
        added.push({category:{...feed,id:`mexico-${slot}`,title},items});
      }
      setRows(previous=>[...previous,...added]);
      setState(previous=>({step:previous.step+1,loading:false,error:"",more:exhausted.current.size<varietyFeeds.length}));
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
