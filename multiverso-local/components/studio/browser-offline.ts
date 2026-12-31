import type {DownloadEntry,DownloadRequest} from "./offline-client";
const storageKey="luma:offline-downloads:v1",cacheName="luma-offline-v1";
const active=new Map<string,{controller:AbortController;request:DownloadRequest}>();
const requests=new Map<string,DownloadRequest>();
const resource=(id:string)=>new URL(`__luma_offline__/${id}`,location.href).href;
function load():DownloadEntry[]{try{return JSON.parse(localStorage.getItem(storageKey)||"[]");}catch{return [];}}
function store(rows:DownloadEntry[]){localStorage.setItem(storageKey,JSON.stringify(rows));}
function update(id:string,values:Partial<DownloadEntry>){store(load().map(row=>row.id===id?{...row,...values}:row));}
export function browserOfflineSupported(){return typeof caches!=="undefined"&&typeof ReadableStream!=="undefined"&&window.isSecureContext;}
export async function browserList(profile:string){const cache=await caches.open(cacheName);for(const row of load()){if(row.state==="ready"&&!await cache.match(resource(row.id)))update(row.id,{state:"error",error:"El navegador liberó el archivo."});else if(["starting","downloading","paused"].includes(row.state)&&!active.has(row.id)&&!requests.has(row.id))update(row.id,{state:"error",error:"La descarga se interrumpió."});}return load().filter(row=>row.profile===profile);}
async function transfer(id:string,request:DownloadRequest){
 const controller=new AbortController();active.set(id,{controller,request});requests.set(id,request);let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 try{
  update(id,{state:"downloading",received:0,total:0,error:undefined});
  const response=await fetch(request.url,{signal:controller.signal,credentials:"omit",headers:Object.fromEntries(Object.entries(request.headers).filter(([key])=>/^(accept|accept-language)$/i.test(key)))});
  const mime=response.headers.get("content-type")||"application/octet-stream";
  if(response.status!==200||!response.body||/text\/|json|mpegurl|dash\+xml|html/i.test(mime))throw Error("La fuente no devuelve un archivo descargable.");
  const total=Number(response.headers.get("content-length"))||0;let received=0,last=0;
  reader=response.body.getReader();const input=reader;
  const stream=new ReadableStream<Uint8Array>({async pull(sink){try{const {done,value}=await input.read();if(done){sink.close();return;}received+=value.byteLength;if(Date.now()-last>1000){update(id,{received,total});last=Date.now();}sink.enqueue(value);}catch(error){sink.error(error);}},cancel:()=>input.cancel()});
  const cache=await caches.open(cacheName);await cache.put(resource(id),new Response(stream,{headers:{"Content-Type":mime}}));
  if(controller.signal.aborted||!load().some(row=>row.id===id)){await cache.delete(resource(id));return;}
  if(received<=0||(total>0&&received!==total)){await cache.delete(resource(id));throw Error("Descarga incompleta.");}
  update(id,{state:"ready",received,total:received});requests.delete(id);
 }catch(error){if(!controller.signal.aborted)update(id,{state:"error",error:"El navegador no pudo guardar el archivo. Comprueba permisos CORS y espacio disponible."});}
 finally{if(active.get(id)?.controller===controller)active.delete(id);reader?.releaseLock();}
}
export async function browserStart(request:DownloadRequest){const url=new URL(request.url);if(url.protocol!=="https:"||url.username||url.password||!['TorBox','Nuve Debrid'].includes(request.provider))throw Error("Archivo no autorizado");const rows=load();const existing=rows.find(row=>row.profile===request.profile&&row.key===request.key&&["ready","starting","downloading","paused"].includes(row.state));if(existing)return existing;const row:DownloadEntry={id:crypto.randomUUID(),profile:request.profile,key:request.key,media:request.media,provider:request.provider,name:request.name,state:"starting",received:0,total:0,createdAt:Date.now()};store([row,...rows.filter(item=>item.profile!==request.profile||item.key!==request.key)]);void transfer(row.id,request);return row;}
export async function browserAction(profile:string,id:string,command:"pause"|"resume"|"cancel"|"remove"){
 const row=load().find(item=>item.id===id&&item.profile===profile);if(!row)throw Error("Descarga no disponible");
 if(command==="pause"){active.get(id)?.controller.abort();update(id,{state:"paused"});}
 else if(command==="resume"){if(active.has(id))throw Error("Espera un momento");const request=requests.get(id);if(!request)throw Error("Vuelve a descargar el episodio");void transfer(id,request);}
 else{active.get(id)?.controller.abort();requests.delete(id);store(load().filter(item=>item.id!==id));await (await caches.open(cacheName)).delete(resource(id));}
 return browserList(profile);
}
export async function browserPlayback(id:string){const response=await (await caches.open(cacheName)).match(resource(id));if(!response)throw Error("Archivo no disponible");return URL.createObjectURL(await response.blob());}
