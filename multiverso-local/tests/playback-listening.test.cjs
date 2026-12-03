const {test}=require("node:test");
const assert=require("node:assert/strict");
const {listenForMatch,alignSpeechStarts,mask}=require("../desktop/app/subtitle-sync.cjs");

test("spoken onsets match translated captions with different lengths",()=>{
 const start=40,length=30,delay=1.8;
 const phrases=[[41,42.9],[43.8,44.4],[47.3,49.6],[52.1,52.7],[56,58.7],[59.6,60.8],[65.5,67.5],[68.2,69.5]];
 const shortened=phrases.map(([begin,end])=>[begin-delay,Math.min(end-delay,begin-delay+.5)]);
 const match=alignSpeechStarts(shortened,{start,length,activity:mask(phrases,{start,length})});
 assert.equal(match?.status,"verified");
 assert.ok(Math.abs(match.delay-delay)<=.1,JSON.stringify(match));
 assert.equal(alignSpeechStarts(shortened,{start,length,activity:new Uint8Array(300).fill(1)}),null);
 const repeating=Array.from({length:10},(_,i)=>[41+i*3,42+i*3]);
 assert.equal(alignSpeechStarts(repeating,{start,length,activity:mask(repeating,{start,length})}),null);
});

test("listening retries once with new audio and honors cancellation",async()=>{
 const phases=[],ends=[],signal=new AbortController().signal;
 const capture=async end=>{ends.push(end);return {start:end??30,length:20};};
 const result=await listenForMatch({capture,signal,relisten:true,onPhase:p=>phases.push(p),
   analyze:sample=>sample.start===30?{status:"uncertain",reason:"no-dialogue"}:{status:"verified",delay:1}});
 assert.deepEqual(ends,[undefined,57]);
 assert.deepEqual(phases,["listening","matching","listening","matching"]);
 assert.equal(result.result.delay,1);
 const controller=new AbortController();
 await assert.rejects(listenForMatch({signal:controller.signal,relisten:true,onPhase:()=>{},
   capture:async()=>{controller.abort();return {start:0,length:18};},
   analyze:()=>assert.fail("analyzed aborted audio")}),{name:"AbortError"});
});

test("the voice worker returns the same activity as the in-process detector",async()=>{
 const {voice}=require("../desktop/app/subtitle-sync.cjs");
 const {playedVoice}=require("../desktop/app/subtitle-voice-worker.cjs");
 const window={start:0,length:18};
 const pcm=Buffer.alloc(window.length*16000);
 for(let i=0;i<pcm.length/2;i++){
   const t=i/8000;
   if(Math.floor(t*2)%5!==3)pcm.writeInt16LE(Math.round(6000*Math.sin(2*Math.PI*(145+90*Math.sin(t))*t)),i*2);
 }
 const expected=voice(pcm,window);
 assert.ok(expected);
 assert.deepEqual(await playedVoice(pcm,window,AbortSignal.timeout(5000)),expected);
});

test("a verified offset is kept only when dialogue matches it after the seek",()=>{
 const {confirmRecentDelay,mask}=require("../desktop/app/subtitle-sync.cjs");
 const start=44,length=30,delay=.8;
 const speech=[[45,46.3],[47.8,49.9],[51.4,52.2],[54.7,55.1],[57,57.9],[60.3,61.7],[63.9,65.8],[67.9,68.9],[71.6,73.1]];
 const window={start,length,activity:mask(speech,{start,length})};
 const captions=speech.map(([a,b])=>[a-delay,b-delay]);
 const same=confirmRecentDelay(captions,window,delay);
 assert.equal(same?.delay,delay);
 assert.equal(same.evidence.length,2);
 assert.equal(confirmRecentDelay(captions.map(([a,b])=>[a+2.4,b+2.4]),window,delay),null);
});

test("rolling capture accepts ten continuous seconds without waiting for eighteen",async()=>{
 const fs=require("node:fs/promises");
 const path=require("node:path");
 const os=require("node:os");
 const {playbackBuffer}=require("../desktop/app/playback-loopback.cjs");
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"prisma-test-loopback-"));
 const fixture=path.join(dir,"capture.cjs");
 await fs.writeFile(fixture,"process.stdout.write(Buffer.alloc(160000));setInterval(()=>{},500);");
 const rolling=playbackBuffer(process.execPath,fixture);
 try{
   const sample=await rolling.take(async()=>60,AbortSignal.timeout(2200));
   assert.equal(sample.length,10);
   assert.ok(sample.start>=49.55&&sample.start<=50);
 }finally{
   rolling.stop();
   await fs.rm(dir,{recursive:true,force:true});
 }
});

test("four distinctive speech landmarks can rescue a sparse subtitle without guessing in ambiguous scenes",()=>{
 const {alignSpeechStarts,mask}=require("../desktop/app/subtitle-sync.cjs");
 const start=200,length=21,delay=2.1;
 const spoken=[[201,202.6],[204.7,205.9],[213.3,214.9],[218,220]];
 const captions=spoken.map(([time])=>[time-delay,time-delay+.65]);
 const window={start,length,activity:mask(spoken,{start,length})};
 const matched=alignSpeechStarts(captions,window);
 assert.equal(matched?.status,"verified");
 assert.ok(Math.abs(matched.delay-delay)<=.1);
 assert.equal(alignSpeechStarts(captions.slice(1),window),null);
 const unrelated=captions.map(([a,b],i)=>i===1?[a+1.2,b+1.2]:[a,b]);
 assert.equal(alignSpeechStarts(unrelated,window),null);
});

test("playback delay hints stay scoped to the exact edition and track",()=>{
 const {playbackHint}=require("../desktop/app/subtitle-sync.cjs");
 const rows=new Map();
 const store={get:key=>rows.get(key),put:(key,value)=>rows.set(key,value)};
 const source={store,edition:["movie-abc",1400],audioIndex:1,subtitleIndex:3};
 const hint=playbackHint(source);
 hint.remember({status:"uncertain",delay:7,scale:1,confidence:1});
 assert.equal(hint.delay,undefined);
 hint.remember({status:"verified",delay:.8,scale:1,confidence:.78});
 assert.equal(playbackHint(source).delay,.8);
 assert.equal(playbackHint({...source,edition:["movie-def",1400]}).delay,undefined);
 assert.equal(playbackHint({...source,audioIndex:2}).delay,undefined);
 assert.equal(playbackHint({...source,text:"alternate"}).delay,undefined);
});

test("embedded episode guide identifies an offset from translated caption timings without voice sampling",()=>{
 const {alignSubtitleGuide}=require("../desktop/app/subtitle-sync.cjs");
 const timings=[[250.162,251.290],[253.775,257.870],[259.215,260.390],[262.262,264.130],[265.700,268.090],[268.180,270.270]];
 const guide=timings.map(([start,end])=>({start,end,text:"Dialogue"}));
 const marks=[[239.7,241.2],[244.8,246.2],[250.583,253.125],[255.958,257.125],[259.041,261.291],
   [262.416,264.625],[265.166,267.083],[270.333,273.5],[273.875,277.333]];
 const stamp=seconds=>new Date(Math.round(seconds*1000)).toISOString().slice(11,23);
 const captions=parts=>"WEBVTT\n\n"+parts.map(([a,b])=>stamp(a)+" --> "+stamp(b)+"\nDialogo").join("\n\n");
 const result=alignSubtitleGuide(captions(marks),guide,269);
 assert.equal(result?.status,"verified");
 assert.ok(Math.abs(result.delay-3.2)<.15);
 assert.equal(alignSubtitleGuide(captions(marks),guide.slice(0,4),269),null);
 const unrelated=guide.map((line,i)=>({...line,start:line.start+i*2,end:line.end+i*2}));
 assert.equal(alignSubtitleGuide(captions(marks),unrelated,279),null);
});
