const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createServer}=require('node:http');
const fs=require('node:fs/promises');
const os=require('node:os'),path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const services=require('../desktop/app/service-lifecycle.cjs');
const app=process.env.PRISMA_CONTROL_APP||path.resolve(__dirname,'../desktop/app');
const before=!!process.env.PRISMA_CONTROL_APP;
const {open}=require(path.join(app,'episode-cache.cjs'));
const media=require(path.join(app,'http-media.cjs'));
const {contract}=require(path.join(app,'http-source.cjs'));

async function listen(server){
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return 'http://127.0.0.1:'+server.address().port;
}
async function close(server){
 server.closeAllConnections();
 await new Promise(resolve=>server.close(resolve));
}
function payload(res,range,data,partial=false){
 const [,from,to]=/^bytes=(\d+)-(\d*)$/.exec(range||'')||[];
 const start=Number(from)||0,end=to?Math.min(Number(to),data.length-1):data.length-1;
 res.writeHead(range?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,
   ...(range?{'Content-Range':`bytes ${start}-${end}/${data.length}`}:{})});
 if(partial){res.write(data.subarray(start,start+8));setTimeout(()=>res.destroy(),20);}
 else res.end(data.subarray(start,end+1));
}

test('disk fill leaves the uncached playback reader in charge',async()=>{
 const data=Buffer.alloc(256*1024,7);
 let requests=0,overlap=0,notify,release;
 const requested=new Promise(resolve=>{notify=resolve;});
 const gate=new Promise(resolve=>{release=resolve;});
 const server=createServer(async(req,res)=>{
   requests++;
   if(requests===1){notify();await gate;}
   else if(requests===2&&!released)overlap++;
   if(!res.destroyed)payload(res,req.headers.range,data);
 });
 let released=false;
 const origin=await listen(server);
 const cache=await open(await fs.mkdtemp(path.join(os.tmpdir(),'prisma-critical-cache-')));
 const stop=new AbortController();
 try{
   const entry=await cache.register({length:data.length,index:0,hash:'1'.repeat(40),url:origin},{type:'movie',id:1},true);
   const reading=fetch(entry.url,{signal:stop.signal}).then(res=>res.arrayBuffer());
   await requested;
   const fill=cache.fill(entry,stop.signal,()=>true,128*1024);
   await wait(150);
   const early=requests;
   released=true;release();
   assert.deepEqual(Buffer.from(await reading),data);
   assert.equal(await fill,true);
   const row={early,overlap,requests,written:entry.written};
   console.log('PRISMA_PHASE6_CACHE',JSON.stringify(row));
   if(!before){assert.equal(early,1);assert.equal(overlap,0);assert.equal(entry.written,128*1024);}
 }finally{stop.abort();release();cache.close();await close(server);}
});

if(!before)test('a cache reader cannot retry forever when the origin drips a partial response',async()=>{
 let attempts=0;
 const data=Buffer.alloc(128*1024,9);
 const server=createServer((req,res)=>{attempts++;payload(res,req.headers.range,data,true);});
 const origin=await listen(server);
 const cache=await open(await fs.mkdtemp(path.join(os.tmpdir(),'prisma-partial-cache-')));
 try{
   const entry=await cache.register({length:data.length,index:0,hash:'2'.repeat(40),url:origin},{type:'movie',id:2},true);
   const response=await fetch(entry.url,{signal:AbortSignal.timeout(1200)});
   await assert.rejects(response.arrayBuffer());
   assert.equal(attempts,2);
 }finally{cache.close();await close(server);}
});

test('authorized Range requests reuse sockets and preserve bytes',async()=>{
 const data=Buffer.concat([Buffer.alloc(4),Buffer.from('ftyp'),Buffer.alloc(16384,6)]);
 let connections=0,requests=0;
 const server=createServer((req,res)=>{requests++;payload(res,req.headers.range,data);});
 server.on('connection',()=>connections++);
 const url=(await listen(server))+'/movie.mp4';
 const proxy=media.create();
 const stop=new AbortController();
 try{
   const began=performance.now();
   const ready=await proxy.prepare({url,http:contract(url,'test',{allowPrivate:true})},AbortSignal.timeout(3000),stop.signal,
     {decode:async()=>({streams:[{codec_type:'video'}]})});
   for(let start=16;start<80;start+=8){
     const response=await fetch(ready.url,{headers:{Range:`bytes=${start}-${start+7}`}});
     assert.equal(response.status,206);
     assert.deepEqual(Buffer.from(await response.arrayBuffer()),data.subarray(start,start+8));
   }
   console.log('PRISMA_PHASE6_HTTP',JSON.stringify({connections,requests,ms:Math.round(performance.now()-began)}));
   if(!before)assert.ok(connections<=2);
 }finally{stop.abort();proxy.close();await close(server);}
});

if(!before)test('web preflight retries EBUSY and a foreign listener cannot finish readiness',async()=>{
 const signal=AbortSignal.timeout(3000);
 let accesses=0;
 await services.webFiles('installed-resources',signal,async()=>{
   if(++accesses===1)throw Object.assign(Error(),{code:'EBUSY'});
   return {close:async()=>{}};
 });
 assert.equal(accesses,4);
 await assert.rejects(services.webFiles('installed-resources',signal,async()=>{throw Object.assign(Error(),{code:'ENOENT'});}),{code:'ENOENT'});
 const server=createServer((req,res)=>res.writeHead(req.headers['x-prisma-relay-control']==='owned'?204:403).end());
 const origin=await listen(server);
 try{
   await assert.rejects(services.ready(origin,null,{timeout:160,signal,method:'GET'}),/tardó/);
   await services.ready(origin,null,{timeout:500,signal,method:'GET',headers:{'X-Prisma-Relay-Control':'owned'}});
 }finally{await close(server);}
});

if(!before)test('closing services only signals owned live children and waits for close',async()=>{
 const child=new EventEmitter();
 Object.assign(child,{pid:1,exitCode:null,signalCode:null,killed:false,kill(){
   this.killed=true;setImmediate(()=>this.emit('close'));
 }});
 await services.stop([child,{pid:2,exitCode:0,signalCode:null,kill(){throw Error('already closed');}}],AbortSignal.timeout(500));
 assert.equal(child.killed,true);
 assert.equal(child.listenerCount('close'),0);
});
if(!before)test('a clean HEVC stream decodes after exact Range delivery and damaged NAL input fails on disk',async()=>{
 const {spawnSync}=require('node:child_process');
 const ffmpeg=path.resolve(__dirname,'../desktop/vendor/ffmpeg/ffmpeg.exe');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'prisma-phase6-hevc-'));
 const input=path.join(dir,'fixture.mp4'),broken=path.join(dir,'corrupt.mp4');
 const encoded=spawnSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=s=96x64:r=10:d=2',
   '-c:v','libx265','-x265-params','pools=1:frame-threads=1:log-level=error','-movflags','+faststart',input],
   {windowsHide:true,encoding:'utf8'});
 assert.equal(encoded.status,0,encoded.stderr);
 const data=await fs.readFile(input);
 const damaged=Buffer.from(data);
 const start=damaged.indexOf(Buffer.from('mdat'))+4;
 assert.ok(start>8);
 damaged.writeUInt32BE(0x7fffffff,start);
 await fs.writeFile(broken,damaged);
 const decode=file=>spawnSync(ffmpeg,['-v','error','-xerror','-threads','1','-i',file,'-map','0:v','-f','null','-'],
   {windowsHide:true,encoding:'utf8'});
 assert.equal(decode(input).status,0);
 const failed=decode(broken);
 assert.notEqual(failed.status,0);
 assert.match(failed.stderr,/invalid nal unit size|splitting the input into nal units/i);
 const server=createServer((req,res)=>payload(res,req.headers.range,data));
 const url=(await listen(server))+'/fixture.mp4';
 const relay=media.create(),owner=new AbortController();
 try{
   const ready=await relay.prepare({url,http:contract(url,'test',{allowPrivate:true})},AbortSignal.timeout(3000),owner.signal,{
     decode:(address,kind,signal)=>require('../desktop/app/alternate-audio.cjs').inspectNetwork(
       path.resolve(__dirname,'../desktop/vendor/ffmpeg/ffprobe.exe'),address,kind,signal),
   });
   const delivered=Buffer.from(await (await fetch(ready.url)).arrayBuffer());
   assert.deepEqual(delivered,data);
   assert.ok(ready.metadata.streams.some(track=>track.codec_name==='hevc'));
 }finally{owner.abort();relay.close();await close(server);}
});
if(!before)test('the HTTP verifier reuses only the same strong-tagged representation',async()=>{
 const data=Buffer.concat([Buffer.alloc(4),Buffer.from('ftyp'),Buffer.alloc(16384,6)]);
 let etag='"movie-v1"',decodes=0;
 const server=createServer((req,res)=>{res.setHeader('etag',etag);payload(res,req.headers.range,data);});
 const url=(await listen(server))+'/movie.mp4',relay=media.create();
 const owner=new AbortController();
 try{
   const source={url,http:contract(url,'test',{allowPrivate:true})};
   const verify=async()=>{
     const prepared=await relay.prepare(source,AbortSignal.timeout(3000),owner.signal,{
       decode:async()=>{decodes++;return {streams:[{codec_type:'video'}]};},
     });
     prepared.release();
     return prepared.cached;
   };
   assert.equal(await verify(),false);
   assert.equal(await verify(),true);
   assert.equal(decodes,1);
   etag='"movie-v2"';
   assert.equal(await verify(),false);
   etag='W/"movie-v2"';
   assert.equal(await verify(),false);
   assert.equal(await verify(),false);
   assert.equal(decodes,4);
 }finally{owner.abort();relay.close();await close(server);}
});
