const {test,before,after}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const http=require('node:http');const {spawn}=require('node:child_process');
const {firstVerified,collectBounded}=require('../lib/racing.cjs');
const audio=require(process.env.PRISMA_BASELINE_APP?path.resolve(process.env.PRISMA_BASELINE_APP,'alternate-audio.cjs'):'../desktop/app/alternate-audio.cjs');
const root=path.resolve(__dirname,'..');
const vendor=process.env.PRISMA_BASELINE_VENDOR?path.resolve(process.env.PRISMA_BASELINE_VENDOR):path.join(root,'desktop/vendor');
const ffmpeg=path.join(vendor,'ffmpeg/ffmpeg.exe'),ffprobe=path.join(vendor,'ffmpeg/ffprobe.exe');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prisma-multilingual-test-'));let server,base,requested=0;
function execute(args){return new Promise((resolve,reject)=>{const p=spawn(ffmpeg,['-hide_banner','-loglevel','error','-nostdin',...args],{windowsHide:true});let error='';p.stderr.on('data',x=>error+=x);p.on('error',reject);p.on('close',c=>c?reject(new Error(error)):resolve());});}
before(async()=>{
 const rate=8000,seconds=150,b=Buffer.alloc(44+rate*seconds*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);
 let seed=21;for(let i=0;i<rate*seconds;i++){const t=i/rate;seed=(Math.imul(seed,1664525)+1013904223)>>>0;const envelope=.03+.3*(.5+.5*Math.sin(t*7.93+Math.sin(t*.87)))*(.5+.5*Math.sin(t*3.17));const value=envelope*(Math.sin(t*2*Math.PI*(280+70*Math.sin(t*.23)))+.25*(seed/2**32-.5));b.writeInt16LE(Math.max(-32767,Math.min(32767,Math.round(value*25000))),44+i*2);}fs.writeFileSync(path.join(dir,'signal.wav'),b);
 await execute(['-f','lavfi','-i','color=black:s=128x72:r=24:d=150','-i',path.join(dir,'signal.wav'),'-map','0:v','-map','1:a','-map','1:a','-c:v','libx264','-preset','ultrafast','-c:a','aac','-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa','-metadata:s:a:1','title=Español latino','-shortest',path.join(dir,'base.mkv')]);
 await execute(['-i',path.join(dir,'base.mkv'),'-map','0','-c:v','copy','-af','adelay=1200','-c:a','aac',path.join(dir,'delay.mkv')]);
 await execute(['-i',path.join(dir,'base.mkv'),'-map','0','-vf','setpts=PTS*25/24','-r','23.04','-af','atempo=0.96','-c:v','libx264','-preset','ultrafast','-c:a','aac',path.join(dir,'drift.mkv')]);
 server=http.createServer((req,res)=>{const file=path.join(dir,new URL(req.url,'http://local').pathname.slice(1));if(!fs.existsSync(file)){res.writeHead(404).end();return;}const total=fs.statSync(file).size;const match=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');const start=match?Number(match[1]):0,end=match&&match[2]?Math.min(total-1,Number(match[2])):total-1;requested+=end-start+1;res.writeHead(match?206:200,{'Content-Length':end-start+1,'Accept-Ranges':'bytes',...(match?{'Content-Range':`bytes ${start}-${end}/${total}`}:{})});const s=fs.createReadStream(file,{start,end});s.pipe(res);res.on('close',()=>s.destroy());});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
});
after(async()=>{await new Promise(r=>server?.close(r));console.log('Fixtures:',dir);});
test('bounded racing returns verified winner and aborts losers',async()=>{let active=0,max=0,aborted=0;const result=await firstVerified([0,1,2,3],async(n,signal)=>{active++;max=Math.max(max,active);try{await new Promise((resolve,reject)=>{const t=setTimeout(resolve,n===1?10:200);signal.addEventListener('abort',()=>{clearTimeout(t);aborted++;reject(signal.reason)},{once:true});});return n===1?'verified':null;}finally{active--;}});assert.equal(result,'verified');await new Promise(r=>setTimeout(r,5));assert.equal(max,2);assert.equal(active,0);assert.ok(aborted>=1);});
test('parent cancellation propagates rather than being a false not-found',async()=>{const c=new AbortController();setTimeout(()=>c.abort(new Error('closed')),15);await assert.rejects(firstVerified([1],async(_,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})),{signal:c.signal}),/closed/);});
test('provider collection is bounded and preserves all successes',async()=>{let n=0,max=0,done=0;await collectBounded([1,2,3,4,5],async()=>{max=Math.max(max,++n);await new Promise(r=>setTimeout(r,5));n--;done++;},{concurrency:3});assert.equal(max,3);assert.equal(done,5);});
test('EBML discovers actual tracks with a 64 KiB range',async()=>{requested=0;const result=await require('../desktop/app/ebml-probe.cjs').probe(ffprobe,base+'/base.mkv',new AbortController().signal);assert.equal(result.probe,'ebml');assert.equal(result.streams.filter(t=>t.codec_type==='audio').length,2);assert.equal(result.streams[2].tags.language,'spa');assert.ok(result.format.duration>149);assert.ok(requested<=65536);});
test('audio alignment detects fixed delay and keeps requested track index',async()=>{const result=await audio.find({ffmpeg,ffprobe,reference:{url:base+'/base.mkv',index:1,language:'eng',fps:24},position:35,duration:150,candidates:[{url:base+'/delay.mkv'}],language:'es-419',resolve:async s=>s.url,signal:AbortSignal.timeout(60000),onStatus:()=>{}});assert.equal(result.index,2);assert.ok(Math.abs(result.delay+1.2)<.2,JSON.stringify(result));});
test('audio alignment verifies FPS drift and normalizes audio without changing video',async()=>{const result=await audio.find({ffmpeg,ffprobe,reference:{url:base+'/base.mkv',index:1,language:'eng',fps:24},position:35,duration:150,candidates:[{url:base+'/drift.mkv'}],language:'es-419',resolve:async s=>s.url,signal:AbortSignal.timeout(90000),onStatus:()=>{}});assert.ok(Math.abs(result.rate-25/24)<.002,JSON.stringify(result));const normalized=await require('../desktop/app/normalized-audio.cjs').normalize(result,{ffmpeg,directory:path.join(dir,'normalized'),signal:AbortSignal.timeout(60000),duration:150});assert.equal(normalized.index,0);assert.equal(normalized.rate,1);assert.ok(normalized.url.startsWith('file:'));});
test('audio alignment verifies an 8-second offset beyond the fast window',async()=>{
 await execute(['-i',path.join(dir,'base.mkv'),'-map','0','-c:v','copy','-af','adelay=8000','-c:a','aac',path.join(dir,'long-delay.mkv')]);
 const match=await audio.find({ffmpeg,ffprobe,reference:{url:base+'/base.mkv',index:1,language:'eng',fps:24},position:35,duration:150,candidates:[{url:base+'/long-delay.mkv'}],language:'es-419',resolve:async s=>s.url,signal:AbortSignal.timeout(60000),onStatus:()=>{}});
 assert.equal(match.rate,1);
 assert.ok(Math.abs(match.delay+8)<.2,JSON.stringify(match));
});
test('complete HTTP playback keeps video running through verified external audio and subtitles', {timeout:55000}, async()=>{
 const net=require('node:net');
 const {setTimeout:wait}=require('node:timers/promises');
 const {performance}=require('node:perf_hooks');
 fs.writeFileSync(path.join(dir,'captions.srt'),'1\n00:00:01,000 --> 00:00:10,000\nInicio\n\n2\n00:01:12,000 --> 00:01:18,000\nMitad\n\n3\n00:02:22,000 --> 00:02:29,000\nFinal\n');
 const timings=[];
 const diagnostics=process.env.PRISMA_MEASURE_LOG?require('../lib/streamsync.cjs').openLog(dir):null;
 for(const concurrent of [false,true,true,false]){
   const pipe='\\\\.\\pipe\\prisma-streamsync-'+process.pid+'-'+timings.length;
   const mpv=path.join(vendor,'mpv/mpv.exe');
   const started=performance.now();
   const player=spawn(mpv,['--no-config','--vo=null','--ao=null','--pause','--keep-open=yes','--input-ipc-server='+pipe,base+'/base.mkv'],{windowsHide:true,stdio:'ignore'});
   const job=new AbortController();
   const diagnostic=[];
   const suffix='?trial='+timings.length;
   const find=()=>audio.find({ffmpeg,ffprobe,reference:{url:base+'/base.mkv'+suffix,index:1,language:'eng',fps:24},position:0,duration:150,candidates:[{url:base+'/absent.mkv'},{url:base+'/delay.mkv'+suffix}],language:'es-419',resolve:async source=>source.url,signal:job.signal,onStatus:()=>{},onDiagnostic:entry=>diagnostic.push(entry)});
   const searchStart=performance.now();
   const pending=concurrent?find():null;
   pending?.catch(()=>{});
   let socket,buffer='',request=0;
   const responses=new Map();
   try{
     for(let i=0;i<100;i++){
       try{socket=await new Promise((resolve,reject)=>{const s=net.createConnection(pipe,()=>resolve(s));s.once('error',reject);});break;}
       catch{await wait(20);}
     }
     assert.ok(socket,'mpv IPC opened');
     socket.on('data',data=>{
       buffer+=data;let end;
       while((end=buffer.indexOf('\n'))>=0){
         const event=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
         responses.get(event.request_id)?.(event);
       }
     });
     const command=(...args)=>new Promise((resolve,reject)=>{
       const id=++request;
       const timer=setTimeout(()=>{responses.delete(id);reject(Error('mpv IPC timeout '+args[0]));},5000);
       responses.set(id,event=>{clearTimeout(timer);responses.delete(id);event.error==='success'?resolve(event.data):reject(Error(event.error));});
       socket.write(JSON.stringify({command:args,request_id:id})+'\n');
     });
     for(let i=0;i<200;i++){
       if((await command('get_property','video-out-params').catch(()=>null))?.w)break;
       await wait(15);
     }
     assert.ok((await command('get_property','video-out-params')).w);
     const coldMs=Math.round(performance.now()-started);
     timings.push({concurrent,coldMs});
     diagnostics?.record('fixture-video-ready',{operationId:'fixture-'+timings.length,ms:coldMs});
     if(timings.length!==3)continue;
     await command('set_property','speed',6);
     await command('set_property','pause',false);
     const pathBefore=await command('get_property','path');
     const match=await pending;
     assert.ok(diagnostic.some(entry=>entry.reason==='verified'&&entry.anchors===3));
     for(let i=0;i<20&&!diagnostic.some(entry=>entry.candidate===1);i++)await wait(15);
     assert.ok(diagnostic.some(entry=>entry.candidate===1&&['probe-failed','http-404','cancelled'].includes(entry.reason)));
     const attachAt=performance.now();
     const before=await command('get_property','time-pos');
     await command('audio-add',match.url,'auto','Español','es');
     const track=(await command('get_property','track-list')).find(item=>item.external&&item.type==='audio'&&item['ff-index']===match.index);
     assert.ok(track,'external language track selected by ff-index');
     await command('set_property','aid',track.id);
     await command('set_property','audio-delay',match.delay);
     await command('sub-add',base+'/captions.srt','select');
     assert.equal(await command('get_property','path'),pathBefore);
     assert.ok(await command('get_property','time-pos')>=before-.5);
     const attachMs=Math.round(performance.now()-attachAt);
     const points=[];
     for(const point of [8,75,145]){
       const deadline=performance.now()+30000;
       while((await command('get_property','time-pos'))<point){
         assert.ok(performance.now()<deadline,'playback advanced without seeking');
         await wait(150);
       }
       assert.equal(await command('get_property','aid'),track.id);
       assert.ok(Math.abs((await command('get_property','audio-delay'))+1.2)<.2);
       assert.ok(await command('get_property','sub-text'));
       points.push(point);
     }
     const endDeadline=performance.now()+5000;
     while(!await command('get_property','eof-reached')){
       assert.ok(performance.now()<endDeadline,'playback reached EOF');
       await wait(100);
     }
     console.log('STREAMSYNC_PLAYBACK',JSON.stringify({points,attachMs,searchMs:Math.round(attachAt-searchStart),delay:match.delay,diagnostic}));
     diagnostics?.record('fixture-audio-applied',{operationId:'fixture-'+timings.length,ms:attachMs,delay:match.delay});
   }finally{job.abort();socket?.destroy();player.kill();}
 }
 console.log('STREAMSYNC_COLD_START',JSON.stringify(timings));
 await diagnostics?.flush();
});
test('next episode preload survives loss of upstream and does not replace the current episode',async()=>{
 const cache=await require('../desktop/app/episode-cache.cjs').open(path.join(dir,'episode-cache'),{budgetGB:1,reserveGB:0});
 try{
   const first={hash:'a'.repeat(40),index:0,length:fs.statSync(path.join(dir,'base.mkv')).size,url:base+'/base.mkv'};
   const next={hash:'b'.repeat(40),index:1,length:fs.statSync(path.join(dir,'delay.mkv')).size,url:base+'/delay.mkv'};
   const current=await cache.register(first,{type:'tv',id:1,season:1,episode:1,next:{season:1,episode:2}},true);
   const upcoming=await cache.register(next,{type:'tv',id:1,season:1,episode:2});
   assert.ok(current&&upcoming);
   const started=performance.now();
   assert.equal(await cache.fill(upcoming,AbortSignal.timeout(10000),()=>true),true);
   const elapsed=Math.round(performance.now()-started);
   upcoming.origin=base+'/absent.mkv';
   const response=await fetch(upcoming.url);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),fs.readFileSync(path.join(dir,'delay.mkv')));
   assert.equal(current.written,0);
   console.log('STREAMSYNC_PRELOAD',JSON.stringify({ms:elapsed,bytes:upcoming.written}));
 }finally{cache.close();}
});
test('repeated audio resolution reuses verified alignment and exact Latin language excludes generic Spanish',async()=>{
 const options={ffmpeg,ffprobe,reference:{url:base+'/base.mkv?cache-test',index:1,language:'eng',fps:24},duration:150,candidates:[{url:base+'/delay.mkv?cache-test'}],language:'es-419',resolve:async s=>s.url,signal:AbortSignal.timeout(12000),onStatus:()=>{},exactLanguage:true};
 const first=await audio.find(options);
 const reports=[];
 const start=performance.now();
 const repeated=await audio.find({...options,onDiagnostic:details=>reports.push(details)});
 const cachedMs=performance.now()-start;
 assert.equal(repeated.delay,first.delay);
 assert.equal(reports[0].reason,'cached-verification');
 console.log('STREAMSYNC_VERIFICATION_CACHE',JSON.stringify({ms:Math.round(cachedMs*100)/100}));
 await execute(['-i',path.join(dir,'delay.mkv'),'-map','0','-c','copy','-metadata:s:a:1','title=Español',path.join(dir,'generic.mkv')]);
 await assert.rejects(audio.find({...options,candidates:[{url:base+'/generic.mkv'}]}),/no tenían una pista identificada/);
 assert.equal((await audio.find({...options,exactLanguage:false,candidates:[{url:base+'/generic.mkv'}]})).language,'es');
});
test('season pack rejects a conflicting addon index and excludes subtitles for adjacent episodes',async()=>{
 const client=require('../desktop/app/tiramisu.cjs');
 const pack=require('node:http').createServer((_req,res)=>{
   res.setHeader('Content-Type','application/json');
   res.end(JSON.stringify({file_stats:[
     {id:1,path:'Season 01/Show.S01E02.mkv',length:1500},
     {id:2,path:'Season 01/Show.S01E01.mkv',length:1500},
     {id:3,path:'Season 01/Show.S01E01.es-419.ass',length:150},
     {id:4,path:'Season 01/Show.S01E010.es-419.ass',length:150},
   ]}));
 });
 await new Promise(resolve=>pack.listen(0,'127.0.0.1',resolve));
 try{
   const conn=client.connect('http://127.0.0.1:'+pack.address().port,'');
   const result=await conn.resolve({infoHash:'a'.repeat(40),fileIdx:0,filename:'Show.S01E02.mkv'},'fixture',{season:1,episode:1},AbortSignal.timeout(2500),{interactive:false});
   assert.equal(result.index,1);
   assert.equal(result.subtitles.length,1);
   assert.equal(new URL(result.subtitles[0]).searchParams.get('index'),'3');
   await assert.rejects(conn.resolve({infoHash:'a'.repeat(40),fileIdx:0},'fixture',{season:1,episode:3},AbortSignal.timeout(2500),{interactive:false}),/No se identificó/);
 }finally{await new Promise(resolve=>pack.close(resolve));}
});
test('Spanish season packs select the identified file and reject unlabelled video',()=>{
 const {compatibleRelease,selectEpisodeFile}=require('../desktop/app/episode-file.cjs');
 for(const title of ['Serie 1ª Temporada','Serie Temporada 1','Serie 1x01'])assert.ok(compatibleRelease(title,1,1));
 for(const title of ['Serie 2ª Temporada','Serie 1x02','Serie: La película'])assert.equal(compatibleRelease(title,1,1),false);
 const source={episodePack:true,fileIdx:0};
 const videos=[
   {index:0,name:'1ª Temporada/Capítulo 02.mkv'},
   {index:1,name:'1ª Temporada/Capítulo 01.mkv'},
   {index:2,name:'2ª Temporada/Capítulo 01.mkv'},
 ];
 assert.equal(selectEpisodeFile(videos,source,{season:1,episode:1})?.index,1);
 assert.equal(selectEpisodeFile([{index:0,name:'Especial.mkv'}],source,{season:1,episode:1}),undefined);
 for(const title of ['Phineas y Ferb [1x01 al 1x26]','Show S01E01-E26','Show Season 1-4','Show S01-S04','Show - Serie Completa','Show Complete Series','Show S01E01–S02E04']){
   assert.ok(compatibleRelease(title,1,12),title);
 }
 assert.equal(compatibleRelease('Show [1x01 hasta 1x10]',1,12),false);
 assert.equal(compatibleRelease('Show S01E01–S02E04',2,5),false);
 assert.equal(compatibleRelease('Show S01E01E02',1,2),true);
 assert.equal(compatibleRelease('Show S01E01-1080p',1,2),false);
 const bare=[{index:1,name:'Show - 01.mkv'},{index:2,name:'Show - 02.mkv'}];
 assert.equal(selectEpisodeFile(bare,{...source,name:'Show Serie Completa'},{season:2,episode:1}),undefined);
 assert.equal(selectEpisodeFile(bare,{...source,name:'Show [2x01 al 2x26]'},{season:2,episode:1})?.index,1);
 assert.equal(selectEpisodeFile([{index:1,name:'Season 2/Show - 01.mkv'}],{...source,name:'Show Complete Series'},{season:2,episode:1})?.index,1);
});
test('EBML preserves explicit HTTP access refusal',async()=>{
 const denied=require('node:http').createServer((_req,res)=>res.writeHead(403).end('Access denied'));
 await new Promise(resolve=>denied.listen(0,'127.0.0.1',resolve));
 try{
   await assert.rejects(audio.inspect(ffprobe,'http://127.0.0.1:'+denied.address().port+'/video.mkv',AbortSignal.timeout(2500)),{httpStatus:403});
 }finally{await new Promise(resolve=>denied.close(resolve));}
});

test('Pokémon rejects a misleading Alola index when opening Indigo League',()=>{
 const {selectEpisodeFile,conflictsWithSeries,explicitlyWrongEpisode}=require('../desktop/app/episode-file.cjs');
 const videos=[
   {index:0,name:'Alola/Pokémon.S01E01.mkv'},
   {index:1,name:'Liga Índigo/Pokémon.S01E01.mkv'},
   {index:2,name:'Pokémon Horizontes/S01E01.mkv'},
 ];
 assert.equal(selectEpisodeFile(videos,{fileIdx:0},{mediaId:60572,season:1,episode:1})?.index,1);
 assert.equal(selectEpisodeFile([videos[0]],{fileIdx:0},{mediaId:60572,season:1,episode:1}),undefined);
 assert.equal(conflictsWithSeries('Pokémon Sol y Luna',60572,20),false);
 assert.equal(explicitlyWrongEpisode('Temporada 1 - S01E02',1,1),true);
});

test('learned delay is accepted only after confirmation on the new file',async()=>{
 const options={ffmpeg,ffprobe,duration:150,language:'es-419',signal:AbortSignal.timeout(12000),
   reference:{url:base+'/base.mkv?learned',index:1,language:'eng',fps:24},
   candidates:[{url:base+'/delay.mkv?learned'}],resolve:async source=>source.url,onStatus:()=>{}};
 const events=[];
 const match=await audio.find({...options,alignmentHint:()=>({rate:1,delay:-1.2}),onDiagnostic:event=>events.push(event)});
 assert.ok(Math.abs(match.delay+1.2)<.2);
 assert.ok(events.some(event=>event.learned&&event.anchors===3));
 const fallback=await audio.find({...options,candidates:[{url:base+'/delay.mkv?bad-hint'}],alignmentHint:()=>({rate:1,delay:8})});
 assert.ok(Math.abs(fallback.delay+1.2)<.2);
});
test('HTTP relay aligns authorized Range, HLS and DASH donors without P2P', {timeout:60000}, async()=>{
 const config=require('../desktop/app/http-source.cjs');
 const media=require('../desktop/app/http-media.cjs').create();
 const wait=require('node:timers/promises').setTimeout;
 const signals=new AbortController();
 const rows=[];
 const record=[];
 const look=req=>{
   const url=new URL(req.url,'http://loopback');
   if(url.pathname.includes('donor-')||url.pathname.includes('chunk-stream'))
     record.push({path:url.pathname,range:req.headers.range});
 };
 server.on('request',look);
 try{
   for(const [type,formatArgs] of [
     ['mkv',[]],
     ['m3u8',['-f','hls','-hls_time','6','-hls_list_size','0','-hls_segment_filename',path.join(dir,'donor-%03d.ts')]],
     ['mpd',['-f','dash','-seg_duration','6']],
   ]){
     const name='donor-media.'+type;
     await new Promise((resolve,reject)=>{
       const child=spawn(ffmpeg,['-v','error','-i','delay.mkv','-map','0:v','-map','0:a:1','-c','copy',
         '-metadata:s:a:0','language=spa',...formatArgs,name],{cwd:dir,windowsHide:true,stdio:'ignore'});
       child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error('fixture mux failed '+type)));
     });
     const url=base+'/'+name;
     const source={url,kind:type==='mpd'?'dash':type==='m3u8'?'hls':'http',http:config.contract(url,'fixture',{allowPrivate:true})};
     const began=performance.now();
     let ready;
     const cursor=record.length;
     try{
       const match=await audio.find({
         ffmpeg,ffprobe,reference:{url:base+'/base.mkv',index:1,language:'en',fps:24},
         position:0,duration:150,candidates:[source],language:'es',onStatus:()=>{},
         signal:AbortSignal.timeout(16000),
         async resolve(candidate,task){
           ready=await media.prepare(candidate,task,signals.signal,{requireVideo:false,fragments:true,
             decode:(url,format,signal)=>audio.inspectNetwork(ffprobe,url,format,signal),
             probeEbml:(url,signal)=>require('../desktop/app/ebml-probe.cjs').probe(ffprobe,url,signal,65536),
           });
           audio.rememberMetadata(ready.url,ready.metadata);
           return ready.url;
         },
       });
       assert.ok(Math.abs(match.delay+1.2)<.24,type+': '+match.delay);
       const requests=record.slice(cursor);
       if(type==='mkv')assert.ok(requests.some(r=>/^bytes=[1-9]/.test(r.range||'')));
       else assert.ok(requests.some(r=>/\.ts$|\.m4s$/.test(r.path)));
       const alignmentMs=Math.round(performance.now()-began);
       ready.promote();
       const player=path.join(vendor,'mpv/mpv.exe');
       const capture=await new Promise(resolve=>{
         const proc=spawn(player,['--no-config','--ytdl=no','--vo=null','--ao=null','--length=0.5','--aid=3',
           '--term-playing-msg=PRISMA_HTTP_AUDIO:${aid}','--audio-file='+ready.url,base+'/base.mkv'],
           {windowsHide:true,signal:AbortSignal.timeout(6000)});
         let text='';proc.stdout.on('data',chunk=>text+=chunk);proc.stderr.on('data',chunk=>text+=chunk);
         proc.on('error',()=>{});proc.once('close',code=>resolve({code,text}));
       });
       assert.equal(capture.code,0,capture.text);
       assert.match(capture.text,/PRISMA_HTTP_AUDIO:\(3\)[^\r\n]*\[external\]/);
       rows.push({type,capability:ready.range,delay:match.delay,requests:requests.length,selectedInMpv:true,alignmentMs});
     }finally{ready?.release();await wait(1);}
   }
   console.log('HTTP_DONORS',JSON.stringify(rows));
   if(process.env.PRISMA_DONOR_RESULTS)fs.writeFileSync(process.env.PRISMA_DONOR_RESULTS,JSON.stringify(rows,null,2));
 }finally{signals.abort();media.close();server.removeListener('request',look);}
});
if(!process.env.PRISMA_BASELINE_APP)test('alternate intro is accepted with three later anchors and an internal cut is rejected',async()=>{
 const original=fs.readFileSync(path.join(dir,'signal.wav'));
 const intro=Buffer.from(original);
 intro.fill(0,44,44+40*8000*2);
 const cut=Buffer.from(original),at=44+75*8000*2;
 original.copy(cut,at,at+3*8000*2);
 cut.fill(0,cut.length-3*8000*2);
 for(const [name,data] of [['intro',intro],['cut',cut]]){
   const wav=path.join(dir,name+'.wav');
   fs.writeFileSync(wav,data);
   await execute(['-i',path.join(dir,'base.mkv'),'-i',wav,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac',
     '-metadata:s:a:0','language=spa','-metadata:s:a:0','title=Español latino',path.join(dir,name+'.mkv')]);
 }
 const verify=name=>audio.find({ffmpeg,ffprobe,reference:{url:base+'/base.mkv?edits',index:1,language:'eng',fps:24},
   duration:150,candidates:[{url:base+'/'+name+'.mkv'}],language:'es-419',resolve:async source=>source.url,
   signal:AbortSignal.timeout(12000),onStatus:()=>{}});
 const match=await verify('intro');
 assert.equal(match.language,'es-419');
 assert.equal(match.rate,1);
 assert.ok(Math.abs(match.delay)<.16);
 assert.equal(match.evidence.length,3);
 assert.ok(match.evidence.every(anchor=>anchor.at>=42&&anchor.score>.19&&anchor.margin>.035));
 await assert.rejects(verify('cut'),/no pude verificar que el audio corresponda a esta edición/);
});

test('repeated candidates, few peers and warm reference identity have a reproducible cost',async()=>{
 const {setTimeout:wait}=require('node:timers/promises');
 const file=path.join(dir,'audio-evidence.sqlite');
 const db=require('../desktop/app/verification-cache.cjs').open(file);
 const memory=require('../desktop/app/audio-verification.cjs').open(db,{mediaId:42,season:1,episode:3});
 await execute(['-i',path.join(dir,'base.mkv'),'-map','0:v','-map','0:a:0','-c','copy',path.join(dir,'missing-track.mkv')]);
 const weak={kind:'torrent',infoHash:'1'.repeat(40),fileIdx:3,url:base+'/delay.mkv?index=4',seeders:1};
 const wrong={kind:'torrent',infoHash:'2'.repeat(40),fileIdx:3,url:base+'/missing-track.mkv?index=4',seeders:12};
 const stalled={kind:'torrent',infoHash:'3'.repeat(40),fileIdx:3,seeders:0};
 const options={ffmpeg,ffprobe,reference:{url:base+'/base.mkv?persist',index:1,language:'eng',fps:24},duration:150,
   referenceIdentity:['9'.repeat(40),0,1,150,24],language:'es-419',exactLanguage:true,memory,onStatus:()=>{}};
 const rows=[];
 try{
   for(const mode of ['cold','warm','preloaded']){
     const attempts=[],diagnostics=[],start=performance.now();
     const match=await audio.find({...options,signal:AbortSignal.timeout(12000),
       reference:{...options.reference,url:options.reference.url+'-'+mode},
       candidates:mode==='preloaded'?[weak]:[wrong,stalled,weak],
       onDiagnostic:event=>diagnostics.push(event),
       resolve:async(source,signal)=>{
         attempts.push(source.infoHash[0]);
         if(source===stalled){
           await wait(330,undefined,{signal});
           throw Object.assign(new Error('No peers right now'),{reason:'no-peers'});
         }
         await wait(source===wrong?140:90,undefined,{signal});
         return source.url;
       },
     });
     assert.equal(match.language,'es-419');
     assert.ok(Math.abs(match.delay+1.2)<.2);
     if(!process.env.PRISMA_BASELINE_APP&&mode!=='cold'){
       assert.ok(diagnostics.some(item=>item.reason==='cached-verification'));
       assert.ok(!attempts.includes('2'));
     }
     rows.push({mode,ms:Math.round(performance.now()-start),attempts,language:match.language,
       failures:diagnostics.filter(item=>['no-peers','probe-failed','resolve-failed'].includes(item.reason)).length,
       cached:diagnostics.some(item=>item.reason==='cached-verification'),evidence:match.evidence?.length??null});
   }
 }finally{db.close();}
 console.log('PRISMA_PHASE5_AUDIO',JSON.stringify(rows));
});
if(!process.env.PRISMA_BASELINE_APP)test('real GoStorm verifies and aligns a donor served by one authorized local peer',{timeout:30000},async()=>{
 const {withSeed}=require('./fixtures/one-peer.cjs');
 const signal=AbortSignal.timeout(19000);
 const media=fs.readFileSync(path.join(dir,'delay.mkv'));
 await withSeed(media,root,async(client,source,stats)=>{
   const diagnostics=[];
   const started=performance.now();
   const donor=await audio.find({ffmpeg,ffprobe,reference:{url:base+'/base.mkv?one-peer',index:1,language:'eng',fps:24},
     duration:150,candidates:[source],language:'es-419',exactLanguage:true,signal,onStatus:()=>{},
     onDiagnostic:event=>diagnostics.push(event),
     resolve:async(item,task)=>(await client.resolve(item,'Fuente de prueba',{mediaId:8},task,{interactive:false,timeout:8500})).url});
   assert.equal(donor.language,'es-419');
   assert.equal(donor.hash,source.infoHash);
   assert.ok(Math.abs(donor.delay+1.2)<.2);
   assert.equal(donor.evidence.length,3);
   assert.ok(stats().bytes>0&&stats().peerConnections===1);
   console.log('PRISMA_PHASE5_P2P',JSON.stringify({ms:Math.round(performance.now()-started),...stats(),
     language:donor.language,delay:donor.delay,confidence:donor.confidence,diagnostics}));
 });
});
if(!process.env.PRISMA_BASELINE_APP)test('consecutive files in the same season pack independently verify playback rate',async()=>{
 const hash='f'.repeat(40),ref={url:base+'/base.mkv?next',index:1,language:'eng',fps:24};
 const find=async(fileIdx,name,hint)=>audio.find({ffmpeg,ffprobe,reference:ref,duration:150,
   candidates:[{kind:'torrent',infoHash:hash,fileIdx,seeders:7,url:base+'/'+name+'.mkv?index='+(fileIdx+1)}],
   language:'es-419',exactLanguage:true,signal:AbortSignal.timeout(12000),onStatus:()=>{},
   alignmentHint:()=>hint,resolve:async source=>source.url});
 const first=await find(0,'drift');
 const second=await find(1,'delay',first);
 assert.ok(Math.abs(first.rate-25/24)<.002);
 assert.equal(second.rate,1);
 assert.ok(Math.abs(second.delay+1.2)<.2);
 assert.equal(second.evidence.length,3);
});
