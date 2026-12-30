"use client";

import {useCallback,useEffect,useRef,useState,type RefObject} from "react";
import {SkipForward} from "lucide-react";
import {NEXT_EPISODE_COUNTDOWN} from "./playback-segments";

export default function NextEpisodeButton({buttonRef,onNext,remaining,ended=false,running,rate=1,countdown,hidden=false}:{
 buttonRef?:RefObject<HTMLButtonElement|null>;
 onNext:()=>Promise<void>;
 remaining:number;
 ended?:boolean;
 running:boolean;
 rate?:number;
 countdown:boolean;
 hidden?:boolean;
}){
 const localButton=useRef<HTMLButtonElement>(null);
 const node=buttonRef??localButton;
 const [busy,setBusy]=useState(false);
 const pending=useRef(false);
 const automaticAttempt=useRef(false);
 const displayed=useRef(0);
 const advance=useCallback(async()=>{
   if(pending.current)return;
   pending.current=true;
   automaticAttempt.current=true;
   setBusy(true);
   try{await onNext();}finally{pending.current=false;setBusy(false);}
 },[onNext]);

 useEffect(()=>{
   if(ended&&!hidden&&!automaticAttempt.current)void advance();
 },[advance,ended,hidden]);

 useEffect(()=>{
   const button=node.current;
   if(!button)return;
   const position=ended?NEXT_EPISODE_COUNTDOWN:Math.max(0,NEXT_EPISODE_COUNTDOWN-remaining);
   const animate=countdown&&running&&!ended&&!matchMedia("(prefers-reduced-motion: reduce)").matches;
   const start=performance.now();
   let frame=0;
   if(!animate||Math.abs(displayed.current-position)>.7)displayed.current=position;
   const draw=(now:number)=>{
     const target=position+(animate?Math.min(.32,Math.max(0,(now-start)/1000))*rate:0);
     displayed.current=Math.min(NEXT_EPISODE_COUNTDOWN,Math.max(displayed.current,target));
     button.style.setProperty("--next-progress",`${displayed.current/NEXT_EPISODE_COUNTDOWN*100}%`);
     if(animate&&now-start<320&&displayed.current<NEXT_EPISODE_COUNTDOWN)frame=requestAnimationFrame(draw);
   };
   draw(start);
   return()=>cancelAnimationFrame(frame);
 },[countdown,ended,node,remaining,rate,running]);

 const label=busy?"Buscando episodio…":"Siguiente episodio";
 const content=<><SkipForward size={17} fill="currentColor" aria-hidden="true"/>{label}</>;
 return <button ref={node} className="next-episode-button" disabled={busy} hidden={hidden} onClick={()=>void advance()}>
   <span>{content}</span><span aria-hidden="true">{content}</span>
 </button>;
}
