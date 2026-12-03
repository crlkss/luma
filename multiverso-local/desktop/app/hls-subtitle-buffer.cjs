const {run}=require('./media-process.cjs');

function createAudioBuffer(){
 const playlists=new Map(),segments=new Map(),stored=new Map();
 let total=0;
 function clear(){playlists.clear();segments.clear();stored.clear();total=0;}
 function master(entries){
   for(const {url,language} of entries){
     if(!playlists.has(url))playlists.set(url,language);
     else if(playlists.get(url)!==language)playlists.set(url,null);
   }
 }
 function playlist(url,text){
   const language=playlists.get(url);
   if(!language||!text.includes('#EXT-X-ENDLIST')||
      /^#EXT-X-(?:KEY|MAP|BYTERANGE|DISCONTINUITY)(?::|\r?$)/m.test(text))return;
   let start=0,length=0;
   for(const line of text.split(/\r?\n/)){
     if(line.startsWith('#EXTINF:'))length=Number(line.slice(8).split(',')[0]);
     else if(line&&!line.startsWith('#')&&Number.isFinite(length)&&length>0){
       const old=segments.get(line);
       if(!segments.has(line)||old){
         const changed=old&&(old.language!==language||old.playlist!==url||Math.abs(old.start-start)>.1||Math.abs(old.length-length)>.1);
         segments.set(line,changed?null:{start,length,language,playlist:url});
         if(changed&&stored.has(line)){total-=stored.get(line).data.length;stored.delete(line);}
       }
       start+=length;length=0;
     }
     if(segments.size>=4096)break;
   }
 }
 function receives(url){return !!segments.get(url);}
 function remember(url,data){
   const segment=segments.get(url);
   if(!segment||data.length>512*1024||!data.length)return;
   if(stored.has(url))total-=stored.get(url).data.length;
   stored.delete(url);
   while(total+data.length>4*1024*1024&&stored.size){
     const key=stored.keys().next().value;
     total-=stored.get(key).data.length;stored.delete(key);
   }
   stored.set(url,{...segment,data,at:Date.now()});
   total+=data.length;
 }
 function sample(position,language){
   const matching=[...playlists].filter(([,code])=>code===language);
   if(matching.length!==1)return null;
   const [track]=matching[0];
   const sorted=[...stored.values()].filter(item=>item.playlist===track&&Date.now()-item.at<60000&&
     item.start+item.length>position-16&&item.start<position+24).sort((a,b)=>a.start-b.start);
   let best=[];
   for(let i=0;i<sorted.length;i++){
     const run=[sorted[i]];
     let end=sorted[i].start+sorted[i].length;
     for(let j=i+1;j<sorted.length;j++){
       const item=sorted[j];
       if(Math.abs(item.start-end)>.1||item.start+item.length-run[0].start>34)break;
       run.push(item);end=item.start+item.length;
     }
     if(run[0].start<=position+1&&end>=position-1&&run.length>best.length)best=run;
   }
   if(!best.length)return null;
   const start=best[0].start,end=best.at(-1).start+best.at(-1).length;
   if(end-start<15)return null;
   return {start,length:end-start,segments:best.map(item=>item.data)};
 }
 return {clear,master,playlist,receives,remember,sample};
}

async function decodeAudioBuffer(buffer,ffmpeg,signal){
 if(!buffer)return null;
 const deadline=AbortSignal.any([signal,AbortSignal.timeout(1600)]);
 const raw=await run(ffmpeg,['-v','error','-nostdin','-protocol_whitelist','pipe','-i','pipe:0','-map','0:a:0','-vn','-sn','-dn',
   '-ac','1','-ar','8000','-f','s16le','pipe:1'],deadline,576000,undefined,Buffer.concat(buffer.segments)).catch(()=>null);
 if(!raw||Math.abs(raw.length/16000-buffer.length)>.65)return null;
 const length=Math.floor(raw.length/1600)/10;
 return {start:buffer.start,length,pcm:raw.subarray(0,Math.round(length*16000)),buffered:true};
}

module.exports={createAudioBuffer,decodeAudioBuffer};
