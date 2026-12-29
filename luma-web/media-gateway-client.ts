import type {Source} from "@/lib/types";

declare const __LUMA_MEDIA_GATEWAY__:string;
export type MediaSession={profile:string;token:string};
export type WebMediaProvider={manifest:string};
type Query={key:string;providers?:WebMediaProvider[];channel?:{id:string;type:string;provider:string};imdb?:string;tmdbId?:number;type:"movie"|"tv";season?:number;episode?:number;preferredLanguage?:string};
type ManagedEdition={id:string;path:string;name:string;quality?:number;prepare?:boolean;clientRemux?:boolean};
type GatewayInvite={origin:string;code:string};
const pathPattern=/^\/v1\/media\/([a-f0-9]{48})\/index\.m3u8$/;
const invitePattern=/^[a-f0-9]{48}$/;
const inviteStorageKey="luma:web:media-invite";

function httpsOrigin(value:unknown){
  if(typeof value!=="string"||!value.startsWith("https://")||value.length>300)return;
  try{
    const url=new URL(value);
    if(url.href===url.origin+"/")return url.origin;
  }catch{}
}

function validInvite(origin:unknown,code:unknown):GatewayInvite|undefined{
  const endpoint=httpsOrigin(origin);
  if(endpoint&&typeof code==="string"&&invitePattern.test(code))return {origin:endpoint,code};
}

function browserInvite(){
  if(typeof window==="undefined")return;
  const params=new URLSearchParams(location.hash.slice(1));
  const fromLink=validInvite(params.get("origen"),params.get("proxy"));
  if(fromLink)return fromLink;
  try{
    const saved=JSON.parse(localStorage.getItem(inviteStorageKey)??"null");
    return validInvite(saved?.origin,saved?.code);
  }catch{}
}

function saveBrowserInvite(invite:GatewayInvite){
  if(typeof window==="undefined")return;
  try{localStorage.setItem(inviteStorageKey,JSON.stringify(invite));}catch{}
  if(new URLSearchParams(location.hash.slice(1)).get("proxy")===invite.code)
    history.replaceState(history.state,"",location.pathname+location.search);
}

async function matchesInvite(invite:GatewayInvite,hash:unknown){
  if(typeof hash!=="string"||!/^[a-f0-9]{64}$/.test(hash))return false;
  const bytes=new TextEncoder().encode(invite.code+"\n"+invite.origin);
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")===hash;
}

export function mediaGatewayClient(fetcher:typeof fetch,appBase?:URL,buildOrigin?:string,
  readInvite=browserInvite,saveInvite=saveBrowserInvite){
  const viewer=globalThis.crypto.randomUUID();
  let endpoint=httpsOrigin(buildOrigin);
  let accessCode:string|undefined;
  let discovery:Promise<string|undefined>|undefined;
  let retryAfter=0;
  let enteredInvite:GatewayInvite|undefined;
  const options={credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"strict-origin"} as const;

  async function gatewayEndpoint(signal:AbortSignal){
    signal.throwIfAborted();
    if(endpoint||appBase?.protocol!=="https:"||retryAfter>Date.now())return endpoint;
    // This file is published by the same site as the app. User-supplied media
    // URLs and addon responses never determine where a profile token is sent.
    discovery??=fetcher(new URL("media-gateway.json",appBase),{
      ...options,mode:"same-origin",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(2500),
    }).then(async response=>{
      if(!response.ok||!response.headers.get("content-type")?.startsWith("application/json"))return;
      const config=await response.json();
      if(config?.inviteHash){
        const candidate=enteredInvite??readInvite();
        if(!candidate||!await matchesInvite(candidate,config.inviteHash))return;
        endpoint=candidate.origin;
        accessCode=candidate.code;
        saveInvite(candidate);
      }else endpoint=httpsOrigin(config?.origin);
      return endpoint;
    }).catch(()=>undefined).finally(()=>{
      discovery=undefined;
      retryAfter=endpoint?0:Date.now()+1000;
    });
    const origin=await discovery;
    signal.throwIfAborted();
    return origin;
  }

  async function checkConnection(signal:AbortSignal){
    const gateway=await gatewayEndpoint(signal);
    if(!gateway)throw Error("PROXY-CONFIG · El servidor de reproducción aún no está configurado.");
    try{
      const response=await fetcher(gateway+"/health",{...options,signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
      if(!response.ok||!(await response.json()).ready)throw Error("Sin respuesta");
      return gateway;
    }catch{
      signal.throwIfAborted();
      throw Error("PROXY-RED · No se pudo conectar al proxy. Comprueba tu conexión a Internet e inténtalo de nuevo.");
    }
  }
  async function importInvite(link:string,signal:AbortSignal){
    const url=new URL(link);
    if(url.origin!==appBase?.origin||url.pathname!==appBase.pathname)throw Error("Usa el enlace privado de esta instalación de Luma.");
    const params=new URLSearchParams(url.hash.slice(1));
    const invite=validInvite(params.get("origen"),params.get("proxy"));
    if(!invite)throw Error("El enlace privado está incompleto.");
    enteredInvite=invite;endpoint=undefined;accessCode=undefined;retryAfter=0;discovery=undefined;
    return checkConnection(signal);
  }
  async function managedSources(query:Query,session:MediaSession,signal:AbortSignal,onEarly?:(sources:Source[])=>void){
    const gateway=await gatewayEndpoint(signal);
    if(!gateway)throw Error("PROXY-CONFIG · El servidor de reproducción aún no está configurado.");
    const suffix=query.type==="movie"?"":query.season!==undefined&&query.episode!==undefined?
      `:${query.season}:${query.episode}`:undefined;
    const imdb=query.imdb&&/^tt\d{7,12}$/.test(query.imdb)?query.imdb:undefined;
    const tmdb=suffix!==undefined&&query.tmdbId?`tmdb:${query.tmdbId}${suffix}`:undefined;
    const id=imdb&&suffix!==undefined?imdb+suffix:tmdb;
    const response=await fetcher(gateway+"/v1/resolve",{
      ...options,method:"POST",headers:{Authorization:"Bearer "+session.token,"Content-Type":"application/json",
        ...(accessCode?{"X-Luma-Access":accessCode}:{}),...(onEarly?{Accept:"application/x-ndjson"}:{})},
      signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
      body:JSON.stringify({profile:session.profile,key:query.key,channel:query.channel,providers:query.providers,viewer,id,tmdb,language:query.preferredLanguage}),
    }).catch(error=>{
      signal.throwIfAborted();
      if(error instanceof DOMException&&error.name==="TimeoutError")
        throw Error("PROXY-TIEMPO · El proxy no respondió a tiempo al buscar las fuentes.");
      throw Error("PROXY-RED · Este dispositivo no pudo conectar con el proxy por HTTPS. Comprueba tu conexión a Internet e inténtalo más tarde.");
    });
    if(!response.ok){
      const {code}=await response.json().catch(()=>({}));
      if(code==="PERFIL_REQUERIDO")throw Error("PROXY-PERFIL · Vuelve a abrir tu perfil de Luma.");
      if(code==="INVITACION_REQUERIDA")throw Error("PROXY-INVITACIÓN · Abre el enlace privado vigente en este dispositivo.");
      throw Error("PROXY-HTTP-"+response.status+" · El proxy rechazó la consulta.");
    }
    const parse=(body:any)=>{
    const sources=(Array.isArray(body?.sources)?body.sources as ManagedEdition[]:[]).slice(0,10).flatMap(item=>{
      if(!item||typeof item.name!=="string"||typeof item.id!=="string"||typeof item.path!=="string"||
        pathPattern.exec(item.path)?.[1]!==item.id)return [];
      return [{id:"compat:"+item.id,name:item.name+" · Compatible",url:gateway+item.path,
        kind:"hls",quality:item.quality,provider:item.name,providerId:"luma-media-gateway",
        priority:item.prepare?4:6,availability:"direct",webPlayback:item.clientRemux?"compat-hybrid":"compat-hls"} satisfies Source];
    });
    return {sources,unavailable:Number(body?.unavailable)||0};
    };
    if(onEarly&&response.headers.get("content-type")?.includes("application/x-ndjson")&&response.body){
      const reader=response.body.getReader(),decoder=new TextDecoder();let pending="",result={sources:[] as Source[],unavailable:0};
      try{
        while(true){
          const {done,value}=await reader.read();pending+=decoder.decode(value,{stream:!done});
          const lines=pending.split("\n");pending=lines.pop()??"";
          for(const line of lines){if(!line.trim())continue;result=parse(JSON.parse(line));if(result.sources.length)onEarly(result.sources);}
          if(done)return result;
        }
      }finally{await reader.cancel().catch(()=>{});}
    }
    return parse(await response.json());
  }

  async function verifyVideoRange(root:URL,signal:AbortSignal){
    const base=new URL(".",root);
    let current=root;
    for(let depth=0;depth<4;depth++){
      const playlist=await fetcher(current,{...options,signal});
      if(!playlist.ok)throw Error("PROXY-MANIFIESTO · El proxy no pudo entregar la lista de vídeo.");
      const lines=(await playlist.text()).trim().split(/\r?\n/);
      if(lines[0]!=="#EXTM3U")throw Error("PROXY-MANIFIESTO · La respuesta no contiene HLS.");
      const media=lines.some(line=>line.startsWith("#EXTINF:"));
      const entry=media?lines.find(line=>line&&!line.startsWith("#")):
        lines[lines.findIndex(line=>line.startsWith("#EXT-X-STREAM-INF:"))+1];
      if(!entry||entry.startsWith("#"))break;
      const next=new URL(entry,current);
      if(next.origin!==base.origin||!next.pathname.startsWith(base.pathname)||next.username||next.password)break;
      if(!media){current=next;continue;}
      const response=await fetcher(next,{...options,headers:{Range:"bytes=0-1"},signal});
      if(response.status===206&&/^bytes 0-1\/\d+$/.test(response.headers.get("Content-Range")??"")&&
          (await response.arrayBuffer()).byteLength===2)return;
      await response.body?.cancel().catch(()=>{});
      throw Error("PROXY-RANGO · El primer segmento no entregó los dos bytes solicitados.");
    }
    throw Error("PROXY-MANIFIESTO · El proxy no encontró un segmento de vídeo en esta edición.");
  }

  async function prepareGatewaySource(source:Source,signal:AbortSignal,diagnose?:(code:string)=>void){
    const address=new URL(source.url);
    const gateway=await gatewayEndpoint(signal);
    if(!gateway||!pathPattern.test(address.pathname)||address.href!==gateway+address.pathname)
      throw Error("El enlace de compatibilidad no es válido.");
    const status=address.href.replace(/index\.m3u8$/,"prepare");
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(180_000)]);
    diagnose?.("PASARELA-PREPARANDO");
    let pollDelay=100;
    while(!deadline.aborted){
      const response=await fetcher(status,{...options,method:"POST",signal:deadline}).catch(error=>{
        if(deadline.aborted&&!signal.aborted)throw Error("La pasarela sigue preparando el video. Vuelve a intentar esta fuente.");
        signal.throwIfAborted();
        diagnose?.("PASARELA-RED");
        throw Error("Se perdió la conexión HTTPS con el proxy mientras preparaba el video.",{cause:error});
      });
      if(response.status===200){
        try{
          const checkSignal=AbortSignal.any([deadline,AbortSignal.timeout(15000)]);
          const ready=await response.json().catch(()=>({}));
          if(typeof ready.rangePath==="string"&&/^(?:segment-video-\d{6,8}\.m4s|r\/[a-f0-9]{48})$/.test(ready.rangePath)){
            const part=await fetcher(new URL(ready.rangePath,address),{...options,headers:{Range:"bytes=0-1"},signal:checkSignal});
            if(part.status!==206||!/^bytes 0-1\/\d+$/.test(part.headers.get("Content-Range")??"")||(await part.arrayBuffer()).byteLength!==2)
              throw Error("PROXY-RANGO · El primer segmento no entregó los dos bytes solicitados.");
          }else await verifyVideoRange(address,checkSignal);
        }catch(error){
          signal.throwIfAborted();
          diagnose?.(error instanceof Error&&error.message.startsWith("PROXY-")?error.message.split(" · ")[0]:"PROXY-LECTURA");
          throw error;
        }
        diagnose?.("PROXY-RANGO-206");
        diagnose?.("PASARELA-HLS-LISTO");
        return {url:address.href,type:"application/x-mpegURL"};
      }
      if(response.status!==202){
        const {code}=await response.json().catch(()=>({}));
        diagnose?.(typeof code==="string"&&Object.hasOwn(failures,code)?"PASARELA-"+code:"PASARELA-ERROR");
        throw Error(typeof code==="string"&&Object.hasOwn(failures,code)?failures[code]:"La pasarela no pudo preparar este video.");
      }
      await new Promise<void>(resolve=>setTimeout(resolve,pollDelay));
      pollDelay=Math.min(500,pollDelay+100);
    }
    signal.throwIfAborted();
    throw Error("La pasarela sigue preparando el video. Vuelve a intentar esta fuente.");
  }

  return {managedSources,prepareGatewaySource,connect:gatewayEndpoint,checkConnection,importInvite};
}

const failures:Record<string,string>={
  SERVICIO_OCUPADO:"La pasarela está preparando otros videos. Inténtalo de nuevo en un momento.",
  YA_HAY_UNA_CONVERSION:"Tu perfil ya tiene un video en preparación.",
  SESION_NO_DISPONIBLE:"La sesión caducó. Vuelve a abrir el título.",
  SESION_CADUCADA:"La sesión caducó. Vuelve a abrir el título.",
  ORIGEN_DENEGADO:"El proveedor no autorizó la reproducción.",
  ORIGEN_RED_O_TLS:"La pasarela no pudo conectar con el servidor de video.",
  FUENTE_AVISO:"El proveedor devolvió un aviso o un clip en lugar del título.",
  ARCHIVO_FUERA_DE_PERFIL:"La fuente supera la resolución o duración admitida por la pasarela.",
  TAMANO_O_RESPUESTA_NO_ADMITIDOS:"El origen no entregó un archivo compatible con los límites de la pasarela.",
  MEDIO_SUPERA_LIMITE:"El archivo supera el tamaño permitido por la pasarela.",
  CONVERSION_FALLIDA:"La pasarela no pudo convertir este archivo a HLS.",
};

const webGateway=mediaGatewayClient((...args)=>fetch(...args),
  typeof window==="undefined"?undefined:new URL(import.meta.env.BASE_URL,window.location.href),
  typeof __LUMA_MEDIA_GATEWAY__==="string"?__LUMA_MEDIA_GATEWAY__:undefined);
export const {managedSources,prepareGatewaySource,checkConnection,importInvite,connect:connectionOrigin}=webGateway;

export function activateGatewayInvite(){
  if(new URLSearchParams(location.hash.slice(1)).has("proxy"))
    void webGateway.connect(AbortSignal.timeout(3000)).catch(()=>{});
}
