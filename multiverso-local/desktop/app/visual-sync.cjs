const frameRate=4,width=16,height=12,pixels=width*height;
const options=['-hide_banner','-loglevel','error','-nostdin','-rw_timeout','1800000','-threads','1','-filter_threads','1'];

async function sample(ffmpeg,url,start,length,speed,signal){
 const audio=require('./media-process.cjs');
 const data=await audio.run(ffmpeg,[...options,...(/^https?:\/\//i.test(url)?audio.networkInput(url):[]),'-ss',String(start*speed),'-i',url,
   '-map','0:v:0','-an','-sn','-dn','-vf',`setpts=PTS/${speed},fps=${frameRate},scale=${width}:${height}:flags=area,format=gray`,
   '-t',String(length),'-threads','1','-f','rawvideo','pipe:1'],signal,pixels*frameRate*(length+2));
 const frames=[];
 for(let offset=0;offset+pixels<=data.length;offset+=pixels){
   const image=data.subarray(offset,offset+pixels);
   let mean=0;for(const n of image)mean+=n;
   mean/=pixels;
   const vector=Float32Array.from(image,n=>n-mean);
   const norm=Math.sqrt(vector.reduce((total,n)=>total+n*n,0));
   frames.push(norm>=100?Float32Array.from(vector,n=>n/norm):null);
 }
 return frames;
}

function compare(a,b){
 if(!a||!b)return null;
 let similarity=0;
 for(let i=0;i<a.length;i++)similarity+=a[i]*b[i];
 return similarity;
}

function estimate(reference,donor,center){
 if(reference.length<12||donor.length<reference.length)return null;
 const cuts=reference.slice(1).map((frame,index)=>compare(frame,reference[index])).filter(score=>score!==null&&score<.8);
 if(!cuts.length)return null;
 const results=[];
 for(let offset=0;offset+reference.length<=donor.length;offset++){
   const scores=reference.map((frame,index)=>compare(frame,donor[offset+index])).filter(value=>value!==null);
   if(scores.length<reference.length*.8)continue;
   const score=scores.reduce((sum,value)=>sum+value,0)/scores.length;
   results.push({offset,score});
 }
 results.sort((a,b)=>b.score-a.score);
 const best=results[0], rival=best&&results.find(item=>Math.abs(item.offset-best.offset)>=frameRate);
 const margin=best&&rival?best.score-rival.score:0;
 if(!best||best.score<.95||margin<.065)return null;
 return {delay:(center-best.offset)/frameRate,strength:best.score,margin};
}

async function align({ffmpeg,reference,url,duration,rates,signal,readDonor}){
 const task=AbortSignal.any([signal,AbortSignal.timeout(4500)]);
 const points=[.19,.48,.78].map(part=>Math.floor(duration*part));
 const startOffset=4,length=5;
 if(points[0]<startOffset||points[2]+startOffset+length>=duration)return null;
 try{
   for(const speed of rates.slice(0,2)){
     const matches=[];
     for(const at of points){
       const [ref,donor]=await Promise.all([
         sample(ffmpeg,reference,at,length,1,task),
         readDonor(task,()=>sample(ffmpeg,url,at-startOffset,length+2*startOffset,speed,task)),
       ]);
       const match=estimate(ref,donor,startOffset*frameRate);
       if(!match)break;
       matches.push({...match,at});
     }
     if(matches.length===3&&Math.max(...matches.map(item=>item.delay))-Math.min(...matches.map(item=>item.delay))<=.25)
       return {speed,matches};
   }
 }catch{signal.throwIfAborted();}
 return null;
}

module.exports={align,estimate};
