import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ComponentProps} from "react";
import {ArrowLeft,Check,ChevronRight,Film,Play,SkipForward,X} from "lucide-react";
import type Player from "@/components/Player";
import EpisodePicker from "@/components/EpisodePicker";
import {readSeriesTracks,preferredTrack} from "@/components/series-tracks";
import {readTrackSettings,resolveTrackSettings} from "@/components/TrackSettings";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";
import type {Source} from "@/lib/types";
import {expectedDuration} from "@/lib/source-duration.cjs";
import {probeSourceDuration} from "./source-validation";
import {externalPlayerLink,externalPlayerNames,externalPlayerOptions,externalPlayerStores,type ExternalPlayer} from "./external-player";
import {createExternalSession,externalCallbackUrl,type ExternalReturn} from "./external-session";

const preferenceKey="luma:ios-player:v2";
function rememberedPlayer():ExternalPlayer|undefined{
  try{
    const saved=localStorage.getItem(preferenceKey);
    return externalPlayerOptions.find(player=>player===saved);
  }catch{return undefined;}
}

export default function ExternalPlayback({media,sources,sourcesPending,resume,onClose,profile,playKey,preferredSourceId,nextEpisode,onSelectEpisode,episodeProgress,onProgress}:ComponentProps<typeof Player>){
  const dialog=useRef<HTMLDialogElement>(null);
  const standalone=window.matchMedia("(display-mode: standalone)").matches||(navigator as Navigator&{standalone?:boolean}).standalone===true;
  const [selection,setSelection]=useState(rememberedPlayer);
  const [returnPermission,setReturnPermission]=useState(()=>typeof Notification!=="undefined"?Notification.permission:"unsupported");
  const [selectedSource,setSelectedSource]=useState<string>();
  const [fallback,setFallback]=useState(false);
  const [returned,setReturned]=useState(false);
  const [returnNotice,setReturnNotice]=useState("");
  const [episodeMenu,setEpisodeMenu]=useState(false);
  const [manualSubtitle,setManualSubtitle]=useState<string>();
  const [remoteSubs,setRemoteSubs]=useState<NonNullable<Source["subtitles"]>>([]);
  const [position,setPosition]=useState(resume);
  const launched=useRef(false);
  const sessionId=useRef<string|undefined>(undefined);
  const timeout=useRef<number|undefined>(undefined);
  const progressCallback=useRef(onProgress);progressCallback.current=onProgress;
  const nextRef=useRef(nextEpisode);nextRef.current=nextEpisode;
  const [validated,setValidated]=useState<Record<string,"valid"|"short"|"unknown">>({});
  const expected=expectedDuration(media);
  const candidates=useMemo(()=>sources.filter(source=>{
    if(source.kind==="torrent"||Object.keys(source.webRequestHeaders??{}).length||validated[source.url]==="short")return false;
    try{externalPlayerLink("outplayer",source.url,media.title,resume);return true;}catch{return false;}
  }),[sources,media.title,resume,validated]);
  const candidate=candidates.find(item=>item.id===selectedSource)||candidates.find(item=>item.id===preferredSourceId)||candidates[0];
  const source=candidate&&(media.live||validated[candidate.url])?candidate:undefined;
  useEffect(()=>{
    if(!candidate||media.live||validated[candidate.url])return;
    const abort=new AbortController();
    const url=candidate.url;
    void probeSourceDuration(url,expected,abort.signal).then(result=>{
      if(!abort.signal.aborted)setValidated(previous=>({...previous,[url]:result}));
    });
    return()=>abort.abort();
  },[candidate?.url,expected,media.live,validated]);
  const subtitleTracks=useMemo(()=>[...new Map([...(source?.subtitles??[]),...remoteSubs].map(track=>[track.url,track])).values()].filter(track=>{
    try{const url=new URL(track.url);return url.protocol==="https:"&&!url.username&&!url.password;}catch{return false;}
  }),[source,remoteSubs]);
  const savedSubtitle=readSeriesTracks(profile,playKey).subtitle;
  const requested=savedSubtitle?.kind==="opensubtitles"?savedSubtitle.language:undefined;
  const preferences=resolveTrackSettings(readTrackSettings(profile).subtitles,media.originalLanguage);
  const selectedSubtitle=manualSubtitle!==undefined?manualSubtitle||undefined:savedSubtitle?.kind==="off"?undefined:
    (savedSubtitle?.kind==="track"?preferredTrack(subtitleTracks,savedSubtitle.track)?.url:undefined)??
    (requested?subtitleTracks.find(track=>trackLanguagePriority(trackLanguage(requested),trackLanguage(track.lang,track.label))>0)?.url:undefined)??
    preferences.flatMap(language=>subtitleTracks.filter(track=>trackLanguagePriority(language,trackLanguage(track.lang,track.label))>0))[0]?.url;
  const episode=media.playbackEpisode;
  const [, ,seasonNumber,episodeNumber]=playKey.split(":");
  const title=episodeNumber?`${media.title} · T${seasonNumber} E${episodeNumber}${episode?.name?" · "+episode.name:""}`:media.title;
  const filename=episodeNumber?`${media.title}.S${seasonNumber.padStart(2,"0")}E${episodeNumber.padStart(2,"0")}`:media.title+(media.year?` (${media.year})`:"");

  useLayoutEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>()=>window.clearTimeout(timeout.current),[]);
  useEffect(()=>{
    if(!media.imdb||media.live)return;
    const abort=new AbortController();
    const params=new URLSearchParams({imdb:media.imdb});
    if(seasonNumber&&episodeNumber){params.set("season",seasonNumber);params.set("episode",episodeNumber);}
    void fetch(`/api/web-subtitle-tracks?${params}`,{signal:abort.signal}).then(reply=>reply.ok?reply.json():undefined).then(data=>{
      if(!abort.signal.aborted&&Array.isArray(data?.items))setRemoteSubs(data.items);
    }).catch(()=>{});
    return()=>abort.abort();
  },[media.imdb,seasonNumber,episodeNumber,media.live]);
  useEffect(()=>{
    if(!nextEpisode||!source)return;
    const timer=window.setTimeout(()=>void nextEpisode.loadSources(),200);
    return()=>window.clearTimeout(timer);
  },[nextEpisode?.episode.season_number,nextEpisode?.episode.episode_number,!!source]);
  useEffect(()=>{
    let wasHidden=false;
    function visible(){
      if(document.hidden){if(launched.current)wasHidden=true;return;}
      if(wasHidden){setReturned(true);setFallback(true);wasHidden=false;}
    }
    function receive(event:Event){
      const result=(event as CustomEvent<ExternalReturn>).detail;
      if(result.session.id!==sessionId.current||result.session.key!==playKey||result.session.profile!==profile)return;
      window.clearTimeout(timeout.current);setReturned(true);setFallback(true);
      if(result.record){
        setPosition(result.record.seconds);progressCallback.current?.(result.record);setReturnNotice("Progreso guardado");
        if(result.status==="success"&&result.record.duration-result.record.seconds<=2&&nextRef.current)void nextRef.current.play();
      }
      else if(result.status==="error")setReturnNotice("El reproductor no pudo abrir esta fuente.");
    }
    function notificationReturn(event:MessageEvent){
      if(event.data?.type!=="luma:playback-return")return;
      setReturned(true);setFallback(true);
    }
    navigator.serviceWorker?.addEventListener("message",notificationReturn);
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("luma:external-return",receive);
    return()=>{navigator.serviceWorker?.removeEventListener("message",notificationReturn);document.removeEventListener("visibilitychange",visible);window.removeEventListener("luma:external-return",receive);};
  },[playKey,profile]);

  function launch(player:ExternalPlayer){
    if(!source)return;
    const duration=expected||episodeProgress?.find(entry=>entry.key===playKey)?.duration;
    const session=standalone?undefined:createExternalSession(profile,playKey,media,player,duration);
    sessionId.current=session?.id;
    if(standalone&&typeof Notification!=="undefined"&&Notification.permission==="granted"){
      const worker=navigator.serviceWorker;
      const message={type:"luma:playback-return-notification"};
      if(worker?.controller)worker.controller.postMessage(message);
      else void worker?.ready.then(registration=>registration.active?.postMessage(message)).catch(()=>{});
    }
    const appHome=new URL(import.meta.env.BASE_URL,window.location.origin).href;
    const callback=(status:ExternalReturn["status"])=>session?externalCallbackUrl(session,status,appHome):undefined;
    const address=externalPlayerLink(player,source.url,title,position,{filename,subtitle:selectedSubtitle,
      returnUrl:callback("success"),cancelUrl:callback("cancel"),errorUrl:callback("error")});
    launched.current=true;setFallback(false);setReturned(false);setReturnNotice("");
    window.clearTimeout(timeout.current);timeout.current=window.setTimeout(()=>setFallback(true),1600);
    try{window.location.href=address;}catch{setFallback(true);}
  }
  useLayoutEffect(()=>{if(source&&selection&&!launched.current)launch(selection);},[source?.id,selection]);
  function choose(player:ExternalPlayer){
    try{localStorage.setItem(preferenceKey,player);}catch{}
    setSelection(player);if(source)launch(player);
  }
  async function enableReturn(){
    if(typeof Notification==="undefined")return;
    try{const permission=await Notification.requestPermission();setReturnPermission(permission);if(permission==="granted")setReturnNotice("Acceso de regreso activado. La próxima reproducción dejará una notificación de Luma.");}
    catch{setReturnNotice("No se pudo activar el acceso de regreso.");}
  }
  function changePlayer(){
    window.clearTimeout(timeout.current);try{localStorage.removeItem(preferenceKey);}catch{}
    launched.current=false;setSelection(undefined);setFallback(false);setReturned(false);
  }

  return <dialog ref={dialog} className="luma-external-player" onCancel={event=>{event.preventDefault();onClose();}} aria-label="Reproducción externa">
    <button type="button" className="external-close" aria-label="Cerrar" onClick={onClose}><X size={20}/></button>
    <h2>{selection?(returned?"Reproducción":`Abriendo ${externalPlayerNames[selection]}…`):"Elige tu reproductor"}</h2>
    <p>{title}</p>
    {!selection&&<>
      <p>Outplayer permite reproducir gratuitamente. Luma recordará el reproductor que elijas.</p>
      <div className="external-player-choices">{externalPlayerOptions.map(player=><div className="external-player-choice" key={player}>
        <button type="button" className={player==="outplayer"?"external-open":"external-store"} onClick={()=>choose(player)}><Play size={17}/>{externalPlayerNames[player]}{player==="outplayer"&&<ChevronRight size={17}/>}</button>
        <a href={externalPlayerStores[player]}>Instalar</a>
      </div>)}</div>
    </>}
    {!source&&(candidate?<p role="status">Comprobando duración…</p>:sourcesPending?<p role="status">Buscando fuente…</p>:<p role="alert">{Object.values(validated).includes("short")?"Las fuentes disponibles devolvieron clips de aviso.":"No hay enlaces directos disponibles."}</p>)}
    {selection&&(fallback||!candidate&&!sourcesPending)&&<>
      {standalone&&returnPermission!=="granted"&&returnPermission!=="unsupported"&&<button type="button" className="external-store" onClick={()=>void enableReturn()}>Activar acceso de regreso a Luma</button>}
      {standalone&&returnPermission==="granted"&&<p>Al terminar, toca la notificación Volver a Luma en el Centro de notificaciones.</p>}
      {returnNotice&&<p role="status" className="external-return-notice">{returnNotice==="Progreso guardado"&&<Check size={16}/>} {returnNotice}</p>}
      {source&&<button type="button" className="external-open" onClick={()=>launch(selection)}><Play size={17}/>{returned?"Continuar en":"Abrir en"} {externalPlayerNames[selection]}</button>}
      {nextEpisode&&<button type="button" className="external-store" onClick={()=>void nextEpisode.play()}><SkipForward size={18}/> Siguiente episodio</button>}
      {onSelectEpisode&&<button type="button" className="external-store" onClick={()=>setEpisodeMenu(value=>!value)}><Film size={18}/> Elegir episodio</button>}
      {episodeMenu&&onSelectEpisode&&<div className="external-episode-picker"><EpisodePicker media={media} playKey={playKey} progress={episodeProgress} onSelect={onSelectEpisode}/></div>}
      {candidates.length>1&&<label className="external-field">Fuente<select value={candidate?.id??""} onChange={event=>{setSelectedSource(event.target.value);setFallback(true);}}>{candidates.map(item=><option value={item.id} key={item.id}>{item.provider} · {item.quality?`${item.quality}p` : item.name}</option>)}</select></label>}
      {subtitleTracks.length>0&&<label className="external-field">Subtítulos externos<select value={selectedSubtitle??""} onChange={event=>setManualSubtitle(event.target.value)}><option value="">Sin subtítulo externo</option>{subtitleTracks.map(track=><option value={track.url} key={track.url}>{track.label||track.lang}</option>)}</select></label>}
      <a className="external-store" href={externalPlayerStores[selection]}>Instalar {externalPlayerNames[selection]}</a>
      <button type="button" className="external-store" onClick={changePlayer}>Cambiar reproductor</button>
      <button type="button" className="external-store" onClick={onClose}><ArrowLeft size={17}/> Volver a Luma</button>
    </>}
  </dialog>;
}
