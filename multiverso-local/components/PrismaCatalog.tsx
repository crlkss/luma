"use client";
import {distinctShelf,shelfKeys} from "@/lib/luma/shelf-previews";

import {memo,useCallback,useEffect,useMemo,useRef,useState,type CSSProperties} from "react";
import {ArrowUpRight, Check, ChevronLeft, ChevronRight, Info, Play, Plus, X} from "lucide-react";
import {homeDiscoveryCategories,seasonalCollection,type HomeDiscoveryCategory} from "@/lib/home-discovery";
import {type Media, type Platform, mediaKey, platforms} from "@/lib/types";
import {Artwork} from "./Primitives";
import CoverTitle,{logoFor} from "./experiences/CoverTitle";
import {touchWeb} from "./CatalogMotion";
import {catalogProgram,curatedTv,hasReleased} from "@/lib/luma/catalog-programs";
import {mediaGenreLabels} from "@/lib/luma/catalog-search";

const resizeTmdb=(src:string,width:string)=>src.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)\//,(_,base)=>base+width+"/");

export const catalogTypeLabels = {movie: "Películas", tv: "Series"} as const;

export function ProviderLogo({provider}: {provider: Platform}) {
  return <span className="prisma-provider-logo" data-provider={provider} aria-hidden="true">
    <img src={`/home-logos/${provider}.svg`} alt="" width={76} height={34}/>
  </span>;
}

export function ProvidersRow({onOpen}: {onOpen: (provider: Platform) => void}) {
  return <section className="prisma-shelf prisma-platform-shelf" aria-labelledby="prisma-providers-title">
    <h2 id="prisma-providers-title">Explorar por plataforma</h2>
    <ul className="prisma-providers">
      {platforms.map(platform=><li key={platform.id}>
        <button onClick={()=>onOpen(platform.id)}>
          <ProviderLogo provider={platform.id}/><span>{platform.name}</span>
        </button>
      </li>)}
    </ul>
  </section>;
}

type SpotlightProps = {
  media: Media;
  meta?: string;
  overview?: string;
  label: string;
  onPlay: () => void;
  onOpen: () => void;
  onSave: () => void;
  saved: boolean;
  autoRotate?: boolean;
  suspended?: boolean;
  position?: {index: number; total: number; nextMedia?:Media; select: (index:number) => void; next: () => void};
};

function spotlightScene(props: SpotlightProps, phone=false) {
  const {media}=props;
  return {key:mediaKey(media),src:phone?resizeTmdb(media.backdrop||media.poster,media.backdrop?"w780":"w500"):media.backdrop||media.poster,poster:!media.backdrop,props,logo:undefined as string|null|undefined};
}

function decodeArtwork(src: string) {
  const image=new Image();
  image.src=src;
  return image.decode().then(()=>src,()=>null);
}

function prepareLogo(media:Media){
  if(!Number.isSafeInteger(media.id)||media.id<1||media.id>2147483647)return Promise.resolve(null);
  return logoFor(media.type,media.id).then(url=>url?decodeArtwork(url):null);
}

export function PrismaSpotlight(props: SpotlightProps) {
  const {position,autoRotate=false,suspended=false}=props;
  const television=typeof document!=="undefined"&&document.documentElement.classList.contains("luma-tv");
  const requestedKey=mediaKey(props.media);
  const phone=typeof document!=="undefined"&&touchWeb();
  const requestedSrc=props.media.backdrop||props.media.poster;
  const requested=useRef(props);
  const parallaxFrame=useRef<number|undefined>(undefined);
  useEffect(()=>()=>cancelAnimationFrame(parallaxFrame.current??0),[]);
  requested.current=props;
  const [scene,setScene]=useState(()=>spotlightScene(props,phone));
  const [outgoing,setOutgoing]=useState<ReturnType<typeof spotlightScene>|null>(null);
  const [focusInside,setFocusInside]=useState(false);
  const [pageVisible,setPageVisible]=useState(true);
  const [reducedMotion,setReducedMotion]=useState(false);
  const waiting=requestedKey!==scene.key;
  const paused=suspended||focusInside||waiting;
  const shown=waiting?scene.props:props;
  const {media}=shown;
  const displayedIndex=shown.position?.index??position?.index;

  useEffect(()=>{
    if(!waiting||suspended||outgoing)return;
    const pending=spotlightScene(requested.current,phone);
    let active=true;
    let logo:string|null=null;
    const logoReady=prepareLogo(pending.props.media).then(url=>{logo=url;});
    const commit=(src:string|null)=>{
      if(!active||mediaKey(requested.current.media)!==pending.key)return;
      active=false;
      const animate=!!src&&!!scene.src&&src!==scene.src&&!reducedMotion;
      setOutgoing(animate?scene:null);
      setScene({...pending,src:src||"",poster:pending.poster||src===pending.props.media.poster,logo,props:requested.current});
    };
    let logoTimer:number|undefined;
    const deadline=window.setTimeout(()=>commit(null),3200);
    const fallback=pending.props.media.poster;
    void (pending.src?decodeArtwork(pending.src):Promise.resolve(null)).then(src=>
      src||!fallback||fallback===pending.src?src:decodeArtwork(fallback)
    ).then(src=>{
      if(!active)return;
      window.clearTimeout(deadline);
      if(!src){commit(null);return;}
      logoTimer=window.setTimeout(()=>commit(src),650);
      void logoReady.then(()=>{window.clearTimeout(logoTimer);commit(src);});
    });
    return()=>{active=false;window.clearTimeout(deadline);window.clearTimeout(logoTimer);};
  },[waiting,suspended,requestedKey,requestedSrc,scene,outgoing,reducedMotion,phone]);

  useEffect(()=>{
    if(!outgoing)return;
    const timer=window.setTimeout(()=>setOutgoing(null),550);
    return()=>window.clearTimeout(timer);
  },[outgoing]);

  useEffect(()=>{
    const media=position?.nextMedia;
    if(phone||!media||!autoRotate||!pageVisible||suspended)return;
    const src=media.backdrop||media.poster;
    if(src)void decodeArtwork(src);
    void prepareLogo(media);
  },[autoRotate,pageVisible,position?.nextMedia,suspended,phone]);

  useEffect(()=>{
    const visibility=()=>setPageVisible(document.visibilityState==="visible");
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    const reduced=()=>setReducedMotion(motion.matches);
    visibility();reduced();
    document.addEventListener("visibilitychange",visibility);
    if(motion.addEventListener)motion.addEventListener("change",reduced);
    else motion.addListener(reduced);
    return()=>{
      document.removeEventListener("visibilitychange",visibility);
      if(motion.removeEventListener)motion.removeEventListener("change",reduced);
      else motion.removeListener(reduced);
    };
  },[]);

  return <section className={`prisma-spotlight${pageVisible?"":" is-page-hidden"}`} aria-label={media.title}
    onPointerMove={event=>{
      if(television||reducedMotion||suspended||event.pointerType==="touch"||parallaxFrame.current!==undefined)return;
      const target=event.currentTarget;
      const {clientX,clientY}=event;
      parallaxFrame.current=requestAnimationFrame(()=>{
        parallaxFrame.current=undefined;
        const bounds=target.getBoundingClientRect();
        if(!bounds.width||!bounds.height)return;
        const x=(clientX-bounds.left)/bounds.width-.5;
        const y=(clientY-bounds.top)/bounds.height-.5;
        const visual=target.querySelector<HTMLElement>(".prisma-spotlight-visual");
        visual?.style.setProperty("--prisma-hero-parallax-x",`${(-x*10).toFixed(2)}px`);
        visual?.style.setProperty("--prisma-hero-parallax-y",`${(-y*6).toFixed(2)}px`);
      });
    }}
    onPointerDownCapture={()=>setFocusInside(false)}
    onKeyDownCapture={()=>setFocusInside(true)}
    onPointerLeave={event=>{
      cancelAnimationFrame(parallaxFrame.current??0);
      parallaxFrame.current=undefined;
      const visual=event.currentTarget.querySelector<HTMLElement>(".prisma-spotlight-visual");
      visual?.style.removeProperty("--prisma-hero-parallax-x");
      visual?.style.removeProperty("--prisma-hero-parallax-y");
    }}
    onFocusCapture={()=>setFocusInside(true)}
      onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setFocusInside(false);}}>
    <div className="prisma-spotlight-visual" aria-hidden="true">
      {[outgoing,scene].map((item,index)=>item?.src&&<div key={item.key}
        className={"prisma-spotlight-scene"+(outgoing?(index===0?" is-outgoing":" is-transitioning"):"")}
        style={autoRotate||television?{"--prisma-hero-image":"url("+JSON.stringify(item.src)+")"} as CSSProperties:undefined}>
        <Artwork src={item.src} className={item.poster?"prisma-hero-art uses-poster":"prisma-hero-art"} eager/>
      </div>)}
    </div>
    <div className="prisma-spotlight-content">
      {[outgoing,scene].map((item,index)=>{
        if(!item)return null;
        const old=index===0;
        const {media,meta,overview,label,onPlay,onOpen,onSave,saved}=old?item.props:shown;
        return <div key={item.key} inert={old} aria-hidden={old||undefined}
          className={"prisma-spotlight-copy"+(outgoing?(old?" is-outgoing":" is-transitioning"):"")}>
          <h1 className="prisma-spotlight-title" aria-label={media.title}>
            <CoverTitle media={media} enabled resolvedLogo={item.logo}/>
          </h1>
          <p className="prisma-spotlight-meta">{[media.type==="tv"?"Serie":"Película",media.year,meta].filter(Boolean).join(" · ")}</p>
          {(overview||media.overview)&&<p className="prisma-spotlight-overview">{overview||media.overview}</p>}
          <div className="prisma-spotlight-actions">
            <button className="prisma-play" onClick={onPlay}><Play size={17} fill="currentColor"/>{label}</button>
            <button className="prisma-info" onClick={onOpen}><Info size={18}/> <span>Más información</span></button>
            <button className="prisma-save" title={saved?"Quitar de Mi lista":"Guardar en Mi lista"}
              aria-label={saved?"Quitar de Mi lista":"Guardar en Mi lista"} aria-pressed={saved} onClick={onSave}>
              {saved?<Check size={19}/>:<Plus size={19}/>}
            </button>
          </div>
        </div>;
      })}
    </div>
    {position&&position.total>1&&<div className="prisma-spotlight-progress" role="group" aria-label="Portadas destacadas">
      {Array.from({length:position.total},(_,index)=>{
        const current=index===displayedIndex;
        const className=current?"is-current":index<(displayedIndex??0)?"is-past":"";
        const marker=<span className="prisma-spotlight-marker">
          {current&&autoRotate&&!phone&&!reducedMotion&&<i className={paused||!pageVisible?"is-paused":""}
            onAnimationEnd={()=>{if(!waiting)position.next();}}/>}
        </span>;
        const label=`Portada ${index+1} de ${position.total}`;
        return television?<span key={index} className={`prisma-spotlight-status ${className}`}
          aria-label={label} aria-current={current||undefined}>{marker}</span>:
          <button key={index} type="button" aria-label={`Ver ${label.toLowerCase()}`} aria-current={current||undefined}
            className={className} onClick={()=>position.select(index)}>{marker}</button>;
      })}
    </div>}
  </section>;
}

export function PosterSkeleton({rail=false}:{rail?:boolean}) {
  return <div className={rail?"prisma-skeleton prisma-skeleton-rail":"prisma-skeleton"} role="status" aria-label="Cargando títulos">
    {Array.from({length:rail?8:12},(_,i)=><span key={i} aria-hidden="true"/>)}
  </div>;
}

let tvPosterObserver:IntersectionObserver|undefined;
const tvPosterLoads=new WeakMap<Element,(visible:boolean)=>void>();

function useTvPoster(television:boolean){
  const ref=useRef<HTMLButtonElement>(null);
  const [ready,setReady]=useState(!television);
  useEffect(()=>{
    const poster=ref.current;
    if(!television||!poster)return;
    if(typeof IntersectionObserver==="undefined"){setReady(true);return;}
    tvPosterObserver??=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const change=tvPosterLoads.get(entry.target);
        change?.(entry.isIntersecting||entry.target===document.activeElement);
      }
    },{rootMargin:"440px 320px"});
    tvPosterLoads.set(poster,setReady);
    tvPosterObserver.observe(poster);
    return()=>{tvPosterObserver?.unobserve(poster);tvPosterLoads.delete(poster);};
  },[television]);
  return {ref,ready,load:()=>setReady(true)};
}

const Poster=memo(function Poster({media, onOpen}: {media: Media; onOpen: (media: Media) => void}) {
  const original=media.poster||media.backdrop||"";
  const television=typeof document!=="undefined"&&document.documentElement.classList.contains("luma-tv");
  const {ref,ready,load}=useTvPoster(television);
  const phone=touchWeb();
  const art=television||phone?resizeTmdb(original,"w342"):original;
  const genres=mediaGenreLabels(media);
  return <button ref={ref} className="prisma-poster" data-tv-key={television?mediaKey(media):undefined} onFocus={television?load:undefined} onClick={()=>onOpen(media)} aria-label={`Ver ficha de ${media.title}${genres.length?`, ${genres.join(", ")}`:""}`}>
    {ready&&<Artwork src={art}/>}
    <span className="prisma-poster-title">{media.title}</span>
    {!television&&!phone&&<span className="prisma-poster-overlay" aria-hidden="true">
      <span className="prisma-poster-open"><Info size={23}/></span>
      <strong>{media.title}</strong>
      <small>{[media.year,media.rating>0?`★ ${media.rating.toFixed(1)}`:null].filter(Boolean).join(" · ")}</small>
      {!!genres.length&&<small className="prisma-poster-genres">{genres.join(" · ")}</small>}
    </span>}
  </button>;
});

function usePosterAction(onOpen:(media:Media)=>void){
  const action=useRef(onOpen);
  action.current=onOpen;
  return useCallback((media:Media)=>action.current(media),[]);
}

type Pagination = {more: boolean; loading: boolean; error?: string; load: () => void};

export function CatalogContinuation({more,loading,error,load,unit="títulos",page,autoTv=true}:Pagination&{unit?:string;page?:number;autoTv?:boolean}){
  const sentinel=useRef<HTMLDivElement>(null);
  const [manual,setManual]=useState(false);
  const [television,setTelevision]=useState(()=>typeof document!=="undefined"&&document.documentElement.classList.contains("luma-tv"));
  const next=useRef(load);
  next.current=load;
  useEffect(()=>{
    const update=()=>setTelevision(document.documentElement.classList.contains("luma-tv"));
    document.addEventListener("luma-tv-mode",update);
    update();
    return()=>document.removeEventListener("luma-tv-mode",update);
  },[]);
  useEffect(()=>{
    if(television&&!autoTv){setManual(true);return;}
    if(typeof IntersectionObserver==="undefined"){
      setManual(true);
      return;
    }
    if(!more||loading||error||!sentinel.current)return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){
        observer.disconnect();
        next.current();
      }
    },{rootMargin:television?"0px 0px 480px":"0px 0px 720px"});
    observer.observe(sentinel.current);
    return()=>observer.disconnect();
  },[more,loading,error,page,television,autoTv]);
  if(!more)return null;
  return <div className="prisma-more" ref={sentinel} aria-live="polite">
    {loading?`Cargando más ${unit}…`:error?<><span>{error}</span><button className="secondary" onClick={load}>Reintentar</button></>:
      (manual||television)?<button className="secondary" onClick={load}>Cargar más {unit}</button>:null}
  </div>;
}

const noPagination:Pagination={more:false,loading:false,load:()=>{}};

export function PosterShelf({title, items, onOpen, onMore, pagination=noPagination,ranked=false,onHide}: {
  title: string; items: Media[]; onOpen: (media: Media) => void; onMore?: () => void; pagination?: Pagination; ranked?:boolean;onHide?:(media:Media)=>void;
}) {
  const rail=useRef<HTMLUListElement>(null);
  const openPoster=usePosterAction(onOpen);
  const television=typeof document!=="undefined"&&document.documentElement.classList.contains("luma-tv");
  const advanceAfterPage=useRef(false);
  const [edges,setEdges]=useState({left:false,right:false});
  const [hovered,setHovered]=useState<"left"|"right"|null>(null);
  const scrollFrame=useRef(0);
  useEffect(()=>()=>cancelAnimationFrame(scrollFrame.current),[]);
  const paged=useRef(pagination);
  paged.current=pagination;

  function measure(){
    const node=rail.current;
    if(!node)return;
    const remaining=node.scrollWidth-node.clientWidth-node.scrollLeft;
    const left=node.scrollLeft>2,right=remaining>2;
    if(!touchWeb())setEdges(previous=>previous.left===left&&previous.right===right?previous:{left,right});
    return remaining;
  }
  useEffect(()=>{
    if(television||touchWeb()||!rail.current)return;
    measure();
    if(advanceAfterPage.current){
      advanceAfterPage.current=false;
      moveRail(1);
    }
    if(typeof ResizeObserver==="undefined")return;
    const observer=new ResizeObserver(measure);
    observer.observe(rail.current);
    return()=>observer.disconnect();
  },[items.length,television]);

  useEffect(()=>{
    if(pagination.error||!pagination.more)advanceAfterPage.current=false;
  },[pagination.error,pagination.more]);

  function moveRail(direction: number){
    const node=rail.current;
    if(!node)return;
    node.scrollBy({left:direction*node.clientWidth*.8,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  }
  function scroll(direction: number){
    if(direction>0&&pagination.more&&(measure()??0)<100){
      advanceAfterPage.current=true;
      if(!pagination.loading)pagination.load();
    }else if(direction>0&&pagination.error){
      pagination.load();
    }
    moveRail(direction);
  }
  if(!items.length)return null;
  return <section className="prisma-shelf" aria-label={title}>
    <header>
      <h2>{onMore?<button onClick={onMore}>{title} <ChevronRight size={17}/></button>:title}</h2>
    </header>
    <div className="prisma-shelf-window" data-edge={hovered||undefined} onPointerMove={television?undefined:event=>{
      if(event.pointerType==="touch"||touchWeb())return;
      const box=event.currentTarget.getBoundingClientRect();
      const zone=Math.min(100,box.width/4);
      setHovered(event.clientX-box.left<=zone?"left":box.right-event.clientX<=zone?"right":null);
    }} onPointerLeave={television?undefined:()=>setHovered(null)}>
    <ul ref={rail} className="prisma-poster-rail" onFocusCapture={television?event=>{
      const page=paged.current;
      if(!page.more||page.loading||page.error)return;
      let card:Element|null=(event.target as HTMLElement).closest("li");
      if(!card||card.parentElement!==event.currentTarget)return;
      for(let offset=0;offset<3&&card;offset++)card=card.nextElementSibling;
      if(!card)page.load();
    }:undefined} onScroll={television?undefined:()=>{
      if(scrollFrame.current)return;
      scrollFrame.current=requestAnimationFrame(()=>{
        scrollFrame.current=0;
        const remaining=measure();
        const page=paged.current;
        if(remaining!==undefined&&remaining<240&&page.more&&!page.loading&&!page.error)page.load();
      });
    }} onKeyDown={event=>{
      if(television||event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
      event.preventDefault();
      scroll(event.key==="ArrowLeft"?-1:1);
    }}>
      {items.filter(item=>!catalogProgram(item)).map((media,index)=><li key={mediaKey(media)} className={ranked?"ranked-poster":undefined}>
        {ranked&&<span className="poster-rank" aria-label={`Puesto ${index+1}`}>{index+1}</span>}<Poster media={media} onOpen={openPoster}/>{onHide&&<button className="luma-recommendation-hide" type="button" aria-label={"No me interesa: "+media.title} title="No me interesa" onClick={()=>onHide(media)}><X size={15}/></button>}</li>)}
    </ul>
    {!television&&edges.left&&<button className="prisma-shelf-edge left" onClick={()=>scroll(-1)}
      aria-label={`Desplazar ${title} a la izquierda`}><ChevronLeft size={22}/></button>}
    {!television&&(edges.right||pagination.more)&&<button className="prisma-shelf-edge right" onClick={()=>scroll(1)}
      aria-label={pagination.error?"Reintentar carga":`Desplazar ${title} a la derecha`}><ChevronRight size={22}/></button>}
    </div>
    {pagination.error&&<p className="prisma-catalog-status" role="status">{pagination.error} <button onClick={pagination.load}>Reintentar</button></p>}
  </section>;
}

const emptyShelfItems:Media[]=[];
const noShelfKeys:ReadonlySet<string>=new Set();

export type DiscoveryShelf = {items:Media[];page:number;totalPages:number;loading?:boolean;error?:string};

async function readDiscovery(category:HomeDiscoveryCategory,page:number,signal:AbortSignal,provider?:Platform,mexicoOnly=false):Promise<DiscoveryShelf>{
  const query=new URLSearchParams({type:category.type,facet:category.facet,page:String(page)});
  if(provider)query.set("platform",provider);
  if(mexicoOnly&&!provider)query.set("region","MX");
  const response=await fetch((provider?"/api/catalog?":"/api/discovery?")+query,{signal});
  if(!response.ok)throw new Error("No se pudo cargar el catálogo.");
  const data=await response.json();
  return {items:(data.items as Media[]).filter(item=>hasReleased(item)&&curatedTv(item,category.facet)),page,totalPages:data.totalPages as number};
}

export function CategoryCatalog({category,initial,onOpen,onBack,backLabel="Inicio",provider,mexicoOnly}:{
  category:HomeDiscoveryCategory;initial:DiscoveryShelf;onOpen:(media:Media)=>void;onBack:()=>void;backLabel?:string;provider?:Platform;mexicoOnly?:boolean;
}){
  const [shelf,setShelf]=useState(initial);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function load(){
    if(pending.current||shelf.page>=shelf.totalPages||shelf.items.length>=(category.limit??Infinity))return;
    const run=new AbortController();
    pending.current=run;
    setShelf({...shelf,loading:true,error:undefined});
    try{
      const next=await readDiscovery(category,shelf.page+1,run.signal,provider,mexicoOnly);
      if(run.signal.aborted)return;
      const items=[...new Map([...shelf.items,...next.items].map(media=>[mediaKey(media),media])).values()];
      setShelf({...next,items});
    }catch{
      if(!run.signal.aborted)setShelf({...shelf,loading:false,error:"No se pudieron cargar más títulos."});
    }finally{if(pending.current===run)pending.current=null;}
  }
  return <main className="prisma-grid-page">
    <button type="button" className="prisma-category-back" data-tv-back data-tv-initial onClick={onBack}><ChevronLeft size={16}/> {backLabel}</button>
    <header className="prisma-grid-heading"><h1>{category.title}</h1></header>
    <PosterGrid items={shelf.items.slice(0,category.limit)} onOpen={onOpen} ranked={!!category.limit}
      onNearEnd={!category.limit&&shelf.page<shelf.totalPages&&!shelf.loading&&!shelf.error?()=>void load():undefined}/>
    {shelf.page>0&&!shelf.items.length&&<p className="prisma-catalog-status">No hay títulos en esta categoría.</p>}
    <CatalogContinuation autoTv more={shelf.page<shelf.totalPages&&shelf.items.length<(category.limit??Infinity)} loading={!!shelf.loading} error={shelf.error}
      load={()=>void load()} page={shelf.page}/>
  </main>;
}

export function DiscoveryShelves({onOpen,onBrowse,provider,categories=homeDiscoveryCategories,reserved=noShelfKeys,onPreview,onComplete}:{
  onOpen:(media:Media)=>void;onBrowse:(category:HomeDiscoveryCategory,shelf:DiscoveryShelf)=>void;
  provider?:Platform;categories?:readonly HomeDiscoveryCategory[];
  reserved?:ReadonlySet<string>;onPreview?:(media:Media[])=>void;onComplete?:(finished:boolean)=>void;
}){
  const [shelves,setShelves]=useState<Record<string,DiscoveryShelf>>({});
  const [offset,setOffset]=useState(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const sequence=useRef<AbortController|null>(null);
  const more=offset<categories.length;
  useEffect(()=>{onComplete?.(!more);},[more,onComplete]);
  useEffect(()=>()=>sequence.current?.abort(),[]);
  const previews=useMemo(()=>{
    const used=new Set(reserved);
    return categories.slice(0,offset).flatMap(category=>{
      const shelf=shelves[category.id];
      if(!shelf||!shelf.items.length)return [];
      // Ranked rows keep their actual order. Use their visible titles to diversify later rows.
      const items=category.limit?shelf.items.slice(0,10):distinctShelf(shelf.items,used);
      if(!items.length)return [];
      for(const key of shelfKeys(items))used.add(key);
      return [{category,shelf,items}];
    });
  },[categories,offset,reserved,shelves]);
  const publishedPreview=useRef("");
  useEffect(()=>{
    const items=previews.length?previews.flatMap(row=>row.items):emptyShelfItems;
    const signature=items.map(media=>mediaKey(media)).join("|");
    if(signature===publishedPreview.current)return;
    publishedPreview.current=signature;onPreview?.(items);
  },[previews,onPreview]);

  async function loadCategories(){
    if(!more||sequence.current)return;
    const run=new AbortController();
    sequence.current=run;
    setLoading(true);setError("");
    const batch=categories.slice(offset,offset+2);
    try{
      const known=new Set([...reserved,...shelfKeys(previews.flatMap(row=>row.items))]);
      const results=await Promise.all(batch.map(async category=>{
        const regional=!provider&&category.facet!=="Palma de Oro";
        const first=await readDiscovery(category,1,run.signal,provider,regional)
          .catch(()=>({items:[],page:0,totalPages:1,error:"No se pudo cargar esta colección."} as DiscoveryShelf));
        if(category.limit||first.totalPages<2||distinctShelf(first.items,known).length>=8)return first;
        const extra=await readDiscovery(category,2,run.signal,provider,regional).catch(()=>undefined);
        if(!extra)return first;
        return {...extra,items:[...new Map([...first.items,...extra.items].map(item=>[mediaKey(item),item])).values()]};
      }));
      if(run.signal.aborted)return;
      if(results.every(shelf=>shelf.error))throw Error("No se pudieron cargar más categorías.");
      setShelves(previous=>({...previous,...Object.fromEntries(batch.map(({id},index)=>[id,results[index]]))}));
      setOffset(offset+batch.length);
    }catch{if(!run.signal.aborted)setError("No se pudieron cargar más categorías.");}
    finally{
      if(sequence.current===run)sequence.current=null;
      if(!run.signal.aborted)setLoading(false);
    }
  }
  return <>
    {previews.map(({category,shelf,items})=>{
      const opened=category.id==="seasonal"?{...category,title:seasonalCollection().title}:category;
      return <PosterShelf key={category.id} title={opened.title} items={items} ranked={!!category.limit}
        onOpen={onOpen} onMore={()=>onBrowse(opened,shelf)}/>;
    })}
    <CatalogContinuation autoTv more={more} loading={loading} error={error} load={()=>void loadCategories()} page={offset} unit="categorías"/>
  </>;
}

export function PosterGrid({items,onOpen,availability,ranked=false,onNearEnd}: {
  items: Media[];
  onOpen:(media: Media)=>void;
  availability?: Map<string,string>;ranked?:boolean;onNearEnd?:()=>void;
}) {
  const openPoster=usePosterAction(onOpen);
  return <ul className="prisma-poster-grid">
    {items.filter(item=>!catalogProgram(item)).map((media,index)=>{
      const key=mediaKey(media);
      const link=availability?.get(key);
      return <li key={key} className={ranked?"ranked-poster":undefined} onFocus={onNearEnd&&index>=items.length-8?onNearEnd:undefined}>
        {ranked&&<span className="poster-rank" aria-label={`Puesto ${index+1}`}>{index+1}</span>}
        <Poster media={media} onOpen={openPoster}/>
        {link&&<a className="prisma-poster-availability" href={link} target="_blank" rel="noreferrer"
          aria-label={`Dónde ver ${media.title}`}>Dónde ver <ArrowUpRight size={13}/></a>}
      </li>;
    })}
  </ul>;
}

