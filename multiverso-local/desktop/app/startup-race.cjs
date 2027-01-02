const {createPool,createRace,adaptiveBudget}=require('./racing.cjs');
const {key}=require('./verification-cache.cjs');
const {isShortSource,TOO_SHORT_MESSAGE}=require('./source-duration.cjs');
const {trackLanguage,trackLanguagePriority}=require('./track-language.cjs');

const budget=23000; // Existing maximum for GoStorm metadata.
const pool=createPool(2);
const transport=source=>source.kind==='torrent'?'p2p':'http';
const profile=adaptiveBudget(budget,kind=>kind==='p2p'?8000:4000);
const hedgeDelay=1150;

function score(value,language){
 const tracks=value.tracks||[];
 const preference=language?Math.max(0,...tracks.map(code=>trackLanguagePriority(language,code))):0;
 return (value.frameConfirmed===false?-20000000:0)+preference*100000+(tracks.length>1?10000:0)+
   Math.min(4320,Number(value.quality||value.source.quality)||0)*2+
   (value.http?.range==="random-access"?120:value.http?.range==="segments"?80:value.http?0:55)+
   (value.buffer==="stable"?12500:value.buffer==="thin"?-12500:0)+Math.round(value.reliability*480)-Math.min(100,Math.round(value.ms/20)||0)+
   marginScore(value.margin)+
   Math.min(10,Math.max(0,Number(value.source.priority)||0))*36+
   Math.min(100,Number(value.speed)||0)+Math.log2(1+Math.max(0,Number(value.source.seeders)||0));
}
function marginScore(margin){
 if(!Number.isFinite(margin)||margin<=0)return 0;
 if(margin<1.15)return -1800;
 return Math.min(420,Math.round((margin-1.15)*200));
}
// A source that has merely delivered torrent bytes can still be stuck before demuxing.
exports.startupStallBudget=({episode,receiving,fileLoaded,hasAlternative})=>{
 if(hasAlternative){
   if(fileLoaded||!receiving)return 8000;
   return 12000;
 }
 return (episode?15000:21000)+(receiving?16000:0);
};

exports.needsVerification=payload=>payload.source.kind==='torrent'||
 !!(payload.automatic&&(payload.sourcesPending||payload.startupSources?.length));

const audioCodes=metadata=>metadata?.streams?.filter(track=>track.codec_type==='audio')
 .map(track=>trackLanguage(track.tags?.language,track.tags?.title))||[];

exports.start=function start({position,signal,cache,health=()=>({}),resolvePeer,scout,primePeer,confirmFrame,inspect,readTracks,log=()=>{}}){
 const {audioLanguage}=position;
 let fallback,interactive,engineFallback;
 const seen=new Set(),leases=new Map(),staged=[],startedLanes=new Set(),verifiedSources=new Set(),contenders=[];
 let decided=false,winner,draining=false,sealed=false,hedged=false;
 let hedgeTimer,firstStartedAt,hedge;
 const lanes={http:0,p2p:0};
 const candidates=new Map();
 const primary=position.source;
 const race=createRace(async(source,task,progress)=>{
   const kind=transport(source),started=performance.now();
   const speculative=hedge?.source===source?hedge:null;
   if(speculative)task=AbortSignal.any([task,speculative.abort.signal]);
   const {id,observed,transient}=candidates.get(source);
   const known=cache?.get(id);
   try{
     let result,metadata,speed=0,frameConfirmed;
     if(kind==='p2p'){
       engineFallback??=source;
       if(scout){
         const release=await scout(source,task);
         if(decided){await release(false);task.throwIfAborted();}
         leases.set(source,{release,done:false});
       }
       result=await resolvePeer(source,task,source===primary);
       if(speculative)speculative.metadata=true;
       log("metadata-ready",source,performance.now()-started);
       if(result.files){interactive??={source,result};return null;}
       fallback??={source,result};
       progress.verifying();
       if(confirmFrame){
         frameConfirmed=await confirmFrame(result,task).catch(()=>false);
         task.throwIfAborted();
         log(frameConfirmed?"frame-confirmed":"frame-unconfirmed",source,performance.now()-started);
       }
       if(!frameConfirmed){
         const transfer=await primePeer(result,task);
         log("first-bytes",source,performance.now()-started);
         speed=transfer.bytes/Math.max(transfer.ms,1)/1024;
       }
     }else{
       progress.verifying();
       metadata=await inspect(source.url,task,source);
       if(isShortSource(Number(metadata?.format?.duration),position.expectedDuration,position.live))
         throw Object.assign(new Error(TOO_SHORT_MESSAGE),{reason:'short-source',incompatible:true});
       if(!metadata?.streams?.some(track=>track.codec_type==='video')){
         throw Object.assign(new Error('No video track'),{incompatible:true});
       }
     }
     task.throwIfAborted();
     verifiedSources.add(source);
     const value={source,result,http:metadata?.http,speed,frameConfirmed,
       quality:Math.max(0,...(metadata?.streams||[]).filter(t=>t.codec_type==='video').map(t=>Number(t.height)||0)),
       buffer:observed.buffer,margin:observed.margin,reliability:observed.rate??.5,ms:performance.now()-started,tracks:metadata?audioCodes(metadata):known?.tracks||[]};
     profile.observe(kind,performance.now()-started);
     if(metadata)cache?.put(id,{tracks:value.tracks},7*86400000);
     else if(!known&&audioLanguage){
       // Start the grace window immediately after verifying readable pieces.
       // Keywords in a release name never count as a verified track.
       log("verified",source,performance.now()-started);
       progress.offer(value);
       try{
         const header=await readTracks(result.url,task);
         task.throwIfAborted();
         const tracks=audioCodes(header);
         if(tracks.length){
           cache?.put(id,{tracks},7*86400000);
           return {...value,tracks};
         }
       }catch{}
     }
     return value;
   }catch(error){
     if((!task.aborted||task.reason?.name==='TimeoutError')&&!error?.incompatible){
       cache?.put('error:'+id,{count:Math.min(3,(transient?.count||0)+1)},30000);
     }
     log(error.reason||"verification-failed",source,performance.now()-started,error.httpStatus);
     throw error;
   }finally{
     const lease=leases.get(source);
     if(lease){
       lease.done=true;
       if(decided||task.aborted&&fallback?.source!==source&&interactive?.source!==source||
         fallback?.source!==source&&interactive?.source!==source&&!verifiedSources.has(source)){
         leases.delete(source);
         await lease.release(source===winner);
       }
     }
   }
 },{signal,pool,lane:transport,budget,timeout:source=>profile.timeout(transport(source)),
   grace:value=>{
     if(value.frameConfirmed===false)return 750;
     if(value.buffer==="thin"&&contenders.some(candidate=>candidate!==value.source&&candidates.get(candidate)?.observed.buffer!=="thin"))return 650;
     if(value.margin>0&&value.margin<1.15&&contenders.some(candidate=>candidate!==value.source&&
        (candidates.get(candidate)?.observed.margin??1.15)>=1.15))return 450;

     if(value.source.quality>=1080&&value.tracks?.length>1&&
        (!audioLanguage||value.tracks.includes(audioLanguage)))return 0;
     if(sealed&&value.source.kind==='torrent'&&contenders.every(candidate=>{
       if(candidate===value.source)return true;
       const couldMatch=audioLanguage&&candidate.languages?.some(code=>trackLanguagePriority(audioLanguage,trackLanguage(code))>0);
       return transport(candidate)==='http'&&!verifiedSources.has(candidate)&&!couldMatch&&!/multi|dual/i.test(candidate.audioHint||'')&&
         (candidate.quality||0)<=(value.source.quality||0);
     }))return 0;
     return 100;
   },
   score:value=>score(value,audioLanguage),onState:(status,source,ms)=>{
     log(status==='incompatible'&&interactive?.source===source?'needs-file-selection':status,source,ms);
     if(status==='slow'||status==='temporary-failure'||status==='incompatible')flush();
   }});
 return {
   add(sources){
     const additions=[];
     for(const source of sources){
       if(!source||typeof source.url!=='string'||lanes[transport(source)]>=8)continue;
       const id=key(source,position);
       if(seen.has(id))continue;
       seen.add(id);lanes[transport(source)]++;
       candidates.set(source,{id,transient:cache?.get('error:'+id),observed:health(source)});
       additions.push(source);
       contenders.push(source);
     }
     additions.sort((a,b)=>{
       const left=candidates.get(a),right=candidates.get(b);
       return Number(!!left.transient)-Number(!!right.transient)||
         Number(left.observed.buffer==="thin")-Number(right.observed.buffer==="thin")||
         Number(right.observed.buffer==="stable")-Number(left.observed.buffer==="stable")||
         marginScore(right.observed.margin)-marginScore(left.observed.margin)||
         Number(!!right.observed.known)-Number(!!left.observed.known)||
         (Number(b.priority)||0)-(Number(a.priority)||0)||
         Math.min(4500,left.observed.frameMs??2500)-Math.min(4500,right.observed.frameMs??2500)||
         (right.observed.rate??.5)-(left.observed.rate??.5);
     });
     if(hedge&&!hedge.metadata&&additions.some(source=>transport(source)!==transport(hedge.source)))
       hedge.abort.abort(new DOMException('Another transport is ready to verify','AbortError'));
     const other=additions.findIndex((source,i)=>i>0&&transport(source)!==transport(additions[0]));
     if(other>1)additions.splice(1,0,...additions.splice(other,1));
     for(const source of additions){
       const kind=transport(source);
       if(draining||!startedLanes.has(kind)){
         firstStartedAt??=performance.now();
         race.add([source]);
       }
       else staged.push(source);
       startedLanes.add(kind);
     }
     if(startedLanes.size>1)flush();
     else if(!draining&&!hedged&&staged.length&&firstStartedAt!==undefined){
       hedgeTimer??=setTimeout(()=>{
         hedgeTimer=undefined;
         if(decided||draining||!staged.length)return;
         hedged=true;
         hedge={source:staged.shift(),abort:new AbortController(),metadata:false};
         race.add([hedge.source]);
       },Math.max(0,(startedLanes.has("http")?550:hedgeDelay)-(performance.now()-firstStartedAt)));
     }
   },
   seal(){sealed=true;flush();race.seal();},
   result:race.result.then(verified=>verified||fallback||interactive||(engineFallback?{source:engineFallback}:null))
     .then(value=>{finish(value?.result?value.source:null);return value;},error=>{finish();throw error;}),
 };
 function flush(){
   clearTimeout(hedgeTimer);
   draining=true;
   race.add(staged.splice(0));
 }
 function finish(selected){
   clearTimeout(hedgeTimer);
   winner=selected;
   decided=true;
   for(const [source,lease] of leases){
     if(!lease.done)continue;
     leases.delete(source);
     void lease.release(source===winner);
   }
 }
};
