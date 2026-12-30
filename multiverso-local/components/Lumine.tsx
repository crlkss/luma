"use client";

import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {Send,Shuffle,Sparkles,X} from "lucide-react";
import {type Media,type Progress,type WatchNote} from "@/lib/types";
import {chatWithLumine,curatorCandidate,type LumineMessage} from "@/lib/luma/curator";
import {lumineFeeds,rememberSuggestions,retrieveRecommendationPool,shuffleCandidates} from "@/lib/luma/mexican-recommendations";
import {readHiddenRecommendations} from "@/lib/luma/recommendation-feedback";
import {relatedCandidates} from "@/lib/luma/related-candidates";
import {semanticCandidates} from "@/lib/luma/semantic-recommendations";
import {rankMexicanTitles,recommendationSignals,referencedTitle,titleAliases} from "@/lib/luma/taste-ranking";
import {fuzzyTitleScore} from "@/lib/luma/catalog-search";
import {findTitles} from "@/lib/luma/find-title";
import {lumineRequest,lumineTaste} from "@/lib/luma/lumine-request";
import {PosterShelf} from "./PrismaCatalog";

const prompts=["Un anime de acción","Una película de suspenso","Series de ciencia ficción","Un K-drama"];
type ChatTurn=LumineMessage&{items?:Media[]};
type Props={profile:string;television:boolean;progress:Progress[];notes:WatchNote[];watchlist:Media[];onOpen:(media:Media)=>void};

export default function Lumine({profile,television,progress,notes,watchlist,onOpen}:Props){
  const [prompt,setPrompt]=useState("");
  const [items,setItems]=useState<Media[]>([]);
  const [history,setHistory]=useState<ChatTurn[]>([]);
  const conversation=useRef<HTMLDivElement>(null);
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

  useEffect(()=>{
    if(conversation.current)conversation.current.scrollTop=conversation.current.scrollHeight;
  },[history,busy]);

  async function chat(message:string){
    const value=message.trim();
    if(!value||request.current)return;
    const run=new AbortController();
    request.current=run;
    const turns:ChatTurn[]=[...history.slice(-23),{role:"user",text:value}];
    setHistory(turns);
    setPrompt("");
    setBusy(true);
    const signals=recommendationSignals(progress,notes,watchlist,Date.now(),readHiddenRecommendations(profile));
    const query=lumineRequest(value,history);
    let answer="";
    let shown:Media[]=[];
    try{
      const saved=[...watchlist,...signals.positive.map(row=>row.media),...query.previous];
      const known=referencedTitle(value,saved);
      const lookup=query.subject&&!known?await findTitles(query.subject,1,run.signal).catch(()=>null):null;
      const exact=lookup?.items.find(hit=>fuzzyTitleScore(query.subject,[hit.media.title,hit.media.originalTitle])>=.86)?.media;
      const anchor=query.reference??known??exact;
      // An explicit new category can replace the previous turn's anchor.
      const relatedAnchor=(query.reference&&!query.explicit||query.subject)?anchor:undefined;
      let picks:Media[]=[];
      if(query.suggestions){
        const feeds=lumineFeeds(query.prompt,signals,round.current++,relatedAnchor);
        const [pool,neighbors,related]=await Promise.all([retrieveRecommendationPool(feeds,run.signal).catch(()=>[]),semanticCandidates(signals,run.signal,relatedAnchor),relatedCandidates(signals,run.signal,relatedAnchor)]);
        picks=rankMexicanTitles([...pool,...related,...neighbors.items],signals,{anchor:relatedAnchor,prompt:query.prompt,excluded:query.exclude,limit:12,semantic:neighbors.scores});
      }
      if(run.signal.aborted)return;
      const candidates=query.suggestions?picks:anchor?[anchor]:[];
      const meta=candidates.map(curatorCandidate);
      const result=await chatWithLumine(turns.map(({role,text})=>({role,text})),meta,run.signal,{
        goal:query.suggestions?"suggest":anchor?"title":"chat",taste:lumineTaste(signals),request:query.prompt,
      }).catch(()=>null);
      if(result&&(!query.suggestions||!candidates.length||result.keys.length)){
        answer=result.answer;
        const byKey=new Map(candidates.map(media=>[curatorCandidate(media).key,media]));
        shown=result.keys.flatMap(key=>byKey.get(key)??[]).slice(0,5);
        if(anchor&&!query.suggestions&&!shown.length)shown=[anchor];
      }else if(anchor&&!query.suggestions){
        answer=anchor.overview||"Encontré "+anchor.title+" en el catálogo.";
        shown=[anchor];
      }else if(picks.length){
        answer=relatedAnchor?"Encontré opciones parecidas a "+relatedAnchor.title+".":"Encontré estas opciones en el catálogo de México.";
        shown=picks.slice(0,5);
      }else{
        answer=query.suggestions?"No encontré títulos que encajen con esa petición en el catálogo de México. ¿Hay algún género que quieras cambiar?":"No pude responder en este momento. Puedes reintentar o buscar un título concreto.";
      }
    }catch{
      answer="No pude obtener una respuesta. Inténtalo de nuevo.";
    }finally{
      if(request.current===run){
        request.current=undefined;
        setBusy(false);
        if(!run.signal.aborted)setHistory([...turns,{role:"assistant",text:answer,items:shown}]);
      }
    }
  }

  async function choose(){
    if(request.current)return;
    const run=new AbortController();
    request.current=run;
    setBusy(true);
    setStatus("");
    const signals=recommendationSignals(progress,notes,watchlist,Date.now(),readHiddenRecommendations(profile));
    if(!recent.current){
      let stored:unknown;
      try{stored=JSON.parse(sessionStorage.getItem(recentKey)||"[]");}catch{}
      recent.current=new Set(Array.isArray(stored)?stored.filter((key):key is string=>typeof key==="string").slice(-180):[]);
    }
    const turn=round.current++;
    try{
      const [live,neighbors,related]=await Promise.all([shuffleCandidates(signals,turn,run.signal).catch(()=>[]),semanticCandidates(signals,run.signal),relatedCandidates(signals,run.signal)]);
      let pool=[...live,...related,...neighbors.items];
      const rank=(excluded?:ReadonlySet<string>)=>rankMexicanTitles(pool,signals,
        {excluded,recent:recent.current,round:turn,shuffle:true,limit:12,semantic:neighbors.scores});
      let shown=rank(recent.current);
      if(shown.length<8&&recent.current.size){
        const extra=await shuffleCandidates(signals,turn+1,run.signal).catch(()=>[]);
        if(run.signal.aborted)return;
        pool=[...pool,...extra];
        shown=rank(recent.current);
      }
      if(!shown.length){
        const previous=new Set(items.flatMap(titleAliases));
        shown=rank(previous);
      }
      if(!shown.length){setStatus("No encontré más títulos disponibles en México para esta mezcla.");return;}
      rememberSuggestions(recent.current,shown);
      try{sessionStorage.setItem(recentKey,JSON.stringify([...recent.current]));}catch{}
      setItems(shown);
      setStatus(signals.positive.length?"Basada en tu historial y Mi lista · México":"Popular en México");
    }catch(error){
      if(!run.signal.aborted)setStatus(error instanceof Error?error.message:"No se pudo preparar la selección.");
    }finally{
      if(request.current===run){request.current=undefined;setBusy(false);}
    }
  }

  function ask(event:FormEvent){
    event.preventDefault();
    if(prompt.trim())void chat(prompt);
  }

  function close(){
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
      <button ref={anchor} type="button" className="lumine-button" aria-disabled={busy||undefined} data-tv-retain-focus={busy?"":undefined} data-tv-shuffle={television?"":undefined} onClick={()=>{
        if(!television){setOpen(true);return;}
        if(!busy)void choose();
      }}>{television&&<Shuffle size={18} aria-hidden="true"/>}{television?(items.length?"Otra mezcla":"Crear mezcla"):"Chatear con Lumine"}</button>
    </div>
    {television?picks:open&&<dialog ref={dialog} className="lumine-dialog" aria-labelledby={label} onCancel={event=>{event.preventDefault();close();}}>
      <header><div className="lumine-chat-heading"><span className="lumine-icon"><Sparkles size={19}/></span>
        <div><h2 id={label}>Lumine</h2><small>Chat de Luma</small></div></div>
        <button type="button" className="lumine-close" aria-label="Cerrar" onClick={close}><X size={20}/></button></header>
      <div className="lumine-conversation" ref={conversation} role="log" aria-label="Conversación con Lumine" aria-live="polite">
        {!history.length&&<><p className="lumine-bubble">Hola, ¿qué te apetece ver? Puedes preguntarme por un título o pedirme algo parecido.</p>
          <div className="lumine-ideas">{prompts.map(idea=><button type="button" key={idea} onClick={()=>void chat(idea)}>{idea}</button>)}</div></>}
        {history.map((turn,index)=><div key={index} className={"lumine-turn lumine-turn-"+turn.role}>
          <span>{turn.role==="user"?"Tú":"Lumine"}</span><p className="lumine-bubble">{turn.text}</p>
          {!!turn.items?.length&&<PosterShelf title="Títulos mencionados" items={turn.items} onOpen={media=>{close();onOpen(media);}}/>}
        </div>)}
        {busy&&<p className="lumine-bubble" role="status">Lumine está respondiendo…</p>}
      </div>
      <form onSubmit={ask} className="lumine-composer">
        <input autoFocus aria-label="Mensaje para Lumine" placeholder="Escribe un mensaje" value={prompt} maxLength={500}
          onChange={event=>setPrompt(event.target.value)}/>
        <button type="submit" className="lumine-button" aria-label="Enviar mensaje" disabled={busy||!prompt.trim()}><Send size={19}/></button>
      </form>
    </dialog>}
  </section>;
}
