"use client";

import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {Shuffle,Sparkles,X} from "lucide-react";
import {mediaKey,type Media,type Progress,type WatchNote} from "@/lib/types";
import {curateForTaste,curatorCandidate,summarizeTaste} from "@/lib/luma/curator";
import {lumineFeeds,mexicanPage,preferencePool} from "@/lib/luma/mexican-recommendations";
import {PosterShelf} from "./PrismaCatalog";

const prompts=["Un anime de acción","Una película de suspenso","Series de ciencia ficción","Un K-drama"];
type Props={television:boolean;progress:Progress[];notes:WatchNote[];watchlist:Media[];onOpen:(media:Media)=>void};

export default function Lumine({television,progress,notes,watchlist,onOpen}:Props){
  const [prompt,setPrompt]=useState("");
  const [items,setItems]=useState<Media[]>([]);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [open,setOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const anchor=useRef<HTMLButtonElement>(null);
  const request=useRef<AbortController|undefined>(undefined);
  const round=useRef(0);
  const recent=useRef(new Set<string>());
  const label=useId();

  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const panel=dialog.current;
    panel?.showModal();
    return ()=>{panel?.close();if(anchor.current?.isConnected)anchor.current.focus({preventScroll:true});};
  },[open]);

  async function choose(text:string){
    request.current?.abort();
    const run=new AbortController();
    request.current=run;
    setBusy(true);
    setStatus("");
    const taste=summarizeTaste(progress,notes,watchlist);
    if(!taste.types.length)taste.types=["movie","tv"];
    const turn=round.current++;
    try{
      const feeds=lumineFeeds(text,progress,notes,watchlist,turn);
      const page=television?1+(Math.floor(turn/2)%4):1;
      const replies=await Promise.allSettled(feeds.map(async feed=>{
        const result=await mexicanPage(feed,page,run.signal);
        if(result.items.length||page===1)return result;
        return mexicanPage(feed,1,run.signal);
      }));
      if(run.signal.aborted)return;
      if(replies.length&&replies.every(reply=>reply.status==="rejected"))throw Error("No se pudo consultar el catálogo de México. Intenta de nuevo.");
      const pool=replies.flatMap(reply=>reply.status==="fulfilled"?reply.value.items:[]);
      const local=preferencePool(pool,taste,progress,notes,television?recent.current:new Set(),turn).slice(0,50);
      if(!local.length){setItems([]);setStatus("No encontré más títulos para esta mezcla en México.");return;}
      let ordered=local;
      let usedGroq=false;
      if(local.length>=8){
        try{
          const ids=await curateForTaste(taste,local.map(curatorCandidate),run.signal,text);
          const byKey=new Map(local.map(media=>[curatorCandidate(media).key,media]));
          const selected=[...new Set(ids)].flatMap(key=>byKey.has(key)?[byKey.get(key)!]:[]);
          if(selected.length){ordered=[...selected,...local.filter(media=>!selected.includes(media))];usedGroq=true;}
        }catch{if(run.signal.aborted)return;}
      }
      const shown=ordered.slice(0,television?12:10);
      if(television){
        for(const item of shown)recent.current.add(mediaKey(item));
        while(recent.current.size>96)recent.current.delete(recent.current.values().next().value!);
      }
      setItems(shown);
      setStatus(usedGroq?"Selección de Lumine · México":"Selección por afinidad · México");
    }catch(error){
      if(!run.signal.aborted)setStatus(error instanceof Error?error.message:"No se pudo preparar la selección.");
    }finally{
      if(request.current===run){request.current=undefined;setBusy(false);}
    }
  }

  function ask(event:FormEvent){
    event.preventDefault();
    if(prompt.trim())void choose(prompt.trim());
  }

  function close(){
    request.current?.abort();
    setOpen(false);
  }

  const picks=<div className="lumine-results" aria-busy={busy}>
    {(status||busy)&&<p role="status">{busy?"Buscando en el catálogo de México…":status}</p>}
    <PosterShelf title={television?"Tu mezcla":"Tu selección"} items={items}
      onOpen={media=>{if(!television)close();onOpen(media);}}/>
  </div>;
  return <section className="lumine-entry" aria-label="Lumine">
    <div className="lumine-lead">
      <span className="lumine-icon"><Sparkles aria-hidden="true" size={22}/></span>
      <div><h2>{television?"Shuffle para ti":"Lumine"}</h2><p>{television?"Una mezcla de películas, series y anime según tus gustos.":"Encuentra tu próxima película, serie o anime."}</p></div>
      <button ref={anchor} type="button" className="lumine-button" aria-disabled={busy||undefined} onClick={()=>{
        if(!television){setOpen(true);return;}
        if(!busy)void choose("");
      }}>{television&&<Shuffle size={18} aria-hidden="true"/>}{television?(items.length?"Otra mezcla":"Crear mezcla"):"Pregúntale a Lumine"}</button>
    </div>
    {television?picks:open&&<dialog ref={dialog} className="lumine-dialog" aria-labelledby={label} onCancel={event=>{event.preventDefault();close();}}>
      <header><h2 id={label}>Pregúntale a Lumine</h2><button type="button" className="lumine-close" aria-label="Cerrar" onClick={close}><X size={20}/></button></header>
      <form onSubmit={ask}>
        <input autoFocus aria-label="¿Qué se te antoja ver?" placeholder="¿Qué se te antoja ver?" value={prompt} maxLength={240}
          onChange={event=>setPrompt(event.target.value)}/>
        <button type="submit" className="lumine-button" disabled={!prompt.trim()}>Recomendar</button>
      </form>
      <div className="lumine-ideas">{prompts.map(idea=><button type="button" key={idea} onClick={()=>{setPrompt(idea);void choose(idea);}}>{idea}</button>)}</div>
      {picks}
    </dialog>}
  </section>;
}
