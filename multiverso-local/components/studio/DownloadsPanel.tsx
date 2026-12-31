import {useEffect,useState} from "react";
import {ArrowDownToLine,Pause,Play,Trash2,X} from "lucide-react";
import {Artwork} from "../Primitives";
import {listOfflineDownloads,offlineAction,type DownloadEntry} from "./offline-client";
const bytes=(value:number)=>value>=1e9?`${(value/1e9).toFixed(1)} GB`:`${(value/1e6).toFixed(1)} MB`;
export default function DownloadsPanel({profile,onPlay,fullPage=false}:{profile:string;fullPage?:boolean;onPlay:(entry:DownloadEntry)=>void}){
  const [items,setItems]=useState<DownloadEntry[]>([]);const [error,setError]=useState("");
  useEffect(()=>{let active=true;let timer:ReturnType<typeof setTimeout>;async function poll(){try{const rows=await listOfflineDownloads(profile);if(active)setItems(rows.sort((a,b)=>b.createdAt-a.createdAt));}catch{if(active)setError("No se pudieron consultar las descargas.");}finally{if(active)timer=setTimeout(poll,1250);}}void poll();return()=>{active=false;clearTimeout(timer);};},[profile]);
  async function action(id:string,command:"pause"|"resume"|"cancel"|"remove"){try{setError("");setItems(await offlineAction(profile,id,command));}catch(e){setError((e as Error).message);}}
  return <div className={`offline-library${fullPage?" offline-library-page":""}`}>
    {fullPage&&<header className="offline-library-heading"><h1>Descargas</h1>{items.length>0&&<span>{items.filter(item=>item.state==="ready").length} disponibles · {bytes(items.reduce((sum,item)=>sum+item.received,0))}</span>}</header>}
    {error&&<p role="alert">{error}</p>}
    {!items.length&&<div className="offline-empty"><ArrowDownToLine size={36}/><h3>Tus descargas</h3><p>Descarga una película o episodio desde su ficha para verlo sin conexión.</p></div>}
    {items.map(item=><article key={item.id} className="offline-item">
      <Artwork src={item.media.backdrop||item.media.poster}/><div className="offline-copy"><strong>{item.media.title}</strong>
      {item.media.playbackEpisode&&<small>T{item.media.playbackEpisode.season_number} · E{item.media.playbackEpisode.episode_number} · {item.media.playbackEpisode.name}</small>}
      <small>{item.provider} · {item.state==="ready"?`Disponible · ${bytes(item.received)}`:item.state==="paused"?"En pausa":item.state==="error"?item.error||"Transferencia interrumpida":item.state==="cancelled"?"Cancelada":`${bytes(item.received)}${item.total>0?` / ${bytes(item.total)}`:""}`}</small>
      {(["starting","downloading","paused"] as string[]).includes(item.state)&&<progress aria-label="Progreso de descarga" max={item.total||1} value={item.total?item.received:undefined}/>}
      </div><div className="offline-actions">
        {item.state==="ready"&&<button title="Reproducir sin conexión" aria-label="Reproducir sin conexión" onClick={()=>onPlay(item)}><Play size={20}/></button>}
        {(item.state==="downloading"||item.state==="starting")&&<button title="Pausar" aria-label="Pausar descarga" onClick={()=>void action(item.id,"pause")}><Pause size={19}/></button>}
        {item.state==="paused"&&<button title="Reanudar" aria-label="Reanudar descarga" onClick={()=>void action(item.id,"resume")}><Play size={19}/></button>}
        <button title={item.state==="ready"?"Eliminar archivo":"Cancelar descarga"} aria-label={item.state==="ready"?"Eliminar archivo":"Cancelar descarga"} onClick={()=>void action(item.id,item.state==="ready"?"remove":"cancel")}>{item.state==="ready"||item.state==="error"?<Trash2 size={19}/>:<X size={19}/>}</button>
      </div>
    </article>)}
  </div>;
}
