const assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=require('node:fs/promises');
const path=require('node:path'),os=require('node:os');
const {createServer}=require('node:http');
const {spawn,execFile}=require('node:child_process');
const {create}=require('../desktop/app/http-media.cjs');
const {contract}=require('../desktop/app/http-source.cjs');
const {inspectNetwork}=require('../desktop/app/alternate-audio.cjs');
const {probe}=require('../desktop/app/ebml-probe.cjs');
const vendor=path.resolve(__dirname,'../desktop/vendor');

async function run(){
 const [priorVendor,directory,json]=process.argv.slice(2);
 if(!priorVendor||!directory||!json)throw Error('Indica vendor de 0.5.47, carpeta con medios abiertos y JSON de salida');
 const temporary=await fsp.mkdtemp(path.join(os.tmpdir(),'prisma-phase6-film-'));
 const script=path.join(temporary,'measure.lua');
 await fsp.writeFile(script,`
local mp=require('mp')
local msg=require('mp.msg')
local ready=false
local buffering=0
mp.observe_property('paused-for-cache','bool',function(_,v) if v and ready then buffering=buffering+1 end end)
mp.observe_property('video-out-params','native',function(_,v) if v and not ready then
 ready=true
 msg.info('PRISMA_FRAME')
end end)
mp.register_event('end-file',function(event)
 msg.info('PRISMA_END ' .. event.reason .. ' BUFFER ' .. buffering)
end)
`);
 const rows=[];
 for(const [movie,name] of [['Big Buck Bunny','BigBuckBunny_320x180.mp4'],['Sintel','Sintel.mkv']]){
   const file=path.join(directory,name);
   if(!fs.existsSync(file)){rows.push({movie,skipped:'No se obtuvo el archivo autorizado'});continue;}
   const size=(await fsp.stat(file)).size;
   let firstByte,requests;
   const server=createServer((req,res)=>{
     const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
     const start=range?.[1]?Number(range[1]):range?.[2]?Math.max(0,size-Number(range[2])):0;
     const end=range?.[1]&&range?.[2]?Math.min(size-1,Number(range[2])):size-1;
     if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+size}).end();return;}
     requests++;
     res.writeHead(range?206:200,{'Content-Type':name.endsWith('.mkv')?'video/x-matroska':'video/mp4',
       'Accept-Ranges':'bytes','Content-Length':end-start+1,'ETag':'"phase6-open-film"',
       ...(range?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})});
     const response=fs.createReadStream(file,{start,end});
     response.once('data',()=>{firstByte??=performance.now();});
     response.on('error',()=>res.destroy());
     res.on('close',()=>response.destroy());
     response.pipe(res);
   });
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const url='http://127.0.0.1:'+server.address().port+'/'+name;
   try{
     for(const [version,location] of [['0.5.47',priorVendor],['0.5.56',vendor]]){
       firstByte=undefined;requests=0;
       const began=performance.now();
       const lifetime=new AbortController();
       const relay=version==='0.5.56'?create():null;
       let player,frame,rebuffer,end,peakRss,lastCpu,measuring=false,nal=0,partial=0,ytdl=0;
       try{
         const verified=relay&&await relay.prepare({url,http:contract(url,'film-control',{allowPrivate:true})},AbortSignal.timeout(10000),lifetime.signal,{
           decode:(address,format,signal)=>inspectNetwork(path.join(vendor,'ffmpeg/ffprobe.exe'),address,format,signal),
           probeEbml:(address,signal)=>probe(path.join(vendor,'ffmpeg/ffprobe.exe'),address,signal,65536),
         });
         player=spawn(path.join(location,'mpv/mpv.exe'),['--no-config',...(relay?['--ytdl=no']:[]),'--vo=null','--ao=null','--ao-null-untimed=yes',
           '--cache=yes','--untimed','--msg-level=all=warn,measure=info','--script='+script,verified?.url||url],{windowsHide:true});
         let line='';
         const ingest=chunk=>{
           line+=chunk.toString();
           for(let marker;(marker=line.indexOf('\n'))>=0;){
             const part=line.slice(0,marker);line=line.slice(marker+1);
             if(part.includes('PRISMA_FRAME'))frame??=Math.round(performance.now()-began);
             const event=/PRISMA_END (\w+) BUFFER (\d+)/.exec(part);
             if(event){end=event[1];rebuffer=Number(event[2]);}
             if(/Invalid NAL unit size/i.test(part))nal++;
             if(/Transferred a partial file/i.test(part))partial++;
             if(/ytdl_hook/i.test(part))ytdl++;
           }
         };
         player.stdout.on('data',ingest);
         // stderr is kept separate from stdout so partial lines cannot mix.
         player.stderr.on('data',chunk=>{
           const value=chunk.toString();
           partial+=(value.match(/Transferred a partial file/gi)||[]).length;
           nal+=(value.match(/Invalid NAL unit size/gi)||[]).length;
           ytdl+=(value.match(/ytdl_hook/gi)||[]).length;
         });
         const sample=()=>{
           if(measuring||player.exitCode!==null)return;
           measuring=true;
           execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',
             `$p=Get-Process -Id ${player.pid} -ErrorAction SilentlyContinue; if($p){'{0}|{1}' -f $p.WorkingSet64,$p.TotalProcessorTime.TotalMilliseconds.ToString([cultureinfo]::InvariantCulture)}`],
             {windowsHide:true,timeout:3000},(error,output)=>{
               measuring=false;
               if(error||!output.includes('|'))return;
               const [rss,cpu]=output.trim().split('|').map(Number);
               if(Number.isFinite(rss))peakRss=Math.max(peakRss||0,rss);
               if(Number.isFinite(cpu))lastCpu=Math.max(lastCpu||0,cpu);
             });
         };
         const interval=setInterval(sample,500);
         const deadline=setTimeout(()=>player.kill(),95000);
         const code=await new Promise((resolve,reject)=>{player.once('close',resolve);player.once('error',reject);})
           .finally(()=>{clearInterval(interval);clearTimeout(deadline);});
         const row={movie,version,firstBytes:Math.round(firstByte-began),frame,wallMs:Math.round(performance.now()-began),
           rebuffer,requests,end,exitCode:code,mpvWorkingSetMiB:peakRss?Math.round(peakRss/1048576*10)/10:null,
           sampledMpvCpuMs:lastCpu??null,mpvRemaining:player.exitCode===null?1:0,nal,partial,ytdl};
         rows.push(row);
         console.log(JSON.stringify(row));
       }finally{lifetime.abort();relay?.close();if(player&&player.exitCode===null)player.kill();}
     }
   }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }
 await fsp.writeFile(json,JSON.stringify(rows,null,2));
 assert.ok(rows.filter(row=>!row.skipped).length>0);
 assert.ok(rows.filter(row=>!row.skipped).every(row=>row.end==='eof'&&row.exitCode===0&&row.frame>=0));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
