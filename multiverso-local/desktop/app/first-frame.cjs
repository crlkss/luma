const {run,networkInput}=require('./media-process.cjs');

async function confirm(ffmpeg,url,position,signal){
 const seconds=Number.isFinite(position)?Math.max(0,position):0;
 const output=await run(ffmpeg,['-hide_banner','-loglevel','error','-nostdin',
   ...(/^https?:\/\//i.test(url)?networkInput(url):[]),'-rw_timeout','1800000','-probesize','262144','-analyzeduration','500000',
   '-threads','1','-filter_threads','1',...(seconds>0?['-ss',String(seconds)]:[]),
   '-i',url,'-map','0:v:0','-an','-sn','-dn','-frames:v','1','-vf','scale=32:32,format=gray',
   '-threads','1','-f','rawvideo','pipe:1'],
   AbortSignal.any([signal,AbortSignal.timeout(1800)]),1024);
 return output.length===1024;
}

module.exports={confirm};
