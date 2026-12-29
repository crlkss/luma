import {useEffect,useMemo,type ComponentProps} from "react";
import Player from "@/components/Player";
import type {MediaAdapter} from "@/components/media-adapter";
import {prepareGatewaySource} from "./media-gateway-client";
import type {Source} from "@/lib/types";
import ExternalPlayback from "./ExternalPlayback";
import {isAppleMobile} from "./external-player";

const prepareSource=async(source:Source,signal:AbortSignal,diagnose?:(code:string)=>void)=>{
  if(source.webPlayback!=="compat-hls"&&source.webPlayback!=="compat-hybrid")return;
  try{return await prepareGatewaySource(source,signal,diagnose);}
  catch(error){
    signal.throwIfAborted();
    if(source.webPlayback!=="compat-hybrid")throw error;
    diagnose?.("PROXY-REMUX-LOCAL");
    return undefined;
  }
};

const adapt:MediaAdapter=async input=>{
  if(!input.source.webPlayback)return;
  if(input.source.webPlayback==="compat-hybrid"){
    const local=new AbortController();
    const cancel=()=>local.abort(input.signal.reason);
    input.signal.addEventListener("abort",cancel,{once:true});
    if(input.signal.aborted)cancel();
    try{
      input.diagnose?.("PROXY-REMUX-LOCAL");
      const {remuxMatroska}=await import("./remux-matroska");
      const result=await remuxMatroska({...input,signal:local.signal,source:{...input.source,
        url:input.source.url.replace(/index\.m3u8$/,"raw"),webPlayback:"matroska",webRequestHeaders:{}}});
      if(result?.url.startsWith("blob:"))return result;
    }catch(error){input.signal.throwIfAborted();}
    local.abort();input.signal.removeEventListener("abort",cancel);
    throw Error("No se pudo preparar esta edición en el proxy ni en el dispositivo.");
  }
  if(input.source.webPlayback==="compat-hls")return prepareGatewaySource(input.source,input.signal,input.diagnose);
  const {remuxMatroska}=await import("./remux-matroska");
  return remuxMatroska(input);
};

export default function WebPlayback(props:ComponentProps<typeof Player>){
  const needsAdapter=props.sources.some(source=>source.webPlayback==="matroska"||source.webPlayback==="probe-matroska");
  useEffect(()=>{if(needsAdapter)void import("./remux-matroska").catch(()=>{});},[needsAdapter]);
  const sources=useMemo(()=>props.sources.filter(
    source=>source.providerId==="luma-media-gateway"&&(source.webPlayback==="compat-hls"||source.webPlayback==="compat-hybrid")
  ),[props.sources]);
  if(isAppleMobile(navigator.userAgent,navigator.platform,navigator.maxTouchPoints))return <ExternalPlayback {...props} sources={sources} key={props.playKey}/>;
  return <Player {...props} sources={sources} mediaAdapter={adapt} prepareSource={prepareSource} loadHls={()=>import("./hls-playback")}/>;
}
