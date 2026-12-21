import {useEffect,useMemo,type ComponentProps} from "react";
import Player from "@/components/Player";
import type {MediaAdapter} from "@/components/media-adapter";
import {prepareGatewaySource} from "./media-gateway-client";

const adapt:MediaAdapter=async input=>{
  if(!input.source.webPlayback)return;
  if(input.source.webPlayback==="compat-hls")return prepareGatewaySource(input.source,input.signal,input.diagnose);
  const {remuxMatroska}=await import("./remux-matroska");
  return remuxMatroska(input);
};

export default function WebPlayback(props:ComponentProps<typeof Player>){
  const needsAdapter=props.sources.some(source=>source.webPlayback==="matroska"||source.webPlayback==="probe-matroska");
  useEffect(()=>{if(needsAdapter)void import("./remux-matroska").catch(()=>{});},[needsAdapter]);
  const sources=useMemo(()=>props.sources.filter(
    source=>source.providerId==="luma-media-gateway"&&source.webPlayback==="compat-hls"
  ),[props.sources]);
  return <Player {...props} sources={sources} mediaAdapter={adapt} loadHls={()=>import("./hls-playback")}/>;
}
