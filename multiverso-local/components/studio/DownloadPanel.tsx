import {useState} from "react";
import {ArrowDownToLine,Check,LoaderCircle} from "lucide-react";
import {mediaKey,metadataPath,type Episode,type Media,type Source} from "@/lib/types";
import {downloadAddress,fastestDownload,offlineHeaders,offlineProvider} from "@/lib/luma/download-sources";
import {api,resolveFast} from "./client";
import {startOfflineDownload} from "./offline-client";

const pending=new Set<string>();
function filename(media:Media,episode:Episode|undefined,source:Source){
  const label=episode?` T${episode.season_number}E${episode.episode_number}`:"";
  const base=(media.title+label).replace(/[<>:"/\\|?*\x00-\x1f]/g," ").trim().slice(0,130);
  const extension=(source.filename||new URL(source.url).pathname).match(/\.(mkv|mp4|avi|webm|mov|m4v)$/i)?.[0];
  return base+(extension||".video");
}
export default function DownloadButton({media,episode,profile,withLabel=false}:{media:Media;episode?:Episode;profile:string;withLabel?:boolean}){
  const [state,setState]=useState<"idle"|"searching"|"sent"|"error">("idle");
  const key=mediaKey(media,episode?.season_number,episode?.episode_number);
  const label=episode?`Descargar episodio ${episode.episode_number}`:"Descargar película";
  async function download(){
    const operation=profile+":"+key;if(pending.has(operation))return;pending.add(operation);setState("searching");
    const request=new AbortController();let candidate:Source|undefined;let cutoff:ReturnType<typeof setTimeout>|undefined;
    const deadline=setTimeout(()=>request.abort(),30000);
    const pick=(sources:Source[])=>fastestDownload(sources.filter(source=>source.kind==="http"&&!!offlineProvider(source)));
    try{
      const full=!media.imdb&&media.id<1e12?await api(metadataPath(`detail/${media.type}/${media.id}`,media)).catch(()=>media):media;
      const result=await resolveFast({key,type:media.type,imdb:full.imdb,tmdbId:full.tmdbId??media.tmdbId,title:media.title,year:Number(media.year)||undefined,season:episode?.season_number,episode:episode?.episode_number,maxQuality:2160,purpose:"download"},sources=>{
        candidate=pick([...sources,...(candidate?[candidate]:[])]);if(candidate&&!cutoff)cutoff=setTimeout(()=>request.abort(),1800);
      },request.signal).catch(error=>{if(!candidate)throw error;return undefined;});
      const source=pick([...(result?.sources||[]),...(candidate?[candidate]:[])]);
      if(!source)throw Error("No hay archivos directos de TorBox o Nuve Debrid.");
      const provider=offlineProvider(source)!;
      await startOfflineDownload({profile,key,media:{...media,playbackEpisode:episode},url:downloadAddress(source),name:filename(media,episode,source),provider,headers:offlineHeaders(source)});
      setState("sent");
    }catch{setState("error");}
    finally{clearTimeout(cutoff);clearTimeout(deadline);pending.delete(operation);}
  }
  return <button type="button" className={withLabel?"episode-menu-action":"episode-download"} aria-label={label} title={state==="error"?"Sin archivo directo autorizado. Reintentar":state==="sent"?"En Descargas":label} disabled={state==="searching"} data-download-state={state} onClick={()=>void download()}>
    {state==="searching"?<LoaderCircle size={18}/>:state==="sent"?<Check size={18}/>:<ArrowDownToLine size={18}/>}
    {withLabel&&<span>{state==="error"?"Sin archivo · reintentar":state==="sent"?"En Descargas":state==="searching"?"Buscando…":"Descargar"}</span>}
  </button>;
}
