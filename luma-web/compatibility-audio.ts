import {AudioSampleSink,AudioSampleSource,canEncodeAudio,type InputAudioTrack} from "mediabunny";

export async function prepareCompatibleAudio(track:InputAudioTrack) {
  const codec=await track.getCodec();
  switch(codec){
    case "ac3": case "eac3": (await import("@mediabunny/ac3")).registerAc3Decoder();break;
    case "dts": (await import("@mediabunny/dts")).registerDtsDecoder();break;
    case "truehd": (await import("@mediabunny/truehd")).registerTrueHdDecoder();break;
  }
  if(!await track.canDecode())return;
  const format={numberOfChannels:2,sampleRate:48000};
  if(!await canEncodeAudio("aac",format))
    (await import("@mediabunny/aac-encoder")).registerAacEncoder();
  if(!await canEncodeAudio("aac",format))return;
  return {
    samples:new AudioSampleSink(track),
    output:()=>new AudioSampleSource({codec:"aac",bitrate:160000,transform:format}),
  };
}
