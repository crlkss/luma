import {useEffect,useMemo,type ComponentProps} from "react";
import Player from "@/components/Player";
import type {MediaAdapter} from "@/components/media-adapter";
import ExternalPlayback from "./ExternalPlayback";
import {isAppleMobile} from "./external-player";

const adapt:MediaAdapter=async input=>{
  if(input.source.webPlayback!=="matroska"&&input.source.webPlayback!=="probe-matroska")return;
  const {remuxMatroska}=await import("./remux-matroska");
  return remuxMatroska(input);
};

export default function WebPlayback(props:ComponentProps<typeof Player>){
  const needsAdapter=props.sources.some(source=>source.webPlayback==="matroska"||source.webPlayback==="probe-matroska");
  useEffect(()=>{if(needsAdapter)void import("./remux-matroska").catch(()=>{});},[needsAdapter]);
  const sources=useMemo(()=>props.sources.filter(source=>source.kind!=="torrent"),[props.sources]);
  if(!sources.some(source=>source.offlineId)&&isAppleMobile(navigator.userAgent,navigator.platform,navigator.maxTouchPoints))return <ExternalPlayback {...props} sources={sources} key={props.playKey}/>;
  return <Player {...props} sources={sources} mediaAdapter={adapt} loadHls={()=>import("./hls-playback")}/>;
}
