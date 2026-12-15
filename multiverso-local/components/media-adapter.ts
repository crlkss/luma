import type {Source} from "@/lib/types";
import type {TrackPreference} from "./series-tracks";

export type MediaAudioTrack={id:number;language:string;label:string;codec:string};

export type MediaAdapter = (input:{
  source: Source;
  file?: File;
  video: HTMLVideoElement;
  resume: number;
  audioLanguages: string[];
  audioPreference?:TrackPreference;
  audioTrack?:number;
  signal: AbortSignal;
  onError: (message:string)=>void;
  diagnose?: (code:string,detail?:string)=>void;
})=>Promise<{url:string;type:string;audio?:MediaAudioTrack[];audioTrack?:number}|undefined>;
