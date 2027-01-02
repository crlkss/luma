import type {Source} from "@/lib/types";
import type {TrackPreference} from "./series-tracks";

export type MediaAudioTrack={id:number;language:string;label:string;codec:string};

export type HlsPlayback = {
  selectLevel:(id:number)=>void;
  selectAudio:(id:number)=>void;
  selectSubtitle:(track?:TextTrack)=>void;
  destroy:()=>void;
};

export type OpenHls = (options:{
  video:HTMLVideoElement;
  url:string;
  audioLanguages:string[];
  audioPreference?:TrackPreference;
  subtitlesOff:boolean;
  levels:(rows:{id:number;height:number}[])=>void;
  audio:(rows:MediaAudioTrack[],selected:number)=>void;
  onError:(message:string)=>void;
  diagnose:(code:string,detail?:string)=>void;
})=>HlsPlayback|undefined;

export type MediaAdapter = (input:{
  source: Source;
  file?: File;
  expectedDuration?: number;
  live?: boolean;
  video: HTMLVideoElement;
  resume: number;
  audioLanguages: string[];
  audioPreference?:TrackPreference;
  audioTrack?:number;
  signal: AbortSignal;
  onError: (message:string)=>void;
  diagnose?: (code:string,detail?:string)=>void;
})=>Promise<{url:string;type:string;audio?:MediaAudioTrack[];audioTrack?:number}|undefined>;
