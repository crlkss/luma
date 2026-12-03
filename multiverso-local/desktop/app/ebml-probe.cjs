const {spawn}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
exports.probe=function(ffprobe,url,signal,maxBytes){
 const binary=path.resolve(path.dirname(ffprobe),'..','prisma-mkv-probe.exe');
 if(!fs.existsSync(binary))return Promise.reject(new Error('EBML helper unavailable'));
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
   const child=spawn(binary,[],{windowsHide:true,signal:AbortSignal.any([signal,AbortSignal.timeout(5500)]),stdio:['pipe','pipe','ignore']});
   let output='';child.stdout.on('data',chunk=>{output+=chunk;if(output.length>200000)child.kill();});
   let processError;
   child.stdin.on('error',()=>{});child.once('error',error=>{processError=error;});
   child.once('close',code=>{try{if(processError)throw processError;const value=JSON.parse(output);if(code&&/^HTTP \d{3}$/.test(value.error||'')){const error=new Error(value.error);error.httpStatus=Number(value.error.slice(5));throw error;}if(code||!value.streams?.length)throw new Error('Incomplete EBML metadata');resolve(value);}catch(error){reject(error);}});
   child.stdin.end(JSON.stringify({url,maxBytes}));
 });
};
