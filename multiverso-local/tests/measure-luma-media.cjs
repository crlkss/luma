const {execFileSync}=require("node:child_process");
const {createServer}=require("node:http");
const {once}=require("node:events");
const fs=require("node:fs/promises");
const os=require("node:os"),path=require("node:path");
const vendor=path.resolve(__dirname,"../desktop/vendor/ffmpeg");
const ffmpeg=path.join(vendor,"ffmpeg.exe");
const ffprobe=path.join(vendor,"ffprobe.exe");

async function main(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"luma-media-fixture-"));
 const file=path.join(dir,"test.mp4");
 let server;
 try{
  execFileSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=s=320x180:r=24","-t","3","-an","-c:v","libx264","-movflags","+faststart",file]);
  const payload=await fs.readFile(file);
  server=createServer((req,res)=>{
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||"");
   const start=range?Number(range[1]):0;
   const end=range?.[2]?Math.min(payload.length-1,Number(range[2])):payload.length-1;
   if(start>end){res.writeHead(416,{"content-range":"bytes */"+payload.length}).end();return;}
   res.writeHead(range?206:200,{"content-type":"video/mp4","accept-ranges":"bytes","content-length":end-start+1,
    ...(range?{"content-range":`bytes ${start}-${end}/${payload.length}`}:{})});
   res.end(payload.subarray(start,end+1));
  }).listen(0,"127.0.0.1");
  await once(server,"listening");
  const url=`http://127.0.0.1:${server.address().port}/test.mp4`;
  const roots=[path.resolve(process.argv[2]),path.resolve(__dirname,"../desktop/app")];
  const data=roots.map(root=>({root,samples:[]}));
  for(let i=0;i<12;i++)for(const row of (i%2?[...data].reverse():data)){
   const {create}=require(path.join(row.root,"http-media.cjs"));
   const {contract}=require(path.join(row.root,"http-source.cjs"));
   const {confirm}=require(path.join(row.root,"first-frame.cjs"));
   const {inspectNetwork}=require(path.join(row.root,"alternate-audio.cjs"));
   const bridge=create(), signal=AbortSignal.timeout(5000);
   try{
    const started=performance.now();
    const result=await bridge.prepare({url,http:contract(url,"fixture",{allowPrivate:true})},signal,signal,
     {decode:(address,format,task)=>inspectNetwork(ffprobe,address,format,task)});
    const verified=performance.now();
    if(!await confirm(ffmpeg,result.url,0,signal))throw new Error("Primer fotograma ausente");
    row.samples.push({verify:Math.round(verified-started),decode:Math.round(performance.now()-verified)});
   }finally{bridge.close();}
  }
  console.log(JSON.stringify(data.map((row,i)=>({version:i?"rc72":"rc71",samples:row.samples})),null,2));
 }finally{if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}await fs.rm(dir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
