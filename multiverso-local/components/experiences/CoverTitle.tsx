"use client";

import {useEffect,useRef,useState} from "react";
import type {Media} from "@/lib/types";

const requests=new Map<string,Promise<string|null>>();
const waiting:(()=>void)[]=[];
let active=0;
function next(){
  while(active<3&&waiting.length)waiting.shift()?.();
}
function onePieceLogo(type: Media["type"], id: number) {
  return type === "tv" && (id === 37854 || id === 100_000_388_629)
    ? "https://image.tmdb.org/t/p/w500/9gpPRqhgPzxdhvgixODD8ox2JkS.png" : undefined;
}

export function logoFor(type:Media["type"],id:number){
  const fixed=onePieceLogo(type,id);
  if(fixed)return Promise.resolve(fixed);
  const key=`${type}/${id}`;
  const known=requests.get(key);
  if(known)return known;
  const request=new Promise<string|null>(resolve=>{
    waiting.push(()=>{
      active++;
      void fetch(`/api/title-logo/${key}`,{signal:AbortSignal.timeout(8000)})
        .then(response=>{
          if(!response.ok)throw new Error();
          return response.json();
        })
        .then(data=>resolve(data.logo||null))
        .catch(()=>{requests.delete(key);resolve(null);})
        .finally(()=>{active--;next();});
    });
    next();
  });
  if(requests.size>=320)requests.delete(requests.keys().next().value!);
  requests.set(key,request);
  return request;
}

export default function CoverTitle({media,enabled,resolvedLogo}:{media:Media;enabled:boolean;resolvedLogo?:string|null}){
  const ref=useRef<HTMLSpanElement>(null);
  const fixed=onePieceLogo(media.type,media.id);
  const [logo,setLogo]=useState<string|null>(null);
  const [loaded,setLoaded]=useState(false);
  useEffect(()=>{
    const node=ref.current;
    if(fixed||resolvedLogo!==undefined||!enabled||!node||!Number.isSafeInteger(media.id)||media.id<1||media.id>2147483647)return;
    let current=true;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      void logoFor(media.type,media.id).then(url=>{if(current)setLogo(url);});
    });
    observer.observe(node);
    return()=>{current=false;observer.disconnect();};
  },[enabled,media.type,media.id,resolvedLogo,fixed]);
  const displayLogo=fixed|| (resolvedLogo===undefined?logo:resolvedLogo);
  return <span ref={ref} className="tile-title" data-logo={!!displayLogo&&(!!fixed||resolvedLogo!==undefined||loaded)}>
    {displayLogo&&<img className="tile-wordmark" src={displayLogo} alt="" decoding="async"
      onLoad={()=>setLoaded(true)} onError={()=>{setLogo(null);setLoaded(false);}}/>}
    <span className="tile-title-text">{media.title}</span>
  </span>;
}

