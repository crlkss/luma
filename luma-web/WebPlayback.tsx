import {useEffect,type ComponentProps} from "react";
import Player from "@/components/Player";
import type {MediaAdapter} from "@/components/media-adapter";

const adapt:MediaAdapter=async input=>{
  if(!input.source.webPlayback)return;
  const {remuxMatroska}=await import("./remux-matroska");
  return remuxMatroska(input);
};

export default function WebPlayback(props:ComponentProps<typeof Player>){
  const needsAdapter=props.sources.some(source=>!!source.webPlayback);
  useEffect(()=>{if(needsAdapter)void import("./remux-matroska").catch(()=>{});},[needsAdapter]);
  return <Player {...props} mediaAdapter={adapt} loadHls={()=>import("./hls-playback")}/>;
}
