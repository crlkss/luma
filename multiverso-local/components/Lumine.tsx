"use client";

import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {Send,Shuffle,Sparkles,X} from "lucide-react";
import {type Media,type Progress,type WatchNote} from "@/lib/types";
import {chatWithLumine,curateForTaste,curatorCandidate,summarizeTaste,type LumineMessage} from "@/lib/luma/curator";
import {lumineFeeds,rememberSuggestions,retrieveMexicanTitles} from "@/lib/luma/mexican-recommendations";
import {rankMexicanTitles,recommendationSignals,referencedTitle} from "@/lib/luma/taste-ranking";
import {canonicalTitle,fuzzyTitleScore,genreSearchCategories} from "@/lib/luma/catalog-search";
import {findTitles} from "@/lib/luma/find-title";
import {curatedTv} from "@/lib/luma/catalog-programs";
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
    const turns:ChatTurn[]=[...history,{role:"user",text:value}];
    setHistory(turns);
    setPrompt("");
    setBusy(true);
    const signals=recommendationSignals(progress,notes,watchlist);
    const extract=value.match(/\b(?:como|parecid[oa]s? a|similar(?:es)? a|sobre|qu[eé] opinas de)\s+(.+?)(?:\s+(?:pero|sin|excepto)\b|[.!?;,]|$)/i)?.[1];
    const genre=genreSearchCategories(value);
    const likelyTitle=extract||(!genre.length&&value.split(/\s+/).length<=6&&!/[?¿]/.test(value)?canonicalTitle(value):"");
    const similar=/\b(?:como|parecid|similar)/i.test(value);
    const prior=history.at(-1)?.items?.[0];
    let answer="";
    let shown:Media[]=[];
    try{
      const saved=[...watchlist,...progress.slice(0,80).map(row=>row.media)];
      const known=referencedTitle(value,saved);
      const lookup=likelyTitle?await findTitles(likelyTitle,1,run.signal).catch(()=>null):null;
      const exact=lookup?.items.find(hit=>fuzzyTitleScore(likelyTitle,[hit.media.title,hit.media.originalTitle])>=.86)?.media;
      const anchor=known??exact??(similar?prior:undefined);
      const wantsPicks=similar||!!genre.length||/\b(?:recomi|sugie|algo|ver|otra|otros)/i.test(value);
      let candidates:Media[]=anchor?[anchor]:[];
      if(wantsPicks){
        const feeds=lumineFeeds(value,signals,0,anchor);
        const pool=await retrieveMexicanTitles(feeds,1,run.signal).catch(()=>[]);
        const picks=rankMexicanTitles(pool,signals,{anchor,prompt:value,limit:10}).filter(media=>curatedTv(media,
          media.originalLanguage==="ja"?"Anime":media.originalLanguage==="ko"?"K-dramas":""));
        candidates=[...candidates,...picks.filter(media=>!anchor||media.id!==anchor.id||media.type!==anchor.type)];
      }
      if(run.signal.aborted)return;
      const meta=candidates.map(curatorCandidate);
      const result=await chatWithLumine(turns.map(({role,text})=>({role,text})),meta,run.signal).catch(()=>null);
      if(result){
        answer=result.answer;
        const keys=new Set(result.keys);
        shown=candidates.filter(media=>keys.has(curatorCandidate(media).key)).slice(0,5);
        if(anchor&&!shown.length)shown=[anchor];
      }else if(anchor&&!wantsPicks){
        answer=anchor.overview||"Encontré "+anchor.title+" en el catálogo.";
        shown=[anchor];
      }else if(candidates.length>(anchor?1:0)){
        answer=anchor?"Encontré opciones parecidas a "+anchor.title+" en el catálogo.":"Encontré estas opciones en el catálogo de México.";
        shown=candidates.filter(media=>media!==anchor).slice(0,5);
      }else{
        answer=anchor?"Encontré "+anchor.title+", pero ahora mismo no hay coincidencias fiables para esa petición.":"No pude obtener una respuesta. Puedes reintentar o buscar un título concreto.";
        shown=anchor?[anchor]:[];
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
      let pool=await retrieveMexicanTitles(feeds,page,run.signal);
      if(!pool.length&&page!==1)pool=await retrieveMexicanTitles(feeds,1,run.signal);
      if(run.signal.aborted)return;
      const anchor=known||(text?referencedTitle(text,pool):undefined);
      let local=rankMexicanTitles(pool,signals,{anchor,prompt:text,excluded:recent.current,round:turn,limit:36});
      if(!local.length&&recent.current?.size){
        recent.current.clear();
        local=rankMexicanTitles(pool,signals,{anchor,prompt:text,round:turn,limit:36});
      }
      if(!local.length){setItems([]);setStatus("No encontré más títulos para esta mezcla en México.");return;}
      let ordered=local;
      let usedGroq=false;
      if(local.length>=8){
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
        if(!busy)void choose("");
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
