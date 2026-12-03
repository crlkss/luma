"use client";
import {useEffect,useLayoutEffect,useRef} from "react";
import {ArrowLeft} from "lucide-react";

export default function PlaybackLoading(){
 return <div className="playback-loading" role="status" aria-label="Cargando reproducción">
   <span className="playback-dots" aria-hidden="true"/>
 </div>;
}

export function useLoadingBack(enabled:boolean,onCancel:()=>void){
 const cancel=useRef(onCancel);
 cancel.current=onCancel;
 useEffect(()=>{
   if(!enabled)return;
   function back(event:KeyboardEvent|MouseEvent){
     if("button" in event?event.button!==3:!["BrowserBack","GoBack"].includes(event.key))return;
     event.preventDefault();
     event.stopImmediatePropagation();
     if(event.type!=="mousedown")cancel.current();
   }
   window.addEventListener("keydown",back,true);
   window.addEventListener("mousedown",back,true);
   window.addEventListener("mouseup",back,true);
   return()=>{
     window.removeEventListener("keydown",back,true);
     window.removeEventListener("mousedown",back,true);
     window.removeEventListener("mouseup",back,true);
   };
 },[enabled]);
}

export function PlaybackPending({onCancel}:{onCancel:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useLoadingBack(true,onCancel);
 useLayoutEffect(()=>{
   const node=dialog.current;
   const previous=document.activeElement;
   node?.showModal();
   return()=>{
     node?.close();
     if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});
   };
 },[]);
 return <dialog ref={dialog} className="playback-pending-dialog" aria-label="Cargando reproducción"
   onCancel={event=>{event.preventDefault();onCancel();}}>
   <button type="button" aria-label="Cancelar reproducción" onClick={onCancel}><ArrowLeft size={20}/></button>
   <PlaybackLoading/>
 </dialog>;
}
