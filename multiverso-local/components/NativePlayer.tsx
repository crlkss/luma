"use client";
import {PlaybackGlyph,VolumeGlyph} from "./PlaybackGlyphs";
import {LiquidSwitch} from "./PrismaNavigation";
import {useCallback,useEffect,useLayoutEffect,useRef,useState,ComponentProps} from "react";
import {createPortal} from "react-dom";
import EpisodePicker from "./EpisodePicker";
import MenuSelect from "./MenuSelect";
import TrackList from "./TrackList";
import {readTrackSettings,resolveTrackSettings} from "./TrackSettings";
import { trackLabel, trackLanguage, matchesTrackLanguage } from "@/lib/track-language.cjs";
import { playbackSourceLabel } from "@/lib/luma/playback-labels";
import LumaRoomChat from "./LumaRoomChat";
import {ArrowLeft,Cast,ChevronRight,Settings2,RotateCcw,RotateCw,Maximize,Minimize,Minus,Square,PictureInPicture2,Gauge,AudioLines,Subtitles,Activity,ListVideo,X} from "lucide-react";
import NextEpisodeButton from "./NextEpisodeButton";
import {episodeCue,playbackSkip,usePauseEpisode,usePlaybackSegments} from "./playback-segments";
import PlaybackLoading, {useLoadingBack} from "./PlaybackLoading";
import {NativeTimeline,playbackTime} from "./NativeTimeline";
import type WebPlayer from "./Player";
import SubtitlePicker from "./SubtitlePicker";
import { compareSources, diversifySources, preferredRecoverySource, isNuveSource } from "@/lib/source-ranking";
import { releaseAudioHint } from "@/lib/language-search";
import {findSpanishSubtitle,isSpanishSubtitle,readSubtitle,type RemoteSubtitle,spanishTrack} from "./automatic-subtitles";
import {subtitleVtt} from "@/lib/subtitles";
import {preferredTrack,readSeriesTracks,saveSeriesTracks,trackPreference} from "./series-tracks";
import {usePartyPlayback} from "./WatchParty";
export default function NativePlayer({media,sources,profile,playKey,resume,onClose,onProgress,episodeProgress,onWeb,nextEpisode,onSelectEpisode,preferredSourceId,sourcesPending,nuvioProviders,party,onCast}:ComponentProps<typeof WebPlayer>&{onWeb:()=>void}){
 const [trackSettings]=useState(()=>readTrackSettings(profile));
 const [seriesTracks,setSeriesTracks]=useState(()=>readSeriesTracks(profile,playKey));
 const preferredAudio=resolveTrackSettings([seriesTracks.audioLanguage||seriesTracks.audio?.language||
   trackSettings.audio.find(code=>code!=="original")||trackSettings.audio[0]||""],media.originalLanguage)[0];
 const ranked = useRef([...sources].sort((a,b) => Number(b.id===preferredSourceId)-Number(a.id===preferredSourceId)||compareSources(a,b,media.type,1080,preferredAudio)));
 const providedSources=sources;
 const knownIds=new Set(ranked.current.map(source=>source.id));
 sources = [
   ...ranked.current.map(old => sources.find(s => s.id === old.id) || old),
   ...sources.filter(source=>!knownIds.has(source.id)),
 ];

 const bridge=(window as any).multiversoDesktop;
 const [engine,setEngine]=useState('tiramisu');
 const [state,setState]=useState<any>(()=>{
   const initial=bridge.initialState?.();
   return {pip:!!initial?.pip,fullscreen:!!initial?.fullscreen,phase:'resolving',time:resume};
 }),[index,setIndex]=useState(0),[retry,setRetry]=useState(0),[fileIdx,setFileIdx]=useState<number|undefined>(),[error,setError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null),latest=useRef<any>({time:resume}),lastSave=useRef(0),lastSavedPosition=useRef(""),queue=useRef(Promise.resolve()),resumeAt=useRef(resume),callback=useRef(onProgress);callback.current=onProgress;
 function save(){if(media.live)return queue.current;const s=latest.current;if(!(s.duration>0)||!Number.isFinite(s.time))return queue.current;const position=Math.max(0,Math.min(s.time,s.duration));const stamp=playKey+":"+Math.round(position)+":"+JSON.stringify(s.playbackFacts??null);if(lastSavedPosition.current===stamp)return queue.current;lastSavedPosition.current=stamp;const parts=playKey.split(':');const record={key:playKey,platform:media.platform,seconds:position,duration:s.duration,media,playback:s.playbackFacts,updatedAt:new Date().toISOString(),season:parts[2]?Number(parts[2]):undefined,episode:parts[3]?Number(parts[3]):undefined};callback.current?.(record);queue.current=queue.current.then(async()=>{const r=await fetch('/api/progress',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...record,profile}),keepalive:true});if(!r.ok)throw new Error('No se pudo guardar el progreso');}).catch(()=>{if(lastSavedPosition.current===stamp)lastSavedPosition.current='';});return queue.current;}
 const startupToken=useRef<string|undefined>(undefined);
 const closing=useRef(false);
 const episodeSwitch=useRef(false);
 const [switching,setSwitching]=useState(false);
 const [episodeError,setEpisodeError]=useState("");
 useLayoutEffect(()=>{
   const off=bridge.onState((value:any)=>{
     if(closing.current||!startupToken.current||value.startupToken!==startupToken.current)return;
     const newFacts=value.playbackFacts && latest.current.playbackFacts!==value.playbackFacts &&
       JSON.stringify(latest.current.playbackFacts)!==JSON.stringify(value.playbackFacts);
     latest.current=value;
     setState(value);
     if(newFacts||Date.now()-lastSave.current>5000||value.phase==="ended"){
       lastSave.current=Date.now();
       void save();
     }
   });
   const leave=()=>void save();
   window.addEventListener("pagehide",leave);
   return()=>{off();window.removeEventListener("pagehide",leave);void save();};
 },[]);
 const [, , seasonText,episodeText]=playKey.split(":");
 const seasonNumber=Number(seasonText),episodeNumber=Number(episodeText);
 const seasonInfo=media.seasons?.find(item=>item.season_number===seasonNumber);
 const previousSeason=media.seasons?.filter(item=>item.season_number>0&&item.season_number<seasonNumber&&item.episode_count>0)
   .sort((a,b)=>b.season_number-a.season_number)[0];
 const nextSeason=media.seasons?.filter(item=>item.season_number>seasonNumber&&item.episode_count>0)
   .sort((a,b)=>a.season_number-b.season_number)[0];
 const previousPoint=episodeNumber>1?{season:seasonNumber,episode:episodeNumber-1}:
   previousSeason?{season:previousSeason.season_number,episode:previousSeason.episode_count}:undefined;
 const nextPoint=nextEpisode?{season:nextEpisode.episode.season_number,episode:nextEpisode.episode.episode_number}:
   seasonInfo&&episodeNumber>=seasonInfo.episode_count&&nextSeason?{season:nextSeason.season_number,episode:1}:
   {season:seasonNumber,episode:episodeNumber+1};
 const failedSources=useRef(new Set<string>());
 const [manualSource,setManualSource]=useState(!!preferredSourceId);
 const automatic=!manualSource&&fileIdx===undefined&&engine!=='stream-server';
 const failedId=state.phase==='error'?(state.activeSourceId||sources[index]?.id):undefined;
 const failedSource=sources.find(source=>source.id===failedId);
 const remaining=failedId?sources.filter(source=>source.id!==failedId&&!failedSources.current.has(source.id)):[];
 const nextSource=preferredRecoverySource(remaining,failedSource);
 const nextSourceIndex=nextSource?sources.findIndex(source=>source.id===nextSource.id):-1;
 const failoverPending=state.phase==='error'&&nextSourceIndex<0&&sourcesPending;
 function startupCandidates(){
   const available=sources.filter(source=>!failedSources.current.has(source.id));
   return [...diversifySources(available.filter(source=>source.kind==="torrent")).slice(0,8),
     ...diversifySources(available.filter(source=>source.kind!=="torrent")).slice(0,8)];
 }
 useEffect(()=>{
   let active=true;
   const token=crypto.randomUUID();
   startupToken.current=token;
   setError('');
   const initial=bridge.initialState?.();
   const resolving={phase:'resolving',time:resumeAt.current,pip:!!initial?.pip,fullscreen:!!initial?.fullscreen};
   latest.current=resolving;
   setState(resolving);
   void bridge.play({engine,automatic,startupToken:token,sourcesPending:automatic&&sourcesPending,mediaId:media.id,
     ...(media.type==='tv'?{season:seasonNumber,episode:episodeNumber,previous:previousPoint,next:nextPoint}:{}),
     alternativeIds:startupCandidates().map(source=>source.id),
     source:{...sources[index],...(fileIdx!==undefined?{fileIdx}:{})},
     audioLanguage:preferredAudio,
     audioLanguages:resolveTrackSettings(trackSettings.audio,media.originalLanguage),
     originalLanguage:media.originalLanguage,
     startupSources:automatic?startupCandidates().filter(source=>source.id!==sources[index]?.id).slice(0,15):[],
     title:media.title,resume:resumeAt.current}).catch((error:Error)=>{if(active)setError(error.message);});
   return()=>{active=false;if(startupToken.current===token)startupToken.current=undefined;};
 },[index,retry,fileIdx,engine]);
 useEffect(()=>{
   if(startupToken.current){
     void bridge.startupSources?.({token:startupToken.current,sources:startupCandidates(),done:!sourcesPending})?.catch(()=>{});
   }
 },[providedSources,sourcesPending,automatic,index,retry]);
 useEffect(()=>{
   if(!failedId||nextSourceIndex<0)return;
   failedSources.current.add(failedId);
   if(Number.isFinite(latest.current.time))resumeAt.current=latest.current.time;
   void save();
   setManualSource(!!nextSource&&isNuveSource(nextSource));
   setFileIdx(undefined);
   setState({phase:'resolving'});
   if(nextSourceIndex===index)setRetry(value=>value+1);
   else setIndex(nextSourceIndex);
 },[failedId,nextSourceIndex,index,nextSource?.id]);
 function retryPlayback(){
   failedSources.current.clear();
   setManualSource(false);
   setFileIdx(undefined);
   setRetry(value=>value+1);
 }
 async function close(){
   if(closing.current)return;
   closing.current=true;
   void save();
   const stopped=bridge.stop();
   onClose();
   await stopped.catch(()=>{});
 }
 async function switchEpisode(open:()=>Promise<void>){
   if(episodeSwitch.current||closing.current)return;
   episodeSwitch.current=true;
   setSwitching(true);
   setEpisodeError("");
   void save();
   const before=latest.current;
   const resume=before.phase==="playing"&&!before.paused;
   if(resume)void bridge.command("pause",true,before.generation).catch(()=>{});
   try{await open();}
   catch(error){
     if(closing.current)return;
     if(resume)void bridge.command("pause",false,before.generation).catch(()=>{});
     setEpisodeError(error instanceof Error?error.message:"No se pudo abrir el episodio.");
   }finally{
     episodeSwitch.current=false;
     if(!closing.current)setSwitching(false);
   }
 }
 usePartyPlayback(party,playKey,()=>{
   const current=latest.current;
   return current.duration>0&&(!current.buffering||current.paused)&&!current.seeking?{seconds:current.time,paused:!!current.paused}:undefined;
 },clock=>{
   const current=latest.current;
   const changePause=!!current.paused!==clock.paused;
   const move=Math.abs(current.time-clock.seconds)>((changePause||clock.paused) ? .25 : .56);
   void (async()=>{
     if(changePause&&clock.paused)await bridge.command("pause",true,current.generation);
     if(move)await bridge.command("seek",clock.seconds,current.generation);
     if(changePause&&!clock.paused)await bridge.command("pause",false,current.generation);
   })().catch(()=>{});
 },state.paused);
 const control=(name:string,value?:any)=>bridge.command(name,value).catch((error:any)=>setError(error.message));
 const tracks:any[]=state.tracks||[];
 const [audioNotice,setAudioNotice]=useState("");
 const audioNoticeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 useEffect(()=>{
   setAudioNotice("");
   return ()=>clearTimeout(audioNoticeTimer.current);
 },[state.generation]);
 const audioChoiceVersion=useRef(0);
 const donorLookup=useRef<AbortController|null>(null);
 useEffect(()=>()=>donorLookup.current?.abort(),[state.generation]);
 const restored=useRef(new Map<string,string>());
 const manualSubtitleGeneration=useRef<number|undefined>(undefined);
 const subtitleLookup=useRef<AbortController|null>(null);
 const nextSubtitleVariant=useRef<{generation:number;candidate:RemoteSubtitle}|undefined>(undefined);
 function takeSubtitleControl(){
   manualSubtitleGeneration.current=state.generation;
   subtitleLookup.current?.abort();
   nextSubtitleVariant.current=undefined;
   void bridge.subtitlePin?.(state.generation)?.catch(()=>{});
 }
 function remember(patch:Parameters<typeof saveSeriesTracks>[2]){
   saveSeriesTracks(profile,playKey,patch);
   setSeriesTracks(current=>({...current,...patch}));
 }
 function chooseTrack(type:"audio"|"subtitle",track?:any){
   if(type==="audio"&&track){
     audioChoiceVersion.current++;
     donorLookup.current?.abort();
     void bridge.cancelAlternateAudio?.(state.generation)?.catch(()=>{});
     remember({audio:trackPreference(track),audioLanguage:trackLanguage(track.lang,track.title),externalAudio:!!track.external});
   }
   if(type==="subtitle"){
     takeSubtitleControl();
     remember({subtitle:track?{kind:"track",track:trackPreference(track)}:{kind:"off"}});
   }
   const id=track?.id??"no";
   restored.current.set(type,`${state.generation}:${id}`);
   void bridge.command(type,id,state.generation).catch((error:Error)=>setError(error.message));
 }
 useEffect(()=>{
   if(state.phase!=="playing"||!tracks.length)return;
   const apply=(type:"audio"|"subtitle",id:number|"no")=>{
     const key=`${state.generation}:${id}`;
     if(restored.current.get(type)===key)return;
     restored.current.set(type,key);
     void bridge.command(type,id).catch(()=>{if(restored.current.get(type)===key)restored.current.delete(type);});
   };
   const availableAudio=tracks.filter(track=>track.type==="audio");
   const savedTracks=seriesTracks.externalAudio?availableAudio.filter(track=>track.external):availableAudio;
   const embedded=availableAudio.find(track=>!track.external&&preferredAudio&&trackLanguage(track.lang,track.title)===preferredAudio);
   const audio=seriesTracks.audio?preferredTrack(savedTracks,seriesTracks.audio)??embedded:embedded;
   if(audio&&!audio.selected)apply("audio",audio.id);
 },[bridge,seriesTracks,preferredAudio,state.generation,state.phase,tracks]);
 const [panel,setPanel]=useState<'audio'|'subtitles'|'network'|'speed'|'episodes'|null>(null);
 const [subtitleSettings,setSubtitleSettings]=useState(false);
 const [audioPage,setAudioPage]=useState<"tracks"|"sync">("tracks");
 const [panelClosing,setPanelClosing]=useState(false);
 const inSubmenu=panel==="subtitles"&&subtitleSettings||panel==="audio"&&audioPage!=="tracks";
 const goBack=()=>{setSubtitleSettings(false);setAudioPage("tracks");};
 const panelTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>()=>{if(panelTimer.current)clearTimeout(panelTimer.current);},[]);
 function closePanel(){
   if(panelTimer.current)return;
   if(matchMedia("(prefers-reduced-motion: reduce)").matches){setPanel(null);return;}
   setPanelClosing(true);
   panelTimer.current=setTimeout(()=>{
     panelTimer.current=null;
     setPanel(null);
     setPanelClosing(false);
   },150);
 }
 const area=useRef<HTMLDivElement>(null);
 const menu=useRef<HTMLElement>(null);
 useEffect(()=>{
   if(!panel)return;
   const selector=inSubmenu?".subtitle-back":panel==="audio"||panel==="subtitles"?".track-menu-list button[aria-pressed=true],.track-menu-list button":".player-menu-heading button";
   const row=!inSubmenu?menu.current?.querySelector<HTMLElement>(".track-menu-list button[aria-pressed=true]"):undefined;
   (row??menu.current?.querySelector<HTMLElement>(selector))?.focus({preventScroll:true});
 },[panel,inSubmenu,audioPage,subtitleSettings]);
 const header=useRef<HTMLElement>(null);
 const windowGrip=useRef<HTMLDivElement>(null);
 const footer=useRef<HTMLElement>(null);
 const nextButton=useRef<HTMLButtonElement>(null);
 const [chrome,setChrome]=useState<HTMLElement|null>(null);
 useLayoutEffect(()=>{
   if(!bridge.controlsDrag)return;
   const overlay=window.open("about:blank","multiverso-player-controls-"+crypto.randomUUID());
   if(!overlay)return;
   const doc=overlay.document;
   doc.title="Controles de prisma.";
   doc.documentElement.lang="es";
   for(const node of [doc.documentElement,doc.body]){
     node.style.setProperty("background","transparent","important");
     node.style.margin="0";
     node.style.overflow="hidden";
   }
   for(const sheet of document.querySelectorAll<HTMLLinkElement|HTMLStyleElement>('link[rel="stylesheet"],style')){
     const copy=sheet.cloneNode(true) as HTMLLinkElement|HTMLStyleElement;
     if("href" in sheet&&"href" in copy)copy.href=sheet.href;
     doc.head.append(copy);
   }
   const mount=doc.createElement("div");
   doc.body.append(mount);
   setChrome(mount);
   return()=>overlay.close();
 },[bridge]);
 const [controlsAwake,setControlsAwake]=useState(true);
 const idle=useRef<ReturnType<typeof setTimeout>|null>(null);
 const wake=useCallback(()=>{
   setControlsAwake(true);
   if(idle.current)clearTimeout(idle.current);
   idle.current=setTimeout(()=>setControlsAwake(false),latest.current.pip?2300:1500);
 },[]);
 useEffect(()=>{
   wake();
   const unsubscribe=bridge.onPointerMove(wake);
   return()=>{unsubscribe();if(idle.current)clearTimeout(idle.current);};
 },[bridge,wake]);
 const subtitleReady=state.phase==='playing';
 const ready=!switching&&(subtitleReady||state.phase==='ended');
 const segments=usePlaybackSegments(playKey,state.duration,media);
 const cue=nextEpisode&&(subtitleReady||state.phase==="ended")?episodeCue(segments,state.time,state.duration,state.phase==="ended"):null;
 const skip=ready&&!cue?playbackSkip(segments,state.time,state.duration):null;
 const skipTo=skip?.target??null;
 const skipToRef=useRef<number|null>(skipTo);skipToRef.current=skipTo;
 useEffect(()=>bridge.onPipAction?.((action:string)=>{
   const target=action==='skip-intro'?skipToRef.current:null;
   if(target!==null)void bridge.command('seek',target,latest.current.generation).catch(()=>{});
 }),[bridge]);
 const nextVisible=!switching&&!panel&&(!!cue||skipTo!==null);
 const shareAttempt=useRef<number|null>(null);
 const preload=useRef<{generation:number;attempts:number;running:boolean;done:boolean}|null>(null);
 const playbackTick=Math.floor((state.time||0)/2);

 useEffect(()=>{
   if(!["tiramisu","http"].includes(state.engine)||media.type!=="tv"||!subtitleReady||state.paused||state.buffering||!(state.duration>0))return;
   const fraction=state.time/state.duration;
   if(state.engine==="tiramisu"&&fraction>=.65&&shareAttempt.current!==state.generation){
     shareAttempt.current=state.generation;
     void bridge.episodeShare?.(state.generation).catch(()=>{shareAttempt.current=null;});
   }
   if(!nextEpisode||state.time<Math.min(8,state.duration*.08)||!bridge.episodePreload||(state.cachedSeconds??0)<12)return;
   if(state.engine==="http"&&state.duration-state.time>75)return;
   if(preload.current?.generation!==state.generation){
     preload.current={generation:state.generation,attempts:0,running:false,done:false};
   }
   const job=preload.current;
   if(!job||job.running||job.done||job.attempts>=2)return;
   job.running=true;
   job.attempts++;
   const next=nextEpisode.episode;
   void nextEpisode.loadSources().then(async sources=>{
     const current=latest.current;
     if(!sources.length||current.generation!==job.generation||current.phase!=="playing"||current.buffering)return;
     const warmed=await bridge.episodePreload({
       generation:job.generation,title:media.title,season:next.season_number,
       episode:next.episode_number,sources:sources.filter(source=>state.engine==="tiramisu"?source.kind==="torrent":source.kind!=="torrent").slice(0,2),

     });
     if(typeof warmed==="string"){
       job.done=true;
       nextEpisode.markPrepared(warmed);
     }
   }).catch(()=>{}).finally(()=>{job.running=false;});
 },[state.engine,state.generation,state.duration,state.paused,state.buffering,state.cachedSeconds,subtitleReady,playbackTick,nextEpisode,bridge,media.title,media.type,preferredAudio,seriesTracks.externalAudio]);

 useEffect(()=>{
   if(state.buffering)void bridge.episodePausePreload?.().catch(()=>{});
 },[state.buffering,bridge]);
 const terminalError=(state.phase==="error"&&nextSourceIndex<0&&!failoverPending)||state.phase==="closed";
 const pauseCard=!switching&&state.phase==='playing'&&!!state.paused&&!controlsAwake&&!state.buffering&&!panel;
 const starting=switching||(!ready&&state.phase!=="files"&&state.phase!=="closed"&&
   !terminalError);
 useLayoutEffect(()=>{
   const node=dialog.current;
   if(!node)return;
   if(state.pip&&!starting){if(node.open)node.close();}
   else if(!node.open){node.showModal();if(!state.pip)node.focus({preventScroll:true});}
 },[starting,state.pip]);
 const showControls=state.pip
   ?controlsAwake||starting||!ready||!!state.paused||!!state.buffering||!!panel
   :!starting&&!pauseCard&&(controlsAwake||!ready||!!state.paused||!!state.buffering||!!panel);
 const [, , season, episode]=playKey.split(":");
 const pauseEpisode=usePauseEpisode(ready,playKey,media.playbackEpisode);
 useEffect(()=>{
   if(!Number.isInteger(state.generation))return;
   const card={generation:state.generation,visible:pauseCard,title:media.title,
     season:media.type==="tv"&&season?`Temporada ${season}`:"",
     episode:episode?`Episodio ${episode}${pauseEpisode?.name?": "+pauseEpisode.name:""}`:"",
     overview:pauseEpisode?.overview||media.overview,
     instant:matchMedia("(prefers-reduced-motion: reduce)").matches};
   void bridge.pauseCard(card).catch(()=>{});
 },[bridge,state.generation,pauseCard,media.title,media.type,media.overview,season,episode,pauseEpisode]);

 useEffect(()=>{wake();},[ready,state.paused,state.fullscreen,panel,wake]);
 useLayoutEffect(()=>{
   const video=area.current;
   if(!video)return;
   const controlBar=footer.current;
   const surface=controlBar?.closest<HTMLElement>(".cinema-player");
   const bars=[header.current,controlBar].filter((node):node is HTMLElement=>!!node);
   const panelNode=!starting?menu.current:null;
   const read=(control:HTMLElement)=>{
     const r=control.getBoundingClientRect();
     return {x:r.x,y:r.y,width:r.width,height:r.height};
   };
   const update=()=>{
     if(surface&&controlBar){
       const height=controlBar.offsetHeight+"px";
       if(surface.style.getPropertyValue("--native-controls-height")!==height)surface.style.setProperty("--native-controls-height",height);
     }
     const bounds=video.getBoundingClientRect();
     const box=bounds.width&&bounds.height?bounds:{x:0,y:0,width:document.documentElement.clientWidth,height:window.innerHeight};
     const cuts:(ReturnType<typeof read>&{radius?:number})[]=panelNode&&!chrome?[{...read(panelNode),radius:16}]:[];
     if(!chrome&&showControls)cuts.push(...bars.map(read));
     if(!chrome&&nextVisible&&nextButton.current)cuts.push(read(nextButton.current));
     const targets=chrome&&showControls?bars.map(bar=>({
       x:bar.offsetLeft,y:bar.offsetTop,width:bar.offsetWidth,height:bar.offsetHeight,
     })):[];
     if(chrome&&windowGrip.current)targets.unshift(read(windowGrip.current));
     if(chrome&&nextVisible&&nextButton.current)targets.push(read(nextButton.current));
     if(chrome&&panelNode)targets.push(read(panelNode));
     for(const item of surface?.querySelectorAll<HTMLElement>(".luma-room-tools,.luma-room-panel,.luma-room-notice")??[]){
       const rect=read(item);
       if(!rect.width||!rect.height)continue;
       if(chrome)targets.push(rect);else cuts.push({...rect,radius:10});
     }
     void bridge.bounds({x:box.x,y:box.y,width:box.width,height:box.height,
       visible:ready,covers:cuts,overlay:!!chrome,videoInput:ready&&!panel,targets}).catch(()=>{});
   };
   let frame=0;
   const until=performance.now()+300;
   const align=(now:number)=>{
     update();
     if(now<until)frame=requestAnimationFrame(align);
   };
   if(panelNode)frame=requestAnimationFrame(align);
   const observer=new ResizeObserver(update);
   observer.observe(video);
   for(const control of bars)observer.observe(control);
   if(panelNode)observer.observe(panelNode);
   if(nextButton.current)observer.observe(nextButton.current);
   const chatSurface=surface?.querySelector(".luma-room-chat");
   if(chatSurface)observer.observe(chatSurface);
   const chatChanges=new MutationObserver(update);
   if(chatSurface)chatChanges.observe(chatSurface,{childList:true,subtree:true});
   window.addEventListener('resize',update);
   chrome?.ownerDocument.defaultView?.addEventListener('resize',update);
   update();
   return()=>{
     cancelAnimationFrame(frame);
     observer.disconnect();
     chatChanges.disconnect();
     window.removeEventListener('resize',update);
     chrome?.ownerDocument.defaultView?.removeEventListener('resize',update);
   };
 },[bridge,chrome,panel,ready,showControls,nextVisible,!!cue,state.fullscreen,state.pip,starting,panelClosing,subtitleSettings,audioPage,party?.room.host]);


 const toggle=(name:typeof panel)=>{
   if(panel===name){closePanel();return;}
   if(panelTimer.current)clearTimeout(panelTimer.current);
   panelTimer.current=null;
   setPanelClosing(false);
   setSubtitleSettings(false);
   setAudioPage("tracks");
   setPanel(name);
 };
 const changeSource=(n:number)=>{
   if(Number.isFinite(latest.current.time))resumeAt.current=latest.current.time;
   void save();
   failedSources.current.clear();
   setManualSource(true);
   setFileIdx(undefined);
   if(n===index)setRetry(value=>value+1);
   else setIndex(n);
 };
 const activeSourceIndex=state.activeSourceId?sources.findIndex(source=>source.id===state.activeSourceId):index;
 const activeSource=sources[activeSourceIndex]||sources[index];
 const networkRows=[
   ["Fuente del vídeo",activeSource?.kind==="torrent"?"P2P":activeSource?"HTTP / HTTPS":"—"],
   ["Pares conectados",state.network?.peers??"—"],
   ["Velocidad",Number.isFinite(state.network?.speed)?(state.network.speed/1048576).toFixed(1)+" MB/s":"—"],
   ["Vídeo en búfer",Number.isFinite(state.cachedSeconds)?Math.round(state.cachedSeconds)+" s":"—"],
 ];

 const playerClass=`cinema-player native-cinema floating-player ${showControls?"show-controls":"hide-controls"}${starting?" is-starting":""}`;
 const releaseDrag=()=>void bridge.controlsDrag(false).catch(()=>{});
 const controls=<>
 {!state.pip&&!state.fullscreen&&bridge.windowDrag&&<div ref={windowGrip} className="playback-window-grip"
   onPointerDown={event=>{
     if(event.button!==0)return;
     event.currentTarget.setPointerCapture(event.pointerId);
     void bridge.windowDrag("start");
   }}
   onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))void bridge.windowDrag("move");}}
   onLostPointerCapture={()=>void bridge.windowDrag("end")}
   onDoubleClick={()=>void bridge.windowAction("maximize")}/>}
 {state.pip&&<button type="button" className="pip-drag-handle" aria-label="Arrastrar ventana flotante" title="Arrastra para mover la ventana"
   onPointerDown={event=>{
     if(event.button!==0||!bridge.pipDrag)return;
     event.currentTarget.setPointerCapture(event.pointerId);
     void bridge.pipDrag("start").catch(()=>{});
   }} onPointerMove={event=>{
     if(event.currentTarget.hasPointerCapture(event.pointerId))void bridge.pipDrag("move").catch(()=>{});
   }} onLostPointerCapture={()=>void bridge.pipDrag?.("end")?.catch(()=>{})}><span/></button>}
 {state.pip&&<button className="pip-restore" aria-label="Volver al reproductor" title="Volver al reproductor" onClick={()=>void control("pip")}><Maximize size={15}/></button>}
 {state.pip&&starting&&<PlaybackLoading/>}
 {state.pip&&!starting&&(terminalError||episodeError)&&<div className="pip-loading-indicator" role="status">
   {episodeError||"No se pudo cargar"}
   {terminalError&&!starting&&<button type="button" onClick={retryPlayback}>Reintentar</button>}
 </div>}
 {cue&&nextEpisode&&panel!=="episodes"&&<NextEpisodeButton buttonRef={nextButton} {...cue} rate={state.speed??1} hidden={!!panel||switching}
   running={!switching&&!state.paused&&!state.buffering&&!state.seeking} ended={state.phase==="ended"}
   onNext={()=>switchEpisode(nextEpisode.play)}/>}
 {skipTo!==null&&nextVisible&&<button ref={nextButton} className="skip-intro-button" title={skip?.label+" · F8"} onClick={()=>void control("seek",skipTo)}><span>{skip?.label}</span><kbd>F8</kbd></button>}
 <header ref={header} className="native-header">
   <button aria-label="Volver a la biblioteca" onClick={()=>void close()}><ArrowLeft size={17} strokeWidth={1.9}/></button>
   <div><h2>{media.title}</h2>{media.type==="tv"&&episode&&<small>Temporada {season} · Episodio {episode}</small>}</div>
   {onCast&&<button type="button" aria-label="Transmitir a Luma" title="Transmitir a Luma"
     onClick={()=>onCast(()=>latest.current.time??resume,()=>{void close();})}><Cast size={19}/></button>}
   <button aria-label="Conexión y fuentes" title="Conexión y fuentes" aria-pressed={panel==="network"} onClick={()=>toggle("network")}><Activity size={20}/></button>
   {!state.pip&&!state.fullscreen&&bridge.windowAction&&<span className="playback-window-actions">
     <button type="button" aria-label="Minimizar ventana" title="Minimizar" onClick={()=>void bridge.windowAction("minimize")}><Minus size={16}/></button>
     <button type="button" aria-label="Maximizar o restaurar ventana" title="Maximizar o restaurar" onClick={()=>void bridge.windowAction("maximize")}><Square size={13}/></button>
   </span>}
 </header>
 <footer ref={footer} className="native-controls">
  <NativeTimeline key={state.generation} time={state.time} duration={state.duration} buffer={state.cachedSeconds} disabled={!ready} preview={value=>bridge.timelineFrame?.(state.generation,value)??Promise.resolve(undefined)} seek={value=>bridge.command('seek',value).catch((error:Error)=>{setError(error.message);throw error;})}/>
  {pauseEpisode?.name&&<p className="player-episode-name">{pauseEpisode.name}</p>}
  <div className="native-control-row">
    <button disabled={!ready} aria-label={state.paused?'Reproducir':'Pausar'} onClick={()=>control('pause')}>{<PlaybackGlyph paused={!!state.paused}/>}</button>
    <button disabled={!ready} aria-label="Retroceder 10 segundos" onClick={()=>control('seek',Math.max(0,(state.time||0)-10))}><RotateCcw/><small>10</small></button>
    <button disabled={!ready} aria-label="Avanzar 10 segundos" onClick={()=>control('seek',(state.time||0)+10)}><RotateCw/><small>10</small></button>
    <button disabled={!ready} aria-label={state.muted?"Activar sonido":"Silenciar"} onClick={()=>control('mute')}><VolumeGlyph level={state.muted?0:(state.volume??100)/100}/></button>
    <input className="native-volume" style={{"--volume-width":1+(1-(state.muted?0:(state.volume??100)/100))*.11,"--volume":`${state.muted?0:state.volume??100}%`} as React.CSSProperties} disabled={!ready} aria-label="Volumen" type="range" min="0" max="100" value={state.muted?0:(state.volume??100)} onChange={e=>{if(state.muted)void control("mute");void control('volume',e.currentTarget.valueAsNumber);}}/>
    <span className="floating-time">{playbackTime(state.time)} <span>/ {playbackTime(state.duration)}</span></span>
    <span className="native-buffer-label" role="status">{ready&&(episodeError||error)?episodeError||error:state.buffering?'Cargando…':audioNotice}</span>
    <button disabled={!ready} aria-label="Opciones de reproducción" title="Opciones de reproducción" aria-pressed={panel==='speed'} onClick={()=>toggle('speed')}><Gauge/><span>{state.speed??1}×</span></button>
    {onSelectEpisode&&episode&&<button disabled={starting} aria-label="Temporadas y episodios" title="Temporadas y episodios" aria-expanded={panel==="episodes"} onClick={()=>toggle("episodes")}><ListVideo/></button>}
    <button disabled={!ready} aria-label="Audio" title="Audio" aria-pressed={panel==='audio'} onClick={()=>toggle('audio')}><AudioLines/></button>
    <button disabled={!ready} aria-label="Subtítulos" title="Subtítulos" aria-pressed={panel==='subtitles'} onClick={()=>toggle('subtitles')}><Subtitles/></button>
    <button disabled={!ready} aria-label={state.pip?"Restaurar ventana":"Ventana flotante"} title={state.pip?"Restaurar ventana":"Ventana flotante"} onClick={()=>control('pip')}>{state.pip?<Maximize/>:<PictureInPicture2/>}</button>
    <button aria-label={state.fullscreen?"Salir de pantalla completa":"Pantalla completa"} onClick={()=>control('fullscreen')}>{state.fullscreen?<Minimize/>:<Maximize/>}</button>
  </div>
 </footer>
 </>;
 const subtitleTracks=tracks.filter(track=>track.type==="sub");
 const audioTracks=tracks.filter(track=>track.type==="audio");
 const originalLanguage=trackLanguage(media.originalLanguage);
 const savedAudioLanguage=trackLanguage(seriesTracks.audioLanguage||seriesTracks.audio?.language);
 const priorityAudio=resolveTrackSettings(trackSettings.audio,media.originalLanguage);
 const searchAudioLanguages=[...new Set([...priorityAudio,savedAudioLanguage])].filter(code=>code!=='und');
 const missingAudio=[...new Set([...searchAudioLanguages,'es-419','es-ES','es','en',originalLanguage])]
   .filter(code=>code!=="und"&&!audioTracks.some(track=>{
     const language=trackLanguage(track.lang,track.title);
     return code==="es-419"?language===code:matchesTrackLanguage(code,language);
   }));
 const alternateSources=sources.filter(source=>source.kind==="torrent"
   ?source.infoHash&&source.infoHash!==(state.activeSourceHash||activeSource?.infoHash)
   :source.url&&source.url!==activeSource?.url);
 const httpSources=alternateSources.filter(source=>source.kind!=="torrent");
 const [httpOnly,setHttpOnly]=useState(false);
 const [audioSearch,setAudioSearch]=useState<{generation:number;language:string}>();
 const audioRequest=useRef<{generation:number;language:string}|undefined>(undefined);
 const [audioSearchError,setAudioSearchError]=useState("");
 const searching=!!audioSearch&&audioSearch.generation===state.generation;
 useEffect(()=>{setAudioSearchError("");},[state.generation]);
 function rankAudioSources(candidates:typeof sources,language:string,limit=24){
   const ordered=candidates.map(source=>({...source,audioScore:releaseAudioHint(source,language)})).sort((a,b)=>
     b.audioScore-a.audioScore||compareSources(a,b,media.type,1080,language));
   const peers=ordered.filter(source=>source.kind==="torrent");
   const direct=ordered.filter(source=>source.kind!=="torrent");
   const reserved=Math.min(direct.length,Math.max(1,Math.floor(limit/6)));
   const primary=peers.slice(0,limit-reserved);
   return [...primary,...direct.slice(0,limit-primary.length)];
 }
 async function findAudio(language:string){
   if(!language||audioRequest.current?.generation===state.generation||!bridge.alternateAudio)return false;
   const generation=state.generation;
   const request={generation,language};
   audioRequest.current=request;
   setAudioSearch(request);
   setAudioSearchError("");
   const choiceVersion=audioChoiceVersion.current;
   try{
     const directOnly=httpOnly;
     if(directOnly&&!httpSources.length){setAudioSearchError("Este episodio no tiene otra fuente HTTP disponible.");return false;}
     const supplement=!directOnly&&!!bridge.audioSourceBatch&&(!alternateSources.length||language!==preferredAudio||
       language===preferredAudio&&!alternateSources.some(source=>releaseAudioHint(source,language)>=2));
     const candidates=rankAudioSources(directOnly?httpSources:alternateSources,language);
     const pending=bridge.alternateAudio(generation,language,candidates,false,supplement,directOnly);
     if(supplement){
       const controller=new AbortController();
       donorLookup.current=controller;
       const deadline=AbortSignal.any([controller.signal,AbortSignal.timeout(1800)]);
       void fetch("/api/resolve",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/x-ndjson"},
         body:JSON.stringify({key:playKey,type:media.type,imdb:media.imdb,title:media.title,year:Number(media.year)||undefined,alternateTitles:media.originalTitle?[media.originalTitle]:undefined,preferredLanguage:language,
           ...(media.type==="tv"?{season:seasonNumber,episode:episodeNumber}:{})}),signal:deadline})
         .then(async response=>{
           if(!response.ok||!response.body)return [];
           const reader=response.body.getReader(),decoder=new TextDecoder();
           let buffer="",found:typeof sources=[];
           try{
             while(true){
               const part=await reader.read();
               if(part.done)break;
               buffer+=decoder.decode(part.value,{stream:true});
               const lines=buffer.split("\n");
               buffer=lines.pop()||"";
               for(const line of lines)if(line){const update=JSON.parse(line);if(update.sources?.length)found=update.sources;}
               if(found.filter(source=>releaseAudioHint(source,language)>=2&&(source.seeders||0)>0).length>=2)break;
             }
           }catch{/* Keep partial results when the request budget expires. */}
           finally{await reader.cancel().catch(()=>{});}
           return found;
         }).catch(()=>[])
       .then(more=>{
         if(latest.current.generation!==generation||choiceVersion!==audioChoiceVersion.current||controller.signal.aborted)return;
         const known=new Set(candidates.map(source=>source.url+":"+source.fileIdx));
         const extra=more.filter((source:typeof sources[number])=>(source.kind==="torrent"?
           source.infoHash!==(latest.current.activeSourceHash||sources[index]?.infoHash):source.url!==sources[index]?.url)
           &&!known.has(source.url+":"+source.fileIdx));
         return bridge.audioSourceBatch(generation,language,rankAudioSources(extra,language,8));
       }).catch(()=>{});
     }
     const result=await pending;
     if(latest.current.generation!==generation)return false;
     if(result?.retry){
       if(choiceVersion===audioChoiceVersion.current)setAudioSearchError('Espera a que el vídeo vuelva a reproducirse y vuelve a buscar.');
       return false;
     }
     if(!result?.added)return false;
     if(choiceVersion===audioChoiceVersion.current){
       await bridge.command("audio",result.id,generation);
       if(latest.current.generation!==generation||choiceVersion!==audioChoiceVersion.current)return false;
       remember({audioLanguage:language,externalAudio:!result.included,audio:{language:result.language.toLowerCase(),label:"",codec:"",forced:false,hearingImpaired:false}});
       restored.current.set("audio",`${generation}:${result.id}`);
       if(!result.included){
         setAudioNotice(trackLabel(result.language)+(result.transport==="http"?" · Audio externo HTTP/HTTPS":" · Audio externo"));
         clearTimeout(audioNoticeTimer.current);
         audioNoticeTimer.current=setTimeout(()=>setAudioNotice(""),3500);
       }
     }
     return true;
   }catch(error){
     if(latest.current.generation===generation)setAudioSearchError((error as Error).message.replace(/^.*?Error: /,"").replace(/^Error: /,""));
     return false;
   }finally{
     if(audioRequest.current===request){
       audioRequest.current=undefined;
       donorLookup.current?.abort();
       donorLookup.current=null;
     }
     setAudioSearch(current=>current===request?undefined:current);
   }
 }

 const [subtitleSearching,setSubtitleSearching]=useState(false);
 const [subtitleSearchMessage,setSubtitleSearchMessage]=useState('');
 const savedSubtitle=seriesTracks.subtitle;
 const preferredSubtitleLanguage=trackLanguage(savedSubtitle?.kind==='track'?savedSubtitle.track.language:savedSubtitle?.kind==='opensubtitles'?savedSubtitle.language:undefined);
 const subtitlePreferences=preferredSubtitleLanguage!=="und"?[preferredSubtitleLanguage]:
   [...new Set([...(preferredAudio?[preferredAudio]:[]),...resolveTrackSettings(trackSettings.subtitles,media.originalLanguage)])];
 const spanishPreference=isSpanishSubtitle(preferredSubtitleLanguage)?preferredSubtitleLanguage:
   resolveTrackSettings(trackSettings.subtitles,media.originalLanguage).find(code=>isSpanishSubtitle(code))||"es-419";
 const savedSpanishTrack=savedSubtitle?.kind==="track"&&isSpanishSubtitle(savedSubtitle.track.language)?
   preferredTrack(subtitleTracks,savedSubtitle.track):undefined;
 const automaticSpanish=savedSpanishTrack||spanishTrack(subtitleTracks,spanishPreference);
 const spanishId=automaticSpanish?.id;
 const manualSubtitle=state.generation!==undefined&&manualSubtitleGeneration.current===state.generation;
 const [remoteExhausted,setRemoteExhausted]=useState<number>();
 function resumeAutomaticSubtitles(){
   if(!manualSubtitle)return;
   manualSubtitleGeneration.current=undefined;
   setRemoteExhausted(undefined);
   donorAttempt.current=undefined;
   void bridge.subtitlePin?.(state.generation,false)?.catch(()=>{});
   remember({subtitle:undefined});
 }
 const donorAttempt=useRef<{generation:number;sourceIds:Set<string>;runs:number;pending:boolean}|undefined>(undefined);
 const [donorRevision,settleDonor]=useState(0);
 useEffect(()=>{
   if(!subtitleReady||manualSubtitle||spanishId===undefined||automaticSpanish?.selected)return;
   void bridge.command("subtitle",spanishId,state.generation).catch(()=>{});
 },[bridge,subtitleReady,state.generation,manualSubtitle,spanishId,automaticSpanish?.selected]);
 useEffect(()=>{
   const generation=state.generation;
   if(!subtitleReady||generation===undefined||manualSubtitle||spanishId!==undefined)return;
   const run=new AbortController();
   subtitleLookup.current=run;
   const savedId=savedSubtitle?.kind==="opensubtitles"&&savedSubtitle.episodeKey===playKey?savedSubtitle.id:undefined;
   async function load(){
     const result=await findSpanishSubtitle({imdb:media.imdb,playKey,moviehash:state.subtitleMovieHash,
       preferred:spanishPreference,name:activeSource?.name,savedId,signal:run.signal}).catch(()=>undefined);
     if(run.signal.aborted||latest.current.generation!==generation||manualSubtitleGeneration.current===generation)return;
     if(result){
       const {text,candidate,alternative}=result;
       nextSubtitleVariant.current=alternative?{generation,candidate:alternative}:undefined;
       try{
         await bridge.subtitle(text,candidate.release||trackLabel(candidate.language),candidate.language,generation,true,
           {automatic:true,fps:candidate.fps,hashMatch:candidate.hashMatch});
         return;
       }catch{if(run.signal.aborted)return;}
     }
     setRemoteExhausted(generation);
   }
   void load();
   return ()=>run.abort();
 },[bridge,playKey,media.imdb,state.generation,state.subtitleMovieHash,activeSource?.name,subtitleReady,manualSubtitle,spanishId,spanishPreference,savedSubtitle]);
 const donorReady=!state.buffering&&!state.seeking&&state.duration>0;
 useEffect(()=>{
   const generation=state.generation;
   if(!subtitleReady||generation===undefined||remoteExhausted!==generation||manualSubtitle||spanishId!==undefined||
      searching||subtitleSearching||!donorReady||!alternateSources.length||!bridge.alternateSubtitles)return;
   const previous=donorAttempt.current;
   const attempt=previous&&previous.generation===generation?previous:{generation,sourceIds:new Set<string>(),runs:0,pending:false};
   donorAttempt.current=attempt;
   if(attempt.pending||attempt.runs>=2)return;
   const available=alternateSources.filter(source=>!attempt.sourceIds.has(source.id));
   if(!available.length||attempt.runs>0&&sourcesPending)return;
   const candidates=rankAudioSources(available,"es");
   for(const source of candidates)attempt.sourceIds.add(source.id);
   attempt.runs++;
   attempt.pending=true;
   void bridge.alternateSubtitles({generation,language:"es",sources:candidates,automatic:true})
     .then((result:{added:boolean;interrupted?:boolean})=>{
       if(result.added)attempt.runs=2;
       if(result.interrupted)for(const source of candidates)attempt.sourceIds.delete(source.id);
     }).catch(()=>{}).finally(()=>{
       attempt.pending=false;
       if(latest.current.generation===generation)settleDonor(revision=>revision+1);
     });
 },[bridge,state.generation,subtitleReady,remoteExhausted,manualSubtitle,spanishId,searching,subtitleSearching,
   donorReady,alternateSources.length,sourcesPending,donorRevision]);
 const [autoSync,setAutoSync]=useState(()=>localStorage.getItem("multiverso:auto-subtitle-sync")!=="off");
 useEffect(()=>{
   void bridge.subtitleSyncEnabled?.(autoSync).catch(()=>{});
   return()=>{void bridge.subtitleSyncEnabled?.(false).catch(()=>{});};
 },[autoSync,bridge]);
 async function findSubtitles(language:string){
   if(!language||subtitleSearching||searching)return;
   const generation=state.generation;
   takeSubtitleControl();
   setSubtitleSearching(true);setSubtitleSearchMessage('');
   try{
     if(httpOnly&&!httpSources.length){setSubtitleSearchMessage("Este episodio no tiene otra fuente HTTP disponible.");return;}
     const result=await bridge.alternateSubtitles({generation,language,sources:rankAudioSources(httpOnly?httpSources:alternateSources,language)});
     if(latest.current.generation!==generation)return;
     if(result.added){
       remember({subtitle:{kind:'track',track:{language:result.language,label:'',codec:'',forced:false,hearingImpaired:false}}});
       setSubtitleSearchMessage(trackLabel(result.language)+(result.transport==="http"?" · Subtítulo externo HTTP/HTTPS":" · Subtítulo externo"));
     }else setSubtitleSearchMessage('Estas fuentes no entregaron un subtítulo sincronizado. Puedes buscar en OpenSubtitles.');
   }catch(error){if(latest.current.generation===generation)setSubtitleSearchMessage((error as Error).message);}
   finally{setSubtitleSearching(false);}
 }
 function adjustSubtitles(delta:number){
   const seconds=Math.max(-60,Math.min(60,(latest.current.subDelay||0)+delta));
   void control("subDelay",Math.round(seconds*10)/10);
 }
 const [syncing,setSyncing]=useState(false);
 const [syncStatus,setSyncStatus]=useState("");
 const [syncSeconds,setSyncSeconds]=useState(0);
 useEffect(()=>{
   if(!syncing)return;
   const began=performance.now();
   const timer=setInterval(()=>setSyncSeconds(Math.floor((performance.now()-began)/1000)),250);
   return()=>clearInterval(timer);
 },[syncing]);
 const syncAttempt=useRef({key:"",count:0,position:0,done:false,nextPosition:0});
 const syncPending=useRef(false);
 const syncFollow=useRef<string|undefined>(undefined);
 const syncRun=useRef<AbortController|null>(null);
 const selectedSubtitle=subtitleTracks.find(track=>track.selected);
 const selectedAudio=tracks.find(track=>track.type==="audio"&&track.selected);
 const trackSyncKey=`${state.generation}:${selectedAudio?.id}:${selectedSubtitle?.id}`;
 const seekRevision=state.subtitleSeekRevision||0;
 const syncKey=`${trackSyncKey}:${seekRevision}`;
 const canSync=!!selectedSubtitle&&(selectedSubtitle.external||
   /^(ass|ssa|subrip|srt|webvtt|mov_text|text)$/i.test(selectedSubtitle.codec||""));

 async function syncSubtitles(automatic=false){
   if(!bridge.subtitleSync||syncPending.current||!canSync)return;
   const generation=state.generation;
   if(syncAttempt.current.key!==syncKey)syncAttempt.current={key:syncKey,count:0,position:0,done:false,nextPosition:0};
   const attempt=syncAttempt.current;
   attempt.position=latest.current.time;
   const run=new AbortController();
   syncRun.current=run;
   syncPending.current=true;
   setSyncing(true);
   setSyncSeconds(0);
   setSyncStatus("");
   try{
     let result=await bridge.subtitleSync(generation,automatic);
     const retryUntil=performance.now()+12000;
     while(!automatic&&result.status==="retry"&&performance.now()<retryUntil&&!run.signal.aborted){
       setSyncStatus(result.reason==="busy"?"En cola para sincronizar…":"Se reintentará cuando el vídeo se estabilice.");
       await new Promise(resolve=>setTimeout(resolve,650));
       if(run.signal.aborted)break;
       setSyncStatus("");
       result=await bridge.subtitleSync(generation,automatic);
     }
     const fallback=nextSubtitleVariant.current;
     if(!run.signal.aborted&&result.status==="uncertain"&&fallback&&fallback.generation===generation&&bridge.subtitleVariants&&
       manualSubtitleGeneration.current!==generation){
       nextSubtitleVariant.current=undefined;
       const {candidate}=fallback;
       const signal=AbortSignal.any([run.signal,AbortSignal.timeout(4200)]);
       const text=await readSubtitle(candidate,signal).catch(()=>undefined);
       if(text&&!run.signal.aborted&&manualSubtitleGeneration.current!==generation){
         await bridge.subtitleVariants(generation,[{text,language:candidate.language,title:candidate.release||trackLabel(candidate.language),
           fps:candidate.fps,hashMatch:candidate.hashMatch}]);
         if(!run.signal.aborted)result=await bridge.subtitleSync(generation,automatic);
       }
     }
     if(run.signal.aborted)return;
     const current=latest.current.tracks||[];
     if(latest.current.generation!==generation||(latest.current.subtitleSeekRevision||0)!==seekRevision||
       current.find((track:any)=>track.type==="audio"&&track.selected)?.id!==selectedAudio?.id||
       !["replaced","selected"].includes(result.status)&&current.find((track:any)=>track.type==="sub"&&track.selected)?.id!==selectedSubtitle?.id)return;
     if(result.status!=="retry"||!result.reason)attempt.count++;
     if(["applied","aligned","replaced","selected"].includes(result.status))syncFollow.current=trackSyncKey;
     const retryUnavailable=automatic&&attempt.count<=2&&
       (result.status==="unavailable"||result.status==="uncertain"&&["no-dialogue","insufficient-evidence","sparse-dialogue","missing-local-cues","ambiguous"].includes(result.reason));
     const awaitSegment=autoSync&&result.reason==="edition-mismatch";
     const followDialogue=autoSync&&result.scope==="current-fragment";
     attempt.nextPosition=followDialogue?latest.current.time+(result.confidenceState==="locked"?90:32):
       awaitSegment?latest.current.time+32:retryUnavailable?attempt.position+8:0;
     if(followDialogue||awaitSegment)attempt.count=0;
     attempt.done=!followDialogue&&!awaitSegment&&!retryUnavailable&&!["retry","deferred","cancelled"].includes(result.status);
     if(result.status==="applied"||result.status==="replaced"){
       const rate=result.scale&&Math.abs(result.scale-1)>.0001?` · ${result.scale.toFixed(4)}×`:"";
       const confirmation=result.confidenceState==="provisional"?"Ajuste de este tramo en verificación":
         result.scope==="current-fragment"?"Sincronizados con este tramo":"Subtítulos sincronizados";
       setSyncStatus(`${confirmation} (${result.offset>0?"+":""}${result.offset.toFixed(1)} s${rate}).`);
     }else if(result.status==="uncertain"){
       setSyncStatus(retryUnavailable&&syncFollow.current===trackSyncKey?"Se conserva el ajuste mientras se verifica este tramo.":
         result.reason==="no-dialogue"?"Espera a que haya más diálogo y vuelve a sincronizar.":
         result.reason==="missing-local-cues"?"Esta variante tiene pocas líneas en este tramo. Prueba otra variante.":
         result.reason==="sparse-dialogue"?"Encontré pocas frases para confirmar el desfase. Puedes reintentar cuando siga el diálogo.":
         result.reason==="ambiguous"?"Hay dos desfases posibles. Se conserva el ajuste actual.":
         result.reason==="edition-mismatch"?"Este tramo parece tener otro corte. Se conserva el ajuste hasta confirmarlo.":
         result.reason==="playback-speed"?"Vuelve a velocidad 1× para sincronizar.":
         "No pude confirmar el desfase de esta variante. Se conserva el ajuste actual.");
     }else if(!automatic)setSyncStatus(({
       aligned:"Los subtítulos ya están alineados.",
       unsupported:"Esta pista no se puede analizar. Prueba un archivo SRT o VTT.",
       retry:"La reproducción sigue inestable. Puedes reintentar o ajustar el desfase manualmente.",
       unavailable:"No pude analizar este tramo. Reintenta con el vídeo en marcha y diálogo audible.",
       resume:"Reanuda el vídeo y vuelve a sincronizar.",
       manual:"Se conservó tu ajuste manual.",
       selected:"Se eligió una variante sincronizada.",
     } as Record<string,string>)[result.status]||"");
   }catch(error){
     if(!run.signal.aborted&&!automatic&&latest.current.generation===generation)setSyncStatus((error as Error).message);
   }finally{syncPending.current=false;setSyncing(false);}
 }
 useEffect(()=>{setSyncStatus("");return()=>syncRun.current?.abort();},[trackSyncKey,seekRevision]);
 useEffect(()=>{
   if(!(autoSync||seekRevision&&syncFollow.current===trackSyncKey)||searching||!canSync||!selectedAudio||!subtitleReady||(!seekRevision&&state.time<10)||state.paused||state.muted||!state.volume||
      state.buffering||state.seeking||state.duration-state.time<19)return;
   const attempt=syncAttempt.current;
   if(attempt.key===syncKey&&(attempt.done||attempt.count>=4||state.time<attempt.nextPosition||Math.abs(state.time-attempt.position)<5))return;
   void syncSubtitles(true);
 },[autoSync,searching,canSync,syncKey,subtitleReady,state.time,state.duration,state.paused,state.muted,state.volume,state.buffering,state.seeking]);
 const panelContent=panel&&<aside ref={menu} aria-labelledby="native-menu-title" inert={panelClosing} className={`native-side player-menu${panelClosing?" menu-leaving":""}`} data-panel={panel}
   data-subtitle-view={panel==="subtitles"?(subtitleSettings?"settings":"tracks"):undefined}>
   <div className="player-menu-heading">
     {inSubmenu&&<button className="subtitle-back" type="button" aria-label="Volver al menú anterior" onClick={goBack}><ArrowLeft size={17}/></button>}
     <h3 id="native-menu-title">{panel==='audio'?(audioPage==="sync"?"Sincronizar audio":"Audio"):panel==='subtitles'?(subtitleSettings?'Sincronizar con audio':'Subtítulos'):panel==='speed'?'Reproducción':panel==='episodes'?'Episodios':'Conexión y fuentes'}</h3>
     {!inSubmenu&&(panel==="audio"||panel==="subtitles")&&<button type="button" aria-label={panel==="audio"?"Sincronizar audio":"Sincronizar subtítulos"}
       title={panel==="audio"?"Sincronizar audio":"Sincronizar subtítulos"} onClick={()=>panel==="audio"?setAudioPage("sync"):setSubtitleSettings(true)}><AudioLines size={17}/></button>}
     <button aria-label="Cerrar panel" onClick={closePanel}><X/></button>
   </div>
   <div className="player-menu-body" key={panel==="audio"?audioPage:panel==="subtitles"?subtitleSettings?"sync":"tracks":panel}>
 {panel==='episodes'&&onSelectEpisode&&<EpisodePicker media={media} playKey={playKey} progress={episodeProgress} onSelect={episode=>switchEpisode(()=>onSelectEpisode(episode))}/>}
 {panel==="network"&&<div className="player-source-sheet">
   <dl className="player-network-stats">{networkRows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
   {activeSource?.seeders!==undefined&&<p className="player-source-meta">Semillas anunciadas: {activeSource.seeders}</p>}
   <MenuSelect label="Motor" value={engine} onChange={value=>{resumeAt.current=latest.current.time||resumeAt.current;setEngine(value);}}
     options={[{value:"tiramisu",label:"Tiramisu / GoStorm"},{value:"stream-server",label:"Stream Server"}]}/>
   {state.engineNotice&&<p role="status">{state.engineNotice}</p>}
   <MenuSelect label="Fuente" value={activeSourceIndex>=0?activeSourceIndex:index} onChange={value=>changeSource(Number(value))}
     options={sources.map((source,i)=>{
       const {title,meta,release}=playbackSourceLabel(source);
       const alsoNuvio=source.origins?.some(origin=>origin!==source.provider&&nuvioProviders?.includes(origin));
       return {value:i,label:[title,alsoNuvio?"También en Nuvio":null,meta,release].filter(Boolean).join(" · ")};
     })}/>
   {!!nuvioProviders?.length&&<details className="settings-add-source">
     <summary>Complementos Nuvio</summary>
     {nuvioProviders.map(name=>{
       const count=sources.filter(source=>source.provider===name||source.origins?.includes(name)).length;
       return <p className="player-source-meta" key={name}>{name} · {count?`${count} ${count===1?"fuente":"fuentes"}`:
         sourcesPending?"Buscando…":"Sin fuentes para este título"}</p>;
     })}
   </details>}
   <div className="track-menu-links"><button onClick={async()=>{closing.current=true;await save();await bridge.stop();onWeb();}}>
     Reproductor web alternativo <ChevronRight size={15}/>
   </button></div>
 </div>}
 {panel==="speed"&&<>
   <p className="player-option-label">Velocidad</p>
   <LiquidSwitch className="player-speed-switch" label="Velocidad" value={String(state.speed??1)}
     options={[.5,.75,1,1.25,1.5,2].map(speed=>({value:String(speed),label:speed+"×"}))}
     onChange={speed=>void control("speed",Number(speed))}/>
   <p className="player-option-label">Tamaño de imagen</p>
   <div className="player-speed-options">{([["Ajustar",0],["Llenar",1]] as const).map(([label,value])=><button key={label}
     className="native-track" aria-pressed={(state.panscan??(state.fullscreen?1:0))===value}
     onClick={()=>void control("panscan",value)}>{label}</button>)}</div>
 </>}
 {panel==="audio"&&audioPage==="tracks"&&<>
   <div className="track-menu-list"><TrackList tracks={audioTracks} originalLanguage={media.originalLanguage} onSelect={track=>chooseTrack("audio",track)}/></div>
 </>}
 {panel==="audio"&&audioPage==="tracks"&&bridge.alternateAudio&&<details className="native-advanced player-menu-form">
   <summary>{searching?"Buscando audio…":"Otros idiomas"}</summary>
       <label className="http-track-filter"><input type="checkbox" checked={httpOnly} disabled={searching||subtitleSearching}
         onChange={event=>setHttpOnly(event.target.checked)}/> Solo HTTP/HTTPS <small>{httpSources.length} disponibles</small></label>
       <MenuSelect label="Idioma de audio externo" value={searching?audioSearch?.language??"":""} disabled={searching||subtitleSearching}
         onChange={value=>{if(value)void findAudio(value);}}
         options={[{value:"",label:"Selecciona un idioma"},...(httpOnly?[...new Set(["es-419","es-ES","en",originalLanguage])].filter(code=>code!=="und"):missingAudio).map(code=>({value:code,
           label:trackLabel(code)+(code===originalLanguage?" · Original":"")}))]}/>
   {(audioSearchError||state.alternateAudio)&&<p role="status">{audioSearchError||state.alternateAudio}</p>}
   {searching&&<button className="native-cancel-search" onClick={()=>{
     audioChoiceVersion.current++;
     donorLookup.current?.abort();
     setAudioSearch(undefined);
     void bridge.cancelAlternateAudio?.(state.generation)?.catch(()=>{});
   }}>Cancelar búsqueda</button>}
 </details>}
 {panel==="audio"&&audioPage==="sync"&&<div className="player-menu-form">
   <label>Desfase (s)<input type="number" min="-12" max="12" step=".04"
     value={state.audioDelay||0} onChange={event=>void control("audioDelay",Number(event.currentTarget.value))}/></label>
 </div>}
 {panel==="subtitles"&&<>
   {!subtitleSettings&&<div className="subtitle-catalog">
   <SubtitlePicker automatic={!manualSubtitle} onAutomatic={resumeAutomaticSubtitles} key={state.generation} tracks={subtitleTracks} imdb={media.imdb} playKey={playKey}
     moviehash={state.subtitleMovieHash} preferred={subtitlePreferences[0]} onTrack={track=>chooseTrack("subtitle",track)}
     onRemote={async(text,variant)=>{
       takeSubtitleControl();
       await bridge.subtitle(text,variant.release||trackLabel(variant.language),variant.language,state.generation);
       remember({subtitle:typeof variant.id==="string"?{kind:"track",track:trackPreference({
         language:variant.language,label:variant.release,forced:"forced" in variant&&variant.forced,
       })}:{kind:"opensubtitles",language:variant.language,id:variant.id,episodeKey:playKey}});
     }}/>
   </div>}
   {subtitleSettings&&<section className="subtitle-settings-screen" data-syncing={syncing} aria-label="Ajustes de subtítulos">
     <div className="subtitle-sync-actions" aria-busy={syncing}>
       <span className="sync-mark sync-wave" data-listening={syncing} aria-hidden="true">
         <i/><i/><i/><i/><i/>
       </span>
       <output className="sync-offset" aria-label="Desfase de subtítulos">{state.subDelay>0?"+":""}{(state.subDelay||0).toFixed(1)} <small>s</small></output>
       {syncing?<p role="status">{syncStatus||(state.subtitleSyncPhase==="matching"?"Comparando con el diálogo…":"Escuchando voces…")}
         {" "}<span aria-hidden="true">{Math.floor(syncSeconds/60)}:{String(syncSeconds%60).padStart(2,"0")}</span></p>:
         syncStatus&&<p role="status">{syncStatus}</p>}
       <button className="sync-apply" disabled={!canSync||!bridge.subtitleSync} onClick={()=>{
         if(!syncing){void syncSubtitles();return;}
         syncRun.current?.abort();
         syncAttempt.current.done=true;
         void bridge.subtitleSyncStop?.(state.generation)?.catch(()=>{});
         setSyncStatus("Sincronización detenida.");
       }}>
         {syncing?"Detener sincronización":syncStatus?"Volver a sincronizar":"Sincronizar"}
       </button>
       <label><input type="checkbox" checked={autoSync} onChange={event=>{
         setAutoSync(event.target.checked);
         if(!event.target.checked)syncFollow.current=undefined;
         localStorage.setItem("multiverso:auto-subtitle-sync",event.target.checked?"on":"off");
       }}/> Ajustar automáticamente</label>
     </div>
     <details className="native-advanced subtitle-timing">
       <summary>Ajuste manual y archivo</summary>
       <div>
         <button aria-label="Adelantar subtítulos 0.1 segundos" onClick={()=>adjustSubtitles(-.1)}>−</button>
         <button aria-label="Retrasar subtítulos 0.1 segundos" onClick={()=>adjustSubtitles(.1)}>+</button>
         <button aria-label="Restablecer sincronización" onClick={()=>{setSyncStatus("");void control("subReset");}}>Restablecer</button>
       </div>
     <label className="subtitle-file-label">Añadir archivo
       <input type="file" accept=".srt,.vtt,.ass,.ssa" onChange={async event=>{
         const file=event.currentTarget.files?.[0];
         if(!file)return;
         takeSubtitleControl();
         try{
           await bridge.subtitle(subtitleVtt(await file.text()),file.name.replace(/\.[^.]+$/,""),"und",state.generation);
         }catch(error){setError((error as Error).message);}
       }}/>
     </label>
     </details>
   {bridge.alternateSubtitles&&<details className="native-advanced">
     <summary>Subtítulos de otras fuentes</summary>
     <label className="http-track-filter"><input type="checkbox" checked={httpOnly} disabled={searching||subtitleSearching}
       onChange={event=>setHttpOnly(event.target.checked)}/> Solo HTTP/HTTPS <small>{httpSources.length} disponibles</small></label>
     <MenuSelect label="Idioma de subtítulos externos" value="" disabled={subtitleSearching||searching}
       onChange={value=>{if(value)void findSubtitles(value);}}
       options={[{value:"",label:subtitleSearching?"Buscando…":"Selecciona un idioma"},
         ...[...new Set([preferredSubtitleLanguage,"es-419","es-ES","es","en",originalLanguage])].filter(code=>code!=="und")
           .map(code=>({value:code,label:trackLabel(code)+(code===preferredSubtitleLanguage?" · Preferido":"")}))]}/>
     {subtitleSearchMessage&&<p role="status">{subtitleSearchMessage}</p>}
   </details>}
   </section>}
 </>}
   </div>
 </aside>;
 useLoadingBack(starting||!ready,()=>void close());
 return <dialog ref={dialog} tabIndex={-1} className={playerClass} data-platform={media.platform} data-pip={state.pip?"true":"false"} onPointerMove={wake} onFocusCapture={wake} onKeyDown={event=>{
   if(event.key==="F8"&&skipToRef.current!==null){event.preventDefault();void bridge.command('seek',skipToRef.current,latest.current.generation).catch(()=>{});return;}
   if(!ready||event.altKey||event.ctrlKey||event.metaKey||event.repeat)return;
   const target=event.target as Element;
   const key=event.key.toLowerCase();
   if(key==="escape"&&chrome&&target.ownerDocument===chrome.ownerDocument){
     if(inSubmenu)goBack();
     else if(panel)closePanel();else if(state.fullscreen)void control('fullscreen');else void close();
     event.preventDefault();
     return;
   }
   if(target.closest?.('input:not([type=range]),select,textarea,summary,[contenteditable],.luma-room-chat'))return;
   if(key!==' '&&target.closest?.('input[type=range]'))return;
   if(key===" "&&target.closest?.("button"))return;
   wake();
   if(key===" "||key==="k")void control('pause');
   else if(key==="arrowleft"||key==="arrowright")void control('seek',Math.max(0,(latest.current.time||0)+(key==="arrowleft"?-10:10)));
   else if(key==="f")void control('fullscreen');
   else if(key==="m")void control('mute');
   else if(key==="c")toggle("subtitles");
   else if(key==="a")toggle("audio");
   else return;
   event.preventDefault();
 }} onCancel={e=>{e.preventDefault();if(starting||!ready)void close();else if(inSubmenu)goBack();else if(panel)closePanel();else if(state.fullscreen)void control('fullscreen');else void close();}}>

 {(starting||!ready)&&<button className="loading-back" aria-label="Cancelar reproducción" onClick={()=>void close()}><ArrowLeft size={20}/></button>}
 <div className="native-content"><div ref={area} className="native-video-area" aria-label="Vídeo mpv integrado">
 {!ready&&(state.phase==="files"?<section className="native-loading-card" aria-label="Selecciona el archivo">
   {state.files?.map((f:any)=><button key={f.index} onClick={()=>setFileIdx(f.index)}>{f.name}</button>)}
 </section>:terminalError?
   <section className="native-loading-card"><p role="status">{state.error||"La reproducción se interrumpió."}</p><button onClick={retryPlayback}>Reintentar</button></section>
   :<PlaybackLoading/>)}
 </div>
 {!chrome&&panelContent}
 </div>
 {chrome?createPortal(
   <div className={`${playerClass} native-chrome-surface`} data-platform={media.platform} data-pip={state.pip?"true":"false"}
     onPointerMove={wake} onFocusCapture={wake}
     onPointerDownCapture={event=>{
       if((event.target as Element)?.closest?.('input[type="range"]'))void bridge.controlsDrag(true).catch(()=>{});
     }}
     onPointerUpCapture={releaseDrag} onPointerCancelCapture={releaseDrag} onLostPointerCapture={releaseDrag}>
     {ready&&!panel&&<div className="native-video-hit" tabIndex={-1} onClick={event=>{
       event.currentTarget.focus({preventScroll:true});
       wake();
       void control("pause");
     }}/>}
     {panel&&!starting&&<div className="native-content native-panel-layer">{panelContent}</div>}
     {controls}
     {party&&<LumaRoomChat key={party.room.host+playKey} room={party.room} profile={profile} compact/>}
   </div>,chrome):<>{controls}{party&&<LumaRoomChat key={party.room.host+playKey} room={party.room} profile={profile} compact/>}</>}
 </dialog>;
}

