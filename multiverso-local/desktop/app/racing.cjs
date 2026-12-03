// A slot belongs to the underlying operation until it settles, even after abort.
exports.createPool=function createPool(max=2,perLane=max){
 let active=0;
 const lanes=new Map(),queue=[];
 function pump(){
   while(active<max){
     const idle=queue.findIndex(job=>!lanes.get(job.lane));
     const i=idle>=0?idle:queue.findIndex(job=>(lanes.get(job.lane)||0)<(typeof perLane==="function"?perLane(job.lane):perLane));
     if(i<0)return;
     const job=queue.splice(i,1)[0];
     job.signal.removeEventListener('abort',job.cancel);
     if(job.signal.aborted){job.reject(job.signal.reason);continue;}
     active++;
     lanes.set(job.lane,(lanes.get(job.lane)||0)+1);
     Promise.resolve().then(()=>job.work()).then(job.resolve,job.reject).finally(()=>{
       active--;
       lanes.set(job.lane,lanes.get(job.lane)-1);
       pump();
     });
   }
 }
 return (lane,signal,work)=>new Promise((resolve,reject)=>{
   if(signal.aborted){reject(signal.reason);return;}
   const job={lane,signal,work,resolve,reject,cancel:()=>{
     const i=queue.indexOf(job);
     if(i>=0)queue.splice(i,1);
     reject(signal.reason);
   }};
   queue.push(job);
   signal.addEventListener('abort',job.cancel,{once:true});
   pump();
 });
};

exports.createRace=function createRace(verify,{
 signal, pool=exports.createPool(2), lane=()=>'', budget=28000,
 timeout=()=>budget, width=Infinity, grace=0, score=()=>0, onState=()=>{}, onError=()=>{},
}={}){
 const owner=new AbortController();
 let pending=0,sealed=false,finished=false,winner,window,resolve,reject;
 const queued=[];
 const result=new Promise((yes,no)=>{resolve=yes;reject=no;});
 const deadline=setTimeout(()=>finish(),budget);
 function cancel(){finish(signal.reason);}
 function finish(error){
   if(finished)return;
   finished=true;
   clearTimeout(deadline);
   clearTimeout(window);
   signal?.removeEventListener('abort',cancel);
   queued.length=0;
   owner.abort();
   if(error!==undefined)reject(error);else resolve(winner??null);
 }
 function offer(value){
   if(finished||value==null)return;
   if(winner===undefined||score(value)>score(winner))winner=value;
   const margin=typeof grace==="function"?grace(winner):grace;
   if(!margin)finish();
   else window??=setTimeout(()=>finish(),margin);
 }
 function add(items){
   if(finished||sealed)return;
   for(const item of items){queued.push(item);onState('pending',item);}
   pump();
 }
 function pump(){
   while(!finished&&pending<width&&queued.length){
     const item=queued.shift();
     pending++;
     void pool(lane(item),owner.signal,async()=>{
       owner.signal.throwIfAborted();
       const started=performance.now(),hard=Math.max(1,Math.min(budget,timeout(item)));
       const task=new AbortController();
       const abort=()=>task.abort(owner.signal.reason);
       owner.signal.addEventListener('abort',abort,{once:true});
       const softTimer=setTimeout(()=>onState('slow',item,performance.now()-started),hard/2);
       const hardTimer=setTimeout(()=>task.abort(new DOMException('Verification deadline','TimeoutError')),hard);
       onState('starting',item);
       try{
         const value=await verify(item,task.signal,{
           operationSignal:owner.signal,
           verifying:()=>{if(!task.signal.aborted)onState('verifying',item,performance.now()-started);},
           offer:value=>{if(!task.signal.aborted)offer(value);},
         });
         task.signal.throwIfAborted();
         onState(value==null?'incompatible':'verified',item,performance.now()-started);
         offer(value);
       }catch(error){
         if(!owner.signal.aborted){
           onState(error?.incompatible?'incompatible':'temporary-failure',item,performance.now()-started);
           onError(error,item);
         }
       }finally{
         clearTimeout(softTimer);
         clearTimeout(hardTimer);
         owner.signal.removeEventListener('abort',abort);
       }
     }).catch(()=>{}).finally(()=>{
       pending--;
       pump();
       if(sealed&&!pending&&!queued.length)finish();
     });
   }
 }
 if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
 return {add,result,seal:()=>{sealed=true;if(!pending)finish();}};
};

exports.adaptiveBudget=function adaptiveBudget(max,minimum){
 const samples=new Map();
 return {
   observe(lane,ms){
     const values=samples.get(lane)||[];
     samples.set(lane,[...values.slice(-9),ms]);
   },
   timeout(lane){
     const values=samples.get(lane)||[];
     if(values.length<3)return max;
     const ordered=values.slice().sort((a,b)=>a-b);
     return Math.min(max,Math.max(minimum(lane),Math.ceil(ordered[Math.ceil(ordered.length*.9)-1]*2.5)));
   },
 };
};

exports.firstVerified=function firstVerified(items,verify,{
 signal,concurrency=2,timeout=28000,budget=timeout,onError,onState,grace,score,lanes=false,pool,profile,
}={}){
 const limit=Math.max(1,Math.min(4,concurrency));
 const transport=item=>item.kind==='torrent'?'p2p':'http';
 const race=exports.createRace(verify,{signal,budget,timeout:item=>profile?.timeout(transport(item))??timeout,
   onError,grace,score,pool:pool||exports.createPool(limit),
   lane:item=>lanes&&limit>1?transport(item):'',
   onState:(state,item,ms)=>{
     if(state==='verified')profile?.observe(transport(item),ms);
     onState?.(state,item,ms);
   },
 });
 race.add(items);
 race.seal();
 return race.result;
};

const trackPool=exports.createPool(2);
exports.trackRace=function trackRace(verify,{signal,budget,timeout=()=>28000,onState}){
 return exports.createRace(verify,{signal,budget,timeout,onState,pool:trackPool,width:4,
   lane:item=>item.kind==='torrent'||item.infoHash?'p2p':'http'});
};
const trackProfiles=new Map();
exports.firstVerifiedByTransport=function firstVerifiedByTransport(items,verify,options={}){
 const ordered=items.slice();
 const other=ordered.findIndex(item=>(item.kind==='torrent')!==(ordered[0].kind==='torrent'));
 if(other>1)ordered.splice(1,0,...ordered.splice(other,1));
 const profileKey=options.operation;
 if(profileKey&&!trackProfiles.has(profileKey)){
   trackProfiles.set(profileKey,exports.adaptiveBudget(options.timeout??28000,()=>12000));
 }
 return exports.firstVerified(ordered,verify,{...options,pool:trackPool,lanes:other>=0,profile:trackProfiles.get(profileKey)});
};

exports.collectBounded=async function collectBounded(items,visit,{signal,concurrency=3,pool,lane=()=>''}={}){
 const parent=signal||new AbortController().signal;
 const run=pool||exports.createPool(Math.max(1,Math.min(4,concurrency)));
 await Promise.all(items.map(item=>run(lane(item),parent,()=>{parent.throwIfAborted();return visit(item,parent);})));
};
