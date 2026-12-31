"use client";
import {useEffect,useRef,useState} from "react";
import {Bookmark,ChevronRight,Pencil,Search,Star,X} from "lucide-react";
import {mediaKey,type Media,type WatchNote,type Progress} from "@/lib/types";
import {Artwork} from "./Primitives";
import {episodePosition,latestPositionFor} from "@/lib/watch-progress";

function RatingStars({value,editable=false,onChange,disabled=false}:{
 value:number|null;editable?:boolean;onChange?:(value:number|null)=>void;disabled?:boolean;
}){
 const [hover,setHover]=useState<number|null>(null);
 const fill=hover??value??0;
 return editable?<fieldset className="watchlist-rating" disabled={disabled}>
   <legend>Tu calificación</legend>
   <div className="watchlist-rating-row">
    <div className="rating-stars is-editable" onPointerLeave={()=>setHover(null)}>
     {Array.from({length:5},(_,index)=><span className="rating-star" key={index}>
       <Star aria-hidden="true"/><Star aria-hidden="true" className="rating-star-fill"
         style={{clipPath:`inset(0 ${100-Math.min(100,Math.max(0,(fill-index*2)*50))}% 0 0)`}}/>
       {[1,2].map(half=>{
         const units=index*2+half;
         return <label key={half} onPointerEnter={()=>setHover(units)}>
           <input name="personal-rating" type="radio" value={units} checked={value===units}
             aria-label={`${units/2} de 5 estrellas`} onChange={()=>onChange?.(units)}/>
         </label>;
       })}
     </span>)}
    </div>
    {value!==null&&<button type="button" className="clear-rating" onClick={()=>{setHover(null);onChange?.(null);}}>Quitar</button>}
   </div>
 </fieldset>:<span className="rating-stars" role="img" aria-label={`${(value??0)/2} de 5 estrellas`}>
   {Array.from({length:5},(_,index)=><span className="rating-star" key={index}>
     <Star aria-hidden="true"/><Star aria-hidden="true" className="rating-star-fill"
       style={{clipPath:`inset(0 ${100-Math.min(100,Math.max(0,(fill-index*2)*50))}% 0 0)`}}/>
   </span>)}
 </span>;
}

export default function WatchList({items,progress,noteEntries,query,setQuery,onOpen,onRemove,onSave}:{
 items:Media[];progress:Progress[];noteEntries:WatchNote[];query:string;setQuery:(value:string)=>void;
 onOpen:(media:Media)=>void;onRemove:(media:Media)=>Promise<unknown>;onSave:(entry:WatchNote)=>Promise<void>;
}){
 const notes=new Map(noteEntries.map(entry=>[entry.key,entry]));
 const [editing,setEditing]=useState<Media>();
 const [note,setNote]=useState(""),[rating,setRating]=useState<number|null>(null),[error,setError]=useState("");
 const [saving,setSaving]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  if(editing&&!dialog.current?.open)dialog.current?.showModal();
 },[editing]);
 function close(){
  if(saving)return;
  dialog.current?.close();
  setEditing(undefined);
 }
 function edit(media:Media){
  const entry=notes.get(mediaKey(media));
  setNote(entry?.note||"");setRating(entry?.rating??null);setError("");setEditing(media);
 }
 async function save(){
  if(!editing||saving)return;
  setSaving(true);setError("");
  try{
   await onSave({key:mediaKey(editing),note:note.trim(),rating});
   dialog.current?.close();
   setEditing(undefined);
  }catch{setError("No se pudo guardar la nota. Puedes volver a intentarlo.");}
  finally{setSaving(false);}
 }
 return <section className="watchlist-page">
  <header className="watchlist-header">
   <h1>Mi lista</h1>
   <label><Search size={18}/><input type="search" aria-label="Filtrar títulos" placeholder="Filtrar títulos…"
    value={query} onChange={event=>setQuery(event.target.value)}/></label>
  </header>
  {items.length?<ul className="watchlist-grid">{items.map((media,index)=>{
   const entry=notes.get(mediaKey(media));
   const record=latestPositionFor(media,progress),position=record?episodePosition(record):undefined;
   return <li className="watchlist-card" key={mediaKey(media)} style={{animationDelay:`${Math.min(index,8)*25}ms`}}>
    <button className="watchlist-art" onClick={()=>onOpen(media)} aria-label={`Abrir ${media.title}`}>
     <Artwork src={media.poster||media.backdrop}/>
     <span aria-hidden="true"><ChevronRight size={20}/></span>
    </button>
    <div className="watchlist-copy">
     <button className="watchlist-title" onClick={()=>onOpen(media)} title={media.title}>{media.title}</button>
     <div className="watchlist-meta">
      <span>{[position?`T${position.season} · E${position.episode}`:media.type==="tv"?"Serie":"Película",media.year].filter(Boolean).join(" · ")}</span>
      {entry?.rating!=null&&<RatingStars value={entry.rating}/>}
     </div>
     <p className="watchlist-note">{entry?.note}</p>
     <div className="watchlist-actions">
      <button onClick={()=>edit(media)} aria-label={`Editar nota de ${media.title}`}><Pencil size={15}/>{entry?.note||entry?.rating!=null?"Editar nota":"Añadir nota"}</button>
      <button onClick={()=>void onRemove(media)} aria-label={`Quitar ${media.title} de Mi lista`} title="Quitar de Mi lista"><Bookmark size={16} fill="currentColor"/></button>
     </div>
    </div>
   </li>;
  })}</ul>:<p className="watchlist-empty">{query?"No hay títulos con este filtro.":"Aún no has guardado títulos."}</p>}
  {editing&&<dialog ref={dialog} className="watchlist-editor" onCancel={event=>{event.preventDefault();close();}}>
   <form onSubmit={event=>{event.preventDefault();void save();}}>
    <header><div><h2>{editing.title}</h2><p>Tu nota y calificación</p></div><button type="button" aria-label="Cerrar" onClick={close} disabled={saving}><X size={20}/></button></header>
    <RatingStars value={rating} onChange={setRating} editable disabled={saving}/>
    <label>Nota o crítica<textarea rows={5} maxLength={2000} value={note} onChange={event=>setNote(event.target.value)}
     placeholder="Escribe tu opinión…" disabled={saving}/></label>
    {error&&<p role="alert">{error}</p>}
    <footer><button type="button" onClick={close} disabled={saving}>Cancelar</button><button type="submit" disabled={saving}>{saving?"Guardando…":"Guardar"}</button></footer>
   </form>
  </dialog>}
 </section>;
}
