import {CustomSource} from "mediabunny";

const chunkSize=1024*1024;
const cacheSize=12*chunkSize;

export class NativePlaybackRequired extends Error {}

export function boundedMediaSource(original:string,signal:AbortSignal){
  const controller=new AbortController();
  const abort=()=>controller.abort(signal.reason);
  signal.addEventListener("abort",abort,{once:true});
  if(signal.aborted)abort();
  let first:Promise<{total:number;bytes:Uint8Array}>|undefined;
  let effective=original;

  async function range(start:number,end:number){
    for(let attempt=0;;attempt++){
      try{
        const response=await fetch(effective,{
          headers:{Range:`bytes=${start}-${end-1}`},
          cache:"no-store",credentials:"omit",signal:controller.signal,
        });
        const header=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get("Content-Range")||"");
        if(response.status!==206||!header){
          void response.body?.cancel().catch(()=>{});
          if(response.ok&&/^video\/(?:mp4|quicktime)\b/i.test(response.headers.get("Content-Type")||""))
            throw new NativePlaybackRequired("El servidor entregó un MP4 para el reproductor del navegador.");
          if([408,429,500,502,503,504].includes(response.status))throw new TypeError("Fallo temporal en el servidor de video.");
          if(response.status===401||response.status===403)throw Error("El proveedor rechazó el enlace de video. Vuelve a buscar la fuente.");
          throw Error("El servidor de video no permite leer tramos desde el navegador.");
        }
        const [,head,tail,length]=header.map(Number);
        if(head!==start||tail!==Math.min(end,length)-1||!Number.isSafeInteger(length)){
          void response.body?.cancel().catch(()=>{});
          throw Error("El servidor devolvió un tramo distinto del solicitado.");
        }
        if(!response.body)throw new TypeError("El servidor interrumpió la descarga del tramo.");
        const bytes=new Uint8Array(tail-head+1);
        const body=response.body.getReader();
        let offset=0;
        try{
          while(offset<bytes.length){
            const {value,done}=await body.read();
            if(done||offset+value.length>bytes.length)throw new TypeError("El servidor interrumpió la descarga del tramo.");
            bytes.set(value,offset);offset+=value.length;
          }
        }finally{void body.cancel().catch(()=>{});}
        if(response.url.startsWith("https://"))effective=response.url;
        return {total:length,bytes};
      }catch(error){
        if(controller.signal.aborted)throw controller.signal.reason;
        if(attempt||!(error instanceof TypeError))throw error;
        effective=original;
      }
    }
  }

  const initial=()=>first??=range(0,chunkSize);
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
    dispose(){controller.abort();signal.removeEventListener("abort",abort);},
  });
}
