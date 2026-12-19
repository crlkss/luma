import {ProviderHttpError,retryAfter} from "../security";

export function temporaryProviderFailure(error:unknown){
 return (error instanceof ProviderHttpError&&error.status>=500)||
   (error instanceof Error&&(error.name==="TimeoutError"||error instanceof TypeError&&error.message==="fetch failed"));
}

export async function configuredJson(url:URL,headers:Record<string,string>,signal:AbortSignal){
  const response=await fetch(url,{headers,signal,redirect:"error"});
  if(!response.ok){void response.body?.cancel().catch(()=>{});throw new ProviderHttpError(response.status,undefined,retryAfter(response.headers.get("retry-after")));}
  const bytes=await readProviderBytes(response,2_000_000);
  return bytes?JSON.parse(bytes.toString("utf8")):null;
}

export async function readProviderBytes(response:Response,limit:number){
  const reader=response.body?.getReader();
  if(!reader)return null;
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const part=await reader.read();
      if(part.done)break;
      size+=part.value.length;
      if(size>limit)throw new Error("La respuesta del proveedor excedió el límite");
      chunks.push(part.value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks);
}
