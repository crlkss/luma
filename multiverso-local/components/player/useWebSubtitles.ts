import {useEffect,useRef,useState,type Dispatch,type SetStateAction,type RefObject} from "react";
import type {Media,Source} from "@/lib/types";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";
import type {HlsPlayback} from "../media-adapter";
import {playbackTrackLabel,type WebSubtitle} from "../WebPlayerTracks";
import {preferredTrack,readSeriesTracks,saveSeriesTracks,trackPreference} from "../series-tracks";
import {findSpanishSubtitle,isSpanishSubtitle,spanishTrack} from "../automatic-subtitles";
import {readTrackSettings,resolveTrackSettings} from "../TrackSettings";

type VideoSubtitlePlayer={
  isDisposed:()=>boolean;
  textTracks:()=>ArrayLike<TextTrack>;
  addRemoteTextTrack:(options:{kind:"subtitles";src:string;srclang:string;label:string;default:boolean},manualCleanup:boolean)=>EventTarget&{track:TextTrack};
};
export type BrowserSubtitle={id:number;language:string;label:string;track:TextTrack&{src?:string}};

type Options={
  media:Media;
  profile:string;
  playKey:string;
  player:RefObject<VideoSubtitlePlayer|null>;
  activePlayer:VideoSubtitlePlayer|null;
  source:Source|undefined;
  text:BrowserSubtitle[];
  setText:Dispatch<SetStateAction<BrowserSubtitle[]>>;
  lumaWeb:boolean;
  loading:boolean;
  hlsPlayback:RefObject<HlsPlayback|undefined>;
};

export function useWebSubtitles({media,profile,playKey,player,activePlayer,source,text,setText,lumaWeb,loading,hlsPlayback}:Options){
  const [subtitleError,setSubtitleError]=useState("");
  const objectUrls=useRef<string[]>([]);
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
  function applySubtitlePreference(list:TextTrack[]){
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
  useEffect(()=>{
    if(lumaWeb||!activePlayer||activePlayer.isDisposed())return;
    for(const sub of [...(source?.subtitles||[]),...externalSubs])void addSubtitle(sub.url,sub.lang,sub.label,activePlayer).catch(e=>{if(!activePlayer.isDisposed())setSubtitleError((e as Error).message);});
  },[activePlayer,source?.subtitles,externalSubs]);
  function displaySubtitle(instance:VideoSubtitlePlayer,chosen?:TextTrack){
    for(const track of Array.from(instance.textTracks())){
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
        if(!instance.isDisposed())applySubtitlePreference(Array.from(instance.textTracks()).filter((track)=>["subtitles","captions"].includes(track.kind)));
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
      else applySubtitlePreference(Array.from(instance.textTracks()).filter((track)=>["subtitles","captions"].includes(track.kind)));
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
    const instance=activePlayer;
    const run=new AbortController();
    subtitleLookup.current=run;
    const savedId=savedSubtitle?.kind==="opensubtitles"&&savedSubtitle.episodeKey===playKey?savedSubtitle.id:undefined;
    async function load(){
      const result=await findSpanishSubtitle({imdb:media.imdb,playKey,preferred:spanishPreference,name:source?.name,savedId,signal:run.signal});
      if(!result||run.signal.aborted||instance.isDisposed()||subtitleChoice.current!=="auto"||
         spanishTrack(Array.from(instance.textTracks()),spanishPreference))return;
      const {text,candidate}=result;
      const url=URL.createObjectURL(new Blob([text],{type:"text/vtt"}));
      objectUrls.current.push(url);
      await addSubtitle(url,candidate.language,candidate.release||candidate.language,instance,true);
    }
    void load().catch(()=>{});
    return ()=>run.abort();
  },[activePlayer,loading,spanishAvailable,playKey,media.imdb,source?.name,spanishPreference,savedSubtitle]);
  useEffect(()=>()=>{for(const url of objectUrls.current)URL.revokeObjectURL(url);},[]);
  function selectEmbeddedSubtitle(id:number){
    const track=text.find(item=>item.id===id);
    const instance=player.current;
    if(!track||!instance)return;
    webSubChoice.current?.abort();
    selectedWebSubtitle.current=null;
    subtitleChoice.current="manual";
    setWebSubtitleChoice("native");
    setSubtitleError("");
    remember({subtitle:{kind:"track",track:trackPreference(track)}});
    hlsPlayback.current?.selectSubtitle(track.track);
    displaySubtitle(instance,track.track);
  }

  const listedSubtitles=[...new Map([...(requestsFromSource||[]),...webSubtitles].map(item=>[item.url,item])).values()];
  const injectedTracks=new Set(activePlayer?loadedSubs.current.get(activePlayer)?.values():undefined);
  return {
    subtitleError,setSubtitleError,setExternalSubs,seriesTracks,subtitleChoice,remember,subtitleLookup,applySubtitlePreference,
    webSubtitleStatus,webSubtitlePending,webSubtitleChoice,selectEmbeddedSubtitle,objectUrls,
    addSubtitle,loadWebSubtitleList,selectWebSubtitle,setWebSubtitleMode,listedSubtitles,injectedTracks,
  };
}
