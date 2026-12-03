"use client";
import { useState } from "react";
import { Play,Info,ChevronDown } from "lucide-react";
import { Artwork,ViewProps,pick } from "../Primitives";
import {CatalogRows} from "./InfiniteRows";
import {SearchProfile} from "./CloneUI";
export default function Netflix(p:ViewProps) {
 const [menu,setMenu]=useState(false);const items=pick(p.items,p.filter);const m=items[p.hero%Math.max(items.length,1)];
 return <div className="clone-experience nextflix-clone"><header className="clone-header nf-header"><button onClick={()=>p.setFilter('Inicio')} aria-label="Inicio de Netflix"><img className="nf-logo" src="/references/netflix-logo.png" alt="Netflix"/></button><button className="nf-browse" onClick={()=>setMenu(!menu)} aria-expanded={menu}>Explorar <ChevronDown size={15}/></button><nav className={menu?'expanded':''}>{['Inicio','Series','Películas','Novedades populares','Mi lista'].map(label=><button key={label} className={p.filter===label?'active':''} aria-current={p.filter===label?'page':undefined} onClick={()=>{p.setFilter(label);setMenu(false)}}>{label}</button>)}</nav><SearchProfile p={p}/></header>{m&&p.filter!=='Mi lista'&&!p.search&&<section className="nf-spotlight"><Artwork src={m.backdrop||m.poster} className="nf-backdrop" eager/><div className="nf-spotlight-copy"><h1>{m.title}</h1><div className="nf-title-meta"><span>{m.year}</span><span>{m.type==="tv"?"Serie":"Película"}</span></div><p>{m.overview}</p><div><button className="nf-play" onClick={()=>p.play(m)}><Play fill="currentColor"/>Reproducir</button><button className="nf-info" onClick={()=>p.open(m)}><Info/>Más información</button></div></div></section>}<CatalogRows p={{...p,items}} variant="netflix"/></div>;
}
