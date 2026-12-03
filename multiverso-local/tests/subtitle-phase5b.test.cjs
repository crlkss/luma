const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluate,windows,mask,voice}=require('../desktop/app/subtitle-sync.cjs');
const duration=325;
function dialogue(seed){
 const intervals=[];
 let at=1;
 const next=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
 while(at<duration){
   const end=at+.45+next()*2.9;
   intervals.push([at,end]);
   at=end+.4+next()*4;
 }
 return intervals;
}
const correct=dialogue(17);
const observed=windows(duration).map(window=>({...window,activity:mask(correct,window),type:'edition-cues'}));
const pal=25/(24000/1001);
const inverse=(scale,delay)=>correct.map(([a,b])=>[(a-delay)/scale,(b-delay)/scale]);
const rows=[];
function check(label,candidate,expected,options={}){
 const start=performance.now();
 const result=evaluate(candidate,observed,{duration,...options});
 assert.equal(result.status,expected.status,JSON.stringify({reason:result.reason,kind:result.kind,delay:result.delay,scale:result.scale}));
 const residual=Math.max(...[0,duration/2,duration].map(at=>Math.abs(result.delay-expected.delay+at*(result.scale-expected.scale))));
 if(result.status!=='uncertain'){
   assert.ok(residual<.3,JSON.stringify({label,residual,result}));
   assert.ok(result.evidence.filter(item=>item.used).length>=3);
 }
 assert.ok(result.hypotheses.every(hypothesis=>Number.isFinite(hypothesis.confidence)&&Array.isArray(hypothesis.evidence)));
 rows.push({label,status:result.status,reason:result.reason,delay:result.delay,scale:result.scale,
   confidence:Math.round(result.confidence*1000)/1000,residual:result.status==='uncertain'?null:Math.round(residual*1000)/1000,ms:Math.round(performance.now()-start)});
 return result;
}

test('distributed subtitle analysis keeps identity, verifies both speed directions and rejects edits',()=>{
 check('aligned-with-external-audio',correct,{status:'aligned',scale:1,delay:0},{audioRate:pal});
 check('offset',inverse(1,-2.4),{status:'verified',scale:1,delay:-2.4});
 check('25-to-23.976',inverse(pal,1.7),{status:'verified',scale:pal,delay:1.7},{videoFps:24000/1001,subtitleFps:25,audioRate:pal});
 check('23.976-to-25',inverse(1/pal,-1.4),{status:'verified',scale:1/pal,delay:-1.4},{videoFps:25,subtitleFps:24000/1001,audioRate:pal});
 const intro=inverse(1,3).filter(([a])=>a>45);
 assert.equal(check('alternate-intro',intro,{status:'verified',scale:1,delay:3}).reason,'alternate-intro');
 check('internal-cut',correct.map(([a,b])=>a>162?[a-5,b-5]:[a,b]),{status:'uncertain',scale:1,delay:0});
 check('unrelated-edition',dialogue(97),{status:'uncertain',scale:1,delay:0});
 console.log('PRISMA_SUBTITLE_PHASE5B',JSON.stringify(rows));
});

test('pulsed music-like tone is insufficient dialogue evidence',()=>{
 const window={start:0,length:24};
 const pcm=Buffer.alloc(8000*window.length*2);
 for(let i=0;i<pcm.length/2;i++){
   const t=i/8000;
   const amplitude=(Math.floor(t*3)%5<2)?9000:0;
   pcm.writeInt16LE(Math.round(amplitude*Math.sin(t*2*Math.PI*180)),i*2);
 }
 assert.equal(voice(pcm,window),null);
});
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync,spawn}=require('node:child_process');
const {analyze}=require('../desktop/app/subtitle-sync.cjs');
const root=path.resolve(__dirname,'..');
const vendor=path.join(root,'desktop/vendor');
const ffmpeg=path.join(vendor,'ffmpeg/ffmpeg.exe');
const stamp=s=>{
 const ms=Math.max(0,Math.round(s*1000));
 return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':')+
   '.'+String(ms%1000).padStart(3,'0');
};
const vtt=intervals=>'WEBVTT\n\n'+intervals.map(([a,b],i)=>stamp(a)+' --> '+stamp(b)+'\nDialogue '+i+'\n').join('\n');

function audioBytes(buffer){
 for(let index=12;index<buffer.length;){
   const size=buffer.readUInt32LE(index+4);
   if(buffer.toString('ascii',index,index+4)==='data')return buffer.subarray(index+8,index+8+size);
   index+=8+size+(size%2);
 }
 throw Error('Speech WAV has no data');
}

function speechFixture(dir){
 const script=`$Dir=$env:PRISMA_TEST_SPEECH_DIR
Add-Type -AssemblyName System.Speech
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
$format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo -ArgumentList 8000,([System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen),([System.Speech.AudioFormat.AudioChannel]::Mono)
$lines=@('Close the window before you go.','We will cross the river tomorrow morning.','I remember that story.','The phone was still ringing in the house.','Please stop.')
for($i=0;$i -lt $lines.Count; $i++){
 $s.SetOutputToWaveFile((Join-Path $Dir "$i.wav"),$format)
 $s.Speak($lines[$i])
}
$s.Dispose()`;
 execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,env:{...process.env,PRISMA_TEST_SPEECH_DIR:dir}});
 const phrases=Array.from({length:5},(_,i)=>audioBytes(fs.readFileSync(path.join(dir,i+'.wav'))));
 const seconds=150,pcm=Buffer.alloc(seconds*16000);
 let at=1.5,seed=49;
 const next=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
 const intervals=[];
 while(at<seconds-4){
   const phrase=phrases[Math.floor(next()*phrases.length)];
   phrase.copy(pcm,Math.round(at*8000)*2);
   intervals.push([at,at+phrase.length/16000-.15]);
   at+=phrase.length/16000+.54+next()*3;
 }
 const raw=path.join(dir,'speech.pcm'),audio=path.join(dir,'speech.wav');
 fs.writeFileSync(raw,pcm);
 execFileSync(ffmpeg,['-v','error','-f','s16le','-ar','8000','-ac','1','-i',raw,audio],{windowsHide:true});
 return {audio,intervals,seconds};
}

test('played audio aligns subtitles without reopening the media source', {timeout:15000}, async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prisma-played-audio-'));
 try{
   const {audio,intervals,seconds}=speechFixture(dir);
   const pcm=audioBytes(fs.readFileSync(audio));
   const {alignPlayback}=require('../desktop/app/subtitle-sync.cjs');
   const options={text:vtt(intervals.map(([a,b])=>[a-2.2,b-2.2])),duration:seconds,
     ffmpeg:path.join(dir,'unavailable.exe'),url:'http://127.0.0.1:1',signal:AbortSignal.timeout(1000)};
   const start=53;
   const result=await alignPlayback(options,{start,length:18,pcm:pcm.subarray(start*16000,(start+18)*16000)});
   assert.equal(result.status,'verified',JSON.stringify(result));
   assert.ok(Math.abs(result.delay-2.2)<.55,JSON.stringify(result));
   assert.ok(result.evidence.every(anchor=>anchor.source==='playback-loopback'));
   const fromPlayer=await alignPlayback({...options,text:undefined,subtitleIndex:7,
     embedded:intervals.map(([a,b])=>({start:a-2.2,end:b-2.2,text:'Dialogue'}))},
     {start,length:18,pcm:pcm.subarray(start*16000,(start+18)*16000)});
   assert.equal(fromPlayer.status,'verified',JSON.stringify(fromPlayer));
   assert.equal(fromPlayer.delay,result.delay);
   const extended=18;
   const extendedStart=53,extendedLength=32;
   const extendedResult=await alignPlayback({...options,enginesVendor:vendor,signal:AbortSignal.timeout(6000),
     text:vtt(intervals.map(([a,b])=>[a-extended,b-extended]).filter(([a])=>a>=0))},
   {start:extendedStart,length:extendedLength,pcm:pcm.subarray(extendedStart*16000,(extendedStart+extendedLength)*16000)});
   assert.equal(extendedResult.strategy,'coarse-fine-dialogue',JSON.stringify(extendedResult));
   assert.ok(Math.abs(extendedResult.delay-extended)<.35,JSON.stringify(extendedResult));

   const dialogue=new Map();
   for(const [index,[begin]] of intervals.entries()){
     dialogue.set(begin,`A separate conversation about ${['apples bicycles rivers coffee','windows cushions roads cups','airplane gardens libraries lamps','papers curtains handles doorways'][index%4]}`);
   }
   const delayAt=begin=>begin<85?2.2:-3;
   const text='WEBVTT\n\n'+intervals.map(([a,b])=>
     `${stamp(a-delayAt(a))} --> ${stamp(b-delayAt(a))}\n${dialogue.get(a)}\n\n`).join('');
   for(const position of [53,93,53]){
     const sample={start:position,length:18,pcm:pcm.subarray(position*16000,(position+18)*16000)};
     const transcript=intervals.filter(([a])=>a>=position&&a<position+18)
       .map(([start])=>({start,text:dialogue.get(start)}));
     const result=await alignPlayback({...options,text,transcribePlayback:async()=>transcript},sample);
     assert.equal(result.delay,delayAt(position),JSON.stringify(result));
     assert.ok(result.evidence.every(anchor=>anchor.source==='transcribed-dialogue'));
     if(position===93){
       const inaccurate=transcript.map(item=>({...item,start:item.start+2.6}));
       const checked=await alignPlayback({...options,text,transcribePlayback:async()=>inaccurate},sample);
       assert.ok(checked.status==='uncertain'||Math.abs(checked.delay-delayAt(position))<.8,JSON.stringify(checked));
     }
   }
 }finally{
   fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('played dialogue with tonal background can align translated subtitles', {timeout:15000}, async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prisma-played-audio-mixed-'));
 try{
   const {audio,intervals}=speechFixture(dir);
   const start=53,length=32,delay=2.2;
   const clean=audioBytes(fs.readFileSync(audio));
   const pcm=Buffer.from(clean.subarray(start*16000,(start+length)*16000));
   for(let frame=0;frame<pcm.length/2;frame++){
     const t=frame/8000;
     const music=500*(Math.sin(t*2*Math.PI*178)+.30*Math.sin(t*2*Math.PI*363)+.25*Math.sin(t*2*Math.PI*512));
     pcm.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(pcm.readInt16LE(frame*2)+music))),frame*2);
   }
   const text=vtt(intervals.map(([a,b])=>[a-delay,b-delay])).replace(/Dialogue [0-9]+/g,'Diálogo en español');
   const {alignPlayback}=require('../desktop/app/subtitle-sync.cjs');
   const sample={pcm,start,length};
   const options={text,ffmpeg,signal:AbortSignal.timeout(10000)};
   const pitchOnly=await alignPlayback(options,sample);
   assert.equal(pitchOnly.status,'uncertain');
   const result=await alignPlayback({...options,enginesVendor:vendor},sample);
   assert.equal(result.status,'verified',JSON.stringify(result));
   assert.ok(Math.abs(result.delay-delay)<.6,JSON.stringify(result));
   assert.ok(result.evidence.some(anchor=>anchor.source==='webrtc-dialogue'));
   const noNearbyCues=await alignPlayback({...options,enginesVendor:vendor,text:vtt([[300,301],[302,303],[304,305]])},sample);
   assert.equal(noNearbyCues.reason,'missing-local-cues');
   const tone=Buffer.alloc(pcm.length);
   for(let frame=0;frame<tone.length/2;frame++){
     const t=frame/8000;
     if(Math.floor(t*3)%5<2)tone.writeInt16LE(Math.round(9000*Math.sin(t*2*Math.PI*180)),frame*2);
   }
   const musicOnly=await alignPlayback({...options,enginesVendor:vendor},{...sample,pcm:tone});
   assert.equal(musicOnly.status,'uncertain',JSON.stringify(musicOnly));
 }finally{
   fs.rmSync(dir,{recursive:true,force:true});
 }
});

test('speech evidence and SQLite confirm delay without reusing external audio timing',{timeout:30000},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prisma-subtitle-fixture-'));
 const {audio,intervals,seconds}=speechFixture(dir);
 const text=vtt(intervals.map(([a,b])=>[a-2.2,b-2.2]));
 const databasePath=path.join(dir,'verification.sqlite');
 const store=require('../desktop/app/verification-cache.cjs').open(databasePath);
 const signal=AbortSignal.timeout(12000);
 const options={ffmpeg,url:audio,text,audioIndex:'a:0',duration:seconds,edition:['edition-a',seconds],audioRate:pal,signal};
 let fresh;
 try{fresh=await analyze({...options,store});}finally{store.close();}
 const reopened=require('../desktop/app/verification-cache.cjs').open(databasePath);
 try{
   const cached=await analyze({...options,store:reopened});
   const different=await analyze({...options,edition:['edition-b',seconds],store:reopened});
   assert.equal(fresh.status,'verified',JSON.stringify(fresh));
   assert.equal(fresh.scale,1);
   assert.ok(Math.abs(fresh.delay-2.2)<.55);
   assert.ok(fresh.evidence.filter(item=>item.used&&item.source==='voice-proxy').length>=3);
   assert.equal(cached.cached,true);
   assert.equal(different.cached,undefined);
   const secondUrl=path.join(dir,'reopened.wav');
   fs.copyFileSync(audio,secondUrl);
   const another=vtt(intervals.map(([a,b])=>[a-1.6,b-1.6]));
   // A new process must be able to reuse the verified reference independently
   // of the transport URL and of any cached result for the specific subtitle.
   const modulePath=require.resolve('../desktop/app/subtitle-sync.cjs');
   delete require.cache[modulePath];
   const freshAnalyzer=require(modulePath).analyze;
   const updated=await freshAnalyzer({...options,url:secondUrl,text:another,store:reopened,
     ffmpeg:path.join(dir,'unavailable.exe')});
   assert.equal(updated.status,'verified',JSON.stringify(updated));
   assert.ok(Math.abs(updated.delay-1.6)<.55);
   const older=process.env.PRISMA_HTTP_BASELINE?
     await require(path.join(process.env.PRISMA_HTTP_BASELINE,'subtitle-sync.cjs'))
       .analyze({...options,url:secondUrl,text:another,store:undefined}):null;
   console.log('PRISMA_REFERENCE_REUSE',JSON.stringify({oldMs:older?.ms,warmMs:updated.ms,
     offset:updated.delay,anchors:updated.evidence.filter(item=>item.used).length}));
 }finally{reopened.close();}
 const quick=await analyze({...options,edition:null,near:true,position:58});
 assert.equal(quick.scope,'current-fragment',JSON.stringify(quick));
 assert.ok(Math.abs(quick.delay-2.2)<.35);
 assert.ok(quick.ms<2800);
 console.log('PRISMA_SUBTITLE_FRAGMENT',JSON.stringify({ms:quick.ms,delay:quick.delay,confidence:quick.confidence}));
 if(process.env.PRISMA_BASELINE_APP){
   const before=require(path.join(process.env.PRISMA_BASELINE_APP,'subtitle-sync.cjs'));
   const start=performance.now();
   const values=await Promise.all([42,87].map(position=>before.align({ffmpeg,url:audio,position,duration:seconds,audioIndex:0,text,signal})));
   console.log('PRISMA_SUBTITLE_PHASE5B_BASELINE',JSON.stringify({values,ms:Math.round(performance.now()-start)}));
 }
 console.log('PRISMA_SUBTITLE_PHASE5B_VOICE',JSON.stringify({status:fresh.status,delay:fresh.delay,scale:fresh.scale,
   residual:Math.abs(fresh.delay-2.2),confidence:fresh.confidence,ms:fresh.ms,evidence:fresh.evidence}));
});
test('embedded edition reference and mpv apply scale and delay during the same playback',{timeout:25000},async()=>{
 const {createConnection}=require('node:net');
 const {setTimeout:wait}=require('node:timers/promises');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prisma-subtitle-mpv-'));
 const seconds=145,intervals=dialogue(56).filter(([,end])=>end<seconds-3);
 const reference=path.join(dir,'guide.vtt'),candidate=path.join(dir,'candidate.vtt');
 const movie=path.join(dir,'edition.mkv');
 const external=path.join(dir,'normalized-dub.mka');
 const delay=2.5;
 fs.writeFileSync(reference,vtt(intervals));
 const raw=vtt(intervals.map(([a,b])=>[(a-delay)/pal,(b-delay)/pal]));
 fs.writeFileSync(candidate,raw);
 execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=black:s=128x72:r=24:d='+seconds,
   '-i',reference,'-map','0:v','-map','1:s','-c:v','libx264','-preset','ultrafast','-c:s','webvtt',movie],{windowsHide:true});
 execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=440:duration='+seconds*pal,
   '-af','atempo='+pal,'-c:a','aac',external],{windowsHide:true});
 const donor=path.join(dir,'donor.mkv');
 execFileSync(ffmpeg,['-v','error','-i',movie,'-i',candidate,'-map','0:v','-map','1:s','-c','copy',
   '-metadata:s:s:0','language=spa','-metadata:s:s:0','title=Español latino',donor],{windowsHide:true});
 const bytes=fs.readFileSync(donor);
 const server=require('node:http').createServer((req,res)=>{
   const offset=Number(/^bytes=(\d+)-/.exec(req.headers.range||'')?.[1]||0);
   res.writeHead(req.headers.range?206:200,{'Content-Type':'video/x-matroska','Accept-Ranges':'bytes',
     'Content-Length':bytes.length-offset,...(req.headers.range?{'Content-Range':`bytes ${offset}-${bytes.length-1}/${bytes.length}`}:{})});
   res.end(bytes.subarray(offset));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let result;
 try{
   const signal=AbortSignal.timeout(9000);
   const captions=require('../desktop/app/alternate-subtitles.cjs');
   const selected=await captions.collectAligned({ffmpeg,ffprobe:path.join(vendor,'ffmpeg/ffprobe.exe'),
     url:`http://127.0.0.1:${server.address().port}/donor.mkv`,duration:seconds,languages:['es-419'],signal},
     {ffmpeg,url:movie,duration:seconds,referenceSubtitleIndex:1,videoFps:24000/1001,subtitleFps:25,audioRate:pal,signal});
   assert.equal(selected?.language,'es-419');
   result=selected.alignment;
   fs.writeFileSync(candidate,selected.text);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 assert.equal(result.status,'verified',JSON.stringify({reason:result.reason,evidence:result.evidence}));
 assert.ok(Math.abs(result.scale-pal)<.001);
 assert.ok(Math.abs(result.delay-delay)<.26);
 assert.ok(result.evidence.filter(item=>item.used&&item.source==='edition-cues').length>=3);
 const pipe='\\\\.\\pipe\\prisma-phase5b-'+process.pid+'-'+Date.now();
 const player=spawn(path.join(vendor,'mpv/mpv.exe'),['--no-config','--pause','--cache=yes','--vo=null','--ao=null',
   '--keep-open=yes','--input-ipc-server='+pipe,movie],{windowsHide:true,stdio:'ignore'});
 const closed=new Promise(r=>player.once('close',r));
 let socket;
 try{
   for(let i=0;i<80&&!socket;i++){
     try{socket=await new Promise((yes,no)=>{const s=createConnection(pipe,()=>yes(s));s.once('error',no);});}
     catch{await wait(20);}
   }
   assert.ok(socket);
   let buffer='',sequence=0,starts=0;
   const pending=new Map();
   socket.on('data',data=>{
     buffer+=data;
     for(let i;(i=buffer.indexOf('\n'))>=0;){
       const event=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);
       if(event.event==='start-file')starts++;
       if(event.request_id)pending.get(event.request_id)?.(event);
     }
   });
   const command=(...args)=>new Promise((resolve,reject)=>{
     const id=++sequence,deadline=setTimeout(()=>{pending.delete(id);reject(Error('mpv timeout'));},2500);
     pending.set(id,event=>{
       clearTimeout(deadline);pending.delete(id);
       if(event.error==='success')resolve(event.data);
       else reject(Error(event.error));
     });
     socket.write(JSON.stringify({command:args,request_id:id})+'\n');
   });
   async function until(check){
     for(let i=0;i<100;i++){
       if(await check().catch(()=>false))return;
       await wait(20);
     }
     throw Error('mpv did not show the expected subtitle');
   }
   await until(async()=>(await command('get_property','duration'))>120);
   const initialStarts=starts;
   await command('audio-add',external,'select');
   await command('set_property','audio-delay',.7);
   assert.ok((await command('get_property','track-list')).some(track=>track.type==='audio'&&track.external&&track.selected));
   await command('sub-add',candidate,'select');
   for(const target of [20,72,120]){
     const index=intervals.findIndex(([from])=>from>=target);
     const [from,to]=intervals[index];
     const at=(from+to)/2;
     await command('seek',at,'absolute+exact');
     await until(async()=>{
       const position=await command('get_property','time-pos');
       return Math.abs(position-at)<.21&&(await command('get_property','sub-text'))==='Dialogue '+index;
     });
   }
   assert.equal(starts,initialStarts);
   assert.equal(await command('get_property','pause'),true);
   console.log('PRISMA_SUBTITLE_PHASE5B_MPV',JSON.stringify({scale:result.scale,delay:result.delay,anchors:result.evidence.length,ms:result.ms,points:3}));
 }finally{
   socket?.destroy();
   if(player.exitCode===null){player.kill();await closed;}
 }
});


test('subtitle activity includes dialogue after a sound effect on the first line',()=>{
 const {cues}=require('../desktop/app/subtitle-sync.cjs');
 const text='WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n[Música]\n<i>Hola, ¿sigues ahí?</i>\n\n00:00:04.000 --> 00:00:05.000\n[Ruido]\n';
 assert.deepEqual(cues(text),[[1,3]]);
});


test('manual subtitle synchronization reads audio and embedded captions together over HTTP',{timeout:15000},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prisma-subtitle-paired-'));
 const {audio,intervals,seconds}=speechFixture(dir);
 const {createServer}=require('node:http');
 const text=path.join(dir,'candidate.vtt'),media=path.join(dir,'paired.mkv');
 fs.writeFileSync(text,vtt(intervals.map(([a,b])=>[a-2.2,b-2.2])));
 execFileSync(ffmpeg,['-v','error','-i',audio,'-i',text,'-map','0:a','-map','1:s','-c:a','copy','-c:s','srt',media],
   {windowsHide:true});
 const bytes=fs.readFileSync(media);
 const server=createServer((req,res)=>{
   const offset=Number(/^bytes=(\d+)-/.exec(req.headers.range||'')?.[1]||0);
   res.writeHead(req.headers.range?206:200,{'Content-Type':'video/x-matroska','Accept-Ranges':'bytes',
     'Content-Length':bytes.length-offset,...(req.headers.range?{'Content-Range':`bytes ${offset}-${bytes.length-1}/${bytes.length}`}:{})});
   res.end(bytes.subarray(offset));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
   const source='http://127.0.0.1:'+server.address().port+'/paired.mkv';
   const signal=AbortSignal.timeout(8500);
   const result=await analyze({ffmpeg,url:source,audioIndex:0,subtitleIndex:1,duration:seconds,
     position:58,near:true,signal});
   assert.equal(result.status,'verified',JSON.stringify(result));
   assert.ok(Math.abs(result.delay-2.2)<.35,JSON.stringify(result));
   assert.ok(result.evidence.every(anchor=>anchor.source==='paired-demux'),JSON.stringify(result));
   console.log('PRISMA_PAIRED_SUBTITLES',JSON.stringify({delay:result.delay,ms:result.ms,confidence:result.confidence}));
 }finally{
   server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
   fs.rmSync(dir,{recursive:true,force:true});
 }
});
