import {createRoot} from "react-dom/client";
import type {Media} from "@/lib/types";
import {managedSources,prepareGatewaySource} from "../media-gateway-client";

const media:Media={id:32,type:"movie",title:"Fixture",overview:"",poster:"",backdrop:"",year:"2026",rating:0};
const profile="11111111-1111-1111-1111-111111111111";
const root=createRoot(document.getElementById("root")!);
const events:Array<{name:string;ms:number}>=[];
let began=0;
const mark=(name:string)=>{if(!events.some(event=>event.name===name))events.push({name,ms:Math.round(performance.now()-began)});};
Object.assign(window,{traceEvents:events});
document.getElementById("start")!.onclick=async()=>{
  began=performance.now();mark("click");
  const fixtureAbort=new AbortController();
  const optimized=new URLSearchParams(location.search).get("mode")==="optimized";
  const module=optimized?import("../WebPlayback"):import("@/components/Player");
  try{
    const seen=new WeakSet<HTMLVideoElement>();
    const observer=new MutationObserver(()=>{
      for(const video of document.querySelectorAll<HTMLVideoElement>("#root video")){
        if(seen.has(video))continue;
        seen.add(video);mark("video_created");
        video.addEventListener("loadedmetadata",()=>mark("metadata"),{once:true});
        video.addEventListener("canplay",()=>mark("buffer_ready"),{once:true});
        video.requestVideoFrameCallback(()=>{mark("first_frame");observer.disconnect();});
      }
    });
    observer.observe(document.getElementById("root")!,{childList:true,subtree:true});
    const result=await managedSources({key:"movie:32",type:"movie",tmdbId:32},{profile,token:"a".repeat(48)},fixtureAbort.signal);
    mark("source_resolved");
    if(!result.sources.length)throw Error("No fixture source");
    const {default:Player}=await module;mark("player_module_ready");
    root.render(<Player media={media} sources={result.sources} profile={profile} playKey="movie:32" resume={0} onClose={()=>mark("close_requested")}
      {...(!optimized?{mediaAdapter:input=>prepareGatewaySource(input.source,input.signal,input.diagnose),loadHls:()=>import("../hls-playback")}: {})}/>);
  }catch(error){mark("error");Object.assign(window,{traceError:String(error)});}
};
