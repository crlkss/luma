const fs=require('node:fs/promises');
const path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');

exports.webFiles=async function webFiles(root,signal,open=fs.open){
 const required=['server.js','node_modules/next/package.json','node_modules/next/dist/server/next.js'];
 await Promise.all(required.map(async relative=>{
   for(let attempt=0;;attempt++){
     signal.throwIfAborted();
     try{
       const handle=await open(path.join(root,relative),'r');
       await handle.close();
       break;
     }catch(error){
       if(error.code==='EBUSY'&&attempt<2){
         await wait(125*(attempt+1),undefined,{signal});
         continue;
       }
       const message=error.code==='EBUSY'?'El servidor web de Luma sigue bloqueado.':
         error.code==='ENOENT'?'Faltan archivos del servidor web instalado.':'No se pueden leer los archivos del servidor web.';
       throw Object.assign(new Error(message),{code:error.code});
     }
   }
 }));
};

exports.ready=async function ready(url,child,{timeout,method='HEAD',signal,headers,status,pollMs=100}={}){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){
   signal.throwIfAborted();
   if(child&&(child.exitCode!==null||child.signalCode!==null||!child.pid))throw new Error('El proceso del servicio se cerró.');
   try{
     const response=await fetch(url,{method,headers,redirect:'error',
       signal:AbortSignal.any([signal,AbortSignal.timeout(Math.min(800,Math.max(1,deadline-Date.now())))])});
     await response.body?.cancel();
     if(status===undefined?response.ok:response.status===status){
       signal.throwIfAborted();
       if(!child||(child.exitCode===null&&child.signalCode===null))return;
     }
   }catch{signal.throwIfAborted();}
   await wait(pollMs,undefined,{signal});
 }
 throw new Error('El servicio tardó demasiado en responder.');
};

// Signal only processes owned by this instance. Wait for their close events so the
// application keeps the single-instance lock until the children have released their files.
exports.stop=async function stop(children,signal){
 const pending=[...children].filter(child=>child.pid&&child.exitCode===null&&child.signalCode===null);
 await Promise.allSettled(pending.map(child=>new Promise((resolve,reject)=>{
   const cleanup=()=>{
     signal.removeEventListener('abort',cancel);
     child.removeListener('close',closed);
   };
   const closed=()=>{cleanup();resolve();};
   const cancel=()=>{cleanup();reject(signal.reason);};
   child.once('close',closed);
   signal.addEventListener('abort',cancel,{once:true});
   try{if(!child.killed)child.kill();}catch(error){cleanup();reject(error);return;}
   if(signal.aborted)cancel();
 })));
};
