const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {createRace,createPool}=require('../lib/racing.cjs');
const startup=require('../desktop/app/startup-race.cjs');
const {open,key}=require('../desktop/app/verification-cache.cjs');

const video=(language='en')=>({streams:[{codec_type:'video'},{codec_type:'audio',tags:{language}}]});
const peer={kind:'torrent',url:'magnet:fixture',infoHash:'a'.repeat(40),quality:1080};
const direct={kind:'http',url:'http://127.0.0.1/video.mkv',quality:1080};
function start(source,options={}){
 return startup.start({
   position:{source,mediaId:32,season:1,episode:2,audioLanguage:'es-419'},
   resolvePeer:async(_,signal)=>{await wait(20,undefined,{signal});return {url:'http://127.0.0.1/peer'};},
   primePeer:async()=>({bytes:4096,ms:40}),
   readTracks:async()=>video('es-419'),
   inspect:async()=>video(),
   ...options,
 });
}

test('a fast 15-second provider notice cannot win the HTTP source race',async()=>{
 const notice={...direct,url:'http://127.0.0.1/notice.mp4'};
 const full={...direct,url:'http://127.0.0.1/full.mp4'};
 const outcomes=[];
 const race=start(notice,{
   position:{source:notice,mediaId:32,expectedDuration:2400},
   inspect:async(_,signal,source)=>{
     await wait(source===notice?5:80,undefined,{signal});
     return {...video(),format:{duration:source===notice?15:2400}};
   },
   log:(outcome,source)=>outcomes.push([outcome,source.url]),
 });
 race.add([notice,full]);race.seal();
 assert.equal((await race.result).source,full);
 assert.ok(outcomes.some(([outcome,url])=>outcome==='short-source'&&url===notice.url));
});

test('duration validation rejects notice clips while preserving real short films and live streams',()=>{
 const {isShortSource,expectedDuration}=require('../lib/source-duration.cjs');
 assert.equal(isShortSource(15,2400),true);
 assert.equal(isShortSource(59,undefined),true);
 assert.equal(isShortSource(60,2400),false);
 assert.equal(isShortSource(15,30),false);
 assert.equal(isShortSource(15,2400,true),false);
 assert.equal(isShortSource(Infinity,2400),false);
 assert.equal(isShortSource(NaN,2400),false);
 assert.equal(isShortSource(0,2400),false);
 assert.equal(expectedDuration({type:'tv',runtime:45,playbackEpisode:{runtime:24}}),1440);
 assert.equal(expectedDuration({type:'movie',runtime:95}),5700);
});
test('startup prefers a sustainable known transfer when resolution and audio are equivalent',async()=>{
 const alternative={...direct,url:'http://127.0.0.1/another.mkv'};
 const race=start(direct,{health:source=>({margin:source===direct ? .88 : 1.8}),
   inspect:async()=>({streams:[{codec_type:'video',height:1080}]})});
 race.add([direct,alternative]);race.seal();
 assert.equal((await race.result).source,alternative);
 const {transferMargin}=require('../desktop/app/startup-buffer.cjs');
 assert.equal(transferMargin([420000,550000,550000,650000,2100000],1200000000,2400),1.1);
 assert.equal(transferMargin([2100000],1200000000,2400),undefined);
});
test('a late HTTP result wins while GoStorm waits for metadata',async()=>{
 let notify;
 const stopped=new Promise(resolve=>{notify=resolve;});
 const race=start(peer,{resolvePeer:async(_,signal)=>{
   try{await wait(5000,undefined,{signal});}
   finally{notify(signal.aborted);}
 }});
 race.add([peer,{...peer,infoHash:'b'.repeat(40)}]);
 await wait(20);
 race.add([direct]);race.seal();
 assert.equal((await race.result).source,direct);
 assert.equal(await stopped,true);
});
test('a second peer can win while the initial provider list is still open',async()=>{
 const fast={...peer,infoHash:'c'.repeat(40)};
 const began=performance.now();
 const race=start(peer,{resolvePeer:async(source,signal)=>{
   await wait(source===peer?2900:35,undefined,{signal});
   return {url:'http://127.0.0.1/verified'};
 }});
 race.add([peer,fast]);
 const verified=await race.result;
 const time=performance.now()-began;
 assert.equal(verified.source,fast);
 assert.ok(time<2150,String(time));
});
test('late HTTP replaces an extra peer that is still waiting on metadata',async()=>{
 const extra={...peer,infoHash:'d'.repeat(40)};
 let started,stopped;
 const verifying=new Promise(resolve=>{started=resolve;});
 const cancelled=new Promise(resolve=>{stopped=resolve;});
 const race=start(peer,{resolvePeer:async(source,signal)=>{
   if(source===extra)started();
   try{await wait(5000,undefined,{signal});}
   finally{if(source===extra)stopped(signal.aborted);}
 }});
 race.add([peer,extra]);
 await verifying;
 race.add([direct]);
 race.seal();
 assert.equal((await race.result).source,direct);
 assert.equal(await cancelled,true);
});
test('a ready P2P file wins against slow HTTP; confirmed language wins within grace',async()=>{
 const race=start(direct,{inspect:async(_,signal)=>{await wait(5000,undefined,{signal});return video();}});
 race.add([direct,peer]);race.seal();
 assert.equal((await race.result).source,peer);
 const withLanguage=start(direct,{});
 withLanguage.add([direct,peer]);withLanguage.seal();
 const preferred=await withLanguage.result;
 assert.equal(preferred.source,peer);
 assert.deepEqual(preferred.tracks,['es-419']);
});
test('a slow candidate stays eligible; failures free capacity for the next candidate',async()=>{
 const states=[];
 const race=createRace(async(item,signal,progress)=>{
   progress.verifying();await wait(item.ms,undefined,{signal});
   if(item.error)throw new Error('network');
   return item.value;
 },{budget:550,timeout:item=>item.timeout||400,onState:(state,item)=>states.push([state,item.value])});
 race.add([{ms:275,value:'slow'},{ms:15,error:true},{ms:15,error:true},{ms:20,value:null}]);race.seal();
 assert.equal(await race.result,'slow');
 assert.ok(states.some(([state,value])=>state==='slow'&&value==='slow'));
 assert.equal(states.filter(([state])=>state==='temporary-failure').length,2);
 assert.ok(states.some(([state])=>state==='incompatible'));
});
test('global deadline is bounded and a noncooperative verifier keeps its actual slot',async()=>{
 const pool=createPool(1);
 let end,started=false;
 const stalled=createRace(()=>new Promise(resolve=>{end=resolve;}),{pool,budget:60,timeout:()=>25});
 stalled.add(['never']);stalled.seal();
 assert.equal(await stalled.result,null);
 const next=createRace(async()=>{started=true;return 'valid';},{pool,budget:500});
 next.add(['next']);next.seal();
 await wait(15);
 assert.equal(started,false);
 end(null);
 assert.equal(await next.result,'valid');
});
test('obsolete episode cannot supply the new winner and releases a live peer after settling',async()=>{
 const active=new AbortController();
 let created=false,release;
 const released=new Promise(resolve=>{release=resolve;});
 const race=start(peer,{signal:active.signal,scout:async()=>keep=>{release(keep);},resolvePeer:async()=>{
   created=true;await wait(60);return {url:'http://127.0.0.1/old'};
 }});
 race.add([peer]);
 while(!created)await wait(2);
 active.abort(new Error('episode changed'));
 await assert.rejects(race.result,/episode changed/);
 const fresh=start(direct);
 fresh.add([direct]);fresh.seal();
 assert.equal((await fresh.result).source,direct);
 assert.equal(await released,false);
});
test('SQLite separates verified metadata by episode and expires temporary failures quickly',()=>{
 let now=1;
 const cache=open(':memory:',()=>now);
 try{
   const episode=key(direct,{mediaId:233,season:1,episode:1});
   const next=key(direct,{mediaId:233,season:1,episode:2});
   cache.put(episode,{tracks:['es-419']},604800000);
   cache.put('error:'+episode,{count:1},30000);
   now+=30001;
   assert.equal(cache.get('error:'+episode),undefined);
   assert.deepEqual(cache.get(episode),{tracks:['es-419']});
   assert.equal(cache.get(next),undefined);
   assert.match(episode,/^[a-f0-9]{64}$/);
 }finally{cache.close();}
});
test('GoStorm only drops a swarm created for a losing check',async()=>{
 const {createServer}=require('node:http');
 const existing=peer.infoHash;
 const created='b'.repeat(40);
 const dropped=[];
 const server=createServer(async(req,res)=>{
   let body='';for await(const chunk of req)body+=chunk;
   const {hash,action}=JSON.parse(body);
   if(action==='get'&&hash!==existing){res.writeHead(404).end();return;}
   if(action==='drop')dropped.push(hash);
   res.end('{}');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
   const client=require('../desktop/app/tiramisu.cjs').connect('http://127.0.0.1:'+server.address().port,'');
   const signal=new AbortController().signal;
   const retain=await client.scout(peer,signal);
   const evict=await client.scout({...peer,infoHash:created},signal);
   await retain(false);await evict(false);
   assert.deepEqual(dropped,[created]);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('early-byte-only stalls switch to another edition while preserving the lone-source budget', () => {
 const limit=startup.startupStallBudget;
 assert.equal(limit({episode:true,receiving:true,fileLoaded:false,hasAlternative:true}),12000);
 assert.equal(limit({episode:true,receiving:false,fileLoaded:false,hasAlternative:true}),8000);
 assert.equal(limit({episode:true,receiving:true,fileLoaded:false,hasAlternative:false}),31000);
 assert.equal(limit({episode:true,receiving:true,fileLoaded:true,hasAlternative:true}),8000);
});

test('GoStorm discovers quickly available metadata with one early poll',{timeout:7000},async()=>{
 const {createServer}=require('node:http');
 const path=require('node:path');
 let started, polls;
 const server=createServer(async(req,res)=>{
   let body='';for await(const chunk of req)body+=chunk;
   if(JSON.parse(body).action==='add'){
     started=performance.now();polls=0;res.end('{}');return;
   }
   polls++;
   const available=performance.now()-started>=75;
   res.end(JSON.stringify(available?{file_stats:[{id:1,path:'Fixture S01E02.mkv',length:2000}]}:{}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{
   const resolve=async client=>{
     const began=performance.now();
     const found=await client.resolve(peer,'Fixture',{season:1,episode:2},AbortSignal.timeout(2500),{interactive:false});
     assert.equal(found.index,0);
     return {ms:Math.round(performance.now()-began),polls};
   };
   const before=process.env.PRISMA_HTTP_BASELINE?
     await resolve(require(path.join(process.env.PRISMA_HTTP_BASELINE,'tiramisu.cjs')).connect(base,'')):null;
   const after=await resolve(require('../desktop/app/tiramisu.cjs').connect(base,''));
   assert.equal(after.polls,1);
   if(before)assert.ok(before.ms>after.ms+100,JSON.stringify({before,after}));
   console.log('PRISMA_GOSTORM_METADATA',JSON.stringify({before,after}));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('the peer with a confirmed image beats a candidate with readable headers only',async()=>{
 const other={...peer,infoHash:'e'.repeat(40)};
 const raced=start(peer,{confirmFrame:async(result,signal)=>{
   await wait(result.confirmed?50:5,undefined,{signal});return result.confirmed;
 },resolvePeer:async source=>({url:'http://local/test',confirmed:source===other})});
 raced.add([peer,other]);raced.seal();
 const picked=await raced.result;
 assert.equal(picked.source,other);
 assert.equal(picked.frameConfirmed,true);
});

test('a source that sustains the buffer beats an equivalent edition known to starve',async()=>{
 const healthy={...direct,url:'http://127.0.0.1/stable.mkv'};
 const began=performance.now();
 const race=start(direct,{
   health:source=>({buffer:source===healthy?'stable':'thin'}),
   inspect:async(_url,signal,source)=>{await wait(source===healthy?60:10,undefined,{signal});return video();},
 });
 race.add([direct,healthy]);race.seal();
 assert.equal((await race.result).source,healthy);
 assert.ok(performance.now()-began<500);
});

test('a thin source can still launch when it is the only verified edition',async()=>{
 const race=start(direct,{health:()=>({buffer:'thin'})});
 race.add([direct]);race.seal();
 assert.equal((await race.result).source,direct);
});

test('buffer samples separate playback starvation from pause and seek',()=>{
 const {observePlayback,qualityKey}=require('../desktop/app/startup-buffer.cjs');
 const position={mediaId:32,season:1,episode:2};
 const make=(cachedSeconds,buffering)=>Array.from({length:8},()=>({phase:'playing',cachedSeconds,buffering}));
 assert.equal(make(1,false).reduce(observePlayback,null).grade,'thin');
 assert.equal(make(11,false).reduce(observePlayback,null).grade,'stable');
 assert.equal(make(0,false).map(sample=>({...sample,seeking:true})).reduce(observePlayback,null),null);
 assert.notEqual(qualityKey(direct,position),qualityKey({...direct,url:direct.url+'?file=other'},position));
 assert.notEqual(qualityKey(peer,position),qualityKey({...peer,fileIdx:1},position));
});

test('a prepared HTTP relay can be claimed once, by the exact episode and link',()=>{
 const {warmPlayback}=require('../desktop/app/startup-buffer.cjs');
 let time=100,closed=0;
 const warm=warmPlayback(()=>time);
 const source={...direct,http:{providerId:'fixture'}};
 const ready={release:()=>closed++,usable:()=>true};
 const position={mediaId:32,season:1,episode:2};
 const player=new AbortController();
 warm.keep(source,position,ready,2000);
 assert.equal(warm.take(source,position,player.signal),ready);
 assert.equal(warm.take(source,position,player.signal),undefined);
 assert.equal(closed,0);
 player.abort();
 assert.equal(closed,1);
 warm.keep(source,position,ready,2000);
 assert.equal(warm.take(source,{...position,episode:3},new AbortController().signal),undefined);
 assert.equal(closed,2);
 warm.keep(source,position,ready,2000);
 time+=2001;
 assert.equal(warm.take(source,position,new AbortController().signal),undefined);
 assert.equal(closed,3);
});

test('the native pause screen preserves the title, season, episode and synopsis while fading',()=>{
 const pauseFrame=require('../desktop/app/pause-overlay.cjs');
 const data={title:'Una serie de prueba',season:'Temporada 3',episode:'Episodio 9: Un encuentro',overview:'Dos personajes se reencuentran después de un largo viaje.'};
 const script=pauseFrame(data,1280,1)[3];
 for(const content of ['Estás viendo',...Object.values(data)])assert.ok(script.includes(content),content);
 assert.notEqual(pauseFrame(data,1280,.4)[3],script);
});
