export async function readLimitedText(message:Request|Response,limit:number){
 const declared=message.headers.get("content-length");
 if(declared&&(!/^\d+$/.test(declared)||Number(declared)>limit)){await message.body?.cancel();throw new Error("Solicitud o respuesta demasiado grande");}
 if(!message.body)return "";
 const reader=message.body.getReader();const decoder=new TextDecoder();let bytes=0,text="";
 try{while(true){const {done,value}=await reader.read();if(done)return text+decoder.decode();bytes+=value.byteLength;
   if(bytes>limit){await reader.cancel();throw new Error("Solicitud o respuesta demasiado grande");}
   text+=decoder.decode(value,{stream:true});
 }}finally{reader.releaseLock();}
}
export async function readLimitedJson(request:Request,limit=1_000_000){return JSON.parse(await readLimitedText(request,limit));}
