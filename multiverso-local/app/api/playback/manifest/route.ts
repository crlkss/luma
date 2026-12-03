import {NextRequest,NextResponse} from "next/server";
import {localRequest,httpUrl} from "@/lib/security";
export const runtime="nodejs";

// Prepare the requested segment, but retain the full VOD timeline for seeks,
// subtitle timestamps and saved progress. TorrServer's seconds parameter alone
// truncates the media playlist, which would otherwise reset the player's clock.
export async function GET(req:NextRequest){
 try{
  localRequest(req);
  const upstream=httpUrl(req.nextUrl.searchParams.get("url")||"");
  if(!["127.0.0.1","localhost","[::1]"].includes(upstream.hostname)||!/^\/gst\/[\w-]+\/(master|video)\.m3u8$/.test(upstream.pathname))throw new Error("Lista local no permitida");
  const raw=Number(req.nextUrl.searchParams.get("start")||0);
  if(!Number.isFinite(raw)||raw<0||raw>604800)throw new Error("Posición inválida");
  const start=Math.floor(raw),master=upstream.pathname.endsWith("/master.m3u8");
  if(master)upstream.searchParams.set("seconds",String(start));
  else upstream.searchParams.delete("seconds");
  const response=await fetch(upstream,{redirect:"manual",cache:"no-store",signal:AbortSignal.any([req.signal,AbortSignal.timeout(60000)])});
  if(!response.ok)throw new Error(`No se pudo preparar el tramo (${response.status})`);
  const body=await response.text();
  if(!body.startsWith("#EXTM3U"))throw new Error("TorrServer no devolvió una lista HLS");
  const uri=(value:string)=>{
   const url=new URL(value,upstream);
   if(url.origin!==upstream.origin)throw new Error("Destino inesperado en la lista local");
   if(url.pathname.endsWith("/video.m3u8")){
    url.searchParams.delete("seconds");
    return `/api/playback/manifest?${new URLSearchParams({url:url.href,start:String(start)})}`;
   }
   if(url.pathname.endsWith("/init.mp4"))url.searchParams.set("seconds",String(start));
   return url.href;
  };
  const lines=body.split(/\r?\n/).filter(line=>!line.startsWith("#EXT-X-START:"));
  const rewritten=lines.map(line=>line.startsWith("#")?line.replace(/URI="([^"]+)"/g,(_,value)=>`URI="${uri(value)}"`):line.trim()?uri(line.trim()):line);
  if(!master)rewritten.splice(1,0,`#EXT-X-START:TIME-OFFSET=${start},PRECISE=YES`);
  return new Response(rewritten.join("\n"),{headers:{"Content-Type":"application/vnd.apple.mpegurl","Cache-Control":"no-store"}});
 }catch(error){return NextResponse.json({error:(error as Error).message},{status:502});}
}
