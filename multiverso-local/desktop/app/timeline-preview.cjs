const {run,networkInput}=require('./media-process.cjs');

async function frameAt(ffmpeg,url,seconds,signal){
 const jpeg=await run(ffmpeg,[
   '-v','error','-nostdin','-threads','1','-filter_threads','1',...(/^https?:/i.test(url)?networkInput(url):[]),
   '-ss',String(seconds),'-i',url,'-map','0:v:0','-frames:v','1','-an','-sn','-dn',
   '-vf','scale=220:-2','-f','image2pipe','-c:v','mjpeg','-q:v','6','pipe:1',
 ],signal,120000);
 return jpeg.length?'data:image/jpeg;base64,'+jpeg.toString('base64'):undefined;
}

module.exports={frameAt};
