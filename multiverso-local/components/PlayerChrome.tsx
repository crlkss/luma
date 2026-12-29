"use client";
import type {Episode,Media} from "@/lib/types";
import {PlaybackGlyph,PlayerGlyph,VolumeGlyph,type PlaybackSymbol} from "./PlaybackGlyphs";
import {NativeTimeline} from "./NativeTimeline";
import NextEpisodeButton from "./NextEpisodeButton";
import {episodeCue,playbackSkip,usePauseEpisode,usePlaybackSegments} from "./playback-segments";
import {useEffect,useRef,useState,ReactNode} from "react";
const time=(n:number)=>{n=Math.max(0,Math.floor(n||0));return `${n>=3600?Math.floor(n/3600)+":":""}${String(Math.floor(n/60)%60).padStart(2,"0")}:${String(n%60).padStart(2,"0")}`;};
type Panel="settings"|"episodes"|"audio"|"subtitles"|"sources"|"speed"|"display";
type WebPanels={audio:ReactNode;subtitles:ReactNode;sources:ReactNode;onSubtitlesOpen:()=>void};
const speeds=[.5,.75,1,1.25,1.5,2];
const webTools=[
 {id:"audio",label:"Audio",icon:"tracks"},
 {id:"subtitles",label:"Subtítulos",icon:"subtitles"},
 {id:"sources",label:"Conexión y fuentes",icon:"network"},
 {id:"speed",label:"Velocidad"},
 {id:"display",label:"Pantalla",icon:"expand"},
] as const;
export default function PlayerChrome({player,playKey,media,loading,title,overview,episodeDetails,seasonLabel,episodePosition,onNextEpisode,onClose,onSeek,children,episodePanel,webPanels,onCast,onSurfaceTap}:{player:any;playKey:string;media:Media;loading:boolean;title:string;overview?:string;episodeDetails?:Pick<Episode,"name"|"overview">;seasonLabel?:string;episodePosition?:string;onNextEpisode?:()=>Promise<void>;onClose:()=>void;onSeek:(seconds:number)=>void;children:ReactNode;episodePanel?:ReactNode;webPanels?:WebPanels;onCast?:()=>void;onSurfaceTap?:()=>void}){
 const root=useRef<HTMLDivElement>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [state,setState]=useState({paused:true,ended:false,waiting:false,time:0,duration:0,buffer:0,volume:1,muted:false,rate:1}),[visible,setVisible]=useState(true),[panel,setPanel]=useState<Panel|null>(null),[full,setFull]=useState(false),[notice,setNotice]=useState("");
 const [fit,setFit]=useState<"contain"|"cover">("contain");
 const panelClose=useRef<HTMLButtonElement>(null);
 const panelTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const panelTrigger=useRef<HTMLButtonElement|null>(null);
 const [panelClosing,setPanelClosing]=useState(false);
 function closePanel(){
   if(panelTimer.current)return;
   panelTrigger.current?.focus({preventScroll:true});
   if(matchMedia("(prefers-reduced-motion: reduce)").matches){setPanel(null);return;}
   setPanelClosing(true);
   panelTimer.current=setTimeout(()=>{
     panelTimer.current=null;
     setPanelClosing(false);
     setPanel(null);
   },150);
 }
 function togglePanel(name:Panel,trigger:HTMLButtonElement){
   if(panel===name&&!panelClosing){closePanel();return;}
   if(panelTimer.current)clearTimeout(panelTimer.current);
   panelTimer.current=null;
   panelTrigger.current=trigger;
   setPanelClosing(false);
   if(name==="subtitles")webPanels?.onSubtitlesOpen();
   setPanel(name);
 }
 useEffect(()=>{if(panel&&webPanels)panelClose.current?.focus({preventScroll:true});},[panel,!!webPanels]);
 const panelClass=`cinema-settings player-menu${panelClosing?" menu-leaving":""}`;

 const previewWork=useRef<AbortController|null>(null);
 useEffect(()=>()=>previewWork.current?.abort(),[player]);
 async function previewFrame(seconds:number|null){
   previewWork.current?.abort();
   if(seconds===null||!valid()||webPanels&&matchMedia("(pointer: coarse)").matches)return;
   const url=player.currentSrc();
   if(!/^https?:/i.test(url)||!(/\.(mp4|webm)(?:[?#]|$)/i.test(url)))return;
   const video=document.createElement("video");
   video.crossOrigin="anonymous";video.muted=true;video.preload="metadata";
   const run=new AbortController();
   previewWork.current=run;
   const signal=AbortSignal.any([run.signal,AbortSignal.timeout(2400)]);
   try{
     return await new Promise<string|undefined>(resolve=>{
       signal.addEventListener("abort",()=>resolve(undefined),{once:true});
       video.onerror=()=>resolve(undefined);
       video.onloadedmetadata=()=>{video.currentTime=Math.max(.05,Math.min(seconds,video.duration-.05));};
       video.onseeked=()=>{
         const canvas=document.createElement("canvas");
         canvas.width=220;canvas.height=Math.round(220*video.videoHeight/(video.videoWidth||1));
         try{canvas.getContext("2d")?.drawImage(video,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL("image/jpeg",.75));}
         catch{resolve(undefined);}
       };
       video.src=url;
     });
   }finally{video.removeAttribute("src");video.load();}
 }
 const valid=()=>player&&!player.isDisposed();
 const toggle=()=>{if(valid())player.paused()?player.play()?.catch(()=>setNotice("Pulsa reproducir para iniciar el vídeo.")):player.pause();};
 const seek=(offset:number)=>{if(valid())onSeek(Math.max(0,Math.min(player.duration()||0,player.currentTime()+offset)));};
 const fullscreen=async()=>{
   const dialog=root.current?.closest("dialog");
   try{
     if(document.fullscreenElement){await document.exitFullscreen();return;}
     if(dialog?.requestFullscreen&&document.fullscreenEnabled){await dialog.requestFullscreen();return;}
     const video=dialog?.querySelector("video") as (HTMLVideoElement & {webkitEnterFullscreen?:()=>void})|null|undefined;
     if(video?.webkitEnterFullscreen&&!matchMedia("(display-mode: standalone)").matches){video.webkitEnterFullscreen();return;}
     if(webPanels){closePanel();return;}
   }catch{}
   setNotice("Este navegador no permite pantalla completa.");
 };
 const wake=()=>{setVisible(true);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setVisible(false),1500);};
 useEffect(()=>{
   if(!player)return;
   let frame:number|undefined;
   const update=()=>{
     frame=undefined;
     if(player.isDisposed())return;
     const ranges=player.buffered(),time=player.currentTime()||0,rawDuration=player.duration();
     const duration=Number.isFinite(rawDuration)?rawDuration:0;
     const next={paused:player.paused(),ended:player.ended()&&duration>0&&duration-time<=2,
       waiting:player.seeking()||player.readyState()<3,time,duration,buffer:ranges.length?ranges.end(ranges.length-1):0,
       volume:player.volume(),muted:player.muted(),rate:player.playbackRate()};
     setState(previous=>previous.paused===next.paused&&previous.ended===next.ended&&previous.waiting===next.waiting&&
       previous.time===next.time&&previous.duration===next.duration&&previous.buffer===next.buffer&&
       previous.volume===next.volume&&previous.muted===next.muted&&previous.rate===next.rate?previous:next);
   };
   const schedule=()=>{if(frame===undefined)frame=requestAnimationFrame(update);};
   const events=["timeupdate","durationchange","progress","play","playing","pause","ended","seeking","seeked","waiting","volumechange","ratechange"];
   events.forEach(e=>player.on(e,schedule));update();
   return()=>{if(frame!==undefined)cancelAnimationFrame(frame);if(!player.isDisposed())events.forEach(e=>player.off(e,schedule));};
 },[player]);
 useEffect(()=>{const changed=()=>setFull(!!document.fullscreenElement);document.addEventListener("fullscreenchange",changed);return()=>document.removeEventListener("fullscreenchange",changed);},[]);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);if(panelTimer.current)clearTimeout(panelTimer.current);},[]);
 useEffect(()=>{wake();},[state.paused,player]);
 const segments=usePlaybackSegments(playKey,state.duration,media);
 const cue=onNextEpisode&&panel!=="episodes"?episodeCue(segments,state.time,state.duration,state.ended):null;
 const skip=cue?null:playbackSkip(segments,state.time,state.duration);
 const pauseCard=state.paused&&state.time>0&&state.time<state.duration&&!visible&&!panel;
 const pauseEpisode=usePauseEpisode(!!player&&!loading,playKey,episodeDetails);
 const episodeNumber=playKey.split(":")[3];
 const synopsis=pauseEpisode?.overview||overview;
 const shown=loading||!pauseCard&&(visible||state.paused||panel);
 const touch=!!webPanels&&matchMedia("(pointer: coarse)").matches;
 const webTool=webTools.find(tool=>tool.id===panel);
 const webVideo=panel==="display"&&webPanels?root.current?.closest("dialog")?.querySelector("video") as
   (HTMLVideoElement&{webkitSupportsPresentationMode?:(mode:string)=>boolean;webkitSetPresentationMode?:(mode:string)=>void;webkitPresentationMode?:string})|null:undefined;
 const canUsePiP=!!webVideo&&(document.pictureInPictureEnabled||webVideo.webkitSupportsPresentationMode?.("picture-in-picture"));
 async function webPictureInPicture(){
   if(!webVideo)return;
   try{
     if(document.pictureInPictureElement)await document.exitPictureInPicture();
     else if(document.pictureInPictureEnabled)await webVideo.requestPictureInPicture();
     else webVideo.webkitSetPresentationMode?.(webVideo.webkitPresentationMode==="picture-in-picture"?"inline":"picture-in-picture");
     closePanel();
   }catch{setNotice("La ventana flotante estará disponible cuando cargue el vídeo.");}
 }
 const volumeButton=<button type="button" aria-label={state.muted?"Activar sonido":"Silenciar"} onClick={()=>valid()&&player.muted(!state.muted)}><VolumeGlyph level={state.muted?0:state.volume}/></button>;
 const transport=<><button aria-label={state.paused?"Reproducir":"Pausar"} onClick={toggle}><PlaybackGlyph paused={state.paused}/></button><button aria-label="Retroceder 10 segundos" onClick={()=>seek(-10)}><PlayerGlyph name="rewind"/><small>10</small></button><button aria-label="Avanzar 10 segundos" onClick={()=>seek(10)}><PlayerGlyph name="forward"/><small>10</small></button></>;
 const episodes=episodePanel&&<button aria-label="Temporadas y episodios" title="Temporadas y episodios" aria-expanded={panel==="episodes"&&!panelClosing} onClick={e=>togglePanel("episodes",e.currentTarget)}><PlayerGlyph name="episodes"/></button>;
 return <div ref={root} className={`cinema-chrome ${shown?"is-visible":""}${loading?" is-loading":""}`} data-video-fit={webPanels?fit:undefined} onPointerMove={event=>{if(event.pointerType!=="touch")wake();}} onPointerDown={event=>{if(event.pointerType!=="touch")wake();}} onFocusCapture={()=>{if(!touch)wake();}} onKeyDown={e=>{const target=e.target as HTMLElement;const key=e.key.toLowerCase();if(key==="escape"&&panel){e.preventDefault();e.stopPropagation();closePanel();return;}if(target.closest("input:not([type=range]),select,textarea,button")||(key!==" "&&target.closest("input[type=range]")))return;if([" ","k","arrowleft","arrowright","m","f"].includes(key)){e.preventDefault();wake();if(key===" "||key==="k")toggle();if(key==="arrowleft")seek(-10);if(key==="arrowright")seek(10);if(key==="m"&&valid())player.muted(!player.muted());if(key==="f")void fullscreen();}}} tabIndex={0} aria-label="Controles del reproductor">
  {loading&&<button type="button" className="web-loading-back" aria-label="Cancelar reproducción" onClick={onClose}><PlayerGlyph name="back" size={20}/></button>}
  <div className="cinema-hit" onClick={()=>{onSurfaceTap?.();root.current?.focus({preventScroll:true});if(panel){closePanel();return;}if(touch){if(visible){if(timer.current)clearTimeout(timer.current);setVisible(false);}else wake();return;}toggle();}} onDoubleClick={()=>{if(!webPanels||!matchMedia("(pointer: coarse)").matches)void fullscreen();}} aria-hidden="true"/>
  {pauseCard&&<div className="web-pause-card" aria-hidden="true">
    <div><small>Estás viendo</small><h2>{title}</h2>
      {seasonLabel&&<span className="pause-season">{seasonLabel}</span>}
      {episodeNumber&&<strong>Episodio {episodeNumber}{pauseEpisode?.name?": "+pauseEpisode.name:""}</strong>}
      {synopsis&&<p>{synopsis}</p>}
    </div>

  </div>}
  <header className="cinema-top"><button aria-label="Volver y guardar progreso" onClick={onClose}><PlayerGlyph name="back" size={17}/></button><div><h2>{title}</h2>{episodePosition&&<small className="cinema-episode">{episodePosition}</small>}</div>{onCast&&<button type="button" aria-label="Transmitir a Luma" title="Transmitir a Luma" onClick={onCast}><PlayerGlyph name="cast" size={20}/></button>}{webPanels&&volumeButton}</header>
  {panel==="episodes"&&<aside className={panelClass} inert={panelClosing} data-panel="episodes" aria-label="Episodios"><div className="cinema-settings-title player-menu-heading"><h3>Episodios</h3><button onClick={closePanel} aria-label="Cerrar episodios">✕</button></div><div className="player-menu-body">{episodePanel}</div></aside>}
  {panel==="settings"&&<aside className={panelClass} inert={panelClosing} aria-label="Opciones de reproducción"><div className="cinema-settings-title player-menu-heading"><h3>Tu reproducción</h3><button onClick={closePanel} aria-label="Cerrar opciones">✕</button></div><div className="player-menu-body">{children}<label>Velocidad<select value={state.rate} onChange={e=>valid()&&player.playbackRate(Number(e.target.value))}>{[.5,.75,1,1.25,1.5,2].map(n=><option key={n} value={n}>{n===1?"Normal":`${n}×`}</option>)}</select></label></div></aside>}
  {webPanels&&webTool&&<aside className={panelClass} inert={panelClosing} data-panel={webTool.id} aria-label={webTool.label} key={webTool.id}>
    <div className="player-menu-heading"><h3>{webTool.label}</h3><button ref={panelClose} onClick={closePanel} aria-label={`Cerrar ${webTool.label.toLowerCase()}`}><PlayerGlyph name="close"/></button></div>
    <div className="player-menu-body web-panel-body">
      {webTool.id==="speed" ? speeds.map(rate=><button key={rate} className="native-track" aria-pressed={state.rate===rate} onClick={()=>{if(valid()){player.playbackRate(rate);closePanel();}}}><span>{rate===1?"Normal":`${rate}×`}</span>{state.rate===rate&&<PlayerGlyph name="check" size={15}/>}</button>) :
        webTool.id==="display" ? <>
          {(["contain","cover"] as const).map(mode=><button key={mode} className="native-track" aria-pressed={mode===fit} onClick={()=>{setFit(mode);closePanel();}}><span>{mode==="contain"?"Ajustar a la pantalla":"Llenar la pantalla"}</span>{mode===fit&&<PlayerGlyph name="check" size={15}/>}</button>)}
          {(document.fullscreenEnabled||!matchMedia("(display-mode: standalone)").matches)&&<button className="native-track" onClick={()=>void fullscreen()}><span>{full?"Salir de pantalla completa":"Pantalla completa"}</span>{full?<PlayerGlyph name="contract" size={16}/>:<PlayerGlyph name="expand" size={16}/>}</button>}
          {canUsePiP&&<button type="button" className="native-track" onClick={()=>void webPictureInPicture()}><span>Ventana flotante</span><PlayerGlyph name="pip" size={16}/></button>}
        </> : webPanels[webTool.id]}
    </div>
  </aside>}
  {webPanels&&<div className="web-center-transport" inert={!!panel||!shown||loading}>{transport}</div>}
  <div className="cinema-bottom"><div className="cinema-seek">
  {onNextEpisode&&cue&&!panel&&!loading&&<NextEpisodeButton {...cue} running={!state.paused&&!state.waiting} rate={state.rate} ended={state.ended} onNext={onNextEpisode}/>}
  {skip&&!panel&&!loading&&<button className="skip-intro-button" onClick={()=>onSeek(skip.target)}>{skip.label}</button>}
  <NativeTimeline time={state.time} duration={state.duration}
  buffer={Math.max(0,state.buffer-state.time)} disabled={!state.duration} preview={previewFrame} seek={async value=>{if(valid())onSeek(value);}}/>
  <span className={webPanels?"web-time-pair":undefined}>{time(state.time)} <b>{webPanels&&state.duration?`−${time(state.duration-state.time)}`:`/ ${time(state.duration)}`}</b></span></div>
  {pauseEpisode?.name&&<p className="player-episode-name">{pauseEpisode.name}</p>}
  <div className="cinema-buttons">{webPanels?<><div className="web-inline-transport">{transport}</div><span className="cinema-spacer"/>{episodes}{webTools.map(({id,label,...tool})=>
    <button type="button" key={id} aria-label={label} title={label} aria-expanded={panel===id&&!panelClosing} onClick={e=>togglePanel(id,e.currentTarget)}>
      {"icon" in tool?<PlayerGlyph name={tool.icon as PlaybackSymbol}/>:<strong>{state.rate}×</strong>}
    </button>)}</>:<>{transport}{volumeButton}<input className="cinema-volume" style={{"--volume-width":1+(1-(state.muted?0:state.volume))*.11,"--volume":`${state.muted?0:state.volume*100}%`} as React.CSSProperties} aria-label="Volumen" type="range" min="0" max="1" step=".05" value={state.muted?0:state.volume} onChange={e=>{if(valid()){player.volume(Number(e.target.value));player.muted(false);}}}/><span className="cinema-spacer"/>{episodes}<button aria-label="Audio, subtítulos, calidad y fuentes" aria-expanded={panel==="settings"&&!panelClosing} onClick={e=>togglePanel("settings",e.currentTarget)}><PlayerGlyph name="options"/></button><button aria-label="Ventana flotante" onClick={async()=>{try{const v=root.current?.closest("dialog")?.querySelector("video");if(document.pictureInPictureElement)await document.exitPictureInPicture();else if(v&&document.pictureInPictureEnabled)await v.requestPictureInPicture();else setNotice("Ventana flotante no disponible en este navegador.");}catch{setNotice("La ventana flotante estará disponible cuando cargue el vídeo.");}}}><PlayerGlyph name="pip"/></button><button aria-label={full?"Salir de pantalla completa":"Pantalla completa"} onClick={()=>void fullscreen()}>{full?<PlayerGlyph name="contract"/>:<PlayerGlyph name="expand"/>}</button></>}</div>{notice&&<p role="status">{notice} <button type="button" aria-label="Cerrar aviso" onClick={()=>setNotice("")}>×</button></p>}</div>
 </div>;
}

