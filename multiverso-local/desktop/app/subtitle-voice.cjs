const step=.1;
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

// An inexpensive voicing proxy. Stable tones and continuous/noisy windows fail the
// evidence gate. A tonal soundtrack is never treated as an authenticated dialogue track.
function voice(pcm,window){
 const count=Math.floor(pcm.length/320),frames=[];
 if(count*0.02<window.length-1)return null;
 for(let frame=0;frame<count;frame++){
   const samples=new Float32Array(80);
   let base=0,energy=0;
   for(let i=0;i<80;i++){
     const sample=pcm.readInt16LE(frame*320+i*4)/32768;
     base+=.27*(sample-base);
     samples[i]=sample-base;
     energy+=samples[i]**2;
   }
   frames.push({samples,level:Math.sqrt(energy/80)});
 }
 const floor=median(frames.map(frame=>frame.level));
 const gate=Math.max(.003,Math.min(.025,floor*.32));
 const pitches=[];
 const activity=new Uint8Array(Math.floor(window.length/step));
 const voiced=[];
 for(const {samples,level} of frames){
   let best=0,lag=0;
   if(level>=gate)for(let t=10;t<=47;t++){
     let cross=0,a=0,b=0;
     for(let i=t;i<80;i++){
       const x=samples[i],y=samples[i-t];
       cross+=x*y;a+=x*x;b+=y*y;
     }
     const score=cross/(Math.sqrt(a*b)||1);
     // Favor the first strong period over a harmonic with near-identical score.
     if(score>best+.04){best=score;lag=t;}
   }
   if(best>.62)pitches.push(lag);
   voiced.push(best>.62);
 }
 // Voicing must vary within the clip. A pure tone falling in the speech band is insufficient.
 if(pitches.length<25||new Set(pitches).size<5)return null;
 for(let i=0;i<activity.length;i++){
   const selected=voiced.slice(Math.max(0,i*5-4),i*5+8);
   if(selected.filter(Boolean).length>=3)activity[i]=1;
 }
 for(let i=1;i<activity.length-1;i++)if(!activity[i]&&activity[i-1]&&activity[i+1])activity[i]=1;
 return activity;
}

module.exports={voice};
