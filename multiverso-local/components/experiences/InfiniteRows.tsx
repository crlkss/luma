"use client";
import { useEffect,useRef,useState } from "react";
import { Play,ChevronLeft,ChevronRight } from "lucide-react";
import { Artwork,ViewProps } from "../Primitives";
import { Media,mediaKey } from "@/lib/types";
import {isFinished,latestByTitle} from "@/lib/watch-progress";
import { CloneRow,InitialCatalogRows } from "./CloneUI";
import CoverPreview, { useCoverPreview } from "./CoverPreview";

export function clockTime(seconds:number){const n=Math.max(0,Math.floor(seconds));return `${Math.floor(n/60)}:${String(n%60).padStart(2,"0")}`;}
export function CatalogRows({p,variant}:{p:ViewProps;variant:string}){
 return <div className={`expanded-catalog ${variant}-catalog`}>
  {!p.search&&p.filter!=="Mi lista"&&<ContinueRow p={p} variant={variant}/>}
  {variant==="netflix"&&!p.search&&["Inicio","Series","Películas","Novedades populares"].includes(p.filter)&&<TopTen p={p}/>}
  <InitialCatalogRows p={p} variant={variant}/>
  {!p.search&&p.filter!=="Mi lista"&&p.platform&&<InfiniteRows key={`${p.platform}:${p.filter}`} p={p} variant={variant}/>}
 </div>;
}
function ContinueRow({p,variant}:{p:ViewProps;variant:string}){
 const track=useRef<HTMLDivElement>(null);
 const preview=useCoverPreview();
 const entries=latestByTitle(p.progress||[]).filter(r=>r.seconds>0&&(r.media.type==="tv"||!isFinished(r,"movie")));
 if(!entries.length)return null;
 return <section className={`continue-row continue-${variant}`}><h2>{variant==="prime"?"Seguir viendo":variant==="disney"?"Continuar viendo":`Continuar viendo${p.profileName?` para ${p.profileName}`:""}`}</h2><div className="continue-wrap">
 <button className="continue-arrow left" aria-label="Anteriores títulos en progreso" onClick={()=>track.current?.scrollBy({left:-600,behavior:"smooth"})}><ChevronLeft/></button>
 <div className="continue-track" ref={track}>{entries.map(r=><article className="continue-card" data-media-type={r.media.type} key={r.key}>
 <button className="continue-image" onPointerEnter={event=>preview.enter(r.key,event.pointerType)} onPointerLeave={preview.leave} onPointerCancel={preview.leave} onClick={()=>p.resume?.(r)} aria-label={`Continuar ${r.media.title}`}><Artwork src={r.media.backdrop||r.media.poster} alt={r.media.title}/>{preview.hovered===r.key&&<CoverPreview media={r.media} cover={r.media.backdrop||r.media.poster}/>}<span className="continue-play"><Play fill="currentColor"/></span></button>
 <progress max={r.duration} value={isFinished(r,r.media.type)?r.duration:r.seconds} aria-label={`Progreso de ${r.media.title}`}/>
 <button className="continue-caption" onClick={()=>p.resume?.(r)}><strong>{r.media.title}</strong><span>{r.media.type==="tv"?`T${r.season??r.key.split(":")[2]} · E${r.episode??r.key.split(":")[3]} · `:""}{isFinished(r,r.media.type)?"Visto":`${clockTime(r.seconds)} / ${clockTime(r.duration)}`}</span></button>
 </article>)}</div><button className="continue-arrow right" aria-label="Más títulos en progreso" onClick={()=>track.current?.scrollBy({left:600,behavior:"smooth"})}><ChevronRight/></button></div></section>;
}
function TopTen({p}:{p:ViewProps}){
 const type=p.filter==="Series"?"tv":"movie";
 const items=p.items.filter(m=>m.type===type).slice(0,10);
 const row=useRef<HTMLDivElement>(null);
 const preview=useCoverPreview();
 if(!items.length)return null;
 return <section className="nf-top-ten"><h2>Top 10 de {type==="tv"?"series":"películas"} para descubrir</h2><p>Disponibles en Netflix México · Popularidad de TMDB, no ranking oficial de Netflix</p><div className="continue-wrap"><button className="continue-arrow left" aria-label="Anteriores del Top 10" onClick={()=>row.current?.scrollBy({left:-600,behavior:"smooth"})}><ChevronLeft/></button><div className="nf-ranking-track" ref={row}>{items.map((m,i)=><button className="nf-ranking-card" data-media-type={m.type} key={mediaKey(m)} onClick={()=>p.open(m)} aria-label={`Número ${i+1}: ${m.title}`}><span className="nf-rank" aria-hidden="true">{i+1}</span><span className="rank-preview-art" onPointerEnter={event=>preview.enter(mediaKey(m),event.pointerType)} onPointerLeave={preview.leave} onPointerCancel={preview.leave}><Artwork src={m.poster} alt={m.title}/>{preview.hovered===mediaKey(m)&&<CoverPreview media={m} cover={m.poster}/>}</span><span className="nf-rank-badge">TOP<br/>10</span></button>)}</div><button className="continue-arrow right" aria-label="Más del Top 10" onClick={()=>row.current?.scrollBy({left:600,behavior:"smooth"})}><ChevronRight/></button></div></section>;
}
type Job={facet:string;type:"movie"|"tv";page:number};
type Row={id:string;title:string;subtitle:string;items:Media[]};
function makeJobs(p:ViewProps,variant:string):Job[]{
 const orders:Record<string,string[]>={disney:["Animación","Familia","Aventura","Comedia","Ciencia ficción","Documentales","Drama","Misterio"],hbo:["Drama","Crimen","Mejor valoradas","Documentales","Suspenso","Comedia","Fantasía","Acción"],prime:["Acción","Suspenso","Comedia","Mejor valoradas","Ciencia ficción","Romance","Drama","Documentales"],paramount:["Crimen","Drama","Comedia","Familia","Acción","Documentales","Misterio","Aventura"],netflix:["K-dramas","Anime","Acción","Comedia","Drama","Ciencia ficción","Misterio","Animación","Documentales","Romance","Terror","Familia","Crimen","Aventura","Fantasía","Mejor valoradas"]};
 const types:("movie"|"tv")[]=p.filter==="Series"?["tv"]:p.filter==="Películas"?["movie"]:["movie","tv"];
 const general=["Inicio","Series","Películas"].includes(p.filter);
 return (general?orders[variant]||orders.netflix:[p.filter]).flatMap(facet=>types.filter(type=>facet!=="K-dramas"||type==="tv").map(type=>({facet,type,page:general?1:2})));
}
function InfiniteRows({p,variant}:{p:ViewProps;variant:string}){
 const [rows,setRows]=useState<Row[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(""),[ended,setEnded]=useState(false);
 const queue=useRef<Job[]>(makeJobs(p,variant)),seen=useRef(new Map<string,Set<string>>()),locked=useRef(false),sentinel=useRef<HTMLDivElement>(null),controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>{controller.current?.abort();},[]);
 async function load(){
  if(locked.current||!queue.current.length)return;
  locked.current=true;setLoading(true);setError("");
  const abort=new AbortController();controller.current=abort;
  const jobs=queue.current.splice(0,3);
  try{
   const results=await Promise.allSettled(jobs.map(async job=>{
    const query=new URLSearchParams({platform:p.platform!,type:job.type,facet:job.facet,page:String(job.page)});
    const r=await fetch(`/api/catalog?${query}`,{signal:abort.signal});const data=await r.json();if(!r.ok)throw new Error(data.error||"No se pudo cargar el catálogo");return {job,data};
   }));
   if(abort.signal.aborted)return;
   const added:Row[]=[];
   for(const [index,result] of results.entries()){
    if(result.status==="rejected"){queue.current.push(jobs[index]);continue;}
    const {job,data}=result.value;
    const group=`${job.facet}:${job.type}`;const used=seen.current.get(group)||new Set<string>();
    const items=(data.items as Media[]).filter(m=>{const key=mediaKey(m);if(used.has(key))return false;used.add(key);return true;});seen.current.set(group,used);
    if(items.length){
     const type=job.type==="tv"?"Series":"Películas";
     added.push({id:`${group}:${job.page}`,title:job.facet,
       subtitle:job.page>1?`Más ${type.toLocaleLowerCase("es")}`:type,items});
    }
    if(job.page<Math.min(data.totalPages||0,500))queue.current.push({...job,page:job.page+1});
   }
   setRows(prev=>[...prev,...added]);setEnded(!queue.current.length);
   if(results.every(result=>result.status==="rejected"))setError("No se pudieron cargar más títulos.");
  }catch(e){if(!abort.signal.aborted){queue.current.unshift(...jobs);setError((e as Error).message);}}
  finally{if(!abort.signal.aborted){locked.current=false;setLoading(false);}}
 }
 useEffect(()=>{
  if(ended||error||loading||!sentinel.current)return;
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void load();},{rootMargin:"600px"});observer.observe(sentinel.current);return()=>observer.disconnect();
 },[ended,error,loading,rows.length]);
 return <div className={`clone-rows infinite-rows ${variant}-rows`}>
  {rows.map(row=><CloneRow key={row.id} title={row.title} subtitle={row.subtitle} items={row.items} p={p} variant={variant}/>)}
  <div ref={sentinel} className="catalog-sentinel" aria-live="polite">
   {loading?<span className="catalog-pulse">Descubriendo más historias…</span>:error?<><p>{error}</p><button className="secondary" onClick={load}>Reintentar</button></>:ended?<p>Has explorado el catálogo disponible. Vuelve pronto para descubrir novedades.</p>:<button className="secondary" onClick={load}>Explorar más</button>}
  </div>
 </div>;
}
