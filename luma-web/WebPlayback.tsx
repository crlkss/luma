import type {ComponentProps} from "react";
import Player from "@/components/Player";
import type {MediaAdapter} from "@/components/media-adapter";

const adapt:MediaAdapter=async input=>{
  if(!input.source.webPlayback)return;
  const {remuxMatroska}=await import("./remux-matroska");
  return remuxMatroska(input);
};

export default function WebPlayback(props:ComponentProps<typeof Player>){
  return <Player {...props} mediaAdapter={adapt}/>;
}
