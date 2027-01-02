import {Input,BlobSource,MATROSKA,WEBM,MP4,Output,Mp4OutputFormat,NullTarget,
  AudioSampleSource,EncodedAudioPacketSource,EncodedVideoPacketSource,EncodedPacketSink,UnsupportedInputFormatError} from "mediabunny";
import {isShortSource,TOO_SHORT_MESSAGE} from "@/lib/source-duration.cjs";
import type {MediaAdapter} from "@/components/media-adapter";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";
import {boundedMediaSource,NativePlaybackRequired,WebMediaReadError} from "./bounded-media-source";
import {preferredTrack} from "@/components/series-tracks";

const wait = (ms:number) => new Promise<void>(resolve=>setTimeout(resolve,ms));
const mb = 1024*1024;
function publicError(error:unknown){
  if(error instanceof TypeError)return "Se perdió la conexión al leer el video de esta fuente.";
  return error instanceof Error?error.message.replace(/https?:\/\/[^\s"'<>]+/gi,"…"):"No se pudo preparar el video.";
}

function update(buffer:SourceBuffer,signal:AbortSignal,operation:()=>void){
  return new Promise<void>((resolve,reject)=>{
    const cleanup=()=>{
      buffer.removeEventListener("updateend",finished);
      buffer.removeEventListener("error",failed);
      signal.removeEventListener("abort",cancelled);
    };
    const finished=()=>{cleanup();resolve();};
    const failed=()=>{cleanup();reject(Error("El navegador rechazó un fragmento de la fuente."));};
    const cancelled=()=>{cleanup();reject(signal.reason);};
    if(signal.aborted){cancelled();return;}
    buffer.addEventListener("updateend",finished);
    buffer.addEventListener("error",failed);
    signal.addEventListener("abort",cancelled,{once:true});
    try{operation();}catch(error){cleanup();reject(error);}
  });
}

export const remuxMatroska:MediaAdapter=async ({source,file,expectedDuration,live,video,resume,audioLanguages,audioPreference,audioTrack,signal,onError,diagnose})=>{
  if(signal.aborted)throw signal.reason;
  const input=new Input({
    formats:[MATROSKA,WEBM,MP4],
    source:file?new BlobSource(file,{maxCacheSize:12*mb,useStreamReader:false}):boundedMediaSource(source.url,signal,diagnose,source.webRequestHeaders),
  });
  let url="";
  const dispose=()=>{
    input.dispose();
    if(url)URL.revokeObjectURL(url);
  };
  signal.addEventListener("abort",dispose,{once:true});
  let format:Awaited<ReturnType<Input["getFormat"]>>;
  try {
    format=await input.getFormat();
    diagnose?.("CONTENEDOR",format===MP4?"MP4":format===WEBM?"WebM":"MKV");
  }catch(error){
    dispose();signal.removeEventListener("abort",dispose);
    if(signal.aborted)throw signal.reason;
    if(file)throw Error("El archivo no se pudo leer como video Matroska");
    if(source.webRequestHeaders&&(error instanceof TypeError||error instanceof NativePlaybackRequired||error instanceof UnsupportedInputFormatError))
      throw new WebMediaReadError("No se pudo leer esta edición con las cabeceras que pide el proveedor.");
    if(error instanceof NativePlaybackRequired){
      if(error.type&&!/matroska$/.test(error.type))return {url:source.url,type:error.type};
      throw new WebMediaReadError("El servidor no entregó rangos que el navegador pueda leer.");
    }
    if(error instanceof UnsupportedInputFormatError){diagnose?.("CONTENEDOR-NO-RECONOCIDO");return;}
    if(error instanceof TypeError)throw new WebMediaReadError("El navegador no pudo leer los datos de esta edición.");
    throw Error(publicError(error));
  }

  try {
    const engines=[(window as Window&{ManagedMediaSource?:typeof MediaSource}).ManagedMediaSource,window.MediaSource];
    const [videoTrack,soundTracks]=await Promise.all([input.getPrimaryVideoTrack(),input.getAudioTracks()]);
    if(!videoTrack)throw Error("La fuente no contiene una pista de video.");
    const [videoConfig,videoCodec,metadataDuration]=await Promise.all([
      videoTrack.getDecoderConfig(),videoTrack.getCodec(),input.getDurationFromMetadata(),
    ]);
    const duration=metadataDuration??Infinity;
    diagnose?.("VIDEO-CODEC",videoConfig?.codec?.match(/^[\w.-]{1,90}$/)?.[0]||"desconocido");
    if(!file&&isShortSource(duration,expectedDuration,live))throw Error(TOO_SHORT_MESSAGE);
    if(!file&&format===MP4&&source.webPlayback==="matroska"&&!soundTracks.length&&duration>0&&duration<=10&&
      (source.providerId==="943f5671-9627-433f-87db-1f11b8bb4212"||/^nuve debrid\b/i.test(source.provider||""))){
      diagnose?.("FUENTE-AVISO");
      throw Error("Nuve Debrid devolvió un clip sin audio en lugar del título.");
    }
    if(!file&&!source.webRequestHeaders&&format===MP4&&videoConfig&&soundTracks.length<=1){
      const audioConfig=await soundTracks[0]?.getDecoderConfig();
      const codecs=[videoConfig.codec,audioConfig?.codec].filter(Boolean).join(", ");
      if((!soundTracks.length||audioConfig)&&video.canPlayType(`video/mp4; codecs="${codecs}"`)){
        dispose();signal.removeEventListener("abort",dispose);
        return {url:source.url,type:"video/mp4"};
      }
    }
    const Mse=videoConfig&&engines.find(engine=>engine?.isTypeSupported(`video/mp4; codecs="${videoConfig.codec}"`));
    if(!engines.some(Boolean))throw Error("Este navegador no puede preparar el contenedor de esta edición.");
    if(!videoCodec||!videoConfig||!Mse){
      diagnose?.("VIDEO-CODEC-NO-ADMITIDO");
      if(videoCodec==="av1")throw Error("Este navegador no admite AV1 en esta edición. Prueba una fuente H.264.");
      throw Error(`Este dispositivo no admite el video ${videoConfig?.codec||"de esta edición"}. Elige otra fuente o calidad.`);
    }

    const audio=await Promise.all(soundTracks.map(async track=>{
      const [codec,language,name]=await Promise.all([
        track.getCodec(),track.getLanguageCode(),track.getName(),
      ]);
      const code=trackLanguage(language,name??"");
      const score=Math.max(0,...audioLanguages.map((item,i)=>(audioLanguages.length-i)*10*Number(trackLanguagePriority(item,code)>0)+trackLanguagePriority(item,code)));
      return {track,codec,details:{id:track.id,language:code,label:name||"",codec:codec||""},score};
    }));
    const canMux=(codec:string)=>Mse.isTypeSupported(`video/mp4; codecs="${videoConfig.codec}, ${codec}"`);
    const options=audio.filter(item=>item.codec);
    const wanted=audioTrack??(audioPreference&&preferredTrack(options.map(item=>item.details),audioPreference)?.id);
    const ordered=[...options].sort((a,b)=>Number(b.details.id===wanted)-Number(a.details.id===wanted)||b.score-a.score);
    let sound:typeof options[number]|undefined;
    let soundConfig:Awaited<ReturnType<typeof soundTracks[number]["getDecoderConfig"]>>=null;
    let converted:Awaited<ReturnType<typeof import("./compatibility-audio").prepareCompatibleAudio>>;
    for(const item of ordered){
      const config=await item.track.getDecoderConfig();
      if(config&&canMux(config.codec)){sound=item;soundConfig=config;break;}
      if(canMux("mp4a.40.2")){
        converted=await (await import("./compatibility-audio")).prepareCompatibleAudio(item.track).catch(()=>undefined);
        if(converted){sound=item;break;}
      }
    }
    if(soundTracks.length&&!sound){
      diagnose?.("AUDIO-CODEC-NO-ADMITIDO",options.map(item=>item.codec).join(", "));
      throw Error("Este dispositivo no admite las pistas de audio de esta edición.");
    }
    const mime=`video/mp4; codecs="${[videoConfig.codec,converted?"mp4a.40.2":soundConfig?.codec].filter(Boolean).join(", ")}"`;
    if(signal.aborted)throw signal.reason;

    const mediaSource=new Mse();
    video.disableRemotePlayback=true;
    video.setAttribute("disableremoteplayback","");
    url=URL.createObjectURL(mediaSource);
    mediaSource.addEventListener("sourceopen",()=>{
      diagnose?.("REMUX-ABIERTO");
      void pump().catch(error=>{
        if(!signal.aborted){diagnose?.("REMUX-FRAGMENTO-FALLIDO");onError(publicError(error));}
      });
    },{once:true,signal});

    async function pump(){
      if(signal.aborted)return;
      const buffer=mediaSource.addSourceBuffer(mime);
      if(duration>0)mediaSource.duration=duration;
      const pictures=new EncodedPacketSink(videoTrack!);
      const sounds=sound&&!converted?new EncodedPacketSink(sound.track):undefined;
      let target=Math.min(resume,Math.max(0,duration-.1));
      let jump:number|undefined;
      const contains=(ranges:TimeRanges,position:number)=>{
        for(let i=0;i<ranges.length;i++)
          if(position>=ranges.start(i)-.05&&position<ranges.end(i))return true;
        return false;
      };
      const seek=()=>{
        const position=video.currentTime;
        if(Math.abs(position-target)>.35&&!contains(video.buffered,position))
          jump=Math.max(0,Math.min(position,duration-.1));
      };
      video.addEventListener("seeking",seek,{signal});
      while(!signal.aborted){
        const first=await pictures.getKeyPacket(target)??await pictures.getFirstKeyPacket();
        if(!first)throw Error("La fuente no entregó un fotograma inicial.");
        const audioStart=sounds&&(await sounds.getPacket(first.timestamp)??await sounds.getFirstPacket());
        const picturePackets=pictures.packets(first);
        const audioPackets=audioStart&&sounds?sounds.packets(audioStart):undefined;
        const audioSamples=converted?.samples.samples(first.timestamp);
        const ready:Uint8Array[]=[];
        const collect=(data:Uint8Array)=>{ready.push(data);};
        const output=new Output({target:new NullTarget(),
          format:new Mp4OutputFormat({fastStart:"fragmented",minimumFragmentDuration:.6,
            onFtyp:collect,onMoov:collect,onMoof:collect,onMdat:collect}),
        });
        const videoOut=new EncodedVideoPacketSource(videoCodec!);
        output.addVideoTrack(videoOut);
        const audioOut=converted?.output()??(sound?.codec?new EncodedAudioPacketSource(sound.codec):undefined);
        if(audioOut)output.addAudioTrack(audioOut);
        const flush=async()=>{
          if(!ready.length||signal.aborted||jump!==undefined)return;
          const size=ready.reduce((total,chunk)=>total+chunk.byteLength,0);
          const data=new Uint8Array(size);
          let offset=0;
          for(const chunk of ready.splice(0)){data.set(chunk,offset);offset+=chunk.byteLength;}
          const behind=video.currentTime-35;
          if(behind>0&&buffer.buffered.length&&buffer.buffered.start(0)<behind-8)
            await update(buffer,signal,()=>buffer.remove(0,behind));
          await update(buffer,signal,()=>buffer.appendBuffer(data));
        };

        try {
          await output.start();
          let [picture,voice,sample]=await Promise.all([picturePackets.next(),audioPackets?.next(),audioSamples?.next()]);
          let firstPicture=true,firstVoice=true;
          try { while(jump===undefined&&!signal.aborted){
            const pictureTime=picture.value?.timestamp??Infinity;
            const voiceTime=voice?.value?.timestamp??sample?.value?.timestamp??Infinity;
            const nextTime=Math.min(pictureTime,voiceTime);
            if(!Number.isFinite(nextTime))break;
            const ahead=nextTime-Math.max(target,video.currentTime);
            if(ahead>24){
              await wait(180);
              continue;
            }
            if(!picture.done&&pictureTime<=voiceTime){
              await videoOut.add(picture.value,firstPicture?{decoderConfig:videoConfig!}:undefined);
              firstPicture=false;picture=await picturePackets.next();
            }else if(voice&&!voice.done&&audioOut instanceof EncodedAudioPacketSource&&audioPackets){
              await audioOut.add(voice.value,firstVoice?{decoderConfig:soundConfig!}:undefined);
              firstVoice=false;voice=await audioPackets.next();
            }else if(sample&&!sample.done&&audioOut instanceof AudioSampleSource&&audioSamples){
              const frame=sample.value;
              sample=undefined;
              try{await audioOut.add(frame);}finally{frame.close();}
              sample=await audioSamples.next();
            }
            await flush();
          }}finally{sample?.value?.close();}
          if(jump===undefined&&!signal.aborted){
            await output.finalize();
            await flush();
            if(mediaSource.readyState==="open")mediaSource.endOfStream();
            while(jump===undefined&&!signal.aborted)await wait(180);
          }
        } finally {
          void picturePackets.return();
          void audioPackets?.return();
          void audioSamples?.return();
          if(output.state!=="finalized")await output.cancel();
        }
        if(signal.aborted)return;
        target=jump??target;
        jump=undefined;
        if(mediaSource.readyState==="open"&&buffer.buffered.length){
          const end=buffer.buffered.end(buffer.buffered.length-1);
          await update(buffer,signal,()=>buffer.remove(0,end));
        }
      }
    }
    return {url,type:"video/mp4",audio:options.map(item=>item.details),audioTrack:sound?.details.id};
  } catch(error){
    dispose();
    if(signal.aborted)throw signal.reason;
    throw Error(publicError(error));
  }
};
