"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, Play } from "lucide-react";
import { Media, Source, Progress, Episode } from "@/lib/types";
import type {NextEpisode} from "./next-episode";
import PlaybackLoading, {useLoadingBack} from "./PlaybackLoading";
import PlayerChrome from "./PlayerChrome";
import EpisodePicker from "./EpisodePicker";
import SubtitlePicker from "./SubtitlePicker";
import {preferredTrack,readSeriesTracks,saveSeriesTracks,trackPreference} from "./series-tracks";
import {loadVideoJS} from "@/lib/videojs-loader";
import {findSpanishSubtitle,isSpanishSubtitle,spanishTrack} from "./automatic-subtitles";
import {readTrackSettings,resolveTrackSettings} from "./TrackSettings";
import {subtitleVtt} from "@/lib/subtitles";
import {nuveNotice,nuveNoticeMessage} from "@/lib/nuve-notice";
import type {HlsPlayback,MediaAdapter,MediaAudioTrack,OpenHls} from "./media-adapter";
import WebSubtitleMenu,{PlaybackChoice,playbackTrackLabel,type WebSubtitle} from "./WebPlayerTracks";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";
import {usePartyPlayback,type PartyPlayback} from "./WatchParty";
export default function Player({
  media,
  sources,
  profile,
  playKey,
  resume,
  onClose,
  onCast,
  sourcesPending,
  sourceDiagnostics,
  mediaAdapter,
  loadHls,
  onProgress,
  episodeProgress,
  nextEpisode,
  onSelectEpisode,
  party,
}: {
  media: Media;
  sources: Source[];
  profile: string;
  playKey: string;
  resume: number;
  preferredSourceId?: string;
  sourcesPending?: boolean;
  sourceDiagnostics?: string[];
  mediaAdapter?: MediaAdapter;
  loadHls?:()=>Promise<{openHls:OpenHls}>;
  nuvioProviders?: string[];
  nextEpisode?: NextEpisode;
  party?: PartyPlayback;
  onSelectEpisode?: (episode: Episode) => Promise<void>;
  onClose: () => void;
  onCast?: (position:()=>number,pause:()=>void)=>void;
  onProgress?: (record:Progress) => void;
  episodeProgress?: Progress[];
}) {
  const [restartVersion,setRestartVersion]=useState(0);
  const [localMkv,setLocalMkv]=useState<File>();
  const localMkvInput=useRef<HTMLInputElement>(null);
  const [sourceFailures,setSourceFailures]=useState<Record<string,string>>({});
  const [diagnosisCopy,setDiagnosisCopy]=useState("");
  const diagnosis=useRef<string[]>([]);
  const diagnosisId=useRef("");
  const [activePlayer,setActivePlayer]=useState<any>(null),[subtitleError,setSubtitleError]=useState("");
  const [externalSubs,setExternalSubs]=useState<{url:string;lang:string;label:string}[]>([]);
  const seriesTracks=useRef(readSeriesTracks(profile,playKey));
  const subtitleChoice=useRef(seriesTracks.current.subtitle?.kind==="off"?"off":"auto");
  function remember(patch:Parameters<typeof saveSeriesTracks>[2]){
    seriesTracks.current={...seriesTracks.current,...patch};
    saveSeriesTracks(profile,playKey,patch);
  }
  const savedSubtitle=seriesTracks.current.subtitle;
  const savedLanguage=savedSubtitle?.kind==="track"?savedSubtitle.track.language:savedSubtitle?.kind==="opensubtitles"?savedSubtitle.language:undefined;
  const [spanishPreference]=useState(()=>savedLanguage&&isSpanishSubtitle(savedLanguage)?savedLanguage:
    resolveTrackSettings(readTrackSettings(profile).subtitles,media.originalLanguage).find(code=>isSpanishSubtitle(code))||"es-419");
  const subtitleLookup=useRef<AbortController|null>(null);
  function applySubtitlePreference(list:any[]){
    if(subtitleChoice.current!=="auto")return;
    const preference=seriesTracks.current.subtitle;
    const saved=preference?.kind==="track"?preferredTrack(list,preference.track):undefined;
    const chosen=saved||spanishTrack(list,spanishPreference);
    if(chosen)for(const track of list){
      const mode=track===chosen?"showing":"disabled";
      if(track.mode!==mode)track.mode=mode;
    }
  }
  const loadedSubs=useRef(new WeakMap<object,Map<string,TextTrack>>());
  const pendingLegacySubs=useRef(new WeakMap<object,Set<string>>());
  const [webSubtitles,setWebSubtitles]=useState<WebSubtitle[]>([]);
  const [webSubtitleStatus,setWebSubtitleStatus]=useState("");
  const [webSubtitlePending,setWebSubtitlePending]=useState(false);
  const [webSubtitleChoice,setWebSubtitleChoice]=useState(subtitleChoice.current);
  const webSubQuery=useRef<AbortController|null>(null);
  const webSubReady=useRef(false);
  const webSubChoice=useRef<AbortController|null>(null);
  const selectedWebSubtitle=useRef<WebSubtitle|null>(null);
  const [adaptedAudio,setAdaptedAudio]=useState<MediaAudioTrack[]>([]);
  const [adaptedAudioId,setAdaptedAudioId]=useState<number>();
  const hlsPlayback=useRef<HlsPlayback|undefined>(undefined);
  const [audioNotice,setAudioNotice]=useState("");
  const [nativeAudio,setNativeAudio]=useState<{id:number;language:string;label:string;enabled:boolean}[]>([]);
  const explicitAudio=useRef<{source:string;id:number}|null>(null);
  const [loadInfo,setLoadInfo]=useState<{percent:number|null;speed:number;peers:number;cached:number}>({percent:null,speed:0,peers:0,cached:0});
  const [switchNotice,setSwitchNotice]=useState("");
  const exhausted=useRef(false);
  const awaitingSource=useRef("");
  const pendingSources=useRef(sourcesPending);pendingSources.current=sourcesPending;
  const lumaWeb=typeof document!=="undefined"&&document.documentElement.classList.contains("luma-web");
  const attempted=useRef(new Set<string>()),switchTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const sourcesRef=useRef(sources);sourcesRef.current=sources;
  const sourceRef=useRef<Source|undefined>(undefined);
  const playback=useRef({started:false,lastTime:0,lastAdvance:Date.now(),since:Date.now(),lastBytes:0,lastData:Date.now()});
  const nativeOpening=useRef(false);
  const fallbackRef=useRef<(reason:string)=>void>(()=>{});
  const host = useRef<HTMLDivElement>(null);
  const [gstAudio,setGstAudio]=useState<any[]>([]),[audioIndex,setAudioIndex]=useState(0),[engineNote,setEngineNote]=useState("");
  const gstMaster=useRef("");
  const playbackPreferences=useRef({play:true,volume:1,muted:false,rate:1});
  const gstFile=useRef<{id:number;path:string}|null>(null);
  const objectUrls=useRef<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null),
    player = useRef<any>(null),
    last = useRef(0);
  const [selected, setSelected] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [tracks, setTracks] = useState<any[]>([]),
    [text, setText] = useState<any[]>([]),
    [quality, setQuality] = useState("auto");
  const [localUrl, setLocalUrl] = useState(""),
    [serverUrl, setServerUrl] = useState("http://127.0.0.1:8090"),
    [torrentStatus, setTorrentStatus] = useState("");
  const [files, setFiles] = useState<{id:number;path:string;length:number}[]>([]);
  const serverRef = useRef("http://127.0.0.1:8090");
  const attemptRef = useRef(0);
  const startingRef = useRef(false);
  const job = useRef<string>(""),
    poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const source = sources[selected];sourceRef.current=source;
  const resumeRef = useRef(resume);
  function segmentUrl(master:string,seconds:number){
    const url=new URL(master);
    if(["127.0.0.1","localhost","[::1]"].includes(url.hostname))return `/api/playback/manifest?${new URLSearchParams({url:master,start:String(Math.max(0,Math.floor(seconds)))})}`;
    return master;
  }
  usePartyPlayback(party,playKey,
    ()=>activePlayer&&!activePlayer.isDisposed()&&(activePlayer.duration()>0)?{seconds:activePlayer.currentTime(),paused:activePlayer.paused()}:undefined,
    clock=>{
      if(!activePlayer||activePlayer.isDisposed())return;
      const toggled=activePlayer.paused()!==clock.paused;
      if(toggled&&clock.paused)activePlayer.pause();
      if(Math.abs(activePlayer.currentTime()-clock.seconds)>((toggled||clock.paused) ? .25 : .56))seekTo(clock.seconds);
      if(toggled&&!clock.paused)activePlayer.play()?.catch(()=>{});
    });
  function seekTo(seconds:number){
    const v=video.current;if(!v||!Number.isFinite(seconds))return;
    const target=Math.max(0,Math.min(Math.max(0,v.duration-.1),seconds));
    for(let i=0;i<v.buffered.length;i++)if(target>=v.buffered.start(i)&&target+1<v.buffered.end(i)){v.currentTime=target;return;}
    if(!gstMaster.current){v.currentTime=target;return;}
    playbackPreferences.current={play:!v.paused,volume:v.volume,muted:v.muted,rate:v.playbackRate};
    void save();resumeRef.current=target;setLoading(true);
    playback.current={started:false,lastTime:target,lastAdvance:Date.now(),since:Date.now(),lastBytes:0,lastData:Date.now()};
    const next=segmentUrl(gstMaster.current,target);
    if(next===localUrl){v.currentTime=target;return;}
    setLocalUrl(next);
  }
  function resynchronize(){
    const v=video.current;if(!v)return;
    resumeRef.current=v.currentTime||resumeRef.current;
    playbackPreferences.current={play:lumaWeb&&!!error||!v.paused,volume:v.volume,muted:v.muted,rate:v.playbackRate};
    if(lumaWeb){
      if(switchTimer.current)clearTimeout(switchTimer.current);
      switchTimer.current=null;
      exhausted.current=false;awaitingSource.current="";
      if(source)attempted.current.delete(source.id);
    }
    void save();setLoading(true);setError("");
    const url=new URL(gstMaster.current?segmentUrl(gstMaster.current,resumeRef.current):localUrl||source.url,location.href);
    // This parameter belongs only to our local manifest adapter, never a signed source URL.
    if(url.pathname==="/api/playback/manifest"){url.searchParams.set("reload",String(Date.now()));setLocalUrl(url.pathname+url.search);}
    else {setRestartVersion(n=>n+1);}
    playback.current={started:false,lastTime:resumeRef.current,lastAdvance:Date.now(),since:Date.now(),lastBytes:0,lastData:Date.now()};
  }
  function nextSource(reason:string){
    if(switchTimer.current||exhausted.current)return;
    if(lumaWeb)recordDiagnosis("FUENTE-FALLIDA",
      reason.includes("tardó")||reason.includes("consiguió iniciar")?"inicio agotado":
        reason.includes("dejó de recibir")?"reproducción detenida":undefined);
    const current=sourceRef.current;
    if(localMkv){exhausted.current=true;setLoading(false);setError(reason);return;}
    if(current){
      attempted.current.add(current.id);
      if(lumaWeb)setSourceFailures(previous=>previous[current.id]===reason?previous:{...previous,[current.id]:reason});
    }
    const next=sourcesRef.current.findIndex(candidate=>!attempted.current.has(candidate.id));
    if(next<0&&pendingSources.current){
      awaitingSource.current=reason;setSwitchNotice("Buscando otra fuente…");return;
    }
    if(next<0){exhausted.current=true;setSwitchNotice("");setLoading(false);setError(`${reason}. Se agotaron las fuentes disponibles. Puedes elegir otra manualmente en las opciones.`);return;}
    awaitingSource.current="";
    resumeRef.current=video.current?.currentTime||resumeRef.current;void save();
    setSwitchNotice(`${reason}. Cambiando a la siguiente fuente (${next+1}/${sourcesRef.current.length})…`);
    switchTimer.current=setTimeout(()=>{switchTimer.current=null;setLocalUrl("");setSelected(next);},lumaWeb?220:1600);
  }
  function recordDiagnosis(code:string,detail?:string){
    diagnosis.current.push(`${new Date().toISOString()} ${code}${detail?" · "+detail:""}`);
    if(diagnosis.current.length>65)diagnosis.current.shift();
  }
  function diagnosisText(){
    return [`Luma Web · diagnóstico ${diagnosisId.current}`,`Título: ${media.title} (${playKey})`,
      navigator.userAgent,...diagnosis.current].join("\n");
  }
  async function copyDiagnosis(){
    try{
      await navigator.clipboard.writeText(diagnosisText());
      setDiagnosisCopy("Diagnóstico copiado");
    }catch{setDiagnosisCopy(diagnosisText());}
  }
  fallbackRef.current=nextSource;
  useEffect(()=>{
    if(awaitingSource.current)fallbackRef.current(awaitingSource.current);
  },[sources,sourcesPending]);
  useEffect(()=>()=>{if(switchTimer.current)clearTimeout(switchTimer.current);},[]);
  useEffect(()=>{
    if(!source)return;
    exhausted.current=false;attempted.current.add(source.id);playback.current={started:false,lastTime:resumeRef.current,lastAdvance:Date.now(),since:Date.now(),lastBytes:0,lastData:Date.now()};
    setLoadInfo({percent:null,speed:0,peers:0,cached:0});
    let cancelled=false,busy=false;
    const timer=setInterval(async()=>{
      if(cancelled||switchTimer.current||files.length)return;
      const state=playback.current,now=Date.now(),v=video.current;
      if(v&&v.currentTime>state.lastTime+.1){state.started=true;state.lastTime=v.currentTime;state.lastAdvance=now;setSwitchNotice("");}
      const stalled=state.started&&v&&!v.paused&&!v.ended&&now-state.lastAdvance>30000;
      const elapsed=now-state.since;
      const alternative=sourcesRef.current.some(candidate=>!attempted.current.has(candidate.id));
      const startup=!nativeOpening.current&&!state.started&&!(v&&v.readyState>=3)&&(lumaWeb
        ?elapsed>(source.webPlayback||source.kind==="hls"?(alternative?18000:26000):(alternative?6500:18000))
        :elapsed>90000||(elapsed>45000&&now-state.lastData>20000));
      if(stalled||startup){
        fallbackRef.current(stalled?"La reproducción dejó de recibir datos":lumaWeb&&source.webPlayback?
          "La fuente tardó demasiado en entregar video compatible con este navegador":"Esta fuente no consiguió iniciar");
        return;
      }
      if(source.kind!=="torrent"||!job.current||busy)return;
      busy=true;
      try{const r=await fetch(`${serverRef.current}/torrents`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"get",hash:job.current}),signal:AbortSignal.timeout(5000)});if(!r.ok)return;const data=await r.json();if(cancelled)return;
        const bytes=Number(data.bytes_read_useful_data||data.loaded_size||0);if(bytes>state.lastBytes){state.lastData=Date.now();state.lastBytes=bytes;}
        const target=Number(data.preload_size||0);setLoadInfo({percent:target>0?Math.min(100,Math.round(Number(data.preloaded_bytes||0)/target*100)):null,speed:Number(data.download_speed||0),peers:Number(data.active_peers||data.connected_seeders||0),cached:Number(data.loaded_size||0)});
      }catch{}finally{busy=false;}
    },1500);
    return()=>{cancelled=true;clearInterval(timer);};
  },[source?.id,files.length,localMkv]);
  useLayoutEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(() => {
    const saved=localStorage.getItem("multiverso.torrserver");
    if(saved){setServerUrl(saved);serverRef.current=saved;}
  }, []);
  const saveQueue = useRef(Promise.resolve());
  const progressCallback = useRef(onProgress);
  progressCallback.current=onProgress;
  async function save() {
    if(media.live)return;
    const v = video.current;
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0 || v.readyState<1) return;
    const parts=playKey.split(":");
    const record:Progress={key:playKey,platform:media.platform,seconds:v.currentTime,duration:v.duration,media,updatedAt:new Date().toISOString(),season:parts[2]!==undefined?Number(parts[2]):undefined,episode:parts[3]!==undefined?Number(parts[3]):undefined};
    progressCallback.current?.(record);
    const body=JSON.stringify({...record,profile});
    saveQueue.current=saveQueue.current.then(async()=>{
      try{
        const r=await fetch("/api/progress",{method:"POST",headers:{"Content-Type":"application/json"},body,keepalive:true});
        if(!r.ok)throw new Error("No se pudo guardar el progreso en tu perfil");
      }catch{/* A later progress update can retry the save. */}
    });
    await saveQueue.current;
  }
  useEffect(()=>{
    const hidden=()=>{if(document.visibilityState==="hidden")void save();};
    const leaving=()=>{void save();};
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",leaving);
    return()=>{document.removeEventListener("visibilitychange",hidden);window.removeEventListener("pagehide",leaving);};
  },[]);
  useEffect(() => {
    const mediaRequest=new AbortController();
    let cancelled=false,instance:any;let waitingTimer:ReturnType<typeof setTimeout>|undefined;let resumeApplied=false;let lastMediaTime=-1;
    setError("");setLoading(true);setTracks([]);setText([]);setQuality("auto");setNativeAudio([]);
    setAdaptedAudio([]);setAdaptedAudioId(undefined);setAudioNotice("");
    if(!source)return;
    if(source.kind==="torrent"&&!localUrl&&!localMkv){setLoading(false);return;}
    if(lumaWeb){
      diagnosisId.current||=crypto.randomUUID().slice(0,8);
      const provider=(source.provider||"").replace(/https?:\/\/\S+/gi,"").replace(/[\r\n]/g," ").slice(0,60);
      recordDiagnosis("INTENTO",`${provider} · ${source.kind}${source.quality?` · ${source.quality}p`:""}`);
      let mediaOrigin="origen desconocido";
      try{const address=new URL(source.url,location.href);mediaOrigin=`${address.protocol}//${address.host}`;}catch{}
      const connection=(navigator as Navigator&{connection?:{effectiveType?:string;rtt?:number;downlink?:number;saveData?:boolean}}).connection;
      const network=connection?[connection.effectiveType,connection.rtt!==undefined?`RTT ${connection.rtt} ms`:"",
        connection.downlink!==undefined?`${connection.downlink} Mbps`:"",connection.saveData?"ahorro de datos":""]
        .filter(Boolean).join(" · ")||"API disponible":"Safari no expone métricas de red";
      recordDiagnosis("ENTORNO",`app ${location.origin} · contexto seguro ${isSecureContext?"sí":"no"} · fuente ${mediaOrigin} · ${network}`);
      if(source.webUrlUpgraded)recordDiagnosis("HTTP-INTENTO-HTTPS","El complemento entregó HTTP; Luma intentó HTTPS en el mismo host para evitar contenido mixto.");
    }
    async function init(){
      try{
        const videojs=(await loadVideoJS()).default;
        if(cancelled||!host.current)return;
        const element=document.createElement("video");element.className="video-js vjs-big-play-centered";element.setAttribute("playsinline","");
        if(!document.documentElement.classList.contains("luma-web"))element.crossOrigin="anonymous";
        host.current.appendChild(element);video.current=element;
        const src=localUrl||source.url;
        const path=new URL(src,location.href).pathname.toLowerCase();
        const nativeHls=lumaWeb&&!!element.canPlayType("application/vnd.apple.mpegurl");
        const userAgent=navigator.userAgent;
        const ios=/iPhone|iPad|iPod/.test(userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
        const preferNativeHls=nativeHls&&(ios||/\bSafari\//.test(userAgent)&&
          !/\b(?:Chrome|Chromium|CriOS|Edg|EdgA|EdgiOS|OPR|FxiOS)\//.test(userAgent));
        const declaredPath=path+" "+(source.filename||"").toLowerCase();
        const detectedType=path==="/api/playback/manifest"||(source.kind==="hls"||path.endsWith(".m3u8"))?"application/x-mpegURL":
          (source.kind==="dash"||path.endsWith(".mpd"))?"application/dash+xml":
          /\.(webm)\b/.test(declaredPath)?"video/webm":
          /\.(mp4|m4v|mov)\b/.test(declaredPath)?"video/mp4":undefined;
        // For extensionless provider/TV links, let Safari infer the container
        // from the final HTTPS response's Content-Type instead of labelling
        // every stream as MP4. Native <video> playback does not require CORS.
        const type=detectedType||(lumaWeb?undefined:"video/mp4");
        instance=videojs(element,{controls:false,autoplay:false,preload:path==="/api/playback/manifest"?"none":"auto",fluid:false,responsive:true,playbackRates:[.75,1,1.25,1.5,2],html5:{nativeTextTracks:lumaWeb,nativeAudioTracks:nativeHls,vhs:{overrideNative:!nativeHls,enableLowInitialPlaylist:true,limitRenditionByPlayerDimensions:true}}});
        player.current=instance;setActivePlayer(instance);setSubtitleError("");
        instance.volume(playbackPreferences.current.volume);instance.muted(playbackPreferences.current.muted);instance.playbackRate(playbackPreferences.current.rate);
        const refresh=()=>{
          if(cancelled)return;
          const reps=instance.tech(true)?.vhs?.representations?.()||[];
          if(!hlsPlayback.current)setTracks(reps.map((r:any,i:number)=>({id:i,height:r.height,representation:r})));
          setText(Array.from(instance.textTracks() as any).filter((t:any)=>["subtitles","captions"].includes(t.kind)).map((t:any,i:number)=>({id:i,label:t.label,language:t.language,track:t})));
        };
        const refreshAudio=()=>{
          if(cancelled)return;
          setNativeAudio(Array.from(instance.audioTracks()).map((track:any,id)=>({
            id,language:track.language||"",label:track.label||"",enabled:track.enabled,
          })));
        };
        instance.on("loadedmetadata",()=>{
          if(lumaWeb&&!localMkv&&nuveNotice(source,instance.duration())){
            instance.pause();setLoading(false);fallbackRef.current(nuveNoticeMessage);return;
          }
          if(!resumeApplied){resumeApplied=true;
            // The local HLS manifest already carries the start position. Seeking
            // again here interrupts its first synchronized audio/video segment.
            if(path!=="/api/playback/manifest"&&resumeRef.current>0)instance.currentTime(resumeRef.current);
          }
          refresh();
          const subtitleTracks=Array.from(instance.textTracks() as any).filter((track:any)=>["subtitles","captions"].includes(track.kind));
          if(subtitleChoice.current==="off")for(const track of subtitleTracks as TextTrack[])track.mode="disabled";
          else applySubtitlePreference(subtitleTracks);
          applyAudioPreference();refreshAudio();
          if(playbackPreferences.current.play)instance.play()?.catch((failure:unknown)=>{
            if(!cancelled&&lumaWeb&&failure instanceof DOMException&&failure.name==="NotAllowedError")
              setSwitchNotice("Pulsa Reproducir para iniciar el video.");
          });
        });
        instance.on("loadeddata",()=>setLoading(false));instance.on("playing",()=>{setLoading(false);playback.current.started=true;playback.current.lastAdvance=Date.now();setSwitchNotice("");});instance.on("waiting",()=>{if(waitingTimer)clearTimeout(waitingTimer);waitingTimer=setTimeout(()=>{if(!cancelled&&!instance.isDisposed()&&instance.readyState()<3)setLoading(true);},900);});
        instance.on("canplay",()=>{if(waitingTimer)clearTimeout(waitingTimer);setLoading(false);});
        if(lumaWeb&&!localMkv)instance.one("playing",()=>{
          setSourceFailures(previous=>{
            if(!previous[source.id])return previous;
            const healed={...previous};delete healed[source.id];return healed;
          });
        });
        for(const event of ["pause","seeked","ended"])instance.on(event,()=>{playback.current.lastAdvance=Date.now();playback.current.lastTime=instance.currentTime();void save();});
        let tryingNative=false;
        instance.on("error",()=>{
          if(cancelled||tryingNative)return;
          setLoading(false);
          const code=instance.error()?.code;
          if(lumaWeb)recordDiagnosis("NAVEGADOR-ERROR",String(code||0));
          const message=lumaWeb?({
            2:"El servidor dejó de entregar datos de video.",
            3:"El navegador recibió el video, pero falló al decodificarlo.",
            4:"El navegador no pudo abrir el formato de video de esta fuente.",
          } as Record<number,string>)[code]:undefined;
          fallbackRef.current(message||`No se pudo abrir esta fuente (${code||"sin código"})`);
        });
        instance.textTracks().addEventListener("change",refresh);
        instance.textTracks().addEventListener("addtrack",()=>{
          refresh();
          if(subtitleChoice.current==="off"){
            for(const track of Array.from(instance.textTracks()) as TextTrack[])
              if(["subtitles","captions"].includes(track.kind))track.mode="disabled";
            return;
          }
          applySubtitlePreference(Array.from(instance.textTracks() as any).filter((track:any)=>["subtitles","captions"].includes(track.kind)));
        });
        instance.textTracks().addEventListener("removetrack",refresh);
        const audioLanguages=resolveTrackSettings(readTrackSettings(profile).audio,media.originalLanguage);
        function applyAudioPreference(){
          const list:any[]=Array.from(instance.audioTracks());
          const preferred=seriesTracks.current.audio;
          const chosen=(preferred&&preferredTrack(list,preferred))||audioLanguages
            .map(language=>list.find(track=>trackLanguagePriority(language,trackLanguage(track.language,track.label))>0)).find(Boolean);
          if(chosen)for(const track of list)track.enabled=track===chosen;
        }
        instance.audioTracks().addEventListener("addtrack",()=>{applyAudioPreference();refreshAudio();});
        instance.audioTracks().addEventListener("removetrack",refreshAudio);
        instance.audioTracks().addEventListener("change",refreshAudio);
        const playbackElement=instance.tech(true)?.el();
        if(playbackElement instanceof HTMLVideoElement)video.current=playbackElement;
        const nativeCandidate=lumaWeb&&nativeHls&&source.kind==="http"&&source.webPlayback==="probe-matroska"&&
          !source.webRequestHeaders&&!localUrl&&!localMkv&&playbackElement instanceof HTMLVideoElement?playbackElement:undefined;
        let triedNative=false;
        async function openNative(candidate:HTMLVideoElement){
          triedNative=true;
          tryingNative=true;
          nativeOpening.current=true;
          recordDiagnosis("NATIVO-INICIO");
          const playable=await new Promise<boolean>(resolve=>{
            const openedAt=performance.now();
            const limit=openedAt+18000;
            let deadline:ReturnType<typeof setTimeout>;
            let bufferedUntil=0;
            let sawProgress=false;
            const finish=(result:boolean)=>{
              clearTimeout(deadline);
              candidate.removeEventListener("loadstart",loadstart);
              candidate.removeEventListener("loadeddata",ready);
              candidate.removeEventListener("error",failed);
              candidate.removeEventListener("stalled",stalled);
              candidate.removeEventListener("loadedmetadata",metadata);
              candidate.removeEventListener("progress",progress);
              mediaRequest.signal.removeEventListener("abort",failed);
              resolve(result);
            };
            const loadstart=()=>recordDiagnosis("NATIVO-PETICION",`${Math.round(performance.now()-openedAt)} ms`);
            const ready=()=>{recordDiagnosis("NATIVO-PRIMER-FOTOGRAMA",`${Math.round(performance.now()-openedAt)} ms`);finish(true);};
            const stalled=()=>recordDiagnosis("NATIVO-SIN-DATOS",`${Math.round(performance.now()-openedAt)} ms · readyState ${candidate.readyState} · networkState ${candidate.networkState}`);
            const failed=()=>{
              if(!mediaRequest.signal.aborted){
                const mediaError=candidate.error;
                recordDiagnosis("NATIVO-ERROR",`código ${mediaError?.code||0} · readyState ${candidate.readyState} · networkState ${candidate.networkState}${mediaError?.message?` · ${mediaError.message.replace(/[\r\n]/g," ").slice(0,100)}`:""}`);
              }
              finish(false);
            };
            const extend=(idleLimit=8000)=>{
              clearTimeout(deadline);
              deadline=setTimeout(()=>{
                recordDiagnosis("NATIVO-TIEMPO-AGOTADO",
                  `${Math.round(performance.now()-openedAt)} ms · readyState ${candidate.readyState} · networkState ${candidate.networkState}`);
                finish(false);
              },Math.max(0,Math.min(idleLimit,limit-performance.now())));
            };
            const metadata=()=>{
              recordDiagnosis("NATIVO-METADATOS",`${Math.round(performance.now()-openedAt)} ms`);
              extend(10000);
            };
            const progress=()=>{
              const ranges=candidate.buffered;
              const end=ranges.length?ranges.end(ranges.length-1):0;
              if(!sawProgress){
                sawProgress=true;
                recordDiagnosis("NATIVO-PROGRESO",`${Math.round(performance.now()-openedAt)} ms · buffer ${end.toFixed(1)} s`);
              }
              if(end>bufferedUntil){
                if(!bufferedUntil)recordDiagnosis("NATIVO-DATOS");
                bufferedUntil=end;
              }
              // Safari may emit progress before it exposes a buffered TimeRange.
              extend(10000);
            };
            candidate.removeAttribute("crossorigin");
            candidate.addEventListener("loadstart",loadstart,{once:true});
            candidate.addEventListener("loadeddata",ready,{once:true});
            candidate.addEventListener("error",failed,{once:true});
            candidate.addEventListener("stalled",stalled,{once:true});
            candidate.addEventListener("loadedmetadata",metadata,{once:true});
            candidate.addEventListener("progress",progress);
            mediaRequest.signal.addEventListener("abort",failed,{once:true});
            extend();
            candidate.src=src;
            candidate.load();
            if(playbackPreferences.current.play)void candidate.play().catch(()=>{});
          });
          if(cancelled||instance.isDisposed()){nativeOpening.current=false;tryingNative=false;return false;}
          nativeOpening.current=false;
          if(playable){tryingNative=false;return true;}
          playback.current.since=Date.now();
          candidate.pause();
          candidate.removeAttribute("src");
          candidate.load();
          instance.error(null);
          resumeApplied=false;
          tryingNative=false;
          setLoading(true);
          return false;
        }
        // "probe-matroska" means the addon did not identify the container.
        // Let Safari try direct playback first (no JS CORS read); if it cannot
        // produce metadata promptly, continue with the range-based remux path.
        const nativeFirst=source.webPlayback==="probe-matroska";
        if(nativeCandidate&&nativeFirst&&await openNative(nativeCandidate))return;
        if(cancelled||instance.isDisposed())return;

        let adapterError:unknown;
        const preparingGateway=source.webPlayback==="compat-hls"&&!localUrl;
        if(preparingGateway)nativeOpening.current=true;
        const adapted=!localUrl&&(localMkv||source.webPlayback)?await mediaAdapter?.({
          source:localMkv?{...source,filename:localMkv.name,provider:"Archivo local",webPlayback:"matroska"}:source,
          file:localMkv,video:playbackElement instanceof HTMLVideoElement?playbackElement:element,resume:resumeRef.current,audioLanguages,
          audioPreference:seriesTracks.current.audio,
          audioTrack:explicitAudio.current?.source===source.id?explicitAudio.current.id:undefined,
          signal:mediaRequest.signal,onError:message=>fallbackRef.current(message),
          diagnose:lumaWeb?recordDiagnosis:undefined,
        }).catch(error=>{adapterError=error;return undefined;}):undefined;
        if(!cancelled&&preparingGateway)nativeOpening.current=false;
        if(cancelled||instance.isDisposed())return;
        if(!adapted&&nativeCandidate&&!triedNative&&(!adapterError||
          adapterError instanceof Error&&adapterError.name==="WebMediaReadError")){
          if(await openNative(nativeCandidate))return;
          if(cancelled||instance.isDisposed())return;
          throw adapterError||Error("Safari no pudo abrir esta edición. Elige otra fuente.");
        }
        if(adapterError)throw adapterError;
        if(source.webRequestHeaders&&!adapted?.url.startsWith("blob:"))
          throw Error("Esta edición requiere cabeceras y no se pudo preparar en el navegador.");
        if(localMkv&&!adapted)throw Error("El reproductor no pudo preparar el archivo");
        if(adapted?.audio){
          setAdaptedAudio(adapted.audio);setAdaptedAudioId(adapted.audioTrack);
          if(explicitAudio.current?.source===source.id){
            const chosen=adapted.audio.find(track=>track.id===explicitAudio.current?.id&&track.id===adapted.audioTrack);
            if(chosen)remember({audio:trackPreference(chosen)});
            else setAudioNotice("No se pudo abrir esa pista de audio. Se mantuvo una pista compatible.");
          }
        }
        const mediaType=adapted?.type||type;
        const mediaSrc=adapted?.url||src;
        const hls=!!mediaType?.toLowerCase().includes("mpegurl");
        if(lumaWeb){
          if(!hls)recordDiagnosis(adapted?.url.startsWith("blob:")?"REMUX-ENTREGADO":"REPRODUCCION-INICIO");
          instance.one("loadeddata",()=>recordDiagnosis("PRIMER-FOTOGRAMA"));
        }
        if(adapted)playback.current.since=Date.now();
        if(lumaWeb&&hls&&loadHls&&!preferNativeHls){
          const {openHls}=await loadHls();
          if(cancelled||instance.isDisposed())return;
          hlsPlayback.current=openHls({
            video:video.current||element,url:mediaSrc,audioLanguages,audioPreference:seriesTracks.current.audio,
            subtitlesOff:subtitleChoice.current==="off",levels:setTracks,
            audio:(rows,id)=>{setAdaptedAudio(rows);setAdaptedAudioId(id);},
            onError:message=>{setLoading(false);fallbackRef.current(message);},diagnose:recordDiagnosis,
          });
        }
        if(!hlsPlayback.current){
          if(lumaWeb&&nativeHls&&hls&&video.current){
            recordDiagnosis("HLS-NATIVO");
            video.current.removeAttribute("crossorigin");
            video.current.src=mediaSrc;
          }else{
            if(lumaWeb&&hls&&loadHls)throw Error("Este navegador no admite HLS nativo ni MediaSource para hls.js.");
            instance.src(mediaType?{src:mediaSrc,type:mediaType}:{src:mediaSrc});
          }
        }
        if(lumaWeb&&playbackPreferences.current.play&&resumeRef.current<=0)instance.play()?.catch(()=>{});
        // With preload disabled VHS applies EXT-X-START before requesting media.
        if(path==="/api/playback/manifest"&&playbackPreferences.current.play)instance.play()?.catch(()=>{setLoading(false);setSwitchNotice("Pulsa reproducir para cargar el tramo elegido.");});
        // Subtitle fetches never block the first frame.

      }catch(e){if(!cancelled){
        if(lumaWeb)recordDiagnosis("PREPARACION-FALLIDA",e instanceof Error&&e.name==="WebMediaReadError"?"lectura de la fuente":undefined);
        setLoading(false);
        if(lumaWeb||localMkv||source.webPlayback)fallbackRef.current((e as Error).message);
        else setError((e as Error).message);
      }}
    }
    void init();
    return()=>{cancelled=true;nativeOpening.current=false;mediaRequest.abort();if(waitingTimer)clearTimeout(waitingTimer);
      void save();hlsPlayback.current?.destroy();hlsPlayback.current=undefined;
      if(instance&&!instance.isDisposed())instance.dispose();player.current=null;video.current=null;};
  },[source?.id,localUrl,restartVersion,localMkv]);
  useEffect(()=>{
    if(lumaWeb||!activePlayer||activePlayer.isDisposed())return;
    for(const sub of [...(source?.subtitles||[]),...externalSubs])void addSubtitle(sub.url,sub.lang,sub.label,activePlayer).catch(e=>{if(!activePlayer.isDisposed())setSubtitleError((e as Error).message);});
  },[activePlayer,source?.subtitles,externalSubs]);
  function displaySubtitle(instance:any,chosen?:TextTrack){
    for(const track of Array.from(instance.textTracks()) as TextTrack[]){
      if(["subtitles","captions"].includes(track.kind))track.mode=track===chosen?"showing":"disabled";
    }
    setText(previous=>[...previous]);
  }
  async function addSubtitle(url:string,lang="es",label="Español",instance=player.current,select=false,signal?:AbortSignal){
    if(!instance||instance.isDisposed())return;
    let seen=loadedSubs.current.get(instance);if(!seen){seen=new Map();loadedSubs.current.set(instance,seen);}
    const previous=seen.get(url);
    if(previous){if(select&&!signal?.aborted)displaySubtitle(instance,previous);return;}
    let pending=pendingLegacySubs.current.get(instance);
    if(!lumaWeb){
      if(!pending){pending=new Set();pendingLegacySubs.current.set(instance,pending);}
      if(pending.has(url))return;
      pending.add(url);
    }
    try{
      let src=url;
      if(!url.startsWith("blob:")){
        const timeout=AbortSignal.timeout(12000);
        const response=await fetch("/api/subtitles",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url}),signal:signal?AbortSignal.any([signal,timeout]):timeout});
        if(!response.ok){const result=await response.json();throw new Error(result.error||"No se pudo descargar el subtítulo");}
        if(instance.isDisposed())return;
        src=URL.createObjectURL(new Blob([await response.text()],{type:"text/vtt"}));objectUrls.current.push(src);
      }
      if(instance.isDisposed()||signal?.aborted)return;
      const remote=instance.addRemoteTextTrack({kind:"subtitles",src,srclang:lang,label,default:lumaWeb&&select},false);
      seen.set(url,remote.track);
      remote.addEventListener("error",()=>{seen.delete(url);if(!instance.isDisposed()&&!signal?.aborted)setSubtitleError(`No se pudo leer la pista ${label}. Puedes añadir un archivo de subtítulos.`);});
      if(select){
        displaySubtitle(instance,remote.track);
      }else remote.addEventListener("load",()=>{
        if(!instance.isDisposed())applySubtitlePreference(Array.from(instance.textTracks() as any).filter((track:any)=>["subtitles","captions"].includes(track.kind)));
      });
    }catch(e){seen.delete(url);throw e;}finally{pending?.delete(url);}
  }
  const spanishAvailable=!!spanishTrack(text.map(item=>item.track),spanishPreference);
  function loadWebSubtitleList(){
    if(webSubReady.current||webSubQuery.current||!media.imdb)return;
    const run=new AbortController();
    webSubQuery.current=run;
    const [, ,season,episode]=playKey.split(":");
    const query=new URLSearchParams({imdb:media.imdb});
    if(season&&episode){query.set("season",season);query.set("episode",episode);}
    setWebSubtitlePending(true);setWebSubtitleStatus("");
    void fetch("/api/web-subtitle-tracks?"+query,{signal:run.signal,headers:{Accept:"application/x-ndjson"}}).then(async response=>{
      if(!response.ok||!response.body)throw Error("No llegaron los subtítulos.");
      const reader=response.body.getReader();
      const decoder=new TextDecoder();
      let pending="";
      try {
        while(!run.signal.aborted){
          const {value,done}=await reader.read();
          if(done)break;
          pending+=decoder.decode(value,{stream:true});
          const lines=pending.split("\n");
          pending=lines.pop()||"";
          for(const line of lines){
            if(!line)continue;
            const result=JSON.parse(line) as {items?:WebSubtitle[];error?:string};
            if(result.error)throw Error(result.error);
            if(result.items?.length)setWebSubtitles(previous=>[...new Map(
              [...previous,...result.items!].map(item=>[item.url,item])).values()]);
          }
        }
      }finally{await reader.cancel().catch(()=>{});}
      if(!run.signal.aborted)webSubReady.current=true;
    }).catch(error=>{
      if(!run.signal.aborted)setWebSubtitleStatus((error as Error).message);
    }).finally(()=>{
      if(webSubQuery.current===run){webSubQuery.current=null;setWebSubtitlePending(false);}
    });
  }
  function selectWebSubtitle(item:WebSubtitle,automatic=false){
    const instance=player.current;
    if(!instance||instance.isDisposed())return;
    webSubChoice.current?.abort();
    const request=new AbortController();
    webSubChoice.current=request;
    if(!automatic)subtitleChoice.current="manual";
    setSubtitleError("");
    void addSubtitle(item.url,item.lang,playbackTrackLabel(item.lang,item.label,"Subtítulo"),instance,true,request.signal)
      .then(()=>{
        if(request.signal.aborted||instance.isDisposed())return;
        if(!automatic){
          selectedWebSubtitle.current=item;
          setWebSubtitleChoice(item.url);
          remember({subtitle:{kind:"track",track:trackPreference({language:item.lang,label:item.label})}});
        }
      }).catch(error=>{
        if(!request.signal.aborted&&!instance.isDisposed())setSubtitleError((error as Error).message);
      });
  }
  function setWebSubtitleMode(mode:"auto"|"off"){
    const instance=player.current;
    webSubChoice.current?.abort();selectedWebSubtitle.current=null;
    subtitleChoice.current=mode;
    setWebSubtitleChoice(mode);setSubtitleError("");
    remember({subtitle:mode==="off"?{kind:"off"}:undefined});
    if(instance&&!instance.isDisposed()){
      if(mode==="off"){hlsPlayback.current?.selectSubtitle();displaySubtitle(instance);}
      else applySubtitlePreference(Array.from(instance.textTracks()).filter((track:any)=>["subtitles","captions"].includes(track.kind)));
    }
  }
  const requestsFromSource=source?.subtitles;
  useEffect(()=>{
    if(!lumaWeb||!activePlayer||activePlayer.isDisposed()||loading)return;
    if(subtitleChoice.current==="auto"&&!spanishAvailable&&media.imdb&&!requestsFromSource?.some(
      item=>trackLanguagePriority(spanishPreference,trackLanguage(item.lang,item.label))>0))loadWebSubtitleList();
  },[lumaWeb,activePlayer,loading,spanishAvailable,media.imdb,requestsFromSource,spanishPreference,webSubtitleChoice]);
  useEffect(()=>{
    if(!lumaWeb||!activePlayer||activePlayer.isDisposed()||loading)return;
    if(selectedWebSubtitle.current){
      const previous=selectedWebSubtitle.current;
      const abort=new AbortController();
      void addSubtitle(previous.url,previous.lang,previous.label||playbackTrackLabel(previous.lang,"","Subtítulo"),
        activePlayer,true,abort.signal).catch(()=>{});
      return ()=>abort.abort();
    }
    if(subtitleChoice.current!=="auto"||spanishAvailable)return;
    const options=[...(requestsFromSource||[]),...webSubtitles];
    const preferred=savedSubtitle?.kind==="track"&&preferredTrack(options,savedSubtitle.track);
    const candidate=preferred||options.find(item=>trackLanguagePriority(spanishPreference,trackLanguage(item.lang,item.label))>0);
    if(candidate)selectWebSubtitle(candidate,true);
  },[lumaWeb,activePlayer,loading,spanishAvailable,requestsFromSource,webSubtitles,webSubtitleChoice,spanishPreference]);
  useEffect(()=>()=>{webSubQuery.current?.abort();webSubChoice.current?.abort();},[]);
  useEffect(()=>{
    if(lumaWeb||!activePlayer||activePlayer.isDisposed()||loading||spanishAvailable||subtitleChoice.current!=="auto")return;
    const run=new AbortController();
    subtitleLookup.current=run;
    const savedId=savedSubtitle?.kind==="opensubtitles"&&savedSubtitle.episodeKey===playKey?savedSubtitle.id:undefined;
    async function load(){
      const result=await findSpanishSubtitle({imdb:media.imdb,playKey,preferred:spanishPreference,name:source?.name,savedId,signal:run.signal});
      if(!result||run.signal.aborted||activePlayer.isDisposed()||subtitleChoice.current!=="auto"||
         spanishTrack(Array.from(activePlayer.textTracks()),spanishPreference))return;
      const {text,candidate}=result;
      const url=URL.createObjectURL(new Blob([text],{type:"text/vtt"}));
      objectUrls.current.push(url);
      await addSubtitle(url,candidate.language,candidate.release||candidate.language,activePlayer,true);
    }
    void load().catch(()=>{});
    return ()=>run.abort();
  },[activePlayer,loading,spanishAvailable,playKey,media.imdb,source?.name,spanishPreference,savedSubtitle]);
  useEffect(()=>()=>{for(const url of objectUrls.current)URL.revokeObjectURL(url);},[]);
  useEffect(() => {
    setFiles([]);setGstAudio([]);setEngineNote("");setExternalSubs([]);gstMaster.current="";playbackPreferences.current.play=true;
    if(source?.kind === "torrent") void startTorrent();
    return () => {
      attemptRef.current++;
      startingRef.current=false;
      if(poll.current) clearInterval(poll.current);
      job.current="";
    };
  },[source?.id]);
  async function playFile(file:{id:number;path:string}) {
    const attempt=attemptRef.current;
    gstFile.current=file;
    setFiles([]);setGstAudio([]);setEngineNote("");
    if(/\.(mkv|webm|avi)$/i.test(file.path)){
      setTorrentStatus("Identificando audio español y preparando vídeo compatible…");
      try{
        const response=await fetch(`${serverRef.current}/gst/${job.current}/probe?index=${file.id}`,{signal:AbortSignal.timeout(25000)});
        if(!response.ok)throw new Error(`TorrServer-gst no pudo identificar este archivo (${response.status})`);
        const data=await response.json();if(attempt!==attemptRef.current)return;
        const audio=(data.Tracks||[]).filter((t:any)=>t.Type==="audio");
        const preference=seriesTracks.current.audio;
        const chosen=(preference&&preferredTrack(audio,preference))||audio.find((t:any)=>/^(es|spa)(-|$)/i.test(t.Language)||/español|latino|castellano/i.test(t.Title))||audio.find((t:any)=>/^(en|eng)(-|$)/i.test(t.Language))||audio[0];
        setGstAudio(audio);setAudioIndex(chosen?.Index||0);
        const url=new URL(`${serverRef.current}/gst/${job.current}/master.m3u8`);url.searchParams.set("index",String(file.id));url.searchParams.set("audio",String(chosen?.Index||0));
        gstMaster.current=url.toString();setLocalUrl(segmentUrl(gstMaster.current,resumeRef.current));setEngineNote(`TorrServer-gst · HLS · Audio: ${chosen?.Language||"sin identificar"} · Conversión automática cuando hace falta`);
      }catch(e){if(attempt===attemptRef.current)fallbackRef.current((e as Error).message);}
    }else{
      const url=new URL(`${serverRef.current}/stream/${encodeURIComponent(file.path.split("/").pop()||"video")}`);url.searchParams.set("link",job.current);url.searchParams.set("index",String(file.id));url.searchParams.set("play","");
      void fetch(`${serverRef.current}/subs/${job.current}/${file.id}`,{signal:AbortSignal.timeout(12000)}).then(async r=>{if(!r.ok)throw new Error("No se pudieron consultar los subtítulos del torrent");const rows=await r.json();if(attempt===attemptRef.current)setExternalSubs((Array.isArray(rows)?rows:[]).map((t:any)=>({url:new URL(t.url,serverRef.current).href,lang:t.lang||"und",label:t.title||t.name||t.lang||"Subtítulo"})));}).catch(e=>{if(attempt===attemptRef.current)setSubtitleError(e.message);});
      setLocalUrl(url.toString());setEngineNote("Reproducción directa · Sin conversión innecesaria");
    }
    startingRef.current=false;
  }
  function changeAudio(index:number){
    const file=gstFile.current;if(!file)return;
    const track=gstAudio.find(item=>item.Index===index);
    if(track)remember({audio:trackPreference(track)});
    resumeRef.current=video.current?.currentTime||resumeRef.current;void save();setAudioIndex(index);
    const url=new URL(`${serverRef.current}/gst/${job.current}/master.m3u8`);url.searchParams.set("index",String(file.id));url.searchParams.set("audio",String(index));gstMaster.current=url.toString();setLocalUrl(segmentUrl(gstMaster.current,resumeRef.current));
  }
  async function startTorrent() {
    if(startingRef.current)return;
    startingRef.current=true;
    const attempt=++attemptRef.current;
    const current=()=>attempt===attemptRef.current;
    try {
      const base=new URL(serverRef.current);
      if(!["http:","https:"].includes(base.protocol)||base.username||base.password)throw new Error("Usa una dirección HTTP(S) sin credenciales");
      serverRef.current=base.toString().replace(/\/$/,"");
      localStorage.setItem("multiverso.torrserver",serverRef.current);
      setTorrentStatus("Conectando con TorrServer…");
      setFiles([]);
      const request=async(body:unknown)=>{
        const r=await fetch(`${serverRef.current}/torrents`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
        if(!r.ok)throw new Error(`TorrServer respondió ${r.status}`);
        return r.json();
      };
      const trackers=(source.trackers||[]).map(t=>t.replace(/^tracker:/,"")).filter(t=>/^(udp|https?):\/\//.test(t));
      const link=source.url+trackers.map(t=>`&tr=${encodeURIComponent(t)}`).join("");
      const added=await request({action:"add",link,title:media.title,save_to_db:false,data:JSON.stringify({provider:source.provider,infoHash:source.infoHash,url:source.addonStream?.url??source.url,fileIdx:source.fileIdx,addonStream:source.addonStream})});
      if(!current())return;
      job.current=added.hash||source.infoHash||"";
      if(!job.current)throw new Error("TorrServer no devolvió el identificador del torrent");
      const started=Date.now();
      let polling=false;
      const consume=(state:any)=>{
        const videos=(state.file_stats||[]).filter((f:any)=>Number.isInteger(f.id)&&/\.(mp4|mkv|webm|avi|m4v|mov|ts)$/i.test(f.path));
        if(!videos.length)return false;
        if(poll.current)clearInterval(poll.current);
        // TorrServer IDs follow natural path order, not Stremio's raw fileIdx.
        const clean=(v:string)=>v.replace(/\\/g,"/").toLowerCase();
        const filename=source.filename&&clean(source.filename);
        const exact=filename?videos.filter((f:any)=>clean(f.path)===filename||clean(f.path).endsWith("/"+filename)):[];
        const basename=filename?videos.filter((f:any)=>clean(f.path).split("/").pop()===filename.split("/").pop()):[];
        const match=exact.length===1?exact[0]:basename.length===1?basename[0]:videos.length===1?videos[0]:undefined;
        if(match)playFile(match);
        else {setFiles(videos);startingRef.current=false;setTorrentStatus("Selecciona el archivo: este torrent contiene varios vídeos.");}
        return true;
      };
      if(consume(added))return;
      poll.current=setInterval(async()=>{
        if(polling||!current())return;
        polling=true;
        try{
          const state=await request({action:"get",hash:job.current});
          if(!current())return;
          if(consume(state))return;
          if(Date.now()-started>60000)throw new Error("No llegaron metadatos de esta fuente. Puedes elegir otra.");
          setTorrentStatus(`Obteniendo archivos · ${state.active_peers ?? state.connected_seeders ?? "…"} pares`);
        }catch(e){
          if(!current())return;
          if(poll.current)clearInterval(poll.current);
          setTorrentStatus((e as Error).message);
          startingRef.current=false;
          fallbackRef.current((e as Error).message);
        }finally{polling=false;}
      },500);
    }catch(e){
      if(current()){setTorrentStatus("Comprueba que TorrServer esté abierto. "+(e as Error).message);startingRef.current=false;fallbackRef.current((e as Error).message);}
    }
  }
  useLoadingBack(loading,()=>onClose());
  function chooseSource(index:number){
    if(!sources[index]||selected===index&&!localMkv)return;
    resumeRef.current=video.current?.currentTime||resumeRef.current;
    if(switchTimer.current){clearTimeout(switchTimer.current);switchTimer.current=null;}
    if(lumaWeb){
      exhausted.current=false;awaitingSource.current="";
      attempted.current.delete(sources[index].id);
    }
    setSwitchNotice("");setSelected(index);setLocalUrl("");setLocalMkv(undefined);
  }
  function setWebAudio(track:MediaAudioTrack){
    if(adaptedAudioId===track.id||!source)return;
    if(hlsPlayback.current){hlsPlayback.current.selectAudio(track.id);remember({audio:trackPreference(track)});return;}
    explicitAudio.current={source:source.id,id:track.id};
    resynchronize();
  }
  const listedSubtitles=[...new Map([...(requestsFromSource||[]),...webSubtitles].map(item=>[item.url,item])).values()];
  const injectedTracks=new Set(activePlayer?loadedSubs.current.get(activePlayer)?.values():undefined);
  const webPanels=lumaWeb?{
    onSubtitlesOpen:loadWebSubtitleList,
    audio:<>
      {adaptedAudio.map((track,index)=><PlaybackChoice key={track.id} selected={track.id===adaptedAudioId}
        label={playbackTrackLabel(track.language,track.label,`Pista ${index+1}`)} detail={track.codec.toUpperCase()}
        onClick={()=>setWebAudio(track)}/>)}
      {!adaptedAudio.length&&nativeAudio.map(track=><PlaybackChoice key={track.id} selected={track.enabled}
        label={playbackTrackLabel(track.language,track.label,`Pista ${track.id+1}`)} onClick={()=>{
          const list=player.current?.audioTracks();
          if(!list?.[track.id])return;
          remember({audio:trackPreference(track)});
          for(const [id,item] of Array.from(list).entries())(item as {enabled:boolean}).enabled=id===track.id;
        }}/>)}
      {!adaptedAudio.length&&!nativeAudio.length&&<p>{loading?"Cargando pistas…":"El navegador solo tiene disponible el audio de esta edición."}</p>}
      {audioNotice&&<p role="status">{audioNotice}</p>}
    </>,
    subtitles:<WebSubtitleMenu embedded={text.filter(track=>!injectedTracks.has(track.track))} remote={listedSubtitles} selected={webSubtitleChoice}
      loading={webSubtitlePending} error={subtitleError} lookupError={webSubtitleStatus}
      onSelect={id=>{
        const track=text.find(item=>item.id===id);
        if(!track||!player.current)return;
        webSubChoice.current?.abort();selectedWebSubtitle.current=null;
        subtitleChoice.current="manual";setWebSubtitleChoice("native");setSubtitleError("");
        remember({subtitle:{kind:"track",track:trackPreference(track)}});
        hlsPlayback.current?.selectSubtitle(track.track);
        displaySubtitle(player.current,track.track);
      }} onRemote={selectWebSubtitle} onAuto={()=>setWebSubtitleMode("auto")} onOff={()=>setWebSubtitleMode("off")} onRetry={loadWebSubtitleList}
      onFile={file=>void file.text().then(value=>{
        const url=URL.createObjectURL(new Blob([subtitleVtt(value)],{type:"text/vtt"}));objectUrls.current.push(url);
        selectWebSubtitle({url,lang:"und",label:file.name});
      }).catch(error=>setSubtitleError((error as Error).message))}/>,
    sources:<>
      {tracks.some(track=>track.height)&&<label className="web-quality-select">Calidad
        <select value={quality} onChange={event=>{
          const value=event.target.value;setQuality(value);
          if(hlsPlayback.current)hlsPlayback.current.selectLevel(value==="auto"?-1:Number(value));
          else for(const track of tracks)track.representation?.enabled(value==="auto"||track.id===Number(value));
        }}>
          <option value="auto">Automática</option>
          {tracks.filter((track,i,all)=>track.height&&all.findIndex(item=>item.height===track.height)===i)
            .sort((a,b)=>b.height-a.height).map(track=><option key={track.id} value={track.id}>{track.height}p</option>)}
        </select>
      </label>}
      {localMkv&&<p>Archivo local · {localMkv.name}</p>}
      {sources.map((item,index)=><PlaybackChoice key={item.id} label={item.provider} selected={selected===index&&!localMkv}
        detail={[item.quality?`${item.quality}p`:"",item.name!==item.provider?item.name:"",sourceFailures[item.id]].filter(Boolean).join(" · ")} onClick={()=>chooseSource(index)}/>)}
      {sourcesPending&&<p role="status">Buscando más fuentes…</p>}
      {!!sourceDiagnostics?.length&&<details className="web-source-diagnostics">
        <summary>Resultados de los complementos</summary>
        <ul>{sourceDiagnostics.map(message=><li key={message}>{message}</li>)}</ul>
      </details>}
      {!!error&&<button className="native-track" type="button" onClick={resynchronize}>Reintentar esta fuente</button>}
      <button className="native-track" type="button" onClick={()=>void copyDiagnosis()}>Copiar diagnóstico</button>
      {diagnosisCopy.includes("\n")?<textarea readOnly value={diagnosisCopy} aria-label="Informe de diagnóstico"/>:
        diagnosisCopy&&<p role="status">{diagnosisCopy}</p>}
    </>,
  }:undefined;
  return (
    <dialog
      ref={dialog}
      onCancel={(e)=>{e.preventDefault();if(loading)onClose();else void save().then(onClose);}}
      className="player-overlay cinema-player"
      data-platform={media.platform}
      aria-modal="true"
      aria-label={`Reproducir ${media.title}`}
    >
      <div className="video-wrap">
        <div ref={host} className="videojs-host"/>
        {loading&&<PlaybackLoading/>}
        {error && (
          <div className="player-error">
            <AlertCircle />
            <p>{error}</p>
            {lumaWeb&&<div className="web-mkv-file">
              <button className="secondary" type="button" onClick={()=>void copyDiagnosis()}>Copiar diagnóstico</button>
              {diagnosisCopy.includes("\n")?<textarea readOnly value={diagnosisCopy} aria-label="Informe de diagnóstico"/>:
                diagnosisCopy&&<p role="status">{diagnosisCopy}</p>}
            </div>}
            {lumaWeb&&mediaAdapter&&<div className="web-mkv-file">
              <button type="button" className="secondary" onClick={()=>localMkvInput.current?.click()}>Abrir un archivo MKV</button>
              <input ref={localMkvInput} hidden type="file" accept=".mkv,video/x-matroska,video/matroska" onChange={event=>{
                const file=event.currentTarget.files?.[0];
                if(!file)return;
                if(switchTimer.current){clearTimeout(switchTimer.current);switchTimer.current=null;}
                awaitingSource.current="";setLocalUrl("");setLocalMkv(file);
              }}/>
            </div>}
          </div>
        )}
      </div>
      {!loading&&switchNotice&&<div className="switch-notice" role="status">{switchNotice}</div>}
      <PlayerChrome onCast={onCast?()=>onCast(()=>video.current?.currentTime??resume,()=>{video.current?.pause();void save().then(onClose);}):undefined} webPanels={webPanels} playKey={playKey} media={media} loading={loading} episodePanel={onSelectEpisode&&playKey.split(":")[3]?<EpisodePicker media={media} playKey={playKey} progress={episodeProgress} onSelect={async episode=>{void save();await onSelectEpisode(episode);}}/>:undefined} onNextEpisode={nextEpisode?async()=>{void save();await nextEpisode.play();}:undefined} onSeek={seekTo} player={activePlayer} title={media.title} overview={media.overview} episodeDetails={media.playbackEpisode} episodePosition={playKey.split(":")[3]?`Temporada ${playKey.split(":")[2]} · Episodio ${playKey.split(":")[3]}`:undefined} seasonLabel={playKey.split(":")[3]?`Temporada ${playKey.split(":")[2]}`:undefined} onClose={()=>{if(loading)onClose();else void save().then(onClose);}}>
      <div className="player-controls">
        <button className="resync-button" onClick={resynchronize}>Resincronizar audio y vídeo</button>
        <p>Recarga desde la posición actual si aparece un desfase tras adelantar o cambiar el audio.</p>
        <label>
          Fuente
          <select
            value={selected}
            onChange={(e) => {
              resumeRef.current = video.current?.currentTime || 0;
              if(switchTimer.current){clearTimeout(switchTimer.current);switchTimer.current=null;}setSwitchNotice("");
              setSelected(Number(e.target.value));
              setLocalUrl("");
            }}
          >
            {sources.map((s, i) => (
              <option key={s.id} value={i}>
                {s.origins?.join(" + ") || s.provider} · {s.quality ? `${s.quality}p` : "Calidad desconocida"} · {s.sizeLabel || (s.sizeBytes ? `${(s.sizeBytes/1024**3).toFixed(2)} GiB` : "Tamaño desconocido")} · {s.languages?.join("/") || "Idioma desconocido"} · {s.seeders === undefined ? (s.kind === "torrent" ? "Pares desconocidos" : "Enlace directo") : `${s.seeders} semillas`} · {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Calidad
          <select
            value={quality}
            onChange={(e) => {
              setQuality(e.target.value);
              const automatic = e.target.value === "auto";
              for(const track of tracks)track.representation?.enabled(automatic || track.id===Number(e.target.value));
              if (!automatic) {
                const t = tracks.find((t) => t.id === Number(e.target.value));
                if (t) t.representation?.enabled(true);
              }
            }}
          >
            <option value="auto">Automática</option>
            {tracks
              .filter(
                (t, i, a) =>
                  t.height && a.findIndex((x) => x.height === t.height) === i,
              )
              .sort((a, b) => b.height - a.height)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.height}p
                </option>
              ))}
          </select>
        </label>
        <SubtitlePicker tracks={text.map(t=>({id:t.id,lang:t.language,title:t.label,
          selected:t.track.mode==="showing",external:!!t.track.src}))} imdb={media.imdb} playKey={playKey}
          onTrack={track=>{
              subtitleChoice.current=track?String(track.id):"off";
              subtitleLookup.current?.abort();
              for(const track of text)track.track.mode="disabled";
              const t=text.find(item=>item.id===track?.id);
              remember({subtitle:t?{kind:"track",track:trackPreference(t.track)}:{kind:"off"}});
              if (t) t.track.mode="showing";
              setText(prev=>[...prev]);
          }}
          onRemote={async(value,variant)=>{
            const url=URL.createObjectURL(new Blob([value],{type:"text/vtt"}));
            objectUrls.current.push(url);
            subtitleChoice.current="manual";
            subtitleLookup.current?.abort();
            await addSubtitle(url,variant.language,variant.release||variant.language,player.current,true);
            remember({subtitle:typeof variant.id==="string"?{kind:"track",track:trackPreference({
         language:variant.language,label:variant.release,forced:"forced" in variant&&variant.forced,
       })}:{kind:"opensubtitles",language:variant.language,id:variant.id,episodeKey:playKey}});
          }}/>
        <label>Audio
          {gstAudio.length ? <select value={audioIndex} onChange={e=>changeAudio(Number(e.target.value))}>{gstAudio.map(t=><option key={t.Index} value={t.Index}>{t.Language||"Sin idioma"} · {t.Title||t.Codec||`Pista ${t.Index+1}`}</option>)}</select> : <select onChange={e=>{const list=player.current?.audioTracks();if(!list)return;const chosen=list[Number(e.target.value)];if(e.target.value&&chosen){remember({audio:trackPreference(chosen)});for(const track of Array.from(list) as any[])track.enabled=track===chosen;}else remember({audio:undefined});}}><option value="">Automático: español / inglés</option>{Array.from(player.current?.audioTracks?.()||[]).map((t:any,i)=><option key={i} value={i}>{t.label||t.language||`Pista ${i+1}`}</option>)}</select>}
        </label>
        <label>Añadir subtítulos<input type="file" accept=".srt,.vtt,.ass,.ssa" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{setSubtitleError("");const url=URL.createObjectURL(new Blob([subtitleVtt(await file.text())],{type:"text/vtt"}));objectUrls.current.push(url);subtitleChoice.current="manual";subtitleLookup.current?.abort();await addSubtitle(url,"es",file.name,player.current,true);}catch(error){setSubtitleError((error as Error).message);}}}/></label>
        {subtitleError&&<p className="subtitle-warning" role="status">{subtitleError}</p>}
      </div>
      {engineNote&&<p className="player-footnote">{engineNote}</p>}
      <p className="player-footnote">Progreso guardado por perfil. Espacio: pausa · ← →: 10 segundos · F: pantalla completa.</p>
      </PlayerChrome>
      {source?.kind === "torrent" && !localUrl && (
        <div className="torrent-setup">
          <h3>TorrServer local</h3>
          <p>
            El mejor resultado se selecciona automáticamente. Para torrents, el
            TorrServer debe estar abierto en este equipo. GStreamer adapta los archivos MKV/WebM y los audios compatibles con su motor para el navegador.
          </p>
          <label>
            Dirección de TorrServer
            <input
              type="url"
              value={serverUrl}
              onChange={(e) => {setServerUrl(e.target.value);serverRef.current=e.target.value;}}
            />
          </label>
          <button className="primary" onClick={startTorrent}>
            <Play size={16} />
            Conectar
          </button>
          <p role="status">{torrentStatus}</p><p>{loadInfo.percent===null?"Obteniendo datos de carga…":`Precarga: ${loadInfo.percent}%`} · {loadInfo.peers} pares · {(loadInfo.speed/1024/1024).toFixed(1)} MB/s</p><p>Si esta fuente no arranca, cambiaremos automáticamente a la siguiente.</p>
          {files.map(file=><button key={file.id} className="secondary" onClick={()=>playFile(file)}>{file.path} · {(file.length/1024**3).toFixed(2)} GiB</button>)}
        </div>
      )}
    </dialog>
  );
}

