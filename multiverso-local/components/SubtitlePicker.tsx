"use client";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ArrowLeft,Check,ChevronRight,Search} from "lucide-react";
import {trackLabel,trackLanguage} from "@/lib/track-language.cjs";
import {useTrackHighlight} from "./TrackList";

type Track={id:number;lang?:string;title?:string;external?:boolean;selected?:boolean;forced?:boolean;"hearing-impaired"?:boolean};
import {downloadSubtitle,listSonarrSubtitles,listSubSense,type RemoteSubtitle as Variant,type SonarrSubtitle} from "./automatic-subtitles";
import type {SubSenseSubtitle} from "@/lib/luma/subsense";

function languageName(code:string){
  if(code==="es-419")return "Español (América Latina)";
  if(code==="es-ES")return "Español (España)";
  if(code.includes("-")){
    try{return new Intl.DisplayNames(["es"],{type:"language"}).of(code)||trackLabel(code);}
    catch{return trackLabel(code);}
  }
  return trackLabel(code);
}

function subtitleCode(code?:string,title?:string){
  const normalized=trackLanguage(code,title);
  if(normalized==="es"||normalized.startsWith("es-"))return normalized;
  if(code&&/^[a-z]{2,3}[-_][a-z]{2}$/i.test(code)){
    return normalized+"-"+code.slice(-2).toUpperCase();
  }
  return normalized;
}

function variantName(release:string|undefined,index:number){
  const short=release?.replace(/\[[^\]]*\]|\([^)]*\)/g," ")
    .replace(/\b(?:\d{3,4}x\d{3,4}|\d{3,4}p|[hx]\.?26[45]|hevc|av1|aac|web[ ._-]?dl|webrip|bluray)\b/gi," ")
    .replace(/[._]+/g," ").replace(/\s{2,}/g," ").replace(/^[\s-]+|[\s-]+$/g,"").trim();
  return short&&/\p{L}{2}/u.test(short)?short:`Versión ${index+1}`;
}

export default function SubtitlePicker({tracks,imdb,playKey,moviehash,preferred,onTrack,onRemote,onAutomatic,automatic=false}:{
  tracks:Track[];imdb?:string;playKey:string;moviehash?:string;preferred?:string;
  onAutomatic?:()=>void;automatic?:boolean;
  onTrack:(track?:Track)=>void;
  onRemote:(text:string,variant:Variant)=>Promise<void>;
}){
  const inline=!!onAutomatic;
  const [language,setLanguage]=useState("");
  const [catalogHash,setCatalogHash]=useState(moviehash);
  const [query,setQuery]=useState("");
  const [remote,setRemote]=useState<Variant[]>([]);
  const [sonarr,setSonarr]=useState<SonarrSubtitle[]>([]);
  const [subsense,setSubsense]=useState<SubSenseSubtitle[]>([]);
  const [loading,setLoading]=useState(false);
  const [adding,setAdding]=useState<Variant["id"]>();
  const [chosen,setChosen]=useState<Variant["id"]>();
  const [message,setMessage]=useState("");
  const [more,setMore]=useState(false);
  const [retry,setRetry]=useState(0);
  const [pagination,setPagination]=useState<{key:string;page:number}>();
  const run=useRef<AbortController|null>(null);
  const root=useRef<HTMLElement>(null);
  const languageScroll=useRef(0);
  const continuation=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const scroller=root.current?.closest<HTMLElement>(".player-menu-body");
    if(scroller)scroller.scrollTop=language?0:languageScroll.current;
    if(language)root.current?.querySelector<HTMLElement>(".subtitle-language-back")?.focus({preventScroll:true});
  },[language]);
  const [,tmdb,season,episode]=playKey.split(":");
  useEffect(()=>{if(moviehash&&!catalogHash&&!language&&!adding)setCatalogHash(moviehash);},[moviehash,catalogHash,language,adding]);
  const catalogKey=`${playKey}:${imdb||""}:${catalogHash||""}`;
  const page=pagination?.key===catalogKey?pagination.page:1;
  useEffect(()=>{
    if(!imdb)return;
    const abort=new AbortController();
    const params=new URLSearchParams({imdb,all:"1",...(season&&episode?{season,episode,tmdb}:{}),...(catalogHash?{moviehash:catalogHash}:{})});
    setLoading(true);setMessage("");
    async function load(){
      params.set("page",String(page));
      const response=await fetch("/api/opensubtitles?"+params,{signal:abort.signal});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"OpenSubtitles temporalmente no disponible.");
      if(abort.signal.aborted)return;
      setRemote(previous=>page===1?result.items:[...new Map([...previous,...result.items as Variant[]].map(item=>[item.id,item])).values()]);
      setMore(page<result.totalPages);
    }
    void load().catch(error=>{if(!abort.signal.aborted)setMessage(error.message);})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return()=>abort.abort();
  },[imdb,tmdb,season,episode,catalogHash,retry,page]);
  useEffect(()=>{
    const abort=new AbortController();
    setSonarr([]);
    setSubsense([]);
    if(imdb)void listSonarrSubtitles(imdb,playKey,abort.signal).then(items=>{
      if(!abort.signal.aborted)setSonarr(items);
    }).catch(()=>{});
    if(imdb)void listSubSense(imdb,playKey,abort.signal).then(items=>{
      if(!abort.signal.aborted)setSubsense(items.filter(item=>!item.forced));
    }).catch(()=>{});
    return()=>abort.abort();
  },[imdb,playKey]);
  useEffect(()=>()=>run.current?.abort(),[]);
  useEffect(()=>{
    const button=continuation.current;
    if(!inline||!more||loading||message||!button||typeof IntersectionObserver==="undefined")return;
    const scroller=button.closest(".player-menu-body");
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      setPagination({key:catalogKey,page:page+1});
    },{root:scroller});
    observer.observe(button);
    return()=>observer.disconnect();
  },[inline,more,loading,message,catalogKey,page]);

  const selected=tracks.find(track=>track.selected);
  const local=tracks.map(track=>({track,code:subtitleCode(track.lang,track.title)}));
  const normalRemote: {variant:Variant;code:string}[]=[...sonarr,...remote,...subsense].map(variant=>({variant,code:subtitleCode(variant.language)}));
  const selectedCode=selected?subtitleCode(selected.lang,selected.title):"";
  const codes=[...new Set([...local.map(item=>item.code),...normalRemote.map(item=>item.code)])]
    .sort((a,b)=>(inline?0:Number(b===selectedCode)-Number(a===selectedCode))||Number(b===preferred)-Number(a===preferred)||
      Number(b.startsWith("es"))-Number(a.startsWith("es"))||languageName(a).localeCompare(languageName(b),"es"));
  const current=automatic?"automatic":selectedCode||"off";
  const list=useTrackHighlight(inline?current:null,inline?codes.length:0);
  const term=query.trim().normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
  const matches=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().includes(term);
  const filtered=codes.filter(code=>matches(languageName(code))||
    normalRemote.some(item=>item.code===code&&matches(item.variant.release||""))||
    local.some(item=>item.code===code&&matches(item.track.title||"")));
  const active=language;
  const variants=normalRemote.filter(item=>item.code===active&&(matches(languageName(item.code))||matches(item.variant.release||"")))
    .sort((a,b)=>Number(!!b.variant.hashMatch)-Number(!!a.variant.hashMatch));

  async function select(variant:Variant){
    run.current?.abort();
    const abort=new AbortController();
    run.current=abort;
    setAdding(variant.id);setMessage("");
    try{
      const response=await downloadSubtitle(variant,abort.signal);
      if(!response.ok)throw new Error((await response.json()).error||"No se pudo cargar el subtítulo.");
      const text=await response.text();
      abort.signal.throwIfAborted();
      await onRemote(text,variant);
      if(!abort.signal.aborted)setChosen(variant.id);
    }catch(error){if(!abort.signal.aborted)setMessage((error as Error).message);}
    finally{if(run.current===abort&&!abort.signal.aborted)setAdding(undefined);}
  }

  if(inline){
    function chooseLanguage(code:string){
      const embedded=local.find(item=>item.code===code&&item.track.selected)??
        local.find(item=>item.code===code&&!item.track.forced)??local.find(item=>item.code===code);
      if(embedded){onTrack(embedded.track);return;}
      const best=normalRemote.filter(item=>item.code===code).sort((a,b)=>
        Number(!!b.variant.hashMatch)-Number(!!a.variant.hashMatch)||
        Number(!!a.variant.hearingImpaired)-Number(!!b.variant.hearingImpaired))[0];
      if(best)void select(best.variant);
    }
    function stopPendingChoice(){
      run.current?.abort();
      setAdding(undefined);
    }
    return <>
      <div className="subtitle-mode" role="group" aria-label="Modo de subtítulos"
        data-mode={automatic?"auto":selectedCode?"manual":"off"}>
        <button type="button" aria-pressed={automatic} onClick={()=>{stopPendingChoice();onAutomatic?.();}}>Automáticos</button>
        <button type="button" aria-pressed={current==="off"} onClick={()=>{stopPendingChoice();onTrack();}}>Desactivados</button>
      </div>
      <div ref={list} className="subtitle-tracks compact-track-list animated-track-list" aria-label="Pistas de subtítulos">
        <span className="player-track-highlight" aria-hidden="true"/>
        {codes.map(code=>{
          const label=languageName(code);
          const pending=normalRemote.some(item=>item.code===code&&item.variant.id===adding);
          return <button type="button" className="native-track" key={code} aria-pressed={current===code}
            aria-busy={pending||undefined} onClick={()=>{stopPendingChoice();chooseLanguage(code);}}>
            <span>{pending?"Cargando "+label+"…":label}</span>
            {current===code&&<Check size={16} aria-hidden="true"/>}
          </button>;
        })}
      </div>
      {(loading||more||message)&&<div className="subtitle-picker-status" role="status">
        {message||(loading?"Cargando idiomas…":
          <button ref={continuation} onClick={()=>setPagination({key:catalogKey,page:page+1})}>Ver más idiomas</button>)}
        {message&&imdb&&!adding&&<button onClick={()=>setRetry(value=>value+1)}>Reintentar</button>}
      </div>}
    </>;
  }

  return <section ref={root} className="subtitle-picker">
    <label className="prisma-menu-search"><Search size={16}/><input placeholder="Buscar idioma o variante"
      aria-label="Buscar idioma o variante" value={query} onChange={event=>setQuery(event.target.value)}/></label>
    {!active?<div className="player-menu-list subtitle-catalog-list" key="languages">
      {filtered.map(code=><button className="native-track" type="button" aria-pressed={selectedCode===code} key={code}
        onClick={()=>{
          languageScroll.current=root.current?.closest<HTMLElement>(".player-menu-body")?.scrollTop??0;
          setLanguage(code);
        }}>
        <span>{languageName(code)}</span>
        {selectedCode===code?<Check size={15}/>:<ChevronRight size={14}/>}
      </button>)}
      {!filtered.length&&!loading&&<p>Sin idiomas disponibles.</p>}
    </div>:<div className="player-menu-list subtitle-catalog-list" key={active}>
      <button type="button" className="subtitle-language-back native-track" onClick={()=>setLanguage("")}>
        <ArrowLeft size={15}/><span>{languageName(active)}</span>
      </button>
      {local.filter(item=>item.code===active&&(matches(languageName(item.code))||matches(item.track.title||""))).map(({track},i)=><button className="native-track" key={track.id}
        title={track.title||"Integrado"} aria-pressed={!!track.selected} onClick={()=>{setChosen(undefined);onTrack(track);}}>
        <span>{track.title?variantName(track.title,i):i===0?"Integrado": `Integrado ${i+1}`}</span>
        {track.selected&&<Check size={15}/>}
      </button>)}
      {variants.map(({variant},index)=><button key={variant.id} className="native-track" title={variant.release||"Subtítulo externo"}
        aria-pressed={chosen===variant.id&&!!selected} disabled={adding!==undefined} onClick={()=>void select(variant)}>
        <span>{adding===variant.id?"Cargando…":variantName(variant.release,index)}</span>
        {chosen===variant.id&&selected&&<Check size={15}/>}
      </button>)}
      {!variants.length&&!local.some(item=>item.code===active)&&!loading&&<p>Sin variantes disponibles.</p>}
    </div>}
    {(loading||more||message)&&<div className="subtitle-picker-status" role="status">
      {message||(loading?"Consultando OpenSubtitles…":
        <button ref={continuation} onClick={()=>setPagination({key:catalogKey,page:page+1})}>Ver más resultados</button>)}
      {message&&imdb&&!adding&&<button onClick={()=>setRetry(value=>value+1)}>Reintentar</button>}
    </div>}
  </section>;
}
