const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {spawn}=require('node:child_process');
exports.normalize=async function(match,{ffmpeg,directory,signal,duration}){
 if(!match.rate||Math.abs(match.rate-1)<1e-6)return match;
 if(!(match.rate>=.94&&match.rate<=1.06)||!(duration>0&&duration<18000))throw new Error('Cambio de velocidad fuera del rango admitido');
 signal.throwIfAborted();await fs.mkdir(directory,{recursive:true});
 const source = new URL(match.url);
 const fileIndex = match.hash && source.searchParams.get('index');
 const identity = fileIndex ? [match.hash, fileIndex] : [match.url];
 const key=crypto.createHash('sha256').update(JSON.stringify([identity,match.index,match.rate,duration])).digest('hex');
 const target=path.join(directory,key+'.mka');
 try{if((await fs.stat(target)).size>1024)return {...match,url:pathToFileURL(target).href,index:0,audioCount:1,audioOrdinal:0,rate:1};}catch{}
 const temp=path.join(directory,key+'-'+crypto.randomUUID()+'.partial.mka');
 try{
   await new Promise((resolve,reject)=>{
     const child=spawn(ffmpeg,['-hide_banner','-loglevel','error','-nostdin',...require('./media-process.cjs').networkInput(match.url),
       '-rw_timeout','10000000','-i',match.url,'-map',`0:${match.index}`,'-vn','-sn','-dn',
       '-af',`atempo=${match.rate},asetpts=PTS-STARTPTS`,'-c:a','aac','-b:a','192k','-threads','1',
       '-t',String(duration+60),'-fs','536870912','-f','matroska',temp],
       {windowsHide:true,signal,stdio:['ignore','ignore','ignore']});
     child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error('No se pudo preparar el audio con la velocidad correcta')));
   });
   signal.throwIfAborted();
   const stat=await fs.stat(temp);if(stat.size<1024||stat.size>=536000000)throw new Error('Audio preparado incompleto o demasiado grande');
   await fs.rename(temp,target);
   return {...match,url:pathToFileURL(target).href,index:0,audioCount:1,audioOrdinal:0,rate:1};
 }finally{await fs.unlink(temp).catch(()=>{});}
};
// Run only before playback starts, never delete a file being used by mpv.
exports.clean=async function(directory){
 const entries=await fs.readdir(directory,{withFileTypes:true}).catch(()=>[]);
 const files=await Promise.all(entries.filter(e=>e.isFile()&&/^[a-f0-9-]+(?:\.partial)?\.mka$/.test(e.name)).map(async e=>({file:path.join(directory,e.name),stat:await fs.stat(path.join(directory,e.name))})));
 files.sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs);let bytes=0;
 for(const item of files){bytes+=item.stat.size;if(bytes>1024**3||item.file.endsWith('.partial.mka'))await fs.unlink(item.file).catch(()=>{});}
};
