import {useEffect,useLayoutEffect,useRef,useState,type ComponentProps} from "react";
import {MoviElement} from "movi-player/element/slim";
import moviWasm from "movi-player/movi.wasm?url";
import type Player from "@/components/Player";
import type {Progress,Source} from "@/lib/types";
import {readTrackSettings,resolveTrackSettings} from "@/components/TrackSettings";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";

export type MoviSelection={source:Source;position:number;file?:File};

type Props=ComponentProps<typeof Player>&{
  selection:MoviSelection;
  canOpen:(source:Source)=>boolean;
  onSelect:(selection:MoviSelection)=>void;
  onStandard:(selection:MoviSelection)=>void;
};

export default function MoviPlayback(props:Props){
  const {selection,media,profile,playKey}=props;
  const modal=useRef<HTMLDialogElement>(null);
  const host=useRef<HTMLDivElement>(null);
  const picker=useRef<HTMLInputElement>(null);
  const movi=useRef<MoviElement|null>(null);
  const current=useRef(props);
  current.current=props;
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const [changingEpisode,setChangingEpisode]=useState(false);
  const [episodeError,setEpisodeError]=useState("");
  const pendingSave=useRef(Promise.resolve());

  function save(player=movi.current){
    if(!player||player.readyState<1||!Number.isFinite(player.duration)||player.duration<=0||media.live)return;
    const seconds=player.currentTime;
    if(!Number.isFinite(seconds)||seconds<0)return;
    const [, , season,episode]=playKey.split(":");
    const record:Progress={key:playKey,media,platform:media.platform,duration:player.duration,seconds,
      season:season===undefined?undefined:Number(season),episode:episode===undefined?undefined:Number(episode),
      updatedAt:new Date().toISOString()};
    current.current.onProgress?.(record);
    pendingSave.current=pendingSave.current.then(async()=>{
      try{await fetch("/api/progress",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...record,profile}),keepalive:true});}catch{}
    });
  }

  useLayoutEffect(()=>{modal.current?.showModal();},[]);
  useEffect(()=>{
    if(!host.current)return;
    setFailed(false);
    const player=new MoviElement();
    const listeners=new AbortController();
    const options={signal:listeners.signal};
    const languages=resolveTrackSettings(readTrackSettings(profile).audio,media.originalLanguage);
    let lastSave=0;
    let initialized=false;
    player.wasmUrl=moviWasm;
    player.setAttribute("controls","");
    player.setAttribute("playsinline","");
    player.setAttribute("subtitlepicker","");
    player.setAttribute("themecolor","#f5f5f5");
    player.setAttribute("objectfit","contain");
    player.setAttribute("buffersize","48");
    player.setAttribute("preload","auto");
    player.setAttribute("crossorigin","anonymous");
    player.setAttribute("startat",String(Math.max(0,selection.position)));
    player.setAttribute("autoplay","");
    player.setAttribute("title",media.title);
    if(!selection.file)for(const subtitle of selection.source.subtitles??[]){
      if(!subtitle.url.startsWith("https://"))continue;
      const track=document.createElement("track");
      track.kind="subtitles";track.src=subtitle.url;track.srclang=subtitle.lang||"und";
      track.label=subtitle.label||subtitle.lang||"Subtítulos";
      player.append(track);
    }

    const failedToOpen=()=>{setFailed(true);};
    const metadata=()=>{
      if(initialized)return;
      initialized=true;
      const tracks=Array.from(player.audioTracks);
      const preferred=languages.map(language=>tracks.find(track=>
        trackLanguagePriority(language,trackLanguage(track.language,track.label))>0)).find(Boolean);
      if(preferred)preferred.enabled=true;
    };
    player.addEventListener("loadedmetadata",metadata,options);
    player.addEventListener("playing",()=>setFailed(false),options);
    player.addEventListener("errordisplay",failedToOpen,options);
    player.addEventListener("error",failedToOpen,options);
    const flush=()=>save(player);
    player.addEventListener("pause",flush,options);
    player.addEventListener("seeked",flush,options);
    player.addEventListener("ended",flush,options);
    player.addEventListener("timeupdate",()=>{
      if(Date.now()-lastSave<12000)return;
      lastSave=Date.now();
      if(player.currentTime>0)flush();
    },options);
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")flush();},options);
    window.addEventListener("pagehide",flush,options);
    movi.current=player;
    host.current.append(player);
    player.src=selection.file??selection.source.url;
    return ()=>{
      listeners.abort();
      movi.current=null;
      player.remove();
    };
  },[selection,retry,playKey,media.title,media.originalLanguage,profile]);

  function position(){return movi.current?.currentTime||selection.position;}
  function close(){save();props.onClose();}

  return <dialog ref={modal} className="cinema-player luma-movi" aria-label={`Reproducir ${media.title} en Movi Player`}
    onCancel={event=>{event.preventDefault();close();}}>
    <header className="luma-movi-bar">
      <button type="button" className="secondary" onClick={close} aria-label="Salir del reproductor">Volver</button>
      <div className="luma-movi-title"><strong>{media.title}</strong><small>Movi Player</small></div>
      <label className="luma-movi-sources">
        <span>Fuente</span>
        <select value={selection.file?"file":selection.source.id} onChange={event=>{
          const source=props.sources.find(item=>item.id===event.target.value);
          if(source){save();props.onSelect({source,position:position()});}
        }}>
          {selection.file&&<option value="file">{selection.file.name}</option>}
          {props.sources.filter(props.canOpen).map(item=><option key={item.id} value={item.id}>
            {[item.provider,item.quality?`${item.quality}p`:"",item.name!==item.provider?item.name:""].filter(Boolean).join(" · ")}
          </option>)}
        </select>
      </label>
      {props.nextEpisode&&<button className="secondary" type="button" aria-label="Siguiente episodio" disabled={changingEpisode}
        onClick={async()=>{
          if(!props.nextEpisode)return;
          save();setChangingEpisode(true);setEpisodeError("");
          try{await props.nextEpisode.play();}catch{setEpisodeError("No se pudo abrir el siguiente episodio.");}
          finally{setChangingEpisode(false);}
        }}>Siguiente</button>}
      <button type="button" className="secondary luma-movi-standard" onClick={()=>{
        save();props.onStandard({...selection,position:position()});
      }}>Reproductor de Luma</button>
    </header>
    <div className="luma-movi-stage">
      <div className="luma-movi-host" ref={host}/>
      {failed&&<div className="luma-movi-error" role="alert">
        <p>{selection.file?"Movi Player no pudo abrir ese archivo.":"Movi Player no pudo leer la fuente. El servidor debe permitir la reproducción desde Luma Web."}</p>
        <button type="button" className="secondary" onClick={()=>setRetry(count=>count+1)}>Reintentar</button>
        <button type="button" className="secondary" onClick={()=>picker.current?.click()}>Abrir archivo MKV</button>
      </div>}
    </div>
    {episodeError&&<p className="luma-movi-notice" role="status">{episodeError}</p>}
    <input ref={picker} hidden type="file" accept=".mkv,video/matroska,video/x-matroska" onChange={event=>{
      const file=event.currentTarget.files?.[0];if(file)props.onSelect({...selection,file,position:position()});
    }}/>
  </dialog>;
}
