import type {Source} from "@/lib/types";

export type MediaAdapter = (input:{
  source: Source;
  video: HTMLVideoElement;
  resume: number;
  audioLanguages: string[];
  signal: AbortSignal;
  onError: (message:string)=>void;
})=>Promise<{url:string;type:string}|undefined>;
