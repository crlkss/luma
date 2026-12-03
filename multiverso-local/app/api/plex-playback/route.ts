import {timingSafeEqual} from "node:crypto";
import {plexPart} from "@/lib/luma/plex";
import {plexConnection, plexRequest, plexSignature} from "@/lib/plex";
import {localRequest} from "@/lib/security";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function GET(request: Request) {
  const headers=new Headers({"Cache-Control":"private,no-store", "X-Content-Type-Options":"nosniff"});
  try{
    localRequest(request);
    const params=new URL(request.url).searchParams, connection=plexConnection();
    const part=params.get("part")||"", signature=params.get("signature")||"", expires=params.get("expires")||"";
    const currentHour=Math.floor(Date.now()/3600000);
    if(!connection||!plexPart.test(part)||!/^[a-f0-9]{64}$/.test(signature)||!/^\d{1,10}$/.test(expires)||
      Number(expires)<=currentHour||Number(expires)>currentHour+12||
      !timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(plexSignature(connection,`${expires}:${part}`),"hex")))
      return new Response(null,{status:403,headers});
    const range=request.headers.get("range");
    if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return new Response(null,{status:416,headers});
    const upstream=await plexRequest(connection,part,request.signal,range??undefined);
    if(!upstream.ok){
      const contentRange=upstream.headers.get("content-range");
      if(upstream.status===416&&contentRange)headers.set("content-range",contentRange);
      await upstream.body?.cancel();
      return new Response(null,{status:upstream.status===416?416:502,headers});
    }
    const type=upstream.headers.get("content-type")||"";
    if(!/^(?:video\/|application\/(?:octet-stream|x-matroska))/i.test(type)){
      await upstream.body?.cancel();return new Response(null,{status:502,headers});
    }
    for(const name of ["content-type","content-length","content-range","accept-ranges"]){
      const value=upstream.headers.get(name);if(value)headers.set(name,value);
    }
    return new Response(upstream.body,{status:upstream.status,headers});
  }catch{return new Response(null,{status:502,headers});}
}
