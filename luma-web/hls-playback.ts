import Hls from "hls.js";
import type {OpenHls} from "@/components/media-adapter";
import {preferredTrack} from "@/components/series-tracks";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";

export const openHls:OpenHls = options => {
  if (!Hls.isSupported()) return;
  const hls = new Hls({capLevelToPlayerSize:true, backBufferLength:30, maxBufferLength:30, lowLatencyMode:false});
  let recovered = false;
  let preferredAudioApplied = false;
  let lastLevels="",lastAudio="";
  const updateLevels = () => {
    const rows=hls.levels.map((level,id)=>({id,height:level.height}));
    const signature=JSON.stringify(rows);
    if(signature!==lastLevels){lastLevels=signature;options.levels(rows);}
  };
  hls.on(Hls.Events.MANIFEST_PARSED,()=>{
    options.diagnose("HLS-MANIFIESTO-LEIDO");
    updateLevels();
  });
  hls.on(Hls.Events.LEVELS_UPDATED, updateLevels);
  function updateAudio(){
    const rows = hls.audioTracks.map((track,id)=>({id,language:track.lang||"und",label:track.name,codec:track.audioCodec||""}));
    if (!preferredAudioApplied && rows.length) {
      preferredAudioApplied = true;
      const preferred = options.audioPreference && preferredTrack(rows,options.audioPreference);
      const matchingLanguage = options.audioLanguages.map(language=>rows.find(track=>
        trackLanguagePriority(language,trackLanguage(track.language,track.label))>0)).find(Boolean);
      const chosen = preferred || matchingLanguage;
      if (chosen&&hls.audioTrack!==chosen.id) hls.audioTrack = chosen.id;
    }
    const signature=JSON.stringify([rows,hls.audioTrack]);
    if(signature!==lastAudio){lastAudio=signature;options.audio(rows,hls.audioTrack);}
  }
  hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, updateAudio);
  hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, updateAudio);
  if(options.subtitlesOff)hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED,()=>{hls.subtitleTrack=-1;});
  hls.on(Hls.Events.ERROR,(_event,data)=>{
    if(!data.fatal)return;
    options.diagnose("HLS-ERROR",`${data.type} · ${data.details} · HTTP ${data.response?.code ?? "sin respuesta visible"}`);
    if(data.type===Hls.ErrorTypes.MEDIA_ERROR && !recovered){
      recovered = true;
      hls.recoverMediaError();
      return;
    }
    options.onError(data.type===Hls.ErrorTypes.NETWORK_ERROR?
      "No se pudo descargar el manifiesto o un segmento HLS. Revisa el diagnóstico de red.":
      "No se pudo decodificar esta transmisión HLS.");
  });
  options.diagnose("HLS-JS-INICIO");
  hls.attachMedia(options.video);
  hls.loadSource(options.url);
  return {
    selectLevel:id=>{hls.currentLevel=id;},
    selectAudio:id=>{hls.audioTrack=id;},
    selectSubtitle:track=>{
      if(!track){hls.subtitleTrack=-1;return;}
      const id=hls.subtitleTracks.findIndex(row=>row.name===track.label && (!row.lang || row.lang===track.language));
      if(id>=0)hls.subtitleTrack=id;
    },
    destroy:()=>hls.destroy(),
  };
};
