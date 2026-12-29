import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ComponentProps} from "react";
import type Player from "@/components/Player";
import {externalPlayerLink,externalPlayerStores,type ExternalPlayer} from "./external-player";

const preferenceKey="luma:ios-player";
const playerName=(player:ExternalPlayer)=>player==="vlc"?"VLC":"Infuse";

function rememberedPlayer():ExternalPlayer|undefined{
  try{
    const saved=localStorage.getItem(preferenceKey);
    return saved==="vlc"||saved==="infuse"?saved:undefined;
  }catch{return undefined;}
}

export default function ExternalPlayback({media,sources,sourcesPending,resume,onClose}:ComponentProps<typeof Player>){
  const dialog=useRef<HTMLDialogElement>(null);
  const [selection,setSelection]=useState(rememberedPlayer);
  const [sourceOffset,setSourceOffset]=useState(0);
  const [fallback,setFallback]=useState(false);
  const launched=useRef(false);
  const timeout=useRef<number|undefined>(undefined);
  const candidates=useMemo(()=>sources.filter(source=>{
    if(source.kind==="torrent"||Object.keys(source.webRequestHeaders??{}).length)return false;
    try{externalPlayerLink("vlc",source.url,media.title,resume);return true;}catch{return false;}
  }),[sources,media.title,resume]);
  const source=candidates[sourceOffset%candidates.length];
  const link=source&&selection?externalPlayerLink(selection,source.url,media.title,resume):undefined;

  useLayoutEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>()=>window.clearTimeout(timeout.current),[]);

  function launch(address:string){
    launched.current=true;
    setFallback(false);
    window.clearTimeout(timeout.current);
    // App switching may require another explicit tap in Safari. Offer that
    // action only after the automatic launch has had a chance to succeed.
    timeout.current=window.setTimeout(()=>setFallback(true),1600);
    try{window.location.href=address;}catch{setFallback(true);}
  }

  useLayoutEffect(()=>{
    if(link&&!launched.current)launch(link);
  },[link]);

  function choose(player:ExternalPlayer){
    try{localStorage.setItem(preferenceKey,player);}catch{}
    setSelection(player);
    if(source)launch(externalPlayerLink(player,source.url,media.title,resume));
  }

  function changePlayer(){
    window.clearTimeout(timeout.current);
    try{localStorage.removeItem(preferenceKey);}catch{}
    launched.current=false;
    setSelection(undefined);
    setFallback(false);
  }

  return <dialog ref={dialog} className="luma-external-player" onCancel={event=>{event.preventDefault();onClose();}} aria-label="Reproducción externa">
    <button type="button" className="external-close" aria-label="Cerrar" onClick={onClose}>×</button>
    <h2>{selection?`Abriendo ${playerName(selection)}…`:"Elige tu reproductor"}</h2><p>{media.title}</p>
    {!selection?<>
      <p>Elige la aplicación que prefieras. Luma recordará tu elección para las próximas reproducciones.</p>
      <div className="external-options">{(["vlc","infuse"] as const).map(player=><button type="button" key={player} onClick={()=>choose(player)}>{playerName(player)}</button>)}</div>
      <div className="external-options">{(["vlc","infuse"] as const).map(player=><a className="external-store" key={player} href={externalPlayerStores[player]}>Instalar {playerName(player)}</a>)}</div>
    </>:null}
    {!source&&(sourcesPending?<p role="status">Buscando fuente…</p>:<p role="alert">No hay enlaces directos disponibles. Revisa tus complementos en Ajustes.</p>)}
    {selection&&(fallback||!source&&!sourcesPending)&&<>
      {link&&<a className="external-open" href={link}>Abrir en {playerName(selection)}</a>}
      <a className="external-store" href={externalPlayerStores[selection]}>Descargar {playerName(selection)} en App Store</a>
      <button type="button" onClick={changePlayer}>Cambiar reproductor</button>
      {candidates.length>1&&<button type="button" onClick={()=>{launched.current=false;setFallback(false);setSourceOffset(value=>(value+1)%candidates.length);}}>Probar otra fuente</button>}
    </>}
  </dialog>;
}
