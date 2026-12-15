import {lazy,useEffect,useState,type ComponentProps} from "react";
import Player from "@/components/Player";
import type {MediaAdapter} from "@/components/media-adapter";
import type {Source} from "@/lib/types";
import type {MoviSelection} from "./MoviPlayback";

const MoviPlayback=lazy(()=>import("./MoviPlayback"));

function canOpenMovi(source:Source){
  return source.kind==="http"&&!!source.webPlayback&&source.url.startsWith("https://");
}

const adapt:MediaAdapter=async input=>{
  if(!input.source.webPlayback)return;
  const {remuxMatroska}=await import("./remux-matroska");
  return remuxMatroska(input);
};

export default function WebPlayback(props:ComponentProps<typeof Player>){
  const [movi,setMovi]=useState<MoviSelection|undefined>(()=>{
    const source=props.sources.find(item=>item.id===props.preferredSourceId)??props.sources[0];
    if(!props.party&&source?.webPlayback==="matroska"&&canOpenMovi(source))return {source,position:props.resume};
  });
  const [standard,setStandard]=useState<MoviSelection>();
  const needsAdapter=props.sources.some(source=>!!source.webPlayback);
  useEffect(()=>{if(needsAdapter&&!movi)void import("./remux-matroska").catch(()=>{});},[needsAdapter,movi]);
  if(movi&&!props.party)
    return <MoviPlayback {...props} selection={movi} canOpen={canOpenMovi} onSelect={setMovi}
      onStandard={selection=>{setStandard(selection);setMovi(undefined);}}/>;
  return <Player {...props} mediaAdapter={adapt} preferredSourceId={standard?.source.id??props.preferredSourceId}
    resume={standard?.position??props.resume} initialMkv={standard?.file} movi={props.party?undefined:{
      canOpen:canOpenMovi,
      open:(source,position,file)=>setMovi({source,position,file}),
    }}/>;
}
