"use client";
import {useEffect,useRef,useState} from "react";
import {Search,X,ArrowUpRight} from "lucide-react";
import {Artwork} from "./Primitives";
import {Media,Platform,mediaKey} from "@/lib/types";
import {catalogProgram} from "@/lib/luma/catalog-programs";
import {mediaGenreLabels} from "@/lib/luma/catalog-search";
import {PosterGrid, PrismaSpotlight} from "./PrismaCatalog";

type Service={name:string;mode:string;platform?:Platform};
type Hit={media:Media;originalTitle?:string;checked:boolean;link?:string;services:Service[]};

function searchMedia(hit: Hit){
  const service=hit.services.find(item=>item.platform&&["Suscripción","Con anuncios"].includes(item.mode));
  return {...hit.media,platform:service?.platform??hit.media.platform};
}

export default function GlobalSearch({open,close,compact=false,cinema,explore}:{open:(media:Media)=>void;close:()=>void;compact?:boolean;explore?:React.ReactNode;cinema?:{
  play: (media:Media)=>void; save: (media:Media)=>void; saved: Set<string>;
}}) {
  const [query,setQuery]=useState("");
  const [items,setItems]=useState<Hit[]>([]);
  const [page,setPage]=useState(1);
  const [pages,setPages]=useState(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(!compact||cinema)input.current?.focus();},[compact,!!cinema]);
  useEffect(()=>{
    const term=query.trim();
    if(term.length<2)return;
    const abort=new AbortController();
    setLoading(true);
    setError("");
    const timer=setTimeout(async()=>{
      try{
        const params=new URLSearchParams({q:term,page:String(page)});
        const response=await fetch(`/api/search?${params}`,{signal:abort.signal});
        const result=await response.json();
        if(!response.ok)throw new Error(result.error||"La búsqueda falló.");
        if(abort.signal.aborted)return;
        setPages(result.totalPages);
        setItems(previous=>[...new Map([...previous,...(result.items as Hit[]).filter(hit=>!catalogProgram(hit.media))].map(hit=>[mediaKey(hit.media),hit])).values()]);
      }catch(e){if(!abort.signal.aborted)setError((e as Error).message);}
      finally{if(!abort.signal.aborted)setLoading(false);}
    },page===1?280:0);
    return()=>{clearTimeout(timer);abort.abort();};
  },[query,page,retry]);
  function changeQuery(value:string){
    setQuery(value);
    setItems([]);
    setPage(1);
    setPages(0);
    setError("");
    setLoading(value.trim().length>=2);
  }
  function clearQuery(){
    changeQuery("");
    input.current?.focus();
  }
  const lead=cinema&&items[0]?searchMedia(items[0]):null;
  return <section className={compact?"general-search compact-search":"general-search"} aria-label="Búsqueda general">
    {!compact&&<header><h2>Buscar en todas las plataformas</h2><button aria-label="Cerrar búsqueda" onClick={close}><X/></button></header>}
    <label className="search-field"><Search size={20}/><input id={compact?"home-search-input":undefined} ref={input} type="search" maxLength={150} placeholder={compact?"Buscar títulos…":"Película, serie o K-drama"} aria-label="Buscar título" value={query} onChange={event=>changeQuery(event.target.value)} onKeyDown={event=>{
      if(event.key==="Escape"){
        event.preventDefault();
        if(query)clearQuery();
        else if(!compact||cinema)close();
        return;
      }
      if(event.key==="Enter"&&!loading&&items[0]){
        event.preventDefault();
        open(searchMedia(items[0]));
      }
    }}/>{query?<button type="button" className="search-clear" aria-label="Borrar búsqueda" onClick={clearQuery}><X size={17}/></button>:
    compact&&<span className="search-shortcut" aria-hidden="true"><kbd>Ctrl</kbd><kbd>K</kbd></span>}</label>
    {!query.trim()&&explore}
    {loading&&<p role="status">Buscando títulos…</p>}
    {error&&<p role="alert">{error} <button onClick={()=>setRetry(value=>value+1)}>Reintentar</button></p>}
    {!loading&&!error&&query.trim().length>=2&&!items.length&&<p>No se encontraron títulos en esta página.</p>}
    {cinema?lead&&<>
      <PrismaSpotlight media={lead} label="Reproducir" onPlay={()=>cinema.play(lead)}
        onOpen={()=>open(lead)} onSave={()=>cinema.save(lead)} saved={cinema.saved.has(mediaKey(lead))}/>
      {items[0].link&&<a className="prisma-search-availability" href={items[0].link} target="_blank" rel="noreferrer">
        Dónde ver {lead.title} <ArrowUpRight size={15}/>
      </a>}
      {items.length>1&&<section className="prisma-shelf" aria-label="Más coincidencias">
        <h2>Más coincidencias</h2><PosterGrid items={items.slice(1).map(searchMedia)} onOpen={open}
          availability={new Map(items.flatMap(hit=>hit.link?[[mediaKey(hit.media),hit.link]]:[]))}/>
      </section>}
    </>:<div className="general-results">
      {items.map(hit=>{
        const services=[...new Set(hit.services.map(service=>service.name))];
        return <article key={mediaKey(hit.media)}>
          <button className="result-main" onClick={()=>open(searchMedia(hit))}>
            <span className="result-art"><Artwork src={hit.media.poster}/></span>
            <span className="result-copy">
              <strong className="result-title">{hit.media.title}</strong>
              <small>{hit.media.type==="tv"?"Serie":"Película"} · {hit.media.year}</small>
              {!!mediaGenreLabels(hit.media).length&&<small className="result-genres">{mediaGenreLabels(hit.media).join(" · ")}</small>}
              {!!services.length&&<small className="result-platforms" title={services.join(" · ")}>
                {services.slice(0,2).join(" · ")}{services.length>2?` · +${services.length-2}`:""}
              </small>}
            </span>
          </button>
          {hit.link&&<a className="result-availability" href={hit.link} target="_blank" rel="noreferrer"
            aria-label={`Dónde ver ${hit.media.title} en México`} title="Dónde ver en México"><ArrowUpRight size={18}/></a>}
        </article>;
      })}
    </div>}
    {page<pages&&<button className="secondary" disabled={loading||!!error} onClick={()=>setPage(n=>n+1)}>Más resultados</button>}
  </section>;
}
