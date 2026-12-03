import {NextRequest,NextResponse} from "next/server";
import {localRequest} from "@/lib/security";
import {readSonarrSubtitle,sonarrSubtitles} from "@/lib/sonarr-subtitles";

export const runtime="nodejs";

export async function GET(request:NextRequest){
  try{localRequest(request);}catch{return NextResponse.json({items:[]},{status:403});}
  const query=request.nextUrl.searchParams;
  const imdb=query.get("imdb")||"";
  const season=query.get("season")||"",episode=query.get("episode")||"";
  if(!/^tt\d{1,12}$/.test(imdb)||!/^\d{1,4}$/.test(season)||!/^\d{1,5}$/.test(episode))return NextResponse.json({items:[]});
  const items=await sonarrSubtitles(imdb,Number(season),Number(episode),request.signal).catch(()=>[]);
  return NextResponse.json({items});
}

export async function POST(request:NextRequest){
  try{localRequest(request);}catch{return NextResponse.json({error:"Acceso no permitido."},{status:403});}
  try{
    const {id}=await request.json();
    const text=typeof id==="string"&&/^[0-9a-f-]{36}$/.test(id)?await readSonarrSubtitle(id):undefined;
    if(text)return new Response(text,{headers:{"Content-Type":"text/vtt; charset=utf-8","Cache-Control":"no-store"}});
  }catch{}
  return NextResponse.json({error:"El subtítulo de Sonarr ya no está disponible."},{status:404});
}
