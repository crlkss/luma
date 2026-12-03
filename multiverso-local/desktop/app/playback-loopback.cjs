const {spawn} = require('node:child_process');
const {setTimeout:wait} = require('node:timers/promises');
const rollingBytes=32*16000;

function playbackBuffer(executable,pid){
  const capture=spawn(executable,[String(pid),'--rolling'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  const chunks=[];
  let bytes=0, lastAt=0, closed=false;
  const dispose=()=>{
    closed=true;
    chunks.length=0;
    bytes=0;
  };
  capture.once('error',dispose);
  capture.once('close',dispose);
  capture.stdout.on('data',chunk=>{
    if(closed)return;
    chunks.push(chunk);
    bytes+=chunk.length;
    while(chunks.length>1&&bytes-chunks[0].length>=rollingBytes)bytes-=chunks.shift().length;
    lastAt=performance.now();
  });
  return {
    get closed(){return closed;},
    get availableSeconds(){return !closed&&performance.now()-lastAt<=450?Math.floor(bytes/16000):0;},
    stop(){dispose();capture.kill();},
    async take(readPosition,signal,minimumSeconds=10){
      const required=Math.max(8,Math.min(18,minimumSeconds));
      const sampleBytes=required*16000;
      const task=AbortSignal.any([signal,AbortSignal.timeout((required+1.5)*1000)]);
      while(!closed&&bytes<sampleBytes)await wait(100,undefined,{signal:task});
      task.throwIfAborted();
      if(closed||performance.now()-lastAt>450)throw new Error('Captura de audio incompleta.');
      const length=Math.min(32,Math.floor(bytes/16000));
      const pcm=Buffer.concat(chunks,bytes).subarray(bytes-length*16000);
      const endAt=lastAt;
      const pos=await readPosition();
      task.throwIfAborted();
      if(closed||!Number.isFinite(pos))throw new Error('Captura de audio incompleta.');
      return {pcm,length,start:Math.max(0,pos-(performance.now()-endAt)/1000-length)};
    },
  };
}

async function samplePlayback(executable, pid, readPosition, signal) {
  signal.throwIfAborted();
  if (!Number.isInteger(pid)) throw new Error('No hay audio activo.');
  const capture = spawn(executable, [String(pid)], {windowsHide:true, signal});
  const blocks = [];
  let bytes = 0, message = '', position;
  capture.stderr.on('data', chunk => {
    if (position || message.length > 128) return;
    message += chunk;
    if (!/capturing\r?\n/.test(message)) return;
    const began = performance.now();
    position = Promise.resolve(readPosition()).then(value =>
      Number.isFinite(value) ? Math.max(0, value - (performance.now() - began) / 1000) : null,
      () => null);
  });
  capture.stdout.on('data', chunk => {
    bytes += chunk.length;
    if (bytes <= 288000) blocks.push(chunk);
    else capture.kill();
  });
  await new Promise((resolve,reject) => {
    capture.once('error',reject);
    capture.once('close',code => code === 0 ? resolve() : reject(new Error('Captura de audio incompleta.')));
  });
  signal.throwIfAborted();
  const start = await position;
  if (!Number.isFinite(start) || bytes !== 288000) throw new Error('Captura de audio incompleta.');
  return {start, length:18, pcm:Buffer.concat(blocks,bytes)};
}

module.exports = {samplePlayback,playbackBuffer};
