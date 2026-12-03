const {setTimeout:delay}=require('node:timers/promises');
const {selectEpisodeFile,requiresEpisodeProof}=require('./episode-file.cjs');

exports.connect=function connect(base,secret){
 const scouts=new Map();
 async function request(body,timeout=20000,signal){
   const deadline=AbortSignal.timeout(timeout);
   const response=await fetch(base+'/torrents',{
     method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
     signal:signal?AbortSignal.any([signal,deadline]):deadline,
   });
   if(!response.ok){void response.body?.cancel().catch(()=>{});throw Object.assign(new Error(`GoStorm respondió HTTP ${response.status}`),{status:response.status});}
   return response.json();
 }

 async function resolve(source,title,position,signal,{interactive=true,timeout=23000,scouting=false}={}){
   const hash=String(source.infoHash||'').toLowerCase();
   if(!/^[a-f0-9]{40}$/.test(hash))throw new Error('Hash inválido');
   const magnet=new URLSearchParams({xt:'urn:btih:'+hash});
   for(const tracker of source.trackers||[]){
     if(typeof tracker==='string')magnet.append('tr',tracker.replace(/^tracker:/,''));
   }
   const deadline=Date.now()+timeout;
   let data=await request({action:'add',link:'magnet:?'+magnet.toString(),title,save_to_db:false},scouting?Math.min(1500,timeout):timeout,scouting?undefined:signal);
   signal?.throwIfAborted();
   let poll=0;
   while(!data.file_stats?.length){
     if(Date.now()>=deadline)throw new Error('GoStorm no recibió los archivos a tiempo');
     const interval=poll===0?120:poll===1?330:450;
     poll++;
     await delay(Math.min(interval,deadline-Date.now()),undefined,{signal});
     data=await request({action:'get',hash},Math.max(1,Math.min(3500,deadline-Date.now())),signal);
   }
   const files=data.file_stats.map(f=>({index:f.id-1,name:f.path,length:f.length}));
   const videos=files.filter(f=>/\.(mkv|mp4|webm|avi|m4v|mov|ts)$/i.test(f.name));
   const chosen=selectEpisodeFile(videos,source,position);
   if(!chosen){
     if(!interactive||!videos.length||requiresEpisodeProof(source,position.mediaId??position.id))throw new Error('No se identificó el archivo de vídeo');
     return {files:videos};
   }
   const urlFor=index=>base+'/stream?'+new URLSearchParams({link:hash,index:String(index+1),play:''});
   const stem=chosen.name.replace(/\.[^.]+$/,'').toLowerCase();
   return {
     hash,index:chosen.index,length:chosen.length,url:urlFor(chosen.index),
     subtitles:files.filter(f=>/\.(srt|ass|ssa|vtt)$/i.test(f.name)&&f.name.toLowerCase().startsWith(stem)&&/^[ ._-]/.test(f.name.slice(stem.length))).map(f=>urlFor(f.index)),
     keep:()=>share(hash,false,undefined,true),
     poll:async()=>{
       const stats=await request({action:'get',hash},2000);
       return {peers:stats.active_peers,speed:stats.download_speed,downloaded:stats.loaded_size,uploadSpeed:stats.upload_speed};
     },
   };
 }

 // Only drop a swarm created by this race. A pre-existing hash can belong
 // to a hot episode, a season pack or another active reader.
 async function scout(source,signal){
   const hash=String(source.infoHash||'').toLowerCase();
   if(!/^[a-f0-9]{40}$/.test(hash))throw new Error('Hash inválido');
   while(scouts.has(hash)){
     await Promise.race([scouts.get(hash),delay(100,undefined,{signal})]);
     signal.throwIfAborted();
   }
   let unlock;
   const locked=new Promise(resolve=>{unlock=resolve;});
   scouts.set(hash,locked);
   let owned=false,released=false;
   async function release(keep){
     if(released)return;
     released=true;
     try{
       if(owned&&!keep)await request({action:'drop',hash},1500);
     }catch{}finally{scouts.delete(hash);unlock();}
   }
   try{await request({action:'get',hash},1500,signal);}
   catch(error){owned=error.status===404;}
   if(signal.aborted){await release(false);signal.throwIfAborted();}
   return release;
 }

 async function share(hash,enabled,signal,keep=false){
   const deadline=AbortSignal.timeout(1500);
   const response=await fetch(base+'/multiverso/share',{
     method:'POST',headers:{'Content-Type':'application/json','X-Multiverso-Control':secret},
     body:JSON.stringify({hash,enabled,keep}),signal:signal?AbortSignal.any([signal,deadline]):deadline,
   });
   if(!response.ok)throw new Error(`GoStorm respondió HTTP ${response.status}`);
 }

 async function prime(url,signal,max=4*1024*1024){
   const started=performance.now();
   const response=await fetch(url,{
     headers:{Range:`bytes=0-${max-1}`},
     signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
   });
   if(!response.ok||!response.body)throw new Error('No se pudo precargar el episodio');
   const reader=response.body.getReader();
   try{
     let received=0;
     while(received<max){
       const {done,value}=await reader.read();
       if(done)break;
       received+=value.byteLength;
     }
     if(!received)throw new Error('El episodio no entregó datos');
     return {bytes:received,ms:Math.max(1,performance.now()-started)};
   }finally{await reader.cancel().catch(()=>{});}
 }

 return {resolve,share,prime,scout};
};
