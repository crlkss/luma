"use client";

import {ChevronLeft,ChevronRight,Info,Play,Plus,Check} from "lucide-react";
import {Artwork,Brand,ViewProps,pick} from "../Primitives";
import {CatalogRows} from "./InfiniteRows";
import {Dots,SearchProfile} from "./CloneUI";
import {mediaKey} from "@/lib/types";

const navigation=["Inicio","Series","Películas","Mi lista"];
const brands=[
  ["Paramount+ Originals","Originales"],
  ["SHOWTIME","SHOWTIME"],
  ["CBS","CBS"],
  ["Nickelodeon","Nickelodeon"],
  ["MTV","MTV"],
  ["Comedy Central","Comedy Central"],
];

export default function Paramount(p:ViewProps){
  const items=pick(p.items,p.filter);
  const highlights=items.filter(item=>item.backdrop).slice(0,5);
  const index=p.hero%Math.max(1,highlights.length);
  const item=highlights[index];
  const isHome=p.filter==="Inicio"&&!p.search;
  return <div className="clone-experience paramount-clone">
    <header className="clone-header pp-header">
      <button onClick={()=>p.setFilter("Inicio")} aria-label="Inicio de Paramount+"><Brand platform="paramount"/></button>
      <nav aria-label="Paramount+">{navigation.map(label=><button key={label} aria-current={p.filter===label?"page":undefined} onClick={()=>p.setFilter(label)}>{label}</button>)}</nav>
      <SearchProfile p={p}/>
    </header>
    {item&&isHome&&<section className="pp-feature" aria-label="Destacados de Paramount+">
      <Artwork src={item.backdrop} className="pp-feature-art" eager/>
      <div className="pp-feature-copy">
        <h1>{item.title}</h1>
        <p className="pp-meta">{item.year} <span>{item.type==="tv"?"Serie":"Película"}</span></p>
        <p className="pp-description">{item.overview}</p>
        <div className="pp-actions">
          <button onClick={()=>p.play(item)}><Play size={19} fill="currentColor"/> Reproducir</button>
          <button aria-label="Más información" onClick={()=>p.open(item)}><Info size={20}/></button>
          <button aria-label="Mi lista" aria-pressed={p.saved.has(mediaKey(item))} onClick={()=>p.save(item)}>{p.saved.has(mediaKey(item))?<Check size={20}/>:<Plus size={20}/>}</button>
        </div>
      </div>
      {highlights.length>1&&<div className="pp-pagination">
        <button aria-label="Anterior destacado" onClick={()=>p.setHero((index+highlights.length-1)%highlights.length)}><ChevronLeft/></button>
        <Dots count={highlights.length} index={index} onChange={p.setHero}/>
        <button aria-label="Siguiente destacado" onClick={()=>p.setHero((index+1)%highlights.length)}><ChevronRight/></button>
      </div>}
    </section>}
    {!p.search&&p.filter!=="Mi lista"&&<section className="pp-brands">
      <h2>Explora por marca</h2>
      <div>{brands.map(([value,label])=><button key={value} aria-pressed={p.filter===value} onClick={()=>p.setFilter(value)}>{label}</button>)}</div>
    </section>}
    <CatalogRows p={{...p,items}} variant="paramount"/>
  </div>;
}
