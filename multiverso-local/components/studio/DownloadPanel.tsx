import {useEffect,useRef,useState} from "react";
import {ArrowDownToLine,Check,LoaderCircle} from "lucide-react";
import {mediaKey,type Episode,type Media,type Source} from "@/lib/types";
import {downloadAddress,fastestDownload} from "@/lib/luma/download-sources";
import {api,resolveFast} from "./client";

type NativeDownload={downloadMedia?:(request:{url:string;provider:string;name:string})=>Promise<unknown>};

function filename(media:Media,episode:Episode|undefined,source:Source){
  const label=episode?` T${episode.season_number}E${episode.episode_number}`:"";
  const base=(media.title+label).replace(/[<>:"/\\|?*\x00-\x1f]/g," ").trim().slice(0,130);
  const extension=(source.filename||(source.kind==="torrent"?"":new URL(source.url).pathname)).match(/\.(mkv|mp4|avi|webm|mov|m4v)$/i)?.[0];
  return base+(extension||".video");
}

export default function DownloadButton({media,episode}:{media:Media;episode?:Episode}){
  const [state,setState]=useState<"idle"|"searching"|"sent"|"error">("idle");
  const controller=useRef<AbortController|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>()=>{controller.current?.abort();controller.current=null;clearTimeout(timer.current);},[]);
  const label=episode?`Descargar episodio ${episode.episode_number}`:"Descargar película";
  async function download(){
    if(controller.current)return;
    clearTimeout(timer.current);
    const request=new AbortController();controller.current=request;setState("searching");
    let candidate:Source|undefined;
    let cutoff:ReturnType<typeof setTimeout>|undefined;
    try{
      const result=await resolveFast({key:mediaKey(media,episode?.season_number,episode?.episode_number),type:media.type,imdb:media.imdb,tmdbId:media.tmdbId,title:media.title,year:Number(media.year)||undefined,season:episode?.season_number,episode:episode?.episode_number,maxQuality:2160,purpose:"download"},sources=>{
        candidate=fastestDownload([...sources,...(candidate?[candidate]:[])]);
        if(candidate&&!cutoff)cutoff=setTimeout(()=>request.abort(),1800);
      },request.signal).catch(error=>{if(!candidate)throw error;return undefined;});
      if(controller.current!==request)return;
      const source=fastestDownload([...(result?.sources||[]),...(candidate?[candidate]:[])]);
      if(!source)throw Error("No hay archivos disponibles.");
      const url=downloadAddress(source),name=filename(media,episode,source),provider=source.provider+" "+source.name;
      const native=(window as Window&{multiversoDesktop?:NativeDownload}).multiversoDesktop;
      if(native?.downloadMedia)await native.downloadMedia({url,name,provider});
      else if(document.documentElement.classList.contains("luma-android"))await api("download-media",{url,name,provider});
      else{
        const link=document.createElement("a");link.href=url;link.rel="noopener noreferrer";
        if(source.kind!=="torrent"){link.download=name;link.target="_blank";}
        document.body.append(link);link.click();link.remove();
      }
      setState("sent");
    }catch{if(controller.current===request)setState("error");}
    finally{clearTimeout(cutoff);if(controller.current===request){controller.current=null;timer.current=setTimeout(()=>setState("idle"),3500);}}
  }
  return <button type="button" className="episode-download" aria-label={label} title={state==="error"?"No se encontró un archivo. Reintentar":state==="sent"?"Enviado a descargas":label} disabled={state==="searching"} data-download-state={state} onClick={()=>void download()}>
    {state==="searching"?<LoaderCircle size={18}/>:state==="sent"?<Check size={18}/>:<ArrowDownToLine size={18}/>}
    <span className="sr-only" role="status">{state==="error"?"Descarga no disponible":state==="sent"?"Enviado a descargas":""}</span>
  </button>;
}
