const assert=require('node:assert/strict');
const {test}=require('node:test');
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {confirm}=require('../desktop/app/first-frame.cjs');
const {align,estimate}=require('../desktop/app/visual-sync.cjs');
const ffmpeg=path.resolve(__dirname,'../desktop/vendor/ffmpeg/ffmpeg.exe');

test('first-image probe accepts a decodable video and rejects audio-only media',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'prisma-frame-'));
 try{
   const clip=path.join(dir,'video.mkv'),audio=path.join(dir,'audio.mka');
   execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=12','-c:v','libx264','-threads','1','-t','2',clip],{windowsHide:true});
   execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=400','-t','2',audio],{windowsHide:true});
   assert.equal(await confirm(ffmpeg,clip,1,AbortSignal.timeout(5000)),true);
   await assert.rejects(confirm(ffmpeg,audio,0,AbortSignal.timeout(5000)));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('video fingerprints identify the same scenes with an offset even without shared audio',{timeout:16000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'prisma-visual-'));
 try{
   const ref=path.join(dir,'ref.mkv'),donor=path.join(dir,'donor.mkv');
   execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=160x96:rate=12',
     '-vf',"negate=enable='gte(mod(t,5),2)'",'-t','74','-c:v','libx264','-preset','ultrafast','-threads','1',ref],{windowsHide:true});
   execFileSync(ffmpeg,['-v','error','-i',ref,'-vf','tpad=start_duration=2:start_mode=add',
     '-c:v','libx264','-preset','ultrafast','-threads','1',donor],{windowsHide:true});
   const result=await align({ffmpeg,reference:ref,url:donor,duration:74,rates:[1],
     signal:AbortSignal.timeout(7000),readDonor:(_,read)=>read()});
   assert.ok(result);
   assert.equal(result.matches.length,3);
   assert.ok(result.matches.every(anchor=>Math.abs(anchor.delay+2)<=.25));
   assert.equal(estimate(Array(20).fill(null),Array(52).fill(null),16),null);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('speech matching requires three unique text anchors and rejects edited timing',()=>{
 const {mapSpeech}=require('../desktop/app/speech-sync.cjs');
 const transcript=[
   {start:3,text:'We need to find the missing key tonight.'},
   {start:10,text:'The station closes after the last train leaves.'},
   {start:17,text:'Please bring the blue notebook to the kitchen.'},
 ];
 const shifted=transcript.map(line=>({...line,start:line.start-1.7}));
 const result=mapSpeech(shifted,transcript);
 assert.equal(result.delay,1.7);
 assert.equal(result.scope,'current-fragment');
 assert.equal(result.evidence.length,3);
 assert.equal(mapSpeech(shifted.map((line,i)=>({...line,start:line.start+i})),transcript),null);
 assert.equal(mapSpeech(shifted.slice(0,2),transcript),null);
});
