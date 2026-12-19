import {useEffect,useRef,useState,type RefObject} from "react";
import {trackLabel} from "@/lib/track-language.cjs";
import {readSubtitle,type RemoteSubtitle} from "../automatic-subtitles";

type Track={type:string;id:number;selected?:boolean;external?:boolean;codec?:string};
type SyncState={
  generation:number;
  subtitleSeekRevision?:number;
  time:number;
  duration:number;
  paused:boolean;
  muted:boolean;
  volume:number;
  buffering:boolean;
  seeking:boolean;
  tracks?:Track[];
};
type SyncResult={status:string;reason:string;scope?:string;confidenceState?:string;offset:number;scale?:number};
type SubtitleVariant={text:string;language:string;title:string;fps?:number;hashMatch?:boolean};
type Bridge={
  subtitleSyncStop?:(generation:number)=>Promise<void>;
  subtitleSyncEnabled?:(enabled:boolean)=>Promise<void>;
  subtitleSync?:(generation:number,automatic:boolean)=>Promise<SyncResult>;
  subtitleVariants?:(generation:number,variants:SubtitleVariant[])=>Promise<void>;
};
type Options={
  bridge:Bridge;
  state:SyncState;
  latest:RefObject<SyncState>;
  tracks:Track[];
  subtitleTracks:Track[];
  searching:boolean;
  subtitleReady:boolean;
  nextSubtitleVariant:RefObject<{generation:number;candidate:RemoteSubtitle}|undefined>;
  manualSubtitleGeneration:RefObject<number|undefined>;
};

export function useNativeSubtitleSync({bridge,state,latest,tracks,subtitleTracks,searching,subtitleReady,nextSubtitleVariant,manualSubtitleGeneration}:Options){
 const [autoSync,setAutoSync]=useState(()=>localStorage.getItem("multiverso:auto-subtitle-sync")!=="off");
 useEffect(()=>{
   void bridge.subtitleSyncEnabled?.(autoSync).catch(()=>{});
   return()=>{void bridge.subtitleSyncEnabled?.(false).catch(()=>{});};
 },[autoSync,bridge]);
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
       current.find(track=>track.type==="audio"&&track.selected)?.id!==selectedAudio?.id||
       !["replaced","selected"].includes(result.status)&&current.find(track=>track.type==="sub"&&track.selected)?.id!==selectedSubtitle?.id)return;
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
 function stopSync(){
   syncRun.current?.abort();
   syncAttempt.current.done=true;
   void bridge.subtitleSyncStop?.(state.generation)?.catch(()=>{});
   setSyncStatus("Sincronización detenida.");
 }

 function setAutomaticSync(enabled:boolean){
   setAutoSync(enabled);
   if(!enabled)syncFollow.current=undefined;
   localStorage.setItem("multiverso:auto-subtitle-sync",enabled?"on":"off");
 }

 return {autoSync,setAutomaticSync,syncing,syncStatus,syncSeconds,canSync,syncSubtitles,stopSync,clearSyncStatus:()=>setSyncStatus("")};
}
