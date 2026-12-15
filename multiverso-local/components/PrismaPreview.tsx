"use client";

import {useEffect,useRef,useState} from "react";
import {Volume2,VolumeX} from "lucide-react";
import type {Media} from "@/lib/types";

const youtubeOrigin="https://www.youtube-nocookie.com";

export default function PrismaPreview({media,active,delay,detail=false}:{
  media:Media;active:boolean;delay:number;detail?:boolean;
}) {
  const [source,setSource]=useState<string>();
  const [youtube,setYoutube]=useState<string>();
  const bounds=useRef<HTMLSpanElement>(null);
  const [visible,setVisible]=useState(false);
  const [muted,setMuted]=useState(true);
  const video=useRef<HTMLVideoElement>(null);
  const frame=useRef<HTMLIFrameElement>(null);
  const deadline=useRef<number|undefined>(undefined);
  const retiring=useRef<number|undefined>(undefined);
  const live=useRef(active);
  live.current=active;

  function command(func:string) {
    frame.current?.contentWindow?.postMessage(JSON.stringify({event:"command",func,args:[]}),youtubeOrigin);
  }
  function listen() {
    frame.current?.contentWindow?.postMessage(JSON.stringify({event:"listening"}),youtubeOrigin);
  }

  function stop() {
    setVisible(false);
    setYoutube(undefined);
    video.current?.pause();
    clearTimeout(deadline.current);
  }
  function finish() {
    stop();
    clearTimeout(retiring.current);
    retiring.current=window.setTimeout(()=>setSource(undefined),260);
  }
  useEffect(()=>()=>clearTimeout(retiring.current),[]);
  useEffect(()=>{
    clearTimeout(retiring.current);
    if(!active){
      finish();
      return()=>clearTimeout(retiring.current);
    }
    const preference=matchMedia("(prefers-reduced-motion: reduce)");
    setSource(undefined);
    setYoutube(undefined);
    setMuted(true);
    if(preference.matches||document.hidden)return;
    const controller=new AbortController();
    if(!document.head.querySelector('link[data-preview-connection]')){
      const link=document.createElement("link");
      link.rel="preconnect";link.href=youtubeOrigin;link.dataset.previewConnection="";
      document.head.appendChild(link);
    }
    const params=new URLSearchParams({type:media.type,tmdb:String(media.id),mode:"video"});
    if(media.imdb)params.set("imdb",media.imdb);
    const timer=window.setTimeout(async()=>{
      try{
        const response=await fetch("/api/jellyfin-preview?"+params,{signal:controller.signal});
        if(response.status!==200)return;
        const data=await response.json();
        if(controller.signal.aborted)return;
        if(typeof data.url==="string"&&/^\/api\/jellyfin-preview\?clip=[\w.-]+$/.test(data.url))setSource(data.url);
        else if(typeof data.youtube==="string"&&/^[\w-]{11}$/.test(data.youtube)){
          const area=bounds.current?.getBoundingClientRect();
          if(!area||area.width<200||area.bottom<=0||area.top>=innerHeight)return;
          const visibleHeight=Math.min(area.bottom,innerHeight)-Math.max(0,area.top);
          if(visibleHeight>area.height/2)setYoutube(data.youtube);
        }
      }catch{}
    },delay);
    function suspend(){
      if(!document.hidden&&!preference.matches)return;
      controller.abort();
      clearTimeout(timer);
      finish();
    }
    document.addEventListener("visibilitychange",suspend);
    if(preference.addEventListener)preference.addEventListener("change",suspend);
    else preference.addListener(suspend);
    return()=>{
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange",suspend);
      if(preference.removeEventListener)preference.removeEventListener("change",suspend);
      else preference.removeListener(suspend);
    };
  },[active,delay,media.id,media.type,media.imdb]);
  useEffect(()=>{
    const element=video.current;
    if(!active||!source||!element)return;
    const fail=()=>{
      if(!live.current)return;
      if(!source.includes("&format=")){
        stop();
        setSource(source+"&format=mp4");
      }else finish();
    };
    element.addEventListener("error",fail,{once:true});
    deadline.current=window.setTimeout(fail,7000);
    void element.play().catch(error=>{if(error.name!=="AbortError")fail();});
    return()=>{
      clearTimeout(deadline.current);
      element.removeEventListener("error",fail);
      element.pause();
    };
  },[source,active]);

  useEffect(()=>{
    if(!active||!youtube)return;
    let started=false;
    let retired=false;
    let reveal:number|undefined;
    let end:number|undefined;
    const retire=()=>{
      if(retired)return;
      retired=true;
      setVisible(false);
      setYoutube(undefined);
    };
    function receive(event:MessageEvent) {
      if(event.origin!==youtubeOrigin||event.source!==frame.current?.contentWindow||typeof event.data!=="string")return;
      try {
        const message=JSON.parse(event.data);
        if(message.event==="onReady"){
          command("mute");
          command("playVideo");
        }
        const state=message.event==="onStateChange"?message.info:message.info?.playerState;
        if(state===1&&!started){
          started=true;
          reveal=window.setTimeout(()=>{
            if(!retired&&live.current)setVisible(true);
          },350);
          end=window.setTimeout(retire,14_000);
        }
        // Swap straight back to the cover before a paused player can paint its overlay.
        if((started&&(state===0||state===2))||message.event==="onError"||message.event==="onAutoplayBlocked")retire();
      } catch {}
    }
    const polling=window.setInterval(listen,300);
    const timeout=window.setTimeout(()=>{if(!started)retire();},8500);
    window.addEventListener("message",receive);
    return()=>{
      retired=true;
      clearTimeout(reveal);
      clearTimeout(end);
      clearTimeout(timeout);
      clearInterval(polling);
      window.removeEventListener("message",receive);
    };
  },[youtube,active]);

  const label=muted?"Activar sonido de la vista previa":"Silenciar vista previa";
  return <>
    <span ref={bounds} className="prisma-preview-bounds" aria-hidden="true"/>
    {(source||youtube)&&<div className="prisma-preview-layer" data-visible={visible&&active} aria-hidden="true">
      {youtube?<iframe ref={frame} tabIndex={-1} title="Tráiler de YouTube" allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
        src={youtubeOrigin+"/embed/"+youtube+"?autoplay=1&mute=1&controls=0&fs=0&disablekb=1&playsinline=1&rel=0&enablejsapi=1&origin="+encodeURIComponent(location.origin)}
        onLoad={listen}/>:<video key={source} ref={video} src={source} muted={muted} playsInline disablePictureInPicture disableRemotePlayback
        onPlaying={()=>{if(live.current){clearTimeout(deadline.current);setVisible(true);}}}
        onTimeUpdate={event=>{if(event.currentTarget.currentTime>=14)finish();}} onEnded={finish}/>}
    </div>}
    {visible&&active&&<button type="button" className={"prisma-preview-sound"+(detail?" is-detail":"")}
      aria-label={label} title={label} onClick={()=>{
        if(video.current)video.current.muted=!muted;
        else command(muted?"unMute":"mute");
        setMuted(!muted);
      }}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button>}
  </>;
}
export function ContinuePreview({media,enabled,children}:{
  media:Media;enabled:boolean;children:React.ReactNode;
}) {
  const visual=useRef<HTMLDivElement>(null);
  const [hover,setHover]=useState(false);
  useEffect(()=>{
    if(!enabled){setHover(false);return;}
    const card=visual.current?.closest(".continue-card");
    if(!card)return;
    let timeout:number|undefined;
    const enter=(event:Event)=>{
      if((event as PointerEvent).pointerType!=="mouse")return;
      clearTimeout(timeout);
      setHover(true);
    };
    const leave=()=>{
      clearTimeout(timeout);
      timeout=window.setTimeout(()=>setHover(false),180);
    };
    card.addEventListener("pointerenter",enter);
    card.addEventListener("pointerleave",leave);
    card.addEventListener("pointercancel",leave);
    return()=>{
      clearTimeout(timeout);
      card.removeEventListener("pointerenter",enter);
      card.removeEventListener("pointerleave",leave);
      card.removeEventListener("pointercancel",leave);
    };
  },[enabled]);
  return <div className="continue-visual" ref={visual} data-preview-engaged={enabled&&hover}>
    {children}
    {enabled&&<PrismaPreview media={media} delay={420} active={hover}/>}
  </div>;
}

export function DetailPreview({media}: {media:Media}) {
  const ref=useRef<HTMLDivElement>(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    if(!ref.current)return;
    const observer=new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting&&entries[0].intersectionRatio>=.55),{threshold:.55});
    observer.observe(ref.current);
    return()=>observer.disconnect();
  },[]);
  return <div className="detail-preview-region" ref={ref}>
    <PrismaPreview media={media} delay={320} active={visible} detail/>
  </div>;
}





