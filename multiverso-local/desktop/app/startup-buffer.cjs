const {key}=require('./verification-cache.cjs');

function qualityKey(source,position){
 // Catalog resource IDs are stable across authorized renewals. Plain links and
 // torrents keep the exact delivery identity, including the torrent file index.
 const context=source.http;
 const stable=context?.resourceId&&context.providerId?
   {...source,url:JSON.stringify([context.providerId,context.resourceId])}:source;
 return 'playback-quality:'+key(stable,position);
}

function observePlayback(previous,state){
 if(state.phase!=='playing'||state.paused||state.seeking||!Number.isFinite(state.cachedSeconds))
   return null;
 const sample=previous||{count:0,low:0,ok:0,stalls:0};
 sample.count++;
 if(state.cachedSeconds<2)sample.low++;
 if(state.cachedSeconds>=6)sample.ok++;
 if(state.buffering)sample.stalls++;
 if(sample.count>=8){
   if(sample.stalls>=2||sample.low>=6)sample.grade='thin';
   else if(sample.ok>=6&&!sample.stalls)sample.grade='stable';
 }
 return sample;
}

function transferMargin(samples,totalBytes,duration){
 if(samples.length<5||!Number.isFinite(totalBytes)||totalBytes<1024*1024||
   !Number.isFinite(duration)||duration<60)return undefined;
 const transfer=[...samples].sort((a,b)=>a-b);
 // Favor the slower part of the short sample to avoid treating a single burst as delivery capacity.
 return transfer[Math.floor(transfer.length*.25)]/(totalBytes/duration);
}

function watchBufferStalls(){
 let since=null,recent=[];
 return (state,now)=>{
   recent=recent.filter(end=>now-end<=60_000);
   if(state.phase!=='playing'||state.paused||state.seeking){
     since=null;
     if(state.seeking)recent=[];
     return {adjust:false,repeated:false,count:recent.length};
   }
   if(!state.buffering){
     if(since!==null&&now-since>=2_000)recent.push(now);
     since=null;
     return {adjust:false,repeated:false,count:recent.length};
   }
   since??=now;
   const elapsed=now-since;
   return {
     adjust:elapsed>=2_000,
     repeated:recent.length>=1&&elapsed>=4_000,
     count:recent.length+1,
   };
 };
}

function warmPlayback(now=Date.now){
 let entry,timer;
 function clear(){
   clearTimeout(timer);
   entry?.ready.release();
   entry=undefined;
 }
 return {
   clear,
   keep(source,position,ready,ttl=90_000){
     clear();
     entry={key:key(source,position),ready,expires:now()+ttl};
     timer=setTimeout(clear,ttl);
     timer.unref?.();
   },
   take(source,position,signal){
     if(!entry)return;
     if(signal.aborted||entry.expires<=now()||entry.key!==key(source,position)||!entry.ready.usable()){
       clear();
       return;
     }
     const {ready}=entry;
     clearTimeout(timer);
     entry=undefined;
     signal.addEventListener('abort',ready.release,{once:true});
     return ready;
   },
 };
}

module.exports={observePlayback,transferMargin,watchBufferStalls,qualityKey,warmPlayback};
