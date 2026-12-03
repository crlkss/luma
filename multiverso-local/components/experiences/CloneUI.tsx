"use client";
import { useEffect,useRef,useState } from "react";
import { Search,UserRound,Play,Plus,Check,ChevronLeft,ChevronRight,Info } from "lucide-react";
import { Artwork,ViewProps } from "../Primitives";
import { Media,mediaKey } from "@/lib/types";
import CoverPreview, { useCoverPreview } from "./CoverPreview";
import CoverTitle from "./CoverTitle";
export function SearchProfile({p}:{p:ViewProps}) {
 const [expanded,setExpanded]=useState(false);
 const field=useRef<HTMLInputElement>(null);
 return <div className="clone-tools"><div className={`clone-search ${expanded||p.search?'expanded':''}`}><button aria-label="Buscar" aria-expanded={expanded||!!p.search} onClick={()=>{if(expanded&&!p.search)setExpanded(false);else{setExpanded(true);requestAnimationFrame(()=>field.current?.focus());}}}><Search size={22}/></button><input ref={field} type="search" aria-label="Buscar títulos" onKeyDown={e=>{if(e.key==="Escape"){p.setSearch?.("");setExpanded(false);}}} placeholder="Títulos, películas, series" value={p.search||''} onChange={e=>p.setSearch?.(e.target.value)}/></div><button className="clone-profile" aria-label="Elegir perfil" onClick={p.showProfile}><UserRound size={23}/><span>{p.profileName}</span></button></div>;
}
function InitialCatalogRows({p,variant}:{p:ViewProps;variant:string}) {
 const movies=p.items.filter(m=>m.type==='movie');
 const series=p.items.filter(m=>m.type==='tv');
 const isHboHome=variant==='hbo'&&p.filter==='Inicio'&&!p.search;
 const groups:[string,Media[],boolean?][]=p.filter==='Mi lista'||p.search
  ? [[p.search?'Resultados de búsqueda':'Mi lista',p.items]]
  : [
      ...(isHboHome&&series.length?[['En el foco',series.slice(0,8),true] as [string,Media[],boolean]]:[]),
      [variant==='hbo'?'Películas que amamos':variant==='disney'?'Películas populares':'Películas para ti',movies],
      [variant==='disney'?'Series populares':'Series que no te puedes perder',series],
      ['Mejor valoradas',[...p.items].sort((a,b)=>b.rating-a.rating).slice(0,12)],
    ];
 return <div className={`clone-rows ${variant}-rows`}>{groups.filter(([,items])=>items.length>0).map(([title,items,featured])=><CloneRow key={title} title={title} items={items} p={p} variant={variant} featured={featured}/>)}</div>;
}
export { InitialCatalogRows };
export function CloneRow({title,subtitle,items,p,variant,featured=false}:{title:string;subtitle?:string;items:Media[];p:ViewProps;variant:string;featured?:boolean}) {
 const row=useRef<HTMLDivElement>(null);
 const portrait=variant==="hbo"&&!featured;
 const preview=useCoverPreview();
 const [edges,setEdges]=useState({left:false,right:false});
 useEffect(()=>{
   const track=row.current;
   if(!track)return;
   const update=()=>{
     const left=track.scrollLeft>2,right=track.scrollWidth-track.clientWidth-track.scrollLeft>2;
     setEdges(previous=>previous.left===left&&previous.right===right?previous:{left,right});
   };
   const observer=new ResizeObserver(update);
   observer.observe(track);
   track.addEventListener("scroll",update,{passive:true});
   update();
   return()=>{observer.disconnect();track.removeEventListener("scroll",update);};
 },[items.length]);
 function move(direction:number){
   const track=row.current;
   if(!track)return;
   const cards=Array.from(track.querySelectorAll<HTMLElement>(".clone-card"));
   if(cards.length<2)return;
   const stride=cards[1].offsetLeft-cards[0].offsetLeft;
   if(!stride)return;
   const visible=Math.max(1,Math.floor(track.clientWidth/stride)-1);
   track.scrollBy({left:direction*stride*visible,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
 }
 return <section className={`clone-row ${portrait?'portrait-row':featured?'spotlight-row':''}`}><header className="clone-row-heading"><h2>{variant==='prime'&&!subtitle&&<span className="prime-word">prime </span>}{title}</h2>{subtitle&&<p>{subtitle}</p>}</header><div className="clone-row-wrap"><button className="row-arrow left" aria-label={`Anterior: ${title}`} hidden={!edges.left} onClick={()=>move(-1)}><ChevronLeft/></button><div className="clone-track" ref={row} onKeyDown={event=>{
   if(!["ArrowLeft","ArrowRight"].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
   const direction=event.key==="ArrowRight"?1:-1;
   const buttons=Array.from(row.current?.querySelectorAll<HTMLButtonElement>(".clone-card-image")||[]);
   const card=(event.target as HTMLElement).closest(".clone-card");
   const current=buttons.findIndex(button=>button.closest(".clone-card")===card);
   const next=buttons[current+direction];
   if(current<0||!next)return;
   event.preventDefault();
   next.focus({preventScroll:true});
   next.scrollIntoView({block:"nearest",inline:"nearest",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
 }}>{items.map(m=><article className="clone-card" data-media-type={m.type} key={mediaKey(m)} onPointerEnter={event=>preview.enter(mediaKey(m),event.pointerType)} onPointerLeave={preview.leave} onPointerCancel={preview.leave}><button className="clone-card-image" aria-label={`Ver ${m.title}`} onClick={()=>p.open(m)}><Artwork src={portrait?(m.poster||m.backdrop):(m.backdrop||m.poster)} alt=""/>{preview.hovered===mediaKey(m)&&<CoverPreview media={m} cover={portrait?(m.poster||m.backdrop):(m.backdrop||m.poster)}/>}<CoverTitle media={m} enabled={!portrait&&!p.demo}/></button><div className="clone-card-info"><div className="clone-card-actions"><button aria-label={`Reproducir ${m.title}`} onClick={()=>p.play(m)}><Play fill="currentColor" size={17}/></button><button aria-label={p.saved.has(mediaKey(m))?`Quitar ${m.title} de Mi lista`:`Guardar ${m.title}`} onClick={()=>p.save(m)}>{p.saved.has(mediaKey(m))?<Check size={18}/>:<Plus size={18}/>}</button><button aria-label={`Detalles de ${m.title}`} onClick={()=>p.open(m)}><Info size={19}/></button></div><small><span>★ {m.rating.toFixed(1)}</span> · {m.year} · {m.type==='tv'?'Serie':'Película'}</small></div></article>)}</div><button className="row-arrow right" aria-label={`Siguiente: ${title}`} hidden={!edges.right} onClick={()=>move(1)}><ChevronRight/></button></div></section>;
}
export function Dots({count,index,onChange}:{count:number;index:number;onChange:(i:number)=>void}) {return <div className="clone-dots">{Array.from({length:count},(_,i)=><button key={i} aria-label={`Destacado ${i+1}`} aria-current={index===i} onClick={()=>onChange(i)}/>)}</div>}
