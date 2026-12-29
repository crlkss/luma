import {useEffect,useLayoutEffect,useRef,useState,type ComponentProps} from "react";
import type Player from "@/components/Player";
import {externalPlayerLink,externalPlayerStores,type ExternalPlayer} from "./external-player";

export default function ExternalPlayback({media,sources,sourcesPending,resume,onClose,playKey}:ComponentProps<typeof Player>){
  const dialog=useRef<HTMLDialogElement>(null);
  const [selection,setSelection]=useState<ExternalPlayer>(()=>{try{return localStorage.getItem("luma:ios-player")==="infuse"?"infuse":"vlc";}catch{return "vlc";}});
  const [ready,setReady]=useState("");
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  const [sourceOffset,setSourceOffset]=useState(0);
  const [attempted,setAttempted]=useState(false);
  const automatic=useRef(false);
  const remembered=useRef<ExternalPlayer|undefined>(undefined);
  useEffect(()=>{try{const saved=localStorage.getItem("luma:ios-player");if(saved==="vlc"||saved==="infuse")remembered.current=saved;}catch{}},[]);
  const candidates=useRef(sources);candidates.current=sources;
  const sourceKey=sources.map(source=>source.id).join("|");
  useLayoutEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>{
    if(ready)return;
    if(!sources.length){if(!sourcesPending)setError("No hay enlaces directos disponibles. Revisa tus complementos en Ajustes.");return;}
    setError("");
    const rows=candidates.current;
    const source=[...rows.slice(sourceOffset),...rows.slice(0,sourceOffset)].find(item=>{
      if(item.kind==="torrent"||Object.keys(item.webRequestHeaders??{}).length)return false;
      try{externalPlayerLink("vlc",item.url,media.title,resume);return true;}catch{return false;}
    });
    if(source)setReady(source.url);
    else setError("Ninguna fuente ofrece un enlace directo compatible con VLC o Infuse.");
  },[sourceKey,retry,playKey,sourceOffset,sourcesPending]);
  function choose(player:ExternalPlayer){setSelection(player);setAttempted(false);try{localStorage.setItem("luma:ios-player",player);}catch{}}
  const link=ready?externalPlayerLink(selection,ready,media.title,resume):undefined;
  useEffect(()=>{
    if(!ready||automatic.current||!remembered.current)return;
    automatic.current=true;setAttempted(true);
    // Safari may require a fresh user gesture. The visible launch and store
    // links remain available when opening a saved app is blocked.
    window.location.href=externalPlayerLink(remembered.current,ready,media.title,resume);
  },[ready,media.title,resume]);
  return <dialog ref={dialog} className="luma-external-player" onCancel={event=>{event.preventDefault();onClose();}} aria-label="Reproducir en una app externa">
    <button type="button" className="external-close" aria-label="Cerrar" onClick={onClose}>×</button>
    <h2>Elige tu reproductor</h2><p>{media.title}</p>
    <p>Para reproducir necesitas VLC o Infuse. Elige la aplicación que prefieras.</p>
    <div className="external-options">{(["vlc","infuse"] as const).map(player=><button type="button" key={player} aria-pressed={selection===player} onClick={()=>choose(player)}>{player==="vlc"?"VLC":"Infuse"}</button>)}</div>
    {link?<a className="external-open" href={link} onClick={()=>{setAttempted(true);try{localStorage.setItem("luma:ios-player",selection);}catch{}}}>Abrir en {selection==="vlc"?"VLC":"Infuse"}</a>:
      error&&!sourcesPending?<><p role="alert">{error}</p><button type="button" onClick={()=>{setReady("");setRetry(value=>value+1);}}>Reintentar</button></>:
      <p role="status">Preparando reproducción…</p>}
    <a className="external-store" href={externalPlayerStores[selection]}>Descargar {selection==="vlc"?"VLC":"Infuse"} en App Store</a>
    {ready&&sources.length>1&&<button type="button" onClick={()=>{setReady("");setAttempted(false);setSourceOffset(value=>(value+1)%sources.length);}}>Probar otra fuente</button>}
    {attempted&&<p role="status">Si la aplicación no se abrió, instálala y vuelve a tocar Abrir.</p>}
    {resume>0&&selection==="vlc"&&<p>Continúa desde {Math.floor(resume/60)}:{String(Math.floor(resume%60)).padStart(2,"0")}.</p>}
  </dialog>;
}
