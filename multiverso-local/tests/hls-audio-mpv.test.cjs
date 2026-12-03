const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {createConnection}=require('node:net');
const {execFileSync,spawn}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const vendor=path.resolve(__dirname,'../desktop/vendor');
const ffmpeg=path.join(vendor,'ffmpeg','ffmpeg.exe');
const ffprobe=path.join(vendor,'ffmpeg','ffprobe.exe');
const {create}=require('../desktop/app/http-media.cjs');
const {contract}=require('../desktop/app/http-source.cjs');
const {inspectNetwork}=require('../desktop/app/alternate-audio.cjs');

test('mpv switches between original, Latin American and Castilian HLS tracks at 720p without reloading video',{timeout:24000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'prisma-hls-audio-'));
 const relay=create(), lifetime=new AbortController();
 let upstreamRequests=0;
 const server=createServer(async(req,res)=>{
   upstreamRequests++;
   const name=req.url.slice(1);
   if(!/^[a-z0-9_-]+\.(?:m3u8|ts)$/i.test(name)){res.writeHead(404).end();return;}
   const data=await fs.readFile(path.join(dir,name)).catch(()=>null);
   if(!data){res.writeHead(404).end();return;}
   const headers={'Content-Type':name.endsWith('.ts')?'video/mp2t':'application/vnd.apple.mpegurl'};
   const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
   const start=range?Number(range[1]):0;
   const end=range?.[2]?Math.min(data.length-1,Number(range[2])):data.length-1;
   if(start>end){res.writeHead(416).end();return;}
   if(range)headers['Content-Range']=`bytes ${start}-${end}/${data.length}`;
   res.writeHead(range?206:200,{...headers,'Content-Length':end-start+1}).end(data.subarray(start,end+1));
 });
 let player,socket;
 try{
   const common=['-v','error','-f','lavfi','-i'];
   const hls=['-t','24','-f','hls','-hls_time','2','-hls_list_size','0'];
   const make=args=>execFileSync(ffmpeg,args,{cwd:dir,windowsHide:true});
   make([...common,'testsrc2=size=1280x720:rate=24','-c:v','libx264','-g','48','-sc_threshold','0',
     '-preset','ultrafast','-threads','2',...hls,'video.m3u8']);
   for(const [lang,frequency] of [['english',440],['latino',770],['castilian',660]])
     make([...common,'sine=frequency='+frequency,'-c:a','aac',...hls,lang+'.m3u8']);
   await fs.writeFile(path.join(dir,'master.m3u8'),'#EXTM3U\n#EXT-X-VERSION:4\n'+
     '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="track",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="english.m3u8"\n'+
     '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="track",NAME="Latino",LANGUAGE="es-MX",DEFAULT=NO,AUTOSELECT=YES,URI="latino.m3u8"\n'+
     '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="track",NAME="Castellano",LANGUAGE="es-ES",DEFAULT=NO,AUTOSELECT=YES,URI="castilian.m3u8"\n'+
     '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1280x720,AUDIO="track"\nvideo.m3u8\n');
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const url='http://127.0.0.1:'+server.address().port+'/master.m3u8';
   const prepared=await relay.prepare({url,http:contract(url,'hls-fixture',{allowPrivate:true})},
     AbortSignal.timeout(6000),lifetime.signal,{reuseOpeningResponse:true,
       decode:(url,format,signal)=>inspectNetwork(ffprobe,url,format,signal)});
   assert.equal(await prepared.warmAudio('es-419',0,AbortSignal.timeout(4000)),true);
   const pipe='\\\\.\\pipe\\prisma-hls-audio-'+process.pid;
   player=spawn(path.join(vendor,'mpv','mpv.exe'),['--no-config','--vo=null','--ao=null','--pause','--idle=yes','--alang=en',
     '--input-ipc-server='+pipe,prepared.url],{windowsHide:true,stdio:'ignore'});
   for(let i=0;i<80&&!socket;i++){
     try{socket=await new Promise((resolve,reject)=>{
       const peer=createConnection(pipe,()=>resolve(peer));peer.once('error',reject);
     });}catch{await wait(30);}
   }
   assert.ok(socket);
   let payload='',count=0,starts=0;
   const waiting=new Map();
   socket.on('data',data=>{
     payload+=data;
     for(let line;(line=payload.indexOf('\n'))>=0;){
       const event=JSON.parse(payload.slice(0,line));payload=payload.slice(line+1);
       if(event.event==='start-file')starts++;
       waiting.get(event.request_id)?.(event);
     }
   });
   const command=(...command)=>new Promise((resolve,reject)=>{
     const request_id=++count;
     const timer=setTimeout(()=>{waiting.delete(request_id);reject(Error('mpv IPC timeout'));},2500);
     waiting.set(request_id,event=>{
       clearTimeout(timer);waiting.delete(request_id);
       if(event.error==='success')resolve(event.data);else reject(Error(event.error));
     });
     socket.write(JSON.stringify({command,request_id})+'\n');
   });
   let latino,castilian;
   for(let i=0;i<80&&!latino;i++){
     const tracks=await command('get_property','track-list');
     latino=tracks.find(track=>track.type==='audio'&&track.lang==='es-MX');
     castilian=tracks.find(track=>track.type==='audio'&&track.lang==='es-ES');
     if(!latino)await wait(25);
   }
   assert.ok(latino);
   assert.equal(latino.selected,false);
   const initial=starts;
   await command('set_property','aid',latino.id);
   assert.equal(await command('get_property','aid'),latino.id);
   assert.ok(castilian);
   await command('set_property','aid',castilian.id);
   assert.equal(await command('get_property','aid'),castilian.id);
   assert.equal(await command('get_property','height'),720);
   assert.equal(await command('get_property','duration'),24);
   assert.equal(starts,initial);
   socket.destroy();
   const closed=new Promise(resolve=>player.once('close',resolve));
   player.kill();await closed;player=undefined;
   const master=await (await fetch(prepared.url)).text();
   const {alternatives}=require('../desktop/app/hls-audio.cjs');
   const playlist=alternatives(master).find(item=>item.language==='es-419');
   const text=await (await fetch(playlist.url)).text();
   for(const segment of text.split('\n').filter(line=>line.startsWith('http'))){
     await (await fetch(segment,{headers:{range:'bytes=0-'}})).arrayBuffer();
   }
   const before=upstreamRequests;
   const captured=prepared.bufferedSubtitleAudio(8,'es-419');
   assert.ok(captured&&captured.length>=15);
   const {decodeAudioBuffer}=require('../desktop/app/hls-subtitle-buffer.cjs');
   const sample=await decodeAudioBuffer(captured,ffmpeg,AbortSignal.timeout(4000));
   assert.ok(sample?.buffered&&sample.pcm.length>=15*16000);
   assert.equal(upstreamRequests,before);
   let positive=0;
   for(let i=16002;i<32000;i+=2){
    if(sample.pcm.readInt16LE(i-2)<0&&sample.pcm.readInt16LE(i)>=0)positive++;
   }
   assert.ok(Math.abs(positive-770)<20,"Debe decodificar la pista latina que se eligió");

 }finally{
   socket?.destroy();
   if(player&&player.exitCode===null){const closed=new Promise(resolve=>player.once('close',resolve));player.kill();await closed;}
   lifetime.abort();relay.close();server.closeAllConnections();
   if(server.listening)await new Promise(resolve=>server.close(resolve));
   await fs.rm(dir,{recursive:true,force:true});
 }
});
