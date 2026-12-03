import {timingSafeEqual} from "node:crypto";
import {jellyfinId,jellyfinRequest,jellyfinSignature,readJellyfinConfig} from "@/lib/jellyfin";
import {localRequest} from "@/lib/security";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function GET(req:Request){
  try{localRequest(req);}catch{return new Response(null,{status:403});}
  try{
    const server=readJellyfinConfig();
    const asset=new URL(req.url).searchParams.get("asset")??"";
    const [item,edition,track,expires,mac,extra]=asset.split(".");
    if(!server||extra!==undefined||!jellyfinId.test(item)||!jellyfinId.test(edition)||
      !/^(video|\d{1,4})$/.test(track)||!/^\d{13}$/.test(expires)||Number(expires)<=Date.now()||!/^[a-f0-9]{64}$/.test(mac))
      return new Response(null,{status:404});
    const signature=jellyfinSignature(server,"playback",[item,edition,track,expires].join("."));
    if(!timingSafeEqual(Buffer.from(mac,"hex"),Buffer.from(signature,"hex")))return new Response(null,{status:404});
    const range=req.headers.get("range");
    if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return new Response(null,{status:416});
    const abort=new AbortController();
    const timer=setTimeout(()=>abort.abort(),6500);
    const signal=AbortSignal.any([abort.signal,req.signal]);
    let upstream:Response;
    try{
      upstream=track==="video"
        ?await jellyfinRequest(server,`Videos/${item}/stream`,{static:"true",mediaSourceId:edition},signal,range??undefined)
        :await jellyfinRequest(server,`Videos/${item}/${edition}/Subtitles/${track}/Stream.vtt`,{},signal);
    }finally{clearTimeout(timer);}
    const headers=new Headers({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});
    if(upstream.status===416){
      const value=upstream.headers.get("content-range");
      if(value)headers.set("Content-Range",value);
    }
    if(!upstream.ok){await upstream.body?.cancel();return new Response(null,{status:upstream.status===416?416:502,headers});}
    const type=upstream.headers.get("content-type")??"";
    if(track==="video"&&!/^(?:video\/|application\/(?:octet-stream|x-matroska))/i.test(type)){
      await upstream.body?.cancel();
      return new Response(null,{status:415,headers});
    }
    for(const key of ["content-type","accept-ranges","content-range","content-length"]){
      const value=upstream.headers.get(key);
      if(value)headers.set(key,value);
    }
    if(track!=="video")headers.set("Content-Type","text/vtt; charset=utf-8");
    return new Response(upstream.body,{status:upstream.status,headers});
  }catch{return new Response(null,{status:502});}
}
