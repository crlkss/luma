import {Input,UrlSource,MATROSKA,WEBM,MP4,Output,Mp4OutputFormat,NullTarget,
  EncodedAudioPacketSource,EncodedVideoPacketSource,EncodedPacketSink,UnsupportedInputFormatError} from "mediabunny";
import {nuveNotice,nuveNoticeMessage} from "@/lib/nuve-notice";
import type {MediaAdapter} from "@/components/media-adapter";
import {trackLanguage,trackLanguagePriority} from "@/lib/track-language.cjs";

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

export const remuxMatroska:MediaAdapter=async ({source,video,resume,audioLanguages,signal,onError})=>{
  if(signal.aborted)throw signal.reason;
  const input=new Input({
    formats:source.webPlayback==="probe-matroska"?[MATROSKA,WEBM,MP4]:[MATROSKA,WEBM],
    source:new UrlSource(new Request(source.url,{cache:"no-store",credentials:"omit"}),{
      maxCacheSize:12*mb,parallelism:2,getRetryDelay:()=>null,handleUnhandledError:()=>{},
    }),
  });
  let url="";
  const dispose=()=>{
    input.dispose();
    if(url)URL.revokeObjectURL(url);
  };
  signal.addEventListener("abort",dispose,{once:true});
  try {
    await input.getFormat();
  }catch(error){
    dispose();signal.removeEventListener("abort",dispose);
    if(signal.aborted)throw signal.reason;
    if(error instanceof UnsupportedInputFormatError||source.webPlayback==="probe-matroska")return;
    throw Error("No se pudo leer el contenedor de esta fuente desde el navegador.");
  }

  try {
    const Mse=window.MediaSource||(window as Window&{ManagedMediaSource?:typeof MediaSource}).ManagedMediaSource;
    if(!Mse)throw Error("Este navegador no puede preparar el contenedor de esta edición.");
    const [videoTrack,soundTracks]=await Promise.all([input.getPrimaryVideoTrack(),input.getAudioTracks()]);
    if(!videoTrack)throw Error("La fuente no contiene una pista de video.");
    const videoConfig=await videoTrack.getDecoderConfig();
    const videoCodec=await videoTrack.getCodec();
    if(!videoCodec||!videoConfig||!Mse.isTypeSupported(`video/mp4; codecs="${videoConfig.codec}"`))
      throw Error(`Este dispositivo no admite el video ${videoConfig?.codec||"de esta edición"}. Elige otra fuente o calidad.`);

    const audio=await Promise.all(soundTracks.map(async track=>{
      const [config,codec,language,name]=await Promise.all([
        track.getDecoderConfig(),track.getCodec(),track.getLanguageCode(),track.getName(),
      ]);
      const code=trackLanguage(language,name??"");
      const preferred=audioLanguages.findIndex(item=>trackLanguagePriority(item,code)>0);
      return {track,config,codec,code,score:preferred<0?0:100-preferred};
    }));
    const sound=audio.sort((a,b)=>b.score-a.score).find(item=>item.codec&&item.config&&
      Mse.isTypeSupported(`video/mp4; codecs="${videoConfig.codec}, ${item.config.codec}"`));
    if(soundTracks.length&&!sound)throw Error("Este dispositivo no admite las pistas de audio de esta edición.");
    const mime=`video/mp4; codecs="${[videoConfig.codec,sound?.config?.codec].filter(Boolean).join(", ")}"`;
    const duration=await input.getDurationFromMetadata()??await videoTrack.computeDuration();
    if(signal.aborted)throw signal.reason;
    if(nuveNotice(source,duration))throw Error(nuveNoticeMessage);

    const mediaSource=new Mse();
    video.disableRemotePlayback=true;
    url=URL.createObjectURL(mediaSource);
    mediaSource.addEventListener("sourceopen",()=>void pump().catch(error=>{
      if(!signal.aborted)onError(publicError(error));
    }),{once:true});

    async function pump(){
      if(signal.aborted)return;
      const buffer=mediaSource.addSourceBuffer(mime);
      if(duration>0)mediaSource.duration=duration;
      const pictures=new EncodedPacketSink(videoTrack!);
      const sounds=sound&&new EncodedPacketSink(sound.track);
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
        const ready:Uint8Array[]=[];
        const collect=(data:Uint8Array)=>{ready.push(data);};
        const output=new Output({target:new NullTarget(),
          format:new Mp4OutputFormat({fastStart:"fragmented",minimumFragmentDuration:.6,
            onFtyp:collect,onMoov:collect,onMoof:collect,onMdat:collect}),
        });
        const videoOut=new EncodedVideoPacketSource(videoCodec!);
        output.addVideoTrack(videoOut);
        const audioOut=sound?.codec?new EncodedAudioPacketSource(sound.codec):undefined;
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
          let [picture,voice]=await Promise.all([picturePackets.next(),audioPackets?.next()]);
          let firstPicture=true,firstVoice=true;
          while((!picture.done||voice&&!voice.done)&&jump===undefined&&!signal.aborted){
            const nextTime=Math.min(picture.value?.timestamp??Infinity,voice?.value?.timestamp??Infinity);
            if(nextTime>Math.max(target,video.currentTime)+24){
              await wait(180);
              continue;
            }
            if(!picture.done&&(!voice||voice.done||picture.value.timestamp<=voice.value.timestamp)){
              await videoOut.add(picture.value,firstPicture?{decoderConfig:videoConfig!}:undefined);
              firstPicture=false;picture=await picturePackets.next();
            }else if(voice&&!voice.done&&audioOut&&audioPackets){
              await audioOut.add(voice.value,firstVoice?{decoderConfig:sound!.config!}:undefined);
              firstVoice=false;voice=await audioPackets.next();
            }
            await flush();
          }
          if(jump===undefined&&!signal.aborted){
            await output.finalize();
            await flush();
            if(mediaSource.readyState==="open")mediaSource.endOfStream();
            while(jump===undefined&&!signal.aborted)await wait(180);
          }
        } finally {
          void picturePackets.return();
          void audioPackets?.return();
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
    return {url,type:"video/mp4"};
  } catch(error){
    dispose();
    if(signal.aborted)throw signal.reason;
    throw Error(publicError(error));
  }
};
