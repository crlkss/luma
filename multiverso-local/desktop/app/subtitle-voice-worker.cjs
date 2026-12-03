const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');

if(!isMainThread&&workerData?.kind==="subtitle-voice"){
 const {voice}=require('./subtitle-voice.cjs');
 try{parentPort.postMessage(voice(Buffer.from(workerData.pcm),workerData.window));}
 catch(error){parentPort.postMessage({failed:true});}
}

function playedVoice(pcm,window,signal){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
   const worker=new Worker(__filename,{workerData:{kind:"subtitle-voice",pcm,window}});
   const abort=()=>finish(reject,signal.reason);
   function finish(settle,value){
     signal.removeEventListener('abort',abort);
     worker.removeAllListeners();
     void worker.terminate();
     settle(value);
   }
   worker.once('message',data=>data?.failed?finish(reject,new Error('Voice worker failed')):finish(resolve,data));
   worker.once('error',error=>finish(reject,error));
   worker.once('exit',()=>finish(reject,new Error('Voice worker closed')));
   signal.addEventListener('abort',abort,{once:true});
   if(signal.aborted)abort();
 });
}
module.exports={playedVoice};
