const fs=require('node:fs');
const fsp=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {setTimeout:delay}=require('node:timers/promises');
const {EPISODE_PREFIX}=require('./cache-policy.cjs');

const CHUNK=4*1024*1024;
const GIB=1024**3;
const DEFAULT_BUDGET=384*1024**2;
const MAX_BUDGET=512*1024**2;

function parseRange(header,size){
 if(!header)return {start:0,end:size-1};
 const match=/^bytes=(\d*)-(\d*)$/.exec(header);
 if(!match||(!match[1]&&!match[2]))return null;
 const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
 const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
 return start<size&&end>=start?{start,end}:null;
}

async function upstream(entry,start,end,signal){
 const response=await fetch(entry.origin,{
   headers:{Range:`bytes=${start}-${end}`},signal,
 });
 const expected=`bytes ${start}-${end}/${entry.size}`;
 const length=response.headers.get('content-length');
 if(response.status!==206||response.headers.get('content-range')!==expected||!response.body||
    (length!==null&&Number(length)!==end-start+1)){
   await response.body?.cancel();
   throw new Error('La fuente no devolvió el tramo solicitado.');
 }
 return response;
}

async function* readEpisode(entry,start,end,signal,priority){
 let failures=0;
 while(start<=end){
   const localEnd=Math.min(end,entry.written-1);
   if(start<=localEnd){
     yield* fs.createReadStream(entry.file,{start,end:localEnd,signal});
     start=localEnd+1;
     continue;
   }
   const release=priority();
   try{
     const response=await upstream(entry,start,end,signal);
     for await(const bytes of Readable.fromWeb(response.body)){
       if(bytes.length>end-start+1)throw new Error('Tramo excesivo.');
       start+=bytes.length;
       yield bytes;
     }
     if(start<=end)throw new Error('Tramo interrumpido.');
   }catch(error){
     signal.throwIfAborted();
     if(++failures>=2)throw error;
   }finally{release();}
 }
}

function validItem(item){
 return item&&/^[a-f0-9]{40}:\d+$/.test(item.key)&&
   Number.isSafeInteger(item.size)&&item.size>0&&Number.isSafeInteger(item.written)&&
   item.written>=0&&item.written<=item.size&&Number.isFinite(item.used)&&
   item.media&&['tv','movie'].includes(item.media.type);
}

function sameEpisode(media,point){
 return point&&media.season===point.season&&media.episode===point.episode;
}

exports.open=async function open(root,{budgetGB,reserveGB}={}){
 const requestedBudget=Number.isFinite(budgetGB)&&budgetGB>0?Math.floor(budgetGB*1e9):DEFAULT_BUDGET;
 const budget=Math.min(requestedBudget,MAX_BUDGET);
 const reserve=Number.isFinite(reserveGB)&&reserveGB>=1?Math.floor(reserveGB*1e9):5*GIB;
 await fsp.mkdir(root,{recursive:true});
 const folder=path.join(await fsp.realpath(root),'managed-v1');
 await fsp.mkdir(folder,{recursive:true});
 if((await fsp.lstat(folder)).isSymbolicLink())throw new Error('La carpeta administrada de caché debe ser una carpeta local.');
 const entries=new Map();
 const tokens=new Map();
 let active,next,previous,usedBytes=0,reservedBytes=0;
 let storageQueue=Promise.resolve();

 // Quota changes and deletions run in order, while readers and downloads remain independent.
 function withStorage(action){
   const operation=storageQueue.then(action);
   storageQueue=operation.catch(()=>{});
   return operation;
 }
 function paths(key){
   const name=key.replace(':','-');
   return {file:path.join(folder,name+'.bin'),meta:path.join(folder,name+'.json')};
 }
 async function regularFile(file){
   const stat=await fsp.lstat(file).catch(error=>{if(error.code!=='ENOENT')throw error;});
   if(stat&&!stat.isFile())throw new Error('Entrada de caché no válida.');
   return stat;
 }
 async function checkpoint(entry){
   const {key,size,written,media,used}=entry;
   const temp=path.join(folder,`checkpoint-${randomUUID()}.tmp`);
   try{
     await fsp.writeFile(temp,JSON.stringify({key,size,written,media,used}),{flag:'wx'});
     await fsp.rename(temp,entry.meta);
   }finally{await fsp.unlink(temp).catch(()=>{});}
 }
 for(const name of await fsp.readdir(folder)){
   const match=/^([a-f0-9]{40})-(\d+)\.json$/.exec(name);
   if(!match)continue;
   const key=`${match[1]}:${match[2]}`;
   try{
     const files=paths(key);
     if(!await regularFile(files.meta))continue;
     const item=JSON.parse(await fsp.readFile(files.meta,'utf8'));
     if(!validItem(item)||item.key!==key)continue;
     const data=await regularFile(files.file);
     if(!data||data.size<item.written){
       await fsp.unlink(files.meta);
       if(data)await fsp.unlink(files.file);
       continue;
     }
     if(data.size>item.written)await fsp.truncate(files.file,item.written);
     entries.set(key,{...item,...files,readers:0});
     usedBytes+=item.written;
   }catch(error){console.warn('Entrada de caché omitida:',error.message);}
 }
 // A manifest is written before the first chunk. Leave unrecognized files alone.
 async function evict(entry){
   if(entry===active||entry.readers||entry.job||entry.removing)return false;
   entry.removing=true;
   try{
     if(await regularFile(entry.file))await fsp.unlink(entry.file);
     entries.delete(entry.key);
     tokens.delete(entry.token);
     usedBytes-=entry.written;
     await fsp.unlink(entry.meta).catch(()=>{});
     return true;
   }catch{return false;}
   finally{entry.removing=false;}
 }
 async function prune(){
   if(active){
     for(const entry of entries.values()){
       if(entry.media.type==='tv'&&![previous,active,next].includes(entry))await evict(entry);
     }
   }
 }
 async function trim(){
   const space=await fsp.statfs(folder);
   let free=space.bavail*space.bsize;
   let removedEntries=0,freedBytes=0;
   const candidates=[...entries.values()].sort((a,b)=>
     Number(a===previous||a===next)-Number(b===previous||b===next)||a.used-b.used);
   for(const item of candidates){
     if(usedBytes<=budget&&free>=reserve)break;
     if(await evict(item)){
       free+=item.written;
       freedBytes+=item.written;
       removedEntries++;
     }
   }
   return {removedEntries,freedBytes,remainingBytes:usedBytes,budgetBytes:budget};
 }
 async function allocate(bytes,entry){
   return withStorage(async()=>{
     await prune();
     if(entries.get(entry.key)!==entry||(entry!==active&&entry!==next))return false;
     let space=await fsp.statfs(folder);
     const fits=()=>usedBytes+reservedBytes+bytes<=budget&&space.bavail*space.bsize>=reserve+reservedBytes+bytes;
     if(!fits()){
       const candidates=[...entries.values()].filter(item=>item!==entry&&item!==active&&
         (entry===active||item!==previous)).sort((a,b)=>
           Number(a===previous||a===next)-Number(b===previous||b===next)||a.used-b.used);
       for(const candidate of candidates){
         if(await evict(candidate))space=await fsp.statfs(folder);
         if(fits())break;
       }
     }
     if(!fits())return false;
     reservedBytes+=bytes;
     return true;
   });
 }

 const server=http.createServer(async(req,res)=>{
   const entry=tokens.get(req.url);
   if(!entry||entry.removing||!['GET','HEAD'].includes(req.method)){res.writeHead(404).end();return;}
   const range=parseRange(req.headers.range,entry.size);
   if(!range){res.writeHead(416,{'Content-Range':`bytes */${entry.size}`}).end();return;}
   const {start,end}=range;
   const abort=new AbortController();
   res.once('close',()=>abort.abort());
   const headers={'Content-Type':'application/octet-stream','Accept-Ranges':'bytes','Content-Length':end-start+1};
   if(req.headers.range)headers['Content-Range']=`bytes ${start}-${end}/${entry.size}`;
   res.writeHead(req.headers.range?206:200,headers);
   if(req.method==='HEAD'){res.end();return;}
   entry.readers++;
   const priority=()=>{
     entry.originReaders=(entry.originReaders||0)+1;
     if(entry===active){
       next?.interrupt?.();
       entry.interrupt?.();
     }
     return ()=>{entry.originReaders--;};
   };
   try{await pipeline(Readable.from(readEpisode(entry,start,end,abort.signal,priority)),res,{signal:abort.signal});}
   catch{res.destroy();}
   finally{entry.readers--;if(entry!==active)void withStorage(prune).catch(()=>{});}
 });
 await new Promise((resolve,reject)=>{
   server.once('error',reject);
   server.listen(0,'127.0.0.1',resolve);
 });
 const port=server.address().port;

 async function register(result,media,foreground=false,reuseOnly=false){
   if(!media||!Number.isSafeInteger(result.length)||result.length<=0||!/^[a-f0-9]{40}$/.test(result.hash)||
      !Number.isSafeInteger(result.index)||result.index<0)return null;
   return withStorage(async()=>{
     const key=`${result.hash}:${result.index}`;
     let entry=entries.get(key);
     if(entry&&(entry.size!==result.length||(!foreground&&entry===active)))return null;
     if(!entry){
       if(reuseOnly)return null;
       const files=paths(key);
       if(await regularFile(files.file)||await regularFile(files.meta))return null;
       entry={key,...files,size:result.length,written:0,readers:0};
       entries.set(key,entry);
     }
     entry.media=media;
     entry.used=Date.now();
     entry.origin=result.url;
     if(!entry.token){
       entry.token='/'+randomUUID();
       tokens.set(entry.token,entry);
       entry.url=`http://127.0.0.1:${port}${entry.token}`;
     }
     if(foreground){
       const related=item=>item!==entry&&item.media.type==='tv'&&item.media.id===media.id;
       const recent=[...entries.values()].filter(related).sort((a,b)=>b.used-a.used);
       previous=media.type==='tv'?recent.find(item=>sameEpisode(item.media,media.previous)):null;
       next=media.type==='tv'?recent.find(item=>sameEpisode(item.media,media.next)):null;
       active=entry;
     }else next=entry;
     if(!foreground&&!entry.job)await checkpoint(entry);
     pruneIdle();
     return entry;
   });
 }

 function pruneIdle(){
   void withStorage(prune).catch(()=>{});
 }

 async function fill(entry,signal,canDownload,limit=entry.size){
   limit=Math.min(limit,entry.size,EPISODE_PREFIX);
   let failures=0;
   const allowed=()=>!active?.originReaders&&canDownload();
   while(entry.written<limit){
     signal.throwIfAborted();
     if(entries.get(entry.key)!==entry||(entry!==active&&entry!==next))return false;
     if(!allowed()){await delay(180,undefined,{signal});continue;}
     if(entry.job){await entry.job.catch(()=>{});continue;}
     const bytesNeeded=Math.min(CHUNK,limit-entry.written);
     const chunkAbort=new AbortController();
     entry.interrupt=()=>chunkAbort.abort();
     const monitor=setInterval(()=>{if(!allowed())entry.interrupt?.();},100);
     const download=async()=>{
       if(!await allocate(bytesNeeded,entry))return false;
       try{
         const start=entry.written;
         const end=start+bytesNeeded-1;
         const chunkSignal=AbortSignal.any([signal,chunkAbort.signal,AbortSignal.timeout(25000)]);
         if(!allowed())chunkAbort.abort();
         chunkSignal.throwIfAborted();
         const response=await upstream(entry,start,end,chunkSignal);
         const bytes=Buffer.from(await response.arrayBuffer());
         if(bytes.length!==bytesNeeded)throw new Error('Tramo incompleto.');
         chunkSignal.throwIfAborted();
         const file=await fsp.open(entry.file,start===0?'wx':'r+').catch(async error=>{
           if(start!==0||error.code!=='EEXIST'||!await regularFile(entry.file))throw error;
           return fsp.open(entry.file,'r+');
         });
         try{
           const {bytesWritten}=await file.write(bytes,0,bytes.length,start);
           if(bytesWritten!==bytesNeeded)throw new Error('Escritura incompleta.');
           await file.sync();
         }catch(error){
           await file.truncate(start).catch(()=>{});
           throw error;
         }finally{await file.close();}
         entry.written=end+1;
         usedBytes+=bytesNeeded;
         await checkpoint(entry);
         return true;
       }finally{reservedBytes-=bytesNeeded;}
     };
     entry.job=download();
     try{
       if(!await entry.job)return false;
       failures=0;
     }catch(error){
       signal.throwIfAborted();
       if(!chunkAbort.signal.aborted){
         if(++failures>=4)return false;
         await delay(750,undefined,{signal});
       }
     }finally{
       clearInterval(monitor);
       entry.job=null;
       entry.interrupt=null;
       if(entry!==active&&entry!==next)pruneIdle();
     }
     await delay(entry===active?35:220,undefined,{signal});
   }
   return true;
 }

 return {
   register,fill,
   trim:()=>withStorage(trim),
   pauseNext:()=>next?.interrupt?.(),
   close:()=>{server.closeAllConnections();server.close();},
 };
};
