"use client";

import {useEffect,useRef,useState,type PointerEvent} from "react";

export function playbackTime(value:number){
  const seconds=Math.max(0,Math.floor(value||0));
  const minute=String(Math.floor(seconds/60)%60).padStart(2,"0");
  return `${seconds>=3600?Math.floor(seconds/3600)+":":""}${minute}:${String(seconds%60).padStart(2,"0")}`;
}

export function NativeTimeline({time,duration,buffer,disabled,seek,preview}:{
  time:number;
  duration:number;
  buffer?:number;
  disabled:boolean;
  seek:(value:number)=>Promise<unknown>;
  preview?:(value:number|null)=>Promise<string|undefined>;
}){
  const pointer=useRef<number|null>(null);
  const seekRequest=useRef(0);
  const [hover,setHover]=useState<{seconds:number;x:number}|null>(null);
  const [frame,setFrame]=useState<{seconds:number;image:string}>();
  const provider=useRef(preview);
  provider.current=preview;
  const hoverSecond=hover?Math.floor(hover.seconds):null;
  useEffect(()=>{
    if(hoverSecond===null||disabled)return;
    let active=true;
    const timer=setTimeout(()=>{
      void provider.current?.(hoverSecond).then(image=>{
        if(active&&image)setFrame({seconds:hoverSecond,image});
      }).catch(()=>{});
    },150);
    return()=>{active=false;clearTimeout(timer);};
  },[disabled,hoverSecond]);
  useEffect(()=>{
    if(hoverSecond===null||disabled)void provider.current?.(null).catch(()=>{});
  },[disabled,hoverSecond===null]);
  useEffect(()=>()=>{void provider.current?.(null).catch(()=>{});},[]);
  const [dragPosition,setDragPosition]=useState<number|null>(null);
  const [pendingPosition,setPendingPosition]=useState<number|null>(null);
  const max=Number.isFinite(duration)&&duration>0?duration:1;
  const position=Math.min(max,Math.max(0,dragPosition??pendingPosition??(time||0)));
  const played=position/max*100;
  const buffered=Math.max(played,Math.min(100,((time||0)+(buffer||0))/max*100));

  useEffect(()=>{
    if(pendingPosition!==null&&Math.abs(time-pendingPosition)<=.65)setPendingPosition(null);
  },[pendingPosition,time]);

  useEffect(()=>{
    if(pendingPosition===null)return;
    const timer=setTimeout(()=>setPendingPosition(null),5500);
    return()=>clearTimeout(timer);
  },[pendingPosition]);

  function pointerPosition(event:PointerEvent<HTMLInputElement>){
    const rect=event.currentTarget.getBoundingClientRect();
    const ratio=(event.clientX-rect.left)/Math.max(1,rect.width);
    return Math.max(0,Math.min(1,ratio))*max;
  }

  function showPreview(event:PointerEvent<HTMLInputElement>,seconds:number){
    const rect=event.currentTarget.getBoundingClientRect();
    const x=Math.min(rect.width-2,Math.max(2,event.clientX-rect.left));
    setHover({seconds,x});
  }

  function commit(value:number){
    const request=++seekRequest.current;
    setPendingPosition(value);
    void seek(value).catch(()=>{
      if(seekRequest.current===request)setPendingPosition(null);
    });
  }

  return <div className="native-timeline">
    {hover&&!disabled&&<div className="timeline-preview" style={{left:`clamp(80px,${hover.x}px,calc(100% - 80px))`}} aria-hidden="true">
      {frame?.seconds===hoverSecond&&<img src={frame.image} alt="" width={160} height={90}/>}
      <span>{playbackTime(hover.seconds)}</span>
    </div>}
    <input type="range" aria-label="Posición de reproducción" aria-valuetext={playbackTime(position)}
      style={{"--played":`${played}%`,"--buffered":`${buffered}%`} as React.CSSProperties}
      min={0} max={max} step={0.1} value={position} disabled={disabled||!(duration>0)}
      onPointerDown={event=>{
        if(event.button!==0||!event.isPrimary)return;
        event.preventDefault();
        pointer.current=event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        const next=pointerPosition(event);
        setDragPosition(next);
        if(event.pointerType==="mouse")showPreview(event,next);
      }}
      onPointerMove={event=>{
        const next=pointerPosition(event);
        if(pointer.current===event.pointerId)setDragPosition(next);
        if(event.pointerType==="mouse")showPreview(event,next);
      }}
      onPointerLeave={()=>setHover(null)}
      onPointerCancel={()=>setHover(null)}
      onPointerUp={event=>{
        if(pointer.current!==event.pointerId)return;
        pointer.current=null;
        setDragPosition(null);
        commit(pointerPosition(event));
      }}
      onLostPointerCapture={event=>{
        if(pointer.current===event.pointerId){
          pointer.current=null;
          setDragPosition(null);
        }
      }}
      onChange={event=>{if(pointer.current===null)commit(event.currentTarget.valueAsNumber);}}
    />
  </div>;
}
