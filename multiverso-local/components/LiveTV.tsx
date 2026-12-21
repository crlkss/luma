"use client";

import {useDeferredValue,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {ListVideo,Play,Radio,Search,SlidersHorizontal,Tv,Upload,X} from "lucide-react";
import type {ProviderConfig,Source} from "@/lib/types";
import {addonLiveChannel,liveCatalog,liveHttps,liveProvider,parseLivePlaylist,sortTvRegions,tvSort,type LiveChannel} from "@/lib/luma/live-tv";

type Catalog={id:string;type:string;name?:string;extra?:{name:string;isRequired?:boolean;options?:string[]}[]};
type AddonRequest={resource:"manifest"|"catalog"|"meta"|"stream";type?:string;id?:string;extra?:Record<string,string>};

async function addon<T>(provider:string,{resource,type="",id="",extra}:AddonRequest,signal:AbortSignal):Promise<T>{
  const response=await fetch("/api/addon",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({provider,resource,type,id,extra}),signal});
  if(!response.ok)throw new Error("No se pudo consultar el complemento.");
  return response.json();
}

async function channelsFor(provider:Pick<ProviderConfig,"id"|"name">,signal:AbortSignal){
  const manifest=await addon<{catalogs?:Catalog[]}>(provider.id,{resource:"manifest"},signal);
  const catalogs=Array.isArray(manifest.catalogs)?manifest.catalogs.filter(item=>item&&liveCatalog(item)).slice(0,12):[];
  const channels:LiveChannel[]=[];
  for(let index=0;index<catalogs.length;index+=3){
    if(signal.aborted)break;
    const batch=await Promise.allSettled(catalogs.slice(index,index+3).map(async catalog=>{
      const known=catalog.extra?.find(item=>item.name==="genre"&&item.isRequired);
      if(known&&!Array.isArray(known.options))return [];
      const genres=known?.options?.filter(value=>typeof value==="string").slice(0,20)??[];
      const prefer=(value:string)=>/mexico|méxico|guadalajara|jalisco|gdl/i.test(value)?0:1;
      genres.sort((a,b)=>prefer(a)-prefer(b));
      const selections=known?genres.slice(0,8):[undefined];
      const results:LiveChannel[]=[];
      for(const genre of selections){
        if(signal.aborted)break;
        const data=await addon<{metas?:unknown[]}>(provider.id,{resource:"catalog",type:catalog.type,id:catalog.id,
          extra:genre?{genre}:undefined},signal);
        if(!Array.isArray(data.metas))continue;
        const group=genre||catalog.name;
        results.push(...data.metas.slice(0,1000).flatMap(meta=>addonLiveChannel(meta,{...catalog,name:group},provider)??[]));
      }
      return results;
    }));
    channels.push(...batch.flatMap(reply=>reply.status==="fulfilled"?reply.value:[]).slice(0,1500-channels.length));
    if(channels.length>=1500)break;
    if(batch.every(reply=>reply.status==="rejected")&&index+3>=catalogs.length&&!channels.length)
      throw new Error("Los canales del complemento no están disponibles.");
  }
  return channels;
}

export async function channelSources(channel:LiveChannel,signal:AbortSignal){
  if(document.documentElement.classList.contains("luma-web")){
    const reply=await fetch("/api/live-proxy",{method:"POST",headers:{"Content-Type":"application/json"},signal,
      body:JSON.stringify({id:channel.id,type:channel.type??"tv",provider:channel.provider.name})});
    const body=await reply.json();
    if(!reply.ok||!body.sources?.length)throw Error(body.error||"Este canal necesita una fuente configurada en el proxy de Luma.");
    return body.sources as Source[];
  }
  if(channel.stream)return [channel.stream];
  const type=channel.type!;
  const direct=await addon<{sources?:Source[]}>(channel.provider.id,{resource:"stream",type,id:channel.id},signal).catch(()=>null);
  const allowed=(sources:Source[]|undefined)=>(sources??[]).filter(source=>source.kind!=="torrent"&&liveHttps(source.url));
  const streams=allowed(direct?.sources);
  if(streams.length||signal.aborted)return streams;
  const response=await addon<{meta?:{videos?:{id?:string}[]}}>(channel.provider.id,{resource:"meta",type,id:channel.id},signal);
  const video=response.meta?.videos?.find(item=>typeof item.id==="string"&&item.id!==channel.id);
  if(!video?.id)return [];
  return allowed((await addon<{sources?:Source[]}>(channel.provider.id,{resource:"stream",type,id:video.id},signal)).sources);
}

async function readPlaylist(response:Response){
  if(!response.ok||Number(response.headers.get("content-length"))>3_000_000)throw new Error("Esta lista no se pudo abrir.");
  const reader=response.body?.getReader();
  if(!reader)return response.text();
  const decoder=new TextDecoder();
  let bytes=0,text="";
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)return text+decoder.decode();
      bytes+=value.length;
      if(bytes>3_000_000){await reader.cancel();throw new Error("La lista supera los 3 MB.");}
      text+=decoder.decode(value,{stream:true});
    }
  }finally{reader.releaseLock();}
}

export default function LiveTV({providers,playlist,onPlaylist,onSettings,onPlay,playbackOpen}:{
  providers:ProviderConfig[]; playlist:LiveChannel[]; onPlaylist:(channels:LiveChannel[])=>void; onSettings:()=>void; onPlay:(channel:LiveChannel,sources:Source[])=>void;
  playbackOpen:boolean;
}){
  const configured=JSON.stringify(providers.filter(liveProvider).map(({id,name,url})=>({id,name,url})));
  const active=useMemo(():Pick<ProviderConfig,"id"|"name">[]=>JSON.parse(configured),[configured]);
  const [remote,setRemote]=useState<LiveChannel[]>([]);
  const [loading,setLoading]=useState(false);
  const [unavailable,setUnavailable]=useState<string[]>([]);
  const [playing,setPlaying]=useState<string>();
  const [tuned,setTuned]=useState<string>();
  const [message,setMessage]=useState("");
  const [query,setQuery]=useState("");
  const search=useDeferredValue(query);
  const [region,setRegion]=useState("");
  const [providerId,setProviderId]=useState("");
  const [limit,setLimit]=useState(48);
  const [playlistUrl,setPlaylistUrl]=useState("");
  const [importing,setImporting]=useState(false);
  const [optionsOpen,setOptionsOpen]=useState(false);
  const [retry,setRetry]=useState(0);
  const playback=useRef<AbortController|null>(null);
  const importRequest=useRef<AbortController|null>(null);
  const optionsDialog=useRef<HTMLDialogElement|null>(null);
  const results=useRef<HTMLDivElement|null>(null);
  const returnChannel=useRef<{key:string;listTop:number;pageTop:number}|undefined>(undefined);
  const wasPlaying=useRef(false);
  useLayoutEffect(()=>{
    const returned=wasPlaying.current&&!playbackOpen;
    wasPlaying.current=playbackOpen;
    if(!returned||!returnChannel.current||!results.current)return;
    const {key,listTop,pageTop}=returnChannel.current;
    returnChannel.current=undefined;
    const channel=results.current.querySelector<HTMLElement>(`[data-live-channel="${CSS.escape(key)}"]`);
    channel?.focus({preventScroll:true});
    results.current.scrollTop=listTop;
    window.scrollTo({top:pageTop,behavior:"instant"});
  },[playbackOpen]);
  useEffect(()=>()=>{
    playback.current?.abort();
    importRequest.current?.abort();
  },[]);

  useEffect(()=>{
    const dialog=optionsDialog.current;
    if(!dialog)return;
    if(optionsOpen&&!dialog.open)dialog.showModal();
    else if(!optionsOpen&&dialog.open)dialog.close();
  },[optionsOpen]);

  useEffect(()=>{
    const controller=new AbortController();
    setRemote([]);setUnavailable([]);setLoading(active.length>0);
    if(!active.length)return;
    let remaining=active.length;
    for(const provider of active){
      void channelsFor(provider,controller.signal).then(channels=>{
        if(!controller.signal.aborted)setRemote(previous=>[...previous,...channels]);
      }).catch(()=>{
        if(!controller.signal.aborted)setUnavailable(previous=>[...previous,provider.name]);
      }).finally(()=>{
        if(!--remaining&&!controller.signal.aborted)setLoading(false);
      });
    }
    return()=>controller.abort();
  },[active,retry]);

  const channels=useMemo(()=>{
    const unique=new Map([...remote,...playlist].map(channel=>[channel.provider.id+":"+channel.id,channel]));
    return [...unique.values()].sort((a,b)=>sortTvRegions(a.region,b.region)||tvSort.compare(a.channelNumber||a.name,b.channelNumber||b.name));
  },[remote,playlist]);
  const regions=useMemo(()=>[...new Set(channels.map(channel=>channel.region))].sort(sortTvRegions),[channels]);
  const feeds=useMemo(()=>[...new Map(channels.map(channel=>[channel.provider.id,channel.provider.name])).entries()],[channels]);
  const shown=useMemo(()=>{
    const normalized=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
    const needle=normalized(search.trim());
    return channels.filter(channel=>(!region||channel.region===region||(region==="México"&&channel.region==="Guadalajara · Jalisco"))&&(!providerId||channel.provider.id===providerId)&&
      (!needle||normalized([channel.name,channel.channelNumber,channel.region,channel.group].join(" ")).includes(needle)));
  },[channels,region,providerId,search]);
  const regionCounts=useMemo(()=>{
    const normalized=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
    const needle=normalized(search.trim());
    const result=new Map<string,number>();
    for(const channel of channels){
      const matchesProvider=!providerId||channel.provider.id===providerId;
      const matchesQuery=!needle||normalized([channel.name,channel.channelNumber,channel.region,channel.group].join(" ")).includes(needle);
      if(matchesProvider&&matchesQuery)result.set(channel.region,(result.get(channel.region)||0)+1);
    }
    return result;
  },[channels,providerId,search]);
  const matchingCount=useMemo(()=>[...regionCounts.values()].reduce((total,count)=>total+count,0),[regionCounts]);

  // Android TV routes keep the top navigation focused while the page changes.
  // Start at the zone rail; right enters the channel list.
  useEffect(()=>{
    if(!document.documentElement.classList.contains("luma-tv")||loading||!shown.length||playbackOpen)return;
    const active=document.activeElement;
    if(active instanceof HTMLElement&&active.closest("dialog[open]"))return;
    if(active instanceof HTMLElement&&!active.closest(".prisma-nav")&&active!==document.body)return;
    const first=document.querySelector<HTMLElement>(".luma-live-page .luma-live-region");
    if(!first)return;
    first.focus({preventScroll:true});
  },[loading,shown.length,playbackOpen]);

  useEffect(()=>{
    if(!document.documentElement.classList.contains("luma-tv"))return;
    const active=document.activeElement;
    if(!(active instanceof HTMLElement)||!active.matches(".luma-live-region"))return;
    const first=results.current?.querySelector<HTMLElement>(".luma-live-channel");
    if(results.current)results.current.scrollTop=0;
    first?.focus({preventScroll:true});
  },[region]);

  const sortedGroups=useMemo(()=>{
    const result=new Map<string,{region:string;name:string;channels:LiveChannel[]}>();
    for(const channel of shown){
      const name=channel.group?.trim()||"Canales generales";
      const key=channel.region+"\u0000"+name;
      if(!result.has(key))result.set(key,{region:channel.region,name,channels:[]});
      result.get(key)!.channels.push(channel);
    }
    return [...result.values()];
  },[shown]);
  const groups=useMemo(()=>{
    let remaining=limit;
    return sortedGroups.flatMap(group=>{
      if(remaining<=0)return [];
      const entries=group.channels.slice(0,remaining);
      remaining-=entries.length;
      return [{...group,channels:entries}];
    });
  },[sortedGroups,limit]);
  const visibleIndex=useMemo(()=>new Map(groups.flatMap(group=>group.channels).map((channel,index)=>[
    channel.provider.id+":"+channel.id,index,
  ])),[groups]);

  function revealChannelsOnFocus(channel:LiveChannel){
    const index=visibleIndex.get(channel.provider.id+":"+channel.id);
    if(index!==undefined&&index>=limit-8&&limit<shown.length)setLimit(value=>Math.max(value,Math.min(shown.length,limit+48)));
  }

  async function tune(channel:LiveChannel){
    playback.current?.abort();
    const request=new AbortController();
    playback.current=request;
    setPlaying(channel.provider.id+":"+channel.id);setMessage("");
    try{
      const sources=await channelSources(channel,request.signal);
      if(request.signal.aborted)return;
      if(!sources.length)throw new Error("El complemento no devolvió vídeo HTTPS compatible para este canal.");
      const key=channel.provider.id+":"+channel.id;
      returnChannel.current={key,listTop:results.current?.scrollTop??0,pageTop:window.scrollY};
      setTuned(key);
      onPlay(channel,sources);
    }catch(error){
      if(!request.signal.aborted)setMessage(error instanceof Error?error.message:"No se pudo sintonizar el canal.");
    }finally{
      if(!request.signal.aborted)setPlaying(undefined);
    }
  }
  function storePlaylist(text:string,base?:string){
    const parsed=parseLivePlaylist(text,base);
    if(!parsed.length)throw new Error("No encontré canales HTTPS en esta lista M3U.");
    onPlaylist(parsed);setProviderId("");setRegion("");setLimit(48);setOptionsOpen(false);setMessage("");
  }
  async function importUrl(){
    const url=liveHttps(playlistUrl.trim());
    if(!url){setMessage("Usa el enlace HTTPS de tu lista M3U.");return;}
    setImporting(true);setMessage("");
    const request=new AbortController();
    importRequest.current=request;
    const timer=window.setTimeout(()=>request.abort(),12000);
    try{
      const response=await fetch(url,{signal:request.signal,credentials:"omit",referrerPolicy:"no-referrer"});
      storePlaylist(await readPlaylist(response),response.url||url.href);
      setPlaylistUrl("");
    }catch{
      setMessage("No se pudo leer el enlace. Si el servidor bloquea al navegador, importa el archivo M3U.");
    }finally{
      window.clearTimeout(timer);
      if(importRequest.current===request){importRequest.current=null;setImporting(false);}
    }
  }

  return <main className="luma-live-page">
    <header><h1>TV en vivo</h1></header>
    <div className="luma-live-searchbar"><label className="luma-live-search"><Search size={19}/><input type="search" placeholder="Buscar canal" aria-label="Buscar canal" value={query}
      onChange={event=>{setQuery(event.target.value);setLimit(48);}}/></label>
      <button type="button" className="luma-live-options-trigger" aria-label="Ajustes de canales" title="Ajustes de canales" onClick={()=>setOptionsOpen(true)}>
        <SlidersHorizontal size={20}/>{(region||providerId)&&<span className="luma-live-option-count">{Number(!!region)+Number(!!providerId)}</span>}
      </button>
    </div>
    <dialog ref={optionsDialog} className="luma-live-options" aria-labelledby="luma-live-options-title"
      onCancel={event=>{event.preventDefault();setOptionsOpen(false);}} onClose={()=>setOptionsOpen(false)}>
      <header className="luma-live-options-header"><div><h2 id="luma-live-options-title">Opciones de TV</h2><p>Filtros y listas de canales</p></div>
        <button type="button" className="luma-live-options-close" aria-label="Cerrar opciones" onClick={()=>setOptionsOpen(false)}><X size={20}/></button>
      </header>
      <div className="luma-live-options-body">
        <section className="luma-live-option-section" aria-label="Filtros de canales">
          <label>Zona<select data-tv-initial aria-label="Filtrar por zona" value={region} onChange={event=>{setRegion(event.target.value);setLimit(48);}}>
            <option value="">Todas las zonas</option>{regions.map(item=><option key={item}>{item}</option>)}
          </select></label>
          {feeds.length>1&&<label>Proveedor<select aria-label="Filtrar por proveedor" value={providerId} onChange={event=>{setProviderId(event.target.value);setLimit(48);}}>
            <option value="">Todos los proveedores</option>{feeds.map(([id,name])=><option key={id} value={id}>{name}</option>)}
          </select></label>}
          {(region||providerId)&&<button type="button" className="secondary luma-live-clear-filters" onClick={()=>{setRegion("");setProviderId("");setLimit(48);}}>Limpiar filtros</button>}
        </section>
        <section className="luma-live-option-section luma-live-source-options" aria-label="Fuentes de canales">
          <div><h3>Fuentes</h3><p>Complementos, listas y canales disponibles para tu perfil.</p></div>
          <button type="button" className="secondary" onClick={()=>{setOptionsOpen(false);onSettings();}}>Configurar fuentes</button>
        </section>
        <section className="luma-live-option-section luma-live-import-options" aria-labelledby="luma-live-import-title">
          <h3 id="luma-live-import-title"><ListVideo size={17}/> Importar canales</h3>
          <form onSubmit={event=>{event.preventDefault();void importUrl();}}>
            <input type="url" inputMode="url" aria-label="Enlace HTTPS de la lista M3U" placeholder="Enlace HTTPS de la lista M3U" autoComplete="off"
              value={playlistUrl} onChange={event=>setPlaylistUrl(event.target.value)}/>
            <button type="submit" className="secondary" disabled={importing||!playlistUrl.trim()}>{importing?"Abriendo…":"Cargar enlace"}</button>
          </form>
          <label className="luma-live-file"><Upload size={17}/> Elegir archivo M3U<input type="file" accept=".m3u,.m3u8"
            onChange={async event=>{
              const file=event.currentTarget.files?.[0];
              event.currentTarget.value="";
              if(!file)return;
              setMessage("");
              try{if(file.size>3_000_000)throw new Error("La lista supera los 3 MB.");storePlaylist(await file.text());}
              catch(error){setMessage((error as Error).message);}
            }}/></label>
          {message&&<p role="alert" className="luma-live-status">{message}</p>}
          {playlist.length>0&&<button type="button" className="secondary" onClick={()=>{onPlaylist([]);setProviderId("");setRegion("");setLimit(48);}}>Quitar lista importada</button>}
        </section>
      </div>
    </dialog>
    {message&&<p role="alert" className="luma-live-status">{message}</p>}
    <section className="luma-live-browser">
      {!!channels.length&&<nav className="luma-live-regions" aria-label="Zonas de canales">
        <div className="luma-live-regions-title"><strong>Zonas</strong><small>{channels.length.toLocaleString("es-MX")} canales</small></div>
        <div className="luma-live-region-list">
          <button type="button" data-tv-initial className="luma-live-region" aria-pressed={!region} onClick={()=>{setRegion("");setLimit(48);}}>
            <span>Todas las zonas</span><small>{matchingCount.toLocaleString("es-MX")}</small>
          </button>
          {regions.map(item=><button type="button" key={item} className="luma-live-region" aria-pressed={region===item}
            onClick={()=>{setRegion(item);setLimit(48);}}>
            <span>{item}</span><small>{(regionCounts.get(item)||0).toLocaleString("es-MX")}</small>
          </button>)}
        </div>
      </nav>}
      <div className="luma-live-results" ref={results}>
        {loading&&<p role="status" className="luma-live-status">Buscando canales…</p>}
        {!!unavailable.length&&<p className="luma-live-status">{unavailable.join(", ")} · No disponible. <button type="button" onClick={()=>setRetry(value=>value+1)}>Reintentar</button></p>}
        {!loading&&!shown.length&&<div className="luma-live-empty"><Tv size={32}/><h2>{channels.length?"No hay canales con estos filtros":"Aún no hay canales disponibles"}</h2>
          <p>{channels.length?"Prueba con otro nombre o zona.":"Configura un complemento con TV en vivo o importa tu lista IPTV."}</p></div>}
        {groups.map(({region:zone,name,channels:entries})=><section className="luma-live-group" key={zone+"/"+name} aria-label={`${zone} · ${name}`}>
          <header className="luma-live-group-heading"><div><h2><Radio size={17}/>{name}</h2><small>{zone}</small></div><span>{entries.length}</span></header>
          <div className="luma-live-channels">{entries.map(channel=>{
            const key=channel.provider.id+":"+channel.id;
            return <button type="button" key={key} onFocus={()=>revealChannelsOnFocus(channel)} onClick={()=>void tune(channel)} aria-busy={playing===key}
              aria-pressed={tuned===key} className="luma-live-channel" data-live-channel={key} data-tv-key={key}>
              <span className="luma-live-logo">{channel.logo?<img src={channel.logo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                onError={event=>{event.currentTarget.hidden=true;}}/>:null}<Tv size={22}/></span>
              <span className="luma-live-channel-copy"><strong>{channel.name}</strong><small>{channel.channelNumber?`Canal ${channel.channelNumber} · `:""}{channel.provider.name}</small></span>
              <span className={`luma-live-channel-state${tuned===key?" is-tuned":""}`}>{playing===key?"Sintonizando…":tuned===key?"Último canal":<Play size={16} aria-hidden="true"/>}</span>
            </button>;
          })}</div>
        </section>)}
        {shown.length>limit&&<button className="secondary luma-live-more" onClick={()=>setLimit(value=>value+48)}>Más canales</button>}
      </div>
    </section>
  </main>;
}
