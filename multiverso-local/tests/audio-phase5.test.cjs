const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {createPool,createRace,trackRace}=require('../lib/racing.cjs');
const {open}=require('../desktop/app/audio-verification.cjs');

test('a rolling window of four replenishes while a slow candidate still owns a real slot',async()=>{
 let running=0,max=0,started=[];
 const release=new AbortController();
 const race=createRace(async(number,signal)=>{
   started.push(number);
   max=Math.max(max,++running);
   try{
     await wait(number===0?2000:12,undefined,{signal});
     return number===5?number:null;
   }finally{running--;}
 },{signal:release.signal,pool:createPool(2),width:4,budget:250});
 race.add([0,1,2,3,4,5,6]);
 race.seal();
 assert.equal(await race.result,5);
 await wait(5);
 assert.ok(started.includes(5));
 assert.equal(max,2);
 assert.equal(running,0);
});

test('late HTTP candidates enter while P2P waits and episode cancellation stops both lanes',async()=>{
 const owner=new AbortController(),started=new Set();
 const racer=trackRace(async(source,signal)=>{
   started.add(source.kind);
   await wait(2000,undefined,{signal});
   return true;
 },{signal:owner.signal,budget:5000});
 racer.add([{kind:'torrent'}]);
 await wait(15);
 racer.add([{kind:'http'}]);
 racer.seal();
 await wait(15);
 owner.abort();
 await assert.rejects(racer.result,{name:'AbortError'});
 assert.deepEqual(started,new Set(['torrent','http']));
});
test('an HTTP donor can start even behind a full list of preferred peers',async()=>{
 const {find}=require('../desktop/app/alternate-audio.cjs');
 const owner=new AbortController(),started=[];
 const peers=Array.from({length:5},(_,i)=>({kind:'torrent',infoHash:String(i).repeat(40),seeders:100,audioScore:3}));
 const http={kind:'http',url:'https://example.test/donor.mkv'};
 const pending=find({reference:{url:'http://127.0.0.1/video.mkv',index:0},duration:140,
   candidates:[...peers,http],language:'es-419',signal:owner.signal,onStatus:()=>{},
   resolve:async(source,signal)=>{
     started.push(source.kind);
     if(source===http)owner.abort();
     await wait(1000,undefined,{signal});
   }});
 await assert.rejects(pending,{name:'AbortError'});
 assert.deepEqual(started.slice(0,2),['torrent','http']);
});

test('file tracks last longer than transient errors and an episode never inherits another file alignment',()=>{
 let now=1;
 const rows=new Map(),database={
   get(key){const row=rows.get(key);return row?.expires>now?row.value:undefined;},
   put(key,value,ttl){rows.set(key,{value,expires:now+ttl});},
 };
 const episode=open(database,{mediaId:10,season:1,episode:2});
 const next=open(database,{mediaId:10,season:1,episode:3});
 const source={kind:'torrent',infoHash:'a'.repeat(40),fileIdx:0};
 const file=episode.identity(source,'http://127.0.0.1:9999/stream?index=2');
 assert.deepEqual(file,[source.infoHash,1]);
 episode.remember(source,file,{streams:[{index:2,codec_type:'audio',tags:{LANGUAGE:'spa',TITLE:'Español latino'}}],
   format:{duration:145}},'WEB-DL');
 assert.equal(episode.trackKnown(source,'es-419',true),true);
 assert.equal(episode.trackKnown(source,'es-ES',true),false);
 assert.equal(next.trackKnown(source,'es-419',true),undefined);
 episode.failed(source,'cancelled',500);
 assert.equal(episode.failure(source),undefined);
 episode.failed(source,'no-peers',500);
 assert.equal(episode.failure(source).count,1);
 episode.aligned(['video',0],file,'es-419',true,{delay:1,rate:1.0427,language:'es-419',confidence:.85,evidence:[]});
 assert.equal(episode.alignment(['video',0],file,'es-419',true).rate,1.0427);
 assert.equal(next.alignment(['video',5],file,'es-419',true),undefined);
 now+=16000;
 assert.equal(episode.failure(source),undefined);
 assert.equal(episode.contents(source).duration,145);
 assert.equal([...rows.values()].some(row=>JSON.stringify(row.value)?.includes('127.0.0.1')),false);
});

test('HTTP audio alignment is reused only for a currently verified representation',()=>{
 const rows=new Map(),store={get:key=>rows.get(key),put:(key,value)=>rows.set(key,value)};
 let representation="a".repeat(64);
 const memory=open(store,{mediaId:9},()=>representation);
 const source={kind:'http',url:'https://example.invalid/show.mp4'};
 const relay='http://127.0.0.1:50000/temporary';
 const reference=['edition',1];
 const first=memory.identity(source,relay);
 memory.aligned(reference,first,'es-419',true,{delay:1.7,rate:1,language:'es-419'});
 assert.equal(memory.alignment(reference,memory.identity(source,relay),'es-419',true).delay,1.7);
 representation="b".repeat(64);
 assert.equal(memory.alignment(reference,memory.identity(source,relay),'es-419',true),undefined);
 representation=null;
 assert.equal(memory.identity(source,relay),null);
});

test('audio verification replaces a missing anchor without accepting a conflicting edition',async()=>{
 const {verifyAnchors}=require('../desktop/app/alternate-audio.cjs');
 const args={anchors:[18,69,118.5],last:126,duration:150,speed:1,compare:sample=>sample};
 const points=[];
 const recovered=await verifyAnchors({...args,read:async point=>{
   points.push(point);
   if(point===69)return null;
   return {lag:40,strength:.82,margin:.14};
 }});
 assert.deepEqual(recovered.map(point=>point.at),[18,118.5,42]);
 assert.deepEqual(points,[18,69,118.5,42]);
 const conflict=await verifyAnchors({...args,read:async point=>({lag:point===69?59:40,strength:.82,margin:.14})});
 assert.equal(conflict,null);
 const missing=await verifyAnchors({...args,read:async point=>point===18?{lag:40,strength:.82,margin:.14}:null});
 assert.equal(missing,null);
});
