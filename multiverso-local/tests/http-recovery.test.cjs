const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {setTimeout:wait}=require('node:timers/promises');
const {create,recoveryMessage}=require('../desktop/app/http-media.cjs');
const {contract}=require('../desktop/app/http-source.cjs');
const data=Buffer.concat([Buffer.alloc(4),Buffer.from('ftyp'),Buffer.alloc(90000,7)]);

async function fixture(run){
 const state={requests:[],renew:0,deny:false,offline:false,drop:false,sequential:false,explicitGone:false,etag:'"fixture-v1"'};
 const server=createServer((req,res)=>{
   const resource=new URL(req.url,'http://local').pathname;
   state.requests.push({resource,range:req.headers.range,authorized:req.headers.authorization==='Bearer fixture'});
   if(state.offline){state.offline=false;req.socket.destroy();return;}
   if(state.deny){res.writeHead(403).end();return;}
   if(state.explicitGone&&resource==='/old.mp4'){
     res.writeHead(410,{'x-prisma-link-status':'expired'}).end();return;
   }
   const match=!state.sequential&&/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
   const start=match?Number(match[1]):0,end=match?.[2]?Math.min(data.length-1,Number(match[2])):data.length-1;
   const chunk=data.subarray(start,end+1);
   res.writeHead(match?206:200,{'Content-Type':'video/mp4','Content-Length':chunk.length,ETag:state.etag,
     ...(match?{'Content-Range':`bytes ${start}-${end}/${data.length}`}:{})});
   if(state.drop){state.drop=false;res.write(chunk.subarray(0,8192));setTimeout(()=>res.destroy(),25);}
   else res.end(chunk);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const lifetime=new AbortController();
 const media=create(),events=[];
 const source=(name,expiresAt,resourceId='film')=>{
   const url=origin+'/'+name+'.mp4';
   return {url,http:contract(url,'fixture',{resourceId,expiresAt,renewal:'catalog-resolve-v1',allowPrivate:true,
     requestHeaders:{Authorization:'Bearer fixture'}})};
 };
 const prepare=(value,renew=async()=>{state.renew++;await wait(30);return source('new',Date.now()+600000);})=>
   media.prepare(value,AbortSignal.timeout(3500),lifetime.signal,{
     renew,decode:async()=>({streams:[{codec_type:'video'}]}),onRecovery:event=>events.push(event),
   });
 try{await run({state,source,prepare,media,events,lifetime});}
 finally{lifetime.abort();media.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

test('renewal is single flight, opens exact ranges and does not expose bridge to browser origins',async()=>fixture(async f=>{
 const ready=await f.prepare(f.source('old',Date.now()+600000));
 f.state.explicitGone=true;
 const pair=await Promise.all([40,104].map(start=>fetch(ready.url,{headers:{Range:`bytes=${start}-${start+63}`}})));
 for(const [i,r] of pair.entries()){
   assert.equal(r.status,206);
   assert.equal(r.headers.get('content-range'),`bytes ${40+i*64}-${103+i*64}/${data.length}`);
   assert.deepEqual(Buffer.from(await r.arrayBuffer()),data.subarray(40+i*64,104+i*64));
 }
 assert.equal(f.state.renew,1);
 assert.ok(f.state.requests.filter(x=>x.resource==='/new.mp4').every(x=>x.authorized));
 const blocked=await fetch(ready.url,{headers:{Origin:'https://site.invalid'}});
 assert.equal(blocked.status,404);
 f.lifetime.abort();
 assert.equal((await fetch(ready.url)).status,404);
 assert.ok(f.events.some(e=>e.outcome==='renewed'&&e.ms>=0));
}));

test('known expiry can renew before media access, permanent 403 never renews',async()=>fixture(async f=>{
 const ready=await f.prepare(f.source('old',Date.now()-5000));
 assert.equal(f.state.renew,1);
 assert.equal(f.state.requests.filter(x=>x.resource==='/old.mp4').length,0);
 f.state.deny=true;
 const denied=await fetch(ready.url);
 assert.equal(denied.status,403);
 assert.equal(f.state.renew,1);
 assert.match(recoveryMessage(ready.failure(),ready.range),/rechazó el acceso/);
 assert.equal(ready.takeRecovery(),null);
}));

test('mismatched resource renewal is refused and the same link is not renewed repeatedly',async()=>fixture(async f=>{
 const ready=await f.prepare(f.source('old',Date.now()+600000),async()=>{
   f.state.renew++;return f.source('new',Date.now()+600000,'other-film');
 });
 f.state.explicitGone=true;
 for(let i=0;i<2;i++)assert.equal((await fetch(ready.url)).status,502);
 assert.equal(f.state.renew,1);
 assert.equal(f.state.requests.filter(x=>x.resource==='/new.mp4').length,0);
 assert.match(recoveryMessage(ready.failure(),ready.range),/renovación válida/);
}));

test('transport retry and safe refill use the remaining range of the same representation',async()=>fixture(async f=>{
 const ready=await f.prepare(f.source('old',Date.now()+600000));
 f.state.offline=true;
 f.state.drop=true;
 const res=await fetch(ready.url,{headers:{Range:'bytes=500-26000'}});
 assert.equal(res.status,206);
 assert.deepEqual(Buffer.from(await res.arrayBuffer()),data.subarray(500,26001));
 assert.ok(f.state.requests.some(r=>r.range==='bytes=8692-26000'));
 assert.ok(f.events.some(e=>e.outcome==='recovered'&&e.reason==='incomplete-response'));
 assert.ok(f.events.some(e=>e.outcome==='recovered'&&e.reason==='connection-failed'));
 assert.equal(f.state.renew,0);
}));

test('sequential source does not claim seek or retry transfer by unknown byte offset',async()=>fixture(async f=>{
 f.state.sequential=true;
 const ready=await f.prepare(f.source('old',Date.now()+600000));
 assert.equal(ready.range,'limited-seek');
 f.state.drop=true;
 const res=await fetch(ready.url);
 await assert.rejects(res.arrayBuffer());
 assert.equal(ready.takeRecovery(),null);
 assert.match(recoveryMessage(ready.failure(),ready.range),/no permite volver/);
 assert.equal(f.state.renew,0);
}));

test('an active playback response outlives the idle limit, a stalled response still ends',{timeout:4000},async()=>{
 const bridge=create({playbackIdleMs:180}),lifetime=new AbortController(),events=[];
 let playback=false,stall=false;
 const upstream=createServer(async(req,res)=>{
   const requested=req.headers.range?.match(/bytes=(\d+)-(\d*)/);
   const start=Number(requested?.[1]||0);
   const end=requested?.[2]?Math.min(data.length-1,Number(requested[2])):data.length-1;
   const chunk=data.subarray(start,end+1);
   res.writeHead(requested?206:200,{'Content-Type':'video/mp4','Content-Length':chunk.length,
     ...(requested?{'Content-Range':`bytes ${start}-${end}/${data.length}`}:{})});
   if(!playback){res.end(chunk);return;}
   if(stall){res.write(chunk.subarray(0,10));return;}
   for(let i=0;i<5&&!res.destroyed;i++){
     res.write(chunk.subarray(i*10000,i===4?chunk.length:(i+1)*10000));
     if(i<4)await wait(72);
   }
   if(!res.destroyed)res.end();
 });
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
 try{
   const url='http://127.0.0.1:'+upstream.address().port+'/test.mp4';
   const ready=await bridge.prepare({url,http:contract(url,'slow-fixture',{allowPrivate:true})},AbortSignal.timeout(2500),lifetime.signal,
     {decode:async()=>({streams:[{codec_type:'video'}]}),onRecovery:event=>events.push(event)});
   playback=true;
   const began=performance.now();
   const response=await fetch(ready.url,{headers:{Range:'bytes=0-'}});
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),data);
   assert.ok(performance.now()-began>180);
   assert.equal(events.length,0);
   stall=true;
   const stalled=await fetch(ready.url,{headers:{Range:'bytes=0-'}});
   await assert.rejects(stalled.arrayBuffer());
   assert.ok(events.some(event=>event.reason==='timeout'));
 }finally{lifetime.abort();bridge.close();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));}
});

test('a validated relay survives the short verification deadline and is reused by playback',async()=>fixture(async f=>{
 const {warmPlayback}=require('../desktop/app/startup-buffer.cjs');
 const source=f.source('old',Date.now()+600000),position={mediaId:10,season:2,episode:4};
 const prior=new AbortController();
 const ready=await f.media.prepare(source,prior.signal,f.lifetime.signal,{decode:async()=>({streams:[{codec_type:'video'}]})});
 const initialRequests=f.state.requests.length;
 const warm=warmPlayback();
 warm.keep(source,position,ready);
 prior.abort();
 const used=warm.take(source,position,new AbortController().signal);
 assert.equal(used?.url,ready.url);
 assert.equal(f.state.requests.length,initialRequests);
 const response=await fetch(used.url,{headers:{Range:'bytes=0-255'}});
 assert.equal(response.status,206);
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),data.subarray(0,256));
}));
