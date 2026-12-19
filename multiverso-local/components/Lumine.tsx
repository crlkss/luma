"use client";

import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {Shuffle,Sparkles,X} from "lucide-react";
import {type Media,type Progress,type WatchNote} from "@/lib/types";
import {curateForTaste,curatorCandidate,summarizeTaste} from "@/lib/luma/curator";
import {lumineFeeds,rememberSuggestions,retrieveMexicanTitles} from "@/lib/luma/mexican-recommendations";
import {rankMexicanTitles,recommendationSignals,referencedTitle} from "@/lib/luma/taste-ranking";
import {PosterShelf} from "./PrismaCatalog";

const prompts=["Un anime de acción","Una película de suspenso","Series de ciencia ficción","Un K-drama"];
type Props={profile:string;television:boolean;progress:Progress[];notes:WatchNote[];watchlist:Media[];onOpen:(media:Media)=>void};

export default function Lumine({profile,television,progress,notes,watchlist,onOpen}:Props){
  const [prompt,setPrompt]=useState("");
  const [items,setItems]=useState<Media[]>([]);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [open,setOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const anchor=useRef<HTMLButtonElement>(null);
  const request=useRef<AbortController|undefined>(undefined);
  const round=useRef(0);
  const recentKey="luma:shuffle-recent:"+profile;
  const recent=useRef<Set<string>|undefined>(undefined);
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
    const signals=recommendationSignals(progress,notes,watchlist);
    if(television&&!recent.current){
      let stored:unknown;
      try{stored=JSON.parse(sessionStorage.getItem(recentKey)||"[]");}catch{}
      recent.current=new Set(Array.isArray(stored)?stored.filter((key):key is string=>typeof key==="string").slice(-180):[]);
    }
    const turn=round.current++;
    try{
      const known=text?referencedTitle(text,[...watchlist,...progress.slice(0,80).map(row=>row.media)]):undefined;
      const feeds=lumineFeeds(text,signals,turn,known);
      const page=television?1+turn%8:1;
      const pool=await retrieveMexicanTitles(feeds,page,run.signal);
      if(run.signal.aborted)return;
      const anchor=known||(text?referencedTitle(text,pool):undefined);
      const local=rankMexicanTitles(pool,signals,{anchor,prompt:text,excluded:recent.current,round:turn,limit:television?12:36});
      if(!local.length){setItems([]);setStatus("No encontré más títulos para esta mezcla en México.");return;}
      let ordered=local;
      let usedGroq=false;
      if(!television&&local.length>=8){
        try{
          const taste=summarizeTaste(progress,notes,watchlist);
          if(!taste.types.length)taste.types=["movie","tv"];
          const ids=await curateForTaste(taste,local.map(curatorCandidate),AbortSignal.any([run.signal,AbortSignal.timeout(3500)]),text);
          const byKey=new Map(local.map(media=>[curatorCandidate(media).key,media]));
          const selected=[...new Set(ids)].flatMap(key=>byKey.has(key)?[byKey.get(key)!]:[]);
          if(selected.length){ordered=[...selected,...local.filter(media=>!selected.includes(media))];usedGroq=true;}
        }catch{if(run.signal.aborted)return;}
      }
      const shown=ordered.slice(0,television?12:10);
      if(television&&recent.current){
        rememberSuggestions(recent.current,shown);
        try{sessionStorage.setItem(recentKey,JSON.stringify([...recent.current]));}catch{}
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
      <button ref={anchor} type="button" className="lumine-button" aria-disabled={busy||undefined} data-tv-retain-focus={busy?"":undefined} onClick={()=>{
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
