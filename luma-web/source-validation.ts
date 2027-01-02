import {isShortSource} from "@/lib/source-duration.cjs";

// Native metadata reads do not require JS access to cross-origin media bytes.
export function probeSourceDuration(url:string,expected:number|undefined,signal:AbortSignal):Promise<"valid"|"short"|"unknown"> {
  return new Promise(resolve=>{
    if(signal.aborted){resolve("unknown");return;}
    const video=document.createElement("video");
    video.preload="metadata";video.muted=true;video.playsInline=true;
    video.style.cssText="position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
    let completed=false;
    const finish=(result:"valid"|"short"|"unknown")=>{
      if(completed)return;
      completed=true;clearTimeout(timer);
      signal.removeEventListener("abort",unknown);
      video.removeEventListener("loadedmetadata",metadata);
      video.removeEventListener("error",unknown);
      video.removeAttribute("src");video.load();video.remove();
      resolve(result);
    };
    const unknown=()=>finish("unknown");
    const metadata=()=>finish(isShortSource(video.duration,expected)?"short":
      Number.isFinite(video.duration)&&video.duration>0?"valid":"unknown");
    const timer=window.setTimeout(unknown,3500);
    signal.addEventListener("abort",unknown,{once:true});
    video.addEventListener("loadedmetadata",metadata,{once:true});
    video.addEventListener("error",unknown,{once:true});
    document.body.append(video);
    video.src=url;video.load();
  });
}
