import type {Source} from "@/lib/types";

declare const __LUMA_MEDIA_GATEWAY__:string;
export type MediaSession={profile:string;token:string};
type Query={key:string;imdb?:string;tmdbId?:number;type:"movie"|"tv";season?:number;episode?:number;preferredLanguage?:string};
type ManagedEdition={id:string;path:string;name:string;quality?:number;prepare?:boolean};
const pathPattern=/^\/v1\/media\/[a-f0-9]{48}\/index\.m3u8$/;

function gatewayEndpoint(){
  try{
    const url=new URL(__LUMA_MEDIA_GATEWAY__);
    if(url.protocol==="https:"&&!url.username&&!url.password&&url.href===url.origin+"/")return url.origin;
  }catch{}
}
const gateway=gatewayEndpoint();

export async function managedSources(query:Query,session:MediaSession,signal:AbortSignal){
  if(!gateway)return {sources:[] as Source[],unavailable:0};
  const primary=query.imdb&&/^tt\d{7,12}$/.test(query.imdb)?query.imdb:query.tmdbId?"tmdb:"+query.tmdbId:undefined;
  const id=primary?(query.type==="movie"?primary:query.season!==undefined&&query.episode!==undefined?
    primary+`:${query.season}:${query.episode}`:undefined):undefined;
  const response=await fetch(gateway+"/v1/resolve",{
    method:"POST",headers:{Authorization:"Bearer "+session.token,"Content-Type":"application/json"},
    signal:AbortSignal.any([signal,AbortSignal.timeout(8_500)]),
    credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",
    body:JSON.stringify({profile:session.profile,key:query.key,id,language:query.preferredLanguage}),
  });
  if(!response.ok)throw Error("La pasarela no pudo consultar las fuentes de este perfil.");
  const body=await response.json();
  const sources=(Array.isArray(body.sources)?body.sources as ManagedEdition[]:[]).slice(0,10).flatMap(item=>{
    if(!/^[a-f0-9]{48}$/.test(item?.id)||!pathPattern.test(item.path)||typeof item.name!=="string")return [];
    return [{id:"compat:"+item.id,name:item.name+" · Compatible",url:gateway+item.path,
      kind:"hls",quality:item.quality,provider:item.name,providerId:"luma-media-gateway",
      priority:item.prepare?4:6,availability:"direct",webPlayback:item.prepare?"compat-hls":undefined} satisfies Source];
  });
  return {sources,unavailable:Number(body.unavailable)||0};
}

const failures:Record<string,string>={
  SERVICIO_OCUPADO:"La pasarela está preparando otros videos. Inténtalo de nuevo en un momento.",
  YA_HAY_UNA_CONVERSION:"Tu perfil ya tiene un video en preparación.",
  SESION_NO_DISPONIBLE:"La sesión caducó. Vuelve a abrir el título.",
  SESION_CADUCADA:"La sesión caducó. Vuelve a abrir el título.",
  ORIGEN_DENEGADO:"El proveedor no autorizó la reproducción.",
  ORIGEN_RED_O_TLS:"La pasarela no pudo conectar con el servidor de video.",
  TAMANO_O_RESPUESTA_NO_ADMITIDOS:"El origen no entregó un archivo compatible con los límites de la pasarela.",
  MEDIO_SUPERA_LIMITE:"El archivo supera el tamaño permitido por la pasarela.",
  CONVERSION_FALLIDA:"La pasarela no pudo convertir este archivo a HLS.",
};

export async function prepareGatewaySource(source:Source,signal:AbortSignal,diagnose?:(code:string)=>void){
  const address=new URL(source.url);
  if(!gateway||address.origin!==gateway||!pathPattern.test(address.pathname)||address.search||address.hash)
    throw Error("El enlace de compatibilidad no es válido.");
  const status=address.href.replace(/index\.m3u8$/,"prepare");
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(180_000)]);
  diagnose?.("PASARELA-PREPARANDO");
  while(!deadline.aborted){
    const response=await fetch(status,{method:"POST",signal:deadline,credentials:"omit",
      redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"}).catch(error=>{
      if(deadline.aborted&&!signal.aborted)throw Error("La pasarela sigue preparando el video. Vuelve a intentar esta fuente.");
      throw error;
    });
    if(response.status===200){
      diagnose?.("PASARELA-HLS-LISTO");
      return {url:address.href,type:"application/x-mpegURL"};
    }
    if(response.status!==202){
      const {code}=await response.json().catch(()=>({}));
      diagnose?.(typeof code==="string"&&Object.hasOwn(failures,code)?"PASARELA-"+code:"PASARELA-ERROR");
      throw Error(typeof code==="string"&&Object.hasOwn(failures,code)?failures[code]:"La pasarela no pudo preparar este video.");
    }
    await new Promise<void>(resolve=>setTimeout(resolve,1250));
  }
  signal.throwIfAborted();
  throw Error("La pasarela sigue preparando el video. Vuelve a intentar esta fuente.");
}
