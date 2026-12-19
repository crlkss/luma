import {CustomSource} from "mediabunny";

const chunkSize=1024*1024;
const cacheSize=12*chunkSize;
const initialSize=256*1024;
const maxMemoryFallback=48*1024*1024;

export class NativePlaybackRequired extends Error {
  constructor(readonly type?:string){
    super("El navegador debe intentar reproducir directamente esta edición.");
  }
}

function nativeType(mime:string){
  if(/^(?:application|audio)\/(?:vnd\.apple\.mpegurl|x-mpegurl|mpegurl)$/.test(mime))return "application/x-mpegURL";
  if(["application/dash+xml","video/mp4","video/webm","video/quicktime","video/x-matroska","video/matroska"].includes(mime))return mime;
}

function byteLength(value:string|null){
  if(value===null||!/^\d+$/.test(value))return;
  const length=Number(value);
  if(Number.isSafeInteger(length)&&length>0)return length;
}

export class WebMediaReadError extends Error {
  name="WebMediaReadError";
}

export function boundedMediaSource(original:string,signal:AbortSignal,diagnose?:(code:string,detail?:string)=>void,
  requestHeaders?:Record<string,string>){
  // Redirects are common for signed CDN links. Fetch follows them while the
  // browser applies its normal CORS and Authorization-header rules.
  const sourceUrl=new URL(original);
  if(sourceUrl.protocol!=="https:")throw new WebMediaReadError("La fuente no usa HTTPS y Safari la bloquea en la web.");
  const credentials:RequestInit={credentials:"omit",cache:"no-store",redirect:"follow"};
  const controller=new AbortController();
  const abort=()=>controller.abort(signal.reason);
  signal.addEventListener("abort",abort,{once:true});
  if(signal.aborted)abort();
  const origin=(value:string)=>{
    try{const url=new URL(value);return `${url.protocol}//${url.host}`;}catch{return "origen desconocido";}
  };
  diagnose?.("HTTPS-ORIGEN",`${origin(original)} · contexto seguro ${window.isSecureContext?"sí":"no"}`);
  let first:Promise<{total:number;bytes:Uint8Array}>|undefined;
  let sequential:Blob|undefined;
  let effective=original;
  let reportedRange=false;
  let head: {url:string;metadata:Promise<{length:number;etag:string|null}|undefined>}|undefined;

  function requestSignal(timeoutMs:number){
    const request=new AbortController();let timedOut=false;
    const cancel=()=>request.abort(controller.signal.reason);
    controller.signal.addEventListener("abort",cancel,{once:true});
    const timer=setTimeout(()=>{timedOut=true;request.abort(new DOMException("Tiempo de espera agotado","TimeoutError"));},timeoutMs);
    return {signal:request.signal,timedOut:()=>timedOut,dispose:()=>{
      clearTimeout(timer);controller.signal.removeEventListener("abort",cancel);
    }};
  }

  async function readLength(url:string){
    const request=requestSignal(8000),started=performance.now();
    try{
      const response=await fetch(url,{...credentials,method:"HEAD",headers:requestHeaders,signal:request.signal});
      const elapsed=Math.round(performance.now()-started);
      if(response.redirected)diagnose?.("HTTP-REDIRECCION",`${elapsed} ms · ${origin(url)} → ${origin(response.url)}`);
      diagnose?.("HTTP-HEAD",`${response.status} · ${elapsed} ms`);
      if(new URL(response.url||url).protocol!=="https:"){
        diagnose?.("HTTPS-DESCENDIDO",origin(response.url||url));
        return;
      }
      const length=byteLength(response.headers.get("Content-Length"));
      const encoding=response.headers.get("Content-Encoding");
      if(response.status===200&&length&&(!encoding||encoding==="identity"))
        return {length,etag:response.headers.get("ETag")};
    }catch(error){
      if(controller.signal.aborted)throw controller.signal.reason;
      diagnose?.(request.timedOut()?"HTTP-HEAD-TIEMPO-AGOTADO":"HTTP-HEAD-BLOQUEADO",
        `${Math.round(performance.now()-started)} ms · ${request.timedOut()?"sin respuesta a tiempo":"el navegador no expone si fue CORS, TLS o red"}`);
    }finally{request.dispose();}
  }

  async function readSequential(response:Response){
    const encoding=response.headers.get("Content-Encoding");
    const length=!encoding||encoding==="identity"?byteLength(response.headers.get("Content-Length")):undefined;
    const tooLarge=()=>new WebMediaReadError("La fuente ignora los rangos y supera los 48 MB. Necesita rangos válidos o una salida HLS del servidor.");
    if(length&&length>maxMemoryFallback){
      void response.body?.cancel().catch(()=>{});
      throw tooLarge();
    }
    if(!response.body)throw new WebMediaReadError("El servidor no entregó un flujo de video.");
    const reader=response.body.getReader();
    const blocks:ArrayBuffer[]=[];
    let loaded=0;
    try{
      while(true){
        const {value,done}=await reader.read();
        if(done)break;
        loaded+=value.byteLength;
        if(loaded>maxMemoryFallback)throw tooLarge();
        blocks.push(new Uint8Array(value).buffer);
      }
      if(!loaded||(length!==undefined&&length!==loaded))
        throw new WebMediaReadError("La descarga secuencial no entregó el archivo completo.");
      diagnose?.("HTTP-DESCARGA-SECUENCIAL",String(loaded)+" bytes");
      return new Blob(blocks);
    }finally{
      void reader.cancel().catch(()=>{});
    }
  }

  async function range(start:number,end:number){
    if(sequential)return {total:sequential.size,bytes:new Uint8Array(await sequential.slice(start,end).arrayBuffer())};
    for(let attempt=0;;attempt++){
      const requestedUrl=effective,started=performance.now(),request=requestSignal(15000);
      try{
        const response=await fetch(requestedUrl,{
          ...credentials,headers:{...requestHeaders,Range:`bytes=${start}-${end-1}`},
          signal:request.signal,
        });
        const ttfb=Math.round(performance.now()-started);
        if(response.redirected)diagnose?.("HTTP-REDIRECCION",`${ttfb} ms · ${origin(requestedUrl)} → ${origin(response.url)}`);
        if(new URL(response.url||requestedUrl).protocol!=="https:"){
          diagnose?.("HTTPS-DESCENDIDO",`${ttfb} ms · destino final inseguro`);
          void response.body?.cancel().catch(()=>{});
          throw new WebMediaReadError("La fuente redirigió a HTTP; la web exige una ruta HTTPS válida.");
        }
        const finalHost=origin(response.url||requestedUrl);
        diagnose?.("HTTP-RESPUESTA",`${response.status} · TTFB ${ttfb} ms${finalHost!==origin(requestedUrl)?` · ${origin(requestedUrl)} → ${finalHost}`:""}`);
        const mime=(response.headers.get("Content-Type")||"").split(";")[0].trim().toLowerCase();
        const type=nativeType(mime);
        if(!reportedRange||response.status!==206){
          diagnose?.("HTTP-RANGO",`${response.status}${type?` · ${type}`:""} · Content-Range ${response.headers.has("Content-Range")?"visible":"ausente u oculto"}`);
          reportedRange=true;
        }
        if(response.status===200&&start===0&&response.ok&&type!=="application/x-mpegURL"&&type!=="application/dash+xml"){
          diagnose?.("HTTP-SIN-RANGE",ttfb+" ms · descarga temporal de hasta 48 MB");
          sequential=await readSequential(response);
          return {total:sequential.size,bytes:new Uint8Array(await sequential.slice(start,end).arrayBuffer())};
        }
        if(response.status!==206||type==="application/x-mpegURL"||type==="application/dash+xml"){
          void response.body?.cancel().catch(()=>{});
          if(response.ok)
            throw new NativePlaybackRequired(type);
          if([408,429,500,502,503,504].includes(response.status))throw new TypeError("Fallo temporal en el servidor de video.");
          if(response.status===401||response.status===403)throw Error("El proveedor rechazó el enlace de video. Vuelve a buscar la fuente.");
          throw Error(`El servidor de video respondió ${response.status} al solicitar un tramo.`);
        }
        const rangeHeader=response.headers.get("Content-Range");
        const match=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(rangeHeader??"");
        const resolvedUrl=response.url.startsWith("https://")?response.url:effective;
        let length=match?Number(match[3]):undefined;
        if(rangeHeader===null&&mime!=="multipart/byteranges"){
          // A CORS-enabled server can support Range without exposing Content-Range.
          if(head?.url!==resolvedUrl)head={url:resolvedUrl,metadata:readLength(resolvedUrl).catch(()=>{
            if(!controller.signal.aborted)diagnose?.("HTTP-HEAD-SIN-RESPUESTA");
            return undefined;
          })};
          const metadata=await head.metadata;
          const etag=response.headers.get("ETag");
          if(metadata&&(!etag||!metadata.etag||etag===metadata.etag))length=metadata.length;
          if(!length){
            diagnose?.("RANGO-TAMANO-DESCONOCIDO");
            void response.body?.cancel().catch(()=>{});
            throw new NativePlaybackRequired(type);
          }
        }
        const maximumTail=length===undefined?-1:Math.min(end,length)-1;
        const tail=match?Number(match[2]):maximumTail;
        const contentLength=response.headers.get("Content-Length");
        const encoding=response.headers.get("Content-Encoding");
        if(!Number.isSafeInteger(length)||!Number.isSafeInteger(tail)||tail<start||tail>maximumTail||
          mime==="multipart/byteranges"||(encoding&&encoding!=="identity")||(match&&Number(match[1])!==start)||
          (contentLength!==null&&byteLength(contentLength)!==tail-start+1)){
          void response.body?.cancel().catch(()=>{});
          diagnose?.("RANGO-INVALIDO");
          throw Error("El servidor devolvió un tramo distinto del solicitado.");
        }
        if(!response.body)throw new TypeError("El servidor interrumpió la descarga del tramo.");
        const bytes=new Uint8Array(tail-start+1);
        const body=response.body.getReader();
        let offset=0;
        try{
          while(offset<bytes.length){
            const {value,done}=await body.read();
            if(done||offset+value.length>bytes.length)throw new TypeError("El servidor interrumpió la descarga del tramo.");
            bytes.set(value,offset);offset+=value.length;
          }
        }finally{void body.cancel().catch(()=>{});}
        diagnose?.("HTTP-TRAMO-LEIDO",`${bytes.length} bytes · ${Math.round(performance.now()-started)} ms`);
        effective=resolvedUrl;
        return {total:length!,bytes};
      }catch(error){
        if(controller.signal.aborted)throw controller.signal.reason;
        if(request.timedOut()){
          diagnose?.("HTTP-TIEMPO-AGOTADO",`${Math.round(performance.now()-started)} ms · rango ${start}-${end-1}`);
          throw new TypeError("La red tardó demasiado en entregar el video.");
        }
        if(error instanceof WebMediaReadError)throw error;
        if(error instanceof TypeError){
          diagnose?.("HTTP-ACCESO-BLOQUEADO",`${Math.round(performance.now()-started)} ms · fetch no expone si fue CORS, TLS, DNS o red`);
        }
        // Retry once only when a previously resolved CDN redirect stopped
        // working. Retrying the same failed URL just doubles CORS/TLS latency.
        if(attempt||!(error instanceof TypeError)||requestedUrl===original)throw error;
        effective=original;
      }finally{request.dispose();}
    }
  }

  const initial=()=>first??=range(0,initialSize);
  return new CustomSource({
    prefetchProfile:"network",maxCacheSize:cacheSize,handleUnhandledError:()=>{},
    async getSize(){return (await initial()).total;},
    read(start,end){
      let position=start;
      return new ReadableStream<Uint8Array>({
        async pull(stream){
          const beginning=await initial();
          const bytes=position<beginning.bytes.length
            ?beginning.bytes.subarray(position,Math.min(end,beginning.bytes.length))
            :(await range(position,Math.min(position+chunkSize,end))).bytes;
          stream.enqueue(bytes);
          position+=bytes.length;
          if(position>=end)stream.close();
        },
      });
    },
    dispose(){controller.abort();sequential=undefined;signal.removeEventListener("abort",abort);},
  });
}
