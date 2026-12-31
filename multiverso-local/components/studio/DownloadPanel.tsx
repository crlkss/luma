"use client";

import {useEffect,useRef,useState} from "react";
import {ArrowDownToLine,Check,ExternalLink,X} from "lucide-react";
import {mediaKey,type Episode,type Media,type Source} from "@/lib/types";
import {downloadAddress,downloadableSource} from "@/lib/luma/download-sources";
import {api,resolveFast} from "./client";
import {episodeHasAired} from "../episode-refresh";

type Item={key:string;label:string;episode?:Episode;sources:Source[];status:"waiting"|"searching"|"ready"|"empty"|"sent"|"error";message?:string};
type NativeDownload={downloadMedia?:(request:{url:string;provider:string;name:string})=>Promise<unknown>};
function platform(){
  if(typeof window==="undefined")return {native:undefined,android:false};
  const native=(window as Window&{multiversoDesktop?:NativeDownload}).multiversoDesktop;
  return {native,android:document.documentElement.classList.contains("luma-android")};
}
function sourceProvider(source:Source){return source.provider+" "+source.name;}
function safeName(media:Media,item:Item,source:Source){
  const base=(media.title+" "+item.label).replace(/[<>:"/\\|?*\x00-\x1f]/g," ").trim().slice(0,130);
  const match=(source.filename||(source.kind==="torrent"?"":new URL(source.url).pathname)).match(/\.([a-z0-9]{2,5})$/i);
  return base+(match&&/^(mkv|mp4|avi|webm|mov|m4v)$/i.test(match[1])?"."+match[1]:".video");
}
export default function DownloadPanel({media,episodes,season}:{media:Media;episodes:Episode[];season:number}){
  const [open,setOpen]=useState(false);
  const [queue,setQueue]=useState<Item[]>([]);
  const [busy,setBusy]=useState(false);
  const run=useRef<AbortController|null>(null);
  useEffect(()=>()=>run.current?.abort(),[]);
  const available=episodes.filter(episode=>episodeHasAired(episode));
  const update=(item:Item)=>setQueue(previous=>previous.map(row=>row.key===item.key?item:row));
  async function prepare(list:(Episode|undefined)[]){
    run.current?.abort();
    const controller=new AbortController();run.current=controller;
    const rows=list.map(episode=>({key:mediaKey(media,episode?.season_number,episode?.episode_number),label:episode?`T${episode.season_number} · E${episode.episode_number}`:media.title,episode,sources:[],status:"waiting" as const}));
    setQueue(rows);setBusy(true);
    try{
      for(let i=0;i<rows.length;i+=2){
        if(controller.signal.aborted)break;
        await Promise.all(rows.slice(i,i+2).map(async row=>{
          update({...row,status:"searching"});
          try{
            const response=await resolveFast({key:row.key,type:media.type,imdb:media.imdb,tmdbId:media.tmdbId,title:media.title,
              year:Number(media.year)||undefined,season:row.episode?.season_number,episode:row.episode?.episode_number,maxQuality:2160,purpose:"download"},()=>{},controller.signal);
            const sources=response.sources.filter(downloadableSource);
            if(!controller.signal.aborted)update({...row,sources,status:sources.length?"ready":"empty"});
          }catch(error){if(!controller.signal.aborted)update({...row,status:"error",message:(error as Error).message});}
        }));
      }
    }finally{if(run.current===controller){run.current=null;setBusy(false);}}
  }
  async function start(item:Item,source:Source){
    try{
      const url=downloadAddress(source),name=safeName(media,item,source),provider=sourceProvider(source);
      const {native,android}=platform();
      if(native?.downloadMedia)await native.downloadMedia({url,name,provider});
      else if(android)await api("download-media",{url,name,provider});
      else{
        const link=document.createElement("a");link.href=url;link.rel="noopener noreferrer";
        if(source.kind!=="torrent"){link.download=name;link.target="_blank";}
        document.body.append(link);link.click();link.remove();
      }
      update({...item,status:"sent",message:source.kind==="torrent"?"Enviado al cliente torrent.":"Enviado al gestor de descargas."});
    }catch(error){update({...item,status:"error",message:(error as Error).message});}
  }
  async function startSeason(){
    setBusy(true);
    const handled=new Set<string>();
    try{for(const item of queue){
      const source=item.sources.find(row=>row.kind==="http");
      if(item.status!=="ready"||!source||handled.has(source.url))continue;
      handled.add(source.url);await start(item,source);
    }}finally{setBusy(false);}
  }
  return <section className="detail-downloads">
    <button className="secondary detail-download-toggle" type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}><ArrowDownToLine size={18}/> Descargas</button>
    {open&&<div className="detail-download-panel">
      <p>Descarga archivos que tienes autorización para guardar. Las fuentes disponibles son Torrent y TorBox.</p>
      <div className="detail-download-actions">
        {media.type==="movie"?<button type="button" className="secondary" disabled={busy} onClick={()=>void prepare([undefined])}>Buscar archivo</button>:
          <button className="secondary" type="button" disabled={busy||!available.length} onClick={()=>void prepare(available)}>Preparar temporada {season}</button>}
        {!busy&&media.type==="tv"&&queue.filter(row=>row.status==="ready"&&row.sources.some(source=>source.kind==="http")).length>1&&(platform().native?.downloadMedia||platform().android)&&<button type="button" className="secondary" onClick={()=>void startSeason()}>Descargar temporada con TorBox</button>}
        {busy&&run.current&&<button type="button" className="secondary" onClick={()=>{run.current?.abort();setQueue(previous=>previous.map(row=>row.status==="waiting"||row.status==="searching"?{...row,status:"error",message:"Cancelado"}:row));setBusy(false);}}><X size={16}/> Cancelar</button>}
      </div>
      {media.type==="tv"&&<select aria-label="Descargar episodio" value="" disabled={busy||!available.length} onChange={event=>{const episode=available.find(row=>row.id===Number(event.target.value));if(episode)void prepare([episode]);}}>
        <option value="">Elegir un episodio</option>{available.map(episode=><option key={episode.id} value={episode.id}>E{episode.episode_number} · {episode.name}</option>)}
      </select>}
      {queue.map(row=><div key={row.key} className="detail-download-row"><strong>{row.label}</strong>
        {row.status==="empty"?<small>Sin Torrent o TorBox disponible.</small>:row.status==="waiting"||row.status==="searching"?<small>{row.status==="waiting"?"Pendiente":"Buscando…"}</small>:null}
        {row.message&&<small>{row.status==="sent"&&<Check size={14}/>} {row.message}</small>}
        {row.sources.slice(0,5).map(source=><button className="secondary" type="button" key={source.id} onClick={()=>void start(row,source)}>
          {source.kind==="torrent"?<ExternalLink size={15}/>:<ArrowDownToLine size={15}/>} {source.kind==="torrent"?"Torrent":"TorBox"} · {source.quality?source.quality+"p":"Calidad original"} {source.sizeLabel? "· "+source.sizeLabel:""}{source.episodePack?" · Paquete":""}
        </button>)}
      </div>)}
    </div>}
  </section>;
}
