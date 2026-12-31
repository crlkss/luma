const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {createReadStream}=require('node:fs');

async function hash(file){const digest=createHash('sha256');for await(const chunk of createReadStream(file))digest.update(chunk);return digest.digest('hex');}
async function reconstruct(base,delta,target,release,signal){
  const patch=await fs.open(delta,'r');const old=await fs.open(base,'r');let output;
  try{
    const {size:patchSize}=await patch.stat(),{size:baseSize}=await old.stat();let cursor=0,written=0;
    async function read(length){const data=Buffer.alloc(length);const result=await patch.read(data,0,length,cursor);if(result.bytesRead!==length)throw Error('Delta incompleto');cursor+=length;return data;}
    if((await read(8)).toString()!=='LUMAOTA1'||(await read(32)).toString('hex')!==await hash(base)||(await read(4)).readUInt32BE()!==release.size)throw Error('Delta no corresponde a esta instalación');
    output=await fs.open(target,'wx');const digest=createHash('sha256');const buffer=Buffer.alloc(65536);
    while(cursor<patchSize){
      signal.throwIfAborted();const type=(await read(1))[0];if(type!==0&&type!==1)throw Error('Delta inválido');
      const offset=type===1?(await read(4)).readUInt32BE():cursor+4;const length=(await read(4)).readUInt32BE();
      if(!length||written+length>release.size||offset+length>(type===1?baseSize:patchSize))throw Error('Delta fuera de rango');
      const source=type===1?old:patch;
      for(let i=0;i<length;){signal.throwIfAborted();const amount=Math.min(buffer.length,length-i);const {bytesRead}=await source.read(buffer,0,amount,offset+i);if(bytesRead!==amount)throw Error('Delta incompleto');const data=buffer.subarray(0,amount);const result=await output.write(data);if(result.bytesWritten!==amount)throw Error('Escritura incompleta');digest.update(data);i+=amount;}
      if(type===0)cursor+=length;written+=length;
    }
    if(written!==release.size||digest.digest('hex')!==release.sha256)throw Error('El paquete OTA no coincide con la firma publicada');
  }finally{await Promise.allSettled([patch.close(),old.close(),output?.close()]);}
}
module.exports={reconstruct};
