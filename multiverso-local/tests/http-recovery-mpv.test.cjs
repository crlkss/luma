const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const net=require('node:net');
const {spawn,execFileSync}=require('node:child_process');
const {mkdtemp,readFile,writeFile}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const {create}=require('../desktop/app/http-media.cjs');
const {contract}=require('../desktop/app/http-source.cjs');
const {reopen}=require('../desktop/app/http-recovery.cjs');

for(const format of ['hls','dash'])test('mpv starts, pauses, seeks and recovers renewed '+format+' at the saved position',{timeout:15000},async()=>{
 const vendor=path.resolve(__dirname,'../desktop/vendor');
 const ffprobe=path.join(vendor,'ffmpeg/ffprobe.exe');
 const ffmpeg=path.join(vendor,'ffmpeg/ffmpeg.exe');
 const {inspectNetwork}=require('../desktop/app/alternate-audio.cjs');
 const dir=await mkdtemp(path.join(tmpdir(),'prisma-relay-fixture-'));
 const rootFile=format==='hls'?'fixture.m3u8':'fixture.mpd';
 execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=s=96x54:d=12:r=24','-f','lavfi','-i','sine=440:d=12',
   '-c:v','libx264','-g','48','-sc_threshold','0','-c:a','aac',...(format==='hls'?['-f','hls','-hls_time','2','-hls_list_size','0']:['-f','dash','-seg_duration','2']),rootFile],{cwd:dir});
 let offset=0,renewals=0;
 const simulatedExpiry=180000,events=[],requests=[],playerEnds=[];
 const upstream=createServer(async(req,res)=>{
   const [,version,file]=new URL(req.url,'http://local').pathname.split('/');
   if(offset)requests.push([version,file]);
   if(version==='old'&&offset>=simulatedExpiry){
     res.writeHead(410,{'x-prisma-link-status':'expired'}).end();return;
   }
   if(!['old','new'].includes(version)||!/^(?:fixture(?:\d+\.ts|\.m3u8|\.mpd)|(?:init|chunk)-stream[\d-]+\.m4s)$/.test(file||'')){res.writeHead(404).end();return;}
   const data=await readFile(path.join(dir,file));
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
   const start=range?Number(range[1]):0,end=range?.[2]?Math.min(data.length-1,Number(range[2])):data.length-1;
   res.writeHead(range?206:200,{'Content-Type':file.endsWith('.ts')?'video/mp2t':file.endsWith('.m3u8')?'application/vnd.apple.mpegurl':file.endsWith('.mpd')?'application/dash+xml':'video/mp4',
     'Content-Length':end-start+1,...(range?{'Content-Range':`bytes ${start}-${end}/${data.length}`}:{})});
   res.end(data.subarray(start,end+1));
 });
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+upstream.address().port;
 const lifetime=new AbortController(),bridge=create();
 const source=name=>{
   const url=base+'/'+name+'/'+rootFile;
   return {url,http:contract(url,'fixture',{allowPrivate:true,renewal:'catalog-resolve-v1',resourceId:'fixture',expiresAt:Date.now()+600000})};
 };
 let player,socket,closed;
 try{
   const ready=await bridge.prepare(source('old'),AbortSignal.timeout(3500),lifetime.signal,{
     reuseOpeningResponse:true,
     decode:(url,format,signal)=>inspectNetwork(ffprobe,url,format,signal),
     renew:async()=>{renewals++;await wait(35);return source('new');},
     onRecovery:event=>events.push(event),
   });
   const pipe='\\\\.\\pipe\\prisma-renew-'+process.pid+'-'+Date.now();
   player=spawn(path.join(vendor,'mpv/mpv.exe'),['--no-config','--ytdl=no','--idle=yes','--keep-open=yes',
     '--vo=null','--ao=null','--cache=yes','--cache-pause-initial=no','--cache-pause-wait=1','--pause','--input-ipc-server='+pipe,ready.url],{windowsHide:true,stdio:'ignore'});
   closed=new Promise(resolve=>player.once('close',resolve));
   for(let i=0;i<80&&!socket;i++){
     socket=await new Promise(resolve=>{
       const conn=net.connect(pipe,()=>resolve(conn));
       conn.once('error',()=>{conn.destroy();resolve(null);});
     });
     if(!socket)await wait(20);
   }
   assert.ok(socket);
   let buffer='',id=0,loaded=0;
   const pending=new Map();
   socket.on('data',chunk=>{
     buffer+=chunk;
     for(let n;(n=buffer.indexOf('\n'))>=0;){
       const event=JSON.parse(buffer.slice(0,n));buffer=buffer.slice(n+1);
       if(event.event==='file-loaded')loaded++;
       if(event.event==='end-file')playerEnds.push(event);
       if(event.request_id)pending.get(event.request_id)?.(event);
     }
   });
   const command=(...args)=>new Promise((resolve,reject)=>{
     const key=++id,t=setTimeout(()=>{pending.delete(key);reject(Error('mpv command timeout'));},2000);
     pending.set(key,event=>{
       pending.delete(key);clearTimeout(t);
       if(event.error==='success')resolve(event.data);else reject(Error(event.error));
     });
     socket.write(JSON.stringify({command:args,request_id:key})+'\n');
   });
   const until=async fn=>{
     for(let i=0;i<150;i++){
       const value=await fn().catch(()=>false);
       if(value)return value;
       await wait(20);
     }
     throw new Error('No se alcanzó el estado de mpv esperado');
   };
   const position=()=>command('get_property','time-pos');
   await until(async()=>Number.isFinite(await position()));
   assert.equal(await command('get_property','pause'),true);
   await command('set_property','pause',false);
   await until(async()=>(await position())>.35);
   await command('seek',6,'absolute+exact');
   await until(async()=>{
     const at=await position();
     return at>6.04&&at<6.8&&!(await command('get_property','seeking'));
   });
   await command('set_property','pause',true);
   const saved=await position();
   const manifest=await (await fetch(ready.url)).text();
   const segment=format==='hls'?manifest.split('\n').find(line=>line.startsWith('http://')):new URL('init-stream0.m4s',ready.url).href;
   assert.ok(segment);
   offset=simulatedExpiry;
   const interrupted=performance.now();
   const reconnect=await fetch(segment);
   let after;
   if(format==="dash"){
     assert.equal(reconnect.status,200);
     await reconnect.arrayBuffer();
     assert.equal(ready.takeRecovery(),null);
     after=await position();
     assert.ok(Math.abs(after-saved)<.35);
   }else{
     assert.equal(reconnect.status,409);
     assert.equal(ready.takeRecovery(),'reload-required');
     const before=loaded;
     await reopen(args=>command(...args),ready,{time:saved,paused:true},AbortSignal.timeout(4500));
     after=await until(async()=>{
       if(loaded<=before)return false;
       const at=await position();
       return Math.abs(at-saved)<.35?at:false;
     });
   }
   const recoveryMs=Math.round(performance.now()-interrupted);
   assert.equal(await command('get_property','pause'),true);
   await command('set_property','pause',false);
   try{
     await until(async()=>(await position())>after+.3);
   }catch(error){
     error.message+=` | mpv=${JSON.stringify({at:await position().catch(()=>null),playerEnds,events,requests})}`;
     throw error;
   }
   assert.equal(renewals,1);
   await command('quit').catch(()=>{});
   assert.equal(await closed,0);
   lifetime.abort();
   assert.equal((await fetch(ready.url)).status,404);
   const summary={format,mode:format==='dash'?'continuation':'reopen',simulatedExpirySeconds:simulatedExpiry/1000,saved,restored:after,recoveryMs,
     interruptions:events.filter(event=>event.outcome==='interruption').length,retries:events.filter(event=>event.outcome==='retry').length,
     recovered:1,definitiveErrors:events.filter(event=>event.outcome==='definitive').length};
   console.log('HTTP_MPV_RECOVERY',JSON.stringify(summary));
   if(process.env.PRISMA_RECOVERY_RESULTS)await writeFile(format==='hls'?process.env.PRISMA_RECOVERY_RESULTS:process.env.PRISMA_RECOVERY_RESULTS.replace(/\.json$/,'-dash.json'),JSON.stringify(summary,null,2));
 }finally{
   socket?.destroy();if(player&&player.exitCode===null){player.kill();await closed;}
   lifetime.abort();bridge.close();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));
 }
});

