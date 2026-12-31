const fs = require('node:fs');
const {createHash} = require('node:crypto');
const [basePath,targetPath,outputPath] = process.argv.slice(2);
if(!basePath||!targetPath||!outputPath)throw Error('Usage: node make-ota.cjs base target patch');
const base=fs.readFileSync(basePath),target=fs.readFileSync(targetPath),block=32768;
function weak(buffer,start){
  let a=0,b=0;
  for(let i=0;i<block;i++){a=(a+buffer[start+i])&65535;b=(b+a)&65535;}
  return [a,b];
}
const index=new Map();
for(let i=0;i+block<=base.length;i+=block){
  const [a,b]=weak(base,i),key=a*65536+b;
  const offsets=index.get(key)||[];if(offsets.length<16)offsets.push(i);index.set(key,offsets);
}
const out=fs.openSync(outputPath,'w');
let bytes=0;
function write(buffer){fs.writeFileSync(out,buffer);bytes+=buffer.length;}
function number(value){const b=Buffer.alloc(4);b.writeUInt32BE(value);return b;}
function literal(start,end){if(end>start){write(Buffer.from([0]));write(number(end-start));write(target.subarray(start,end));}}
try{
  write(Buffer.from('LUMAOTA1'));write(createHash('sha256').update(base).digest());write(number(target.length));
  let pos=0,start=0,[a,b]=target.length>=block?weak(target,0):[0,0];
  while(pos+block<=target.length){
    const candidates=index.get(a*65536+b);
    const matched=candidates?.find(offset=>base.subarray(offset,offset+block).equals(target.subarray(pos,pos+block)));
    if(matched!==undefined){
      literal(start,pos);
      let length=block;
      while(matched+length+block<=base.length&&pos+length+block<=target.length&&base.subarray(matched+length,matched+length+block).equals(target.subarray(pos+length,pos+length+block)))length+=block;
      write(Buffer.from([1]));write(number(matched));write(number(length));pos+=length;start=pos;
      if(pos+block<=target.length)[a,b]=weak(target,pos);
    }else{
      const old=target[pos],next=target[pos+block];a=(a-old+next)&65535;b=(b-block*old+a)&65535;pos++;
    }
  }
  literal(start,target.length);
}finally{fs.closeSync(out);}
if(bytes>=target.length*.90){fs.unlinkSync(outputPath);console.log('Full package is more efficient');}
else console.log(`${bytes} of ${target.length} bytes (${(100*bytes/target.length).toFixed(1)}%)`);
