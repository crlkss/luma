const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createServer}=require('node:http');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const {start,needsVerification}=require('../desktop/app/startup-race.cjs');
const {inspect}=require('../desktop/app/alternate-audio.cjs');

async function main(){
 const archive=process.argv[2];
 if(!archive)throw new Error('Indica el tar de las fuentes 0.5.49');
 const old=execFileSync('tar',['-xOf',archive,'./desktop/app/main.cjs'],{encoding:'utf8'});
 const entry=old.slice(old.indexOf('async function chooseStartupTorrent'),old.indexOf('async function play(payload)'));
 assert.ok(entry.includes('return {result:await primary,source}'));
 const choose=new Function('audioCandidates',entry+'\nreturn chooseStartupTorrent;')(sources=>sources);
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'prisma-race-measure-'));
 const vendor=path.resolve(__dirname,'../desktop/vendor');
 const ffprobe=path.join(vendor,'ffmpeg','ffprobe.exe');
 const file=path.join(tmp,'fixture.mkv');
 execFileSync(path.join(vendor,'ffmpeg','ffmpeg.exe'),['-v','error','-f','lavfi','-i','testsrc2=s=128x72:r=24',
   '-f','lavfi','-i','sine=frequency=440','-map','0:v','-map','1:a','-map','1:a','-t','2',
   '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=jpn','-c:v','libx264','-c:a','aac',file]);
 const movie=await fs.readFile(file);
 const server=createServer(async(req,res)=>{
   const origin=new URL(req.url,'http://local');
   const delay=Number(origin.searchParams.get('delay'));
   await wait(delay);
   if(res.destroyed)return;
   const match=/bytes=(\d+)-(\d*)/.exec(req.headers.range||'');
   const from=match?Number(match[1]):0,to=match?.[2]?Math.min(movie.length-1,Number(match[2])):movie.length-1;
   if(from>to){res.writeHead(416).end();return;}
   res.writeHead(match?206:200,{'Content-Length':to-from+1,'Accept-Ranges':'bytes',
     ...(match?{'Content-Range':`bytes ${from}-${to}/${movie.length}`}:{})});
   res.end(movie.subarray(from,to+1));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 let sequence=0;
 try{
   const rows=[];
   for(const [scenario,peerDelay,httpDelay] of [['http-fast',500,15],['p2p-fast',25,500],['http-only',null,15]]){
     for(let i=0;i<6;i++){
       for(const mode of i%2?['after','before']:['before','after']){
         const number=++sequence;
         const peer={kind:'torrent',url:'magnet:fixture',infoHash:'a'.repeat(40),quality:1080,seeders:20};
         const direct={kind:'http',url:base+'/fixture.mkv?delay='+httpDelay+'&sample='+number,quality:1080};
         const primary=peerDelay==null?direct:peer;
         const peerUrl=base+'/fixture.mkv?sample='+number;
         const payload={source:primary,mediaId:32,season:1,episode:2,audioLanguage:'en',automatic:true,
           startupSources:peerDelay==null?[]:[direct]};
         let active=0,peak=0,checkingMs=0;
         const meter=async work=>{
           const began=performance.now();
           peak=Math.max(peak,++active);
           try{return await work();}
           finally{active--;checkingMs+=performance.now()-began;}
         };
         const resolve=(_source,_title,_position,signal)=>meter(async()=>{
           await wait(peerDelay,undefined,{signal});
           return {url:peerUrl};
         });
         const priming=async(_result,signal)=>{
           const response=await fetch(peerUrl,{headers:{Range:'bytes=0-32767'},signal});
           const bytes=(await response.arrayBuffer()).byteLength;
           return {bytes,ms:1};
         };
         const rss=process.memoryUsage.rss();
         const started=performance.now();
         const signal=AbortSignal.timeout(6000);
         let selected;
         if(mode==='before'){
           selected=peerDelay==null?{source:direct}:await choose({resolve},peer,[],payload,signal);
         }else if(!needsVerification(payload)){
           selected={source:primary};
         }else{
           const race=start({position:payload,signal,
             resolvePeer:(source,task)=>resolve(source,'fixture',payload,task),
             primePeer:priming,
             inspect:(url,task)=>meter(()=>inspect(ffprobe,url,task)),
             readTracks:(url,task)=>meter(()=>require('../desktop/app/ebml-probe.cjs').probe(ffprobe,url,task,65536)),
           });
           race.add(peerDelay==null?[direct]:[peer,direct]);
           race.seal();
           selected=await race.result;
         }
         assert.ok(selected);
         const selection=Math.round(performance.now()-started);
         const framePath=path.join(tmp,'frames-'+number);
         const audioPath=path.join(tmp,'sound-'+number+'.wav');
         await fs.mkdir(framePath);
         const player=spawn(path.join(vendor,'mpv','mpv.exe'),['--no-config','--vo=image','--vo-image-format=png',
           '--vo-image-outdir='+framePath,'--ao=pcm','--ao-pcm-file='+audioPath,'--length=0.5',
           selected.result?.url||selected.source.url],{windowsHide:true,stdio:'ignore'});
         const ended=new Promise(resolve=>player.once('close',resolve));
         let frame,sound,rssDelta=0;
         while((!frame||!sound)&&performance.now()-started<6000){
           const files=await fs.readdir(framePath);
           if(!frame&&files.length&&(await fs.stat(path.join(framePath,files[0]))).size>30)frame=Math.round(performance.now()-started);
           if(!sound&&(await fs.stat(audioPath).catch(()=>null))?.size>44)sound=Math.round(performance.now()-started);
           rssDelta=Math.max(rssDelta,process.memoryUsage.rss()-rss);
           if(player.exitCode!==null)break;
           await wait(4);
         }
         const code=await ended;
         rows.push({scenario,mode,selected:selected.source.kind,selection,frame,sound,peak,
           verificationMs:Math.round(checkingMs),rssMiB:Math.round(rssDelta/1048576*10)/10,
           success:code===0&&!!frame&&!!sound});
       }
     }
   }
   console.log(JSON.stringify(rows,null,2));
   assert.ok(rows.every(row=>row.success));
 }finally{
   server.closeAllConnections();
   await new Promise(resolve=>server.close(resolve));
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
