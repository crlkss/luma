const {run,networkInput}=require("./media-process.cjs");
const {problem}=require("./http-problem.cjs");
const { trackLanguage, matchesTrackLanguage } = require("./track-language.cjs");

async function inspectNetwork(ffprobe,url,format,signal){
  const timeout=AbortSignal.timeout(8500);
  const result=await run(ffprobe,["-v","error",...networkInput(url),"-rw_timeout","7000000",
    "-probesize","1048576","-analyzeduration","2000000",
    "-show_entries","format=duration:stream=index,codec_type,codec_name,height,duration,channel_layout,avg_frame_rate:stream_tags=language,title:stream_disposition=comment,visual_impaired,forced,hearing_impaired",
    "-of","json",url],AbortSignal.any([signal,timeout])).catch(error=>{
      signal.throwIfAborted();
      if(timeout.aborted)throw problem("timeout");
      throw error;
    });
  try{
    const metadata=JSON.parse(result.toString("utf8"));
    if(metadata.streams?.length)return metadata;
  }catch{}
  throw problem("invalid-format");
}

function tag(track, key) {
  return Object.entries(track.tags||{}).find(([name])=>name.toLowerCase()===key)?.[1];
}

const metadataCache = new Map();
async function inspect(ffprobe, url, signal) {
  signal.throwIfAborted();
  const cached=metadataCache.get(url);
  if(cached&&cached.expires>Date.now())return cached.value;
  // Fast bounded MKV headers; other containers retain the existing FFprobe path.
  try{
    if(/\.(?:m3u8|mpd|mp4|m4a|aac|mp3|ts)(?:[?#]|$)/i.test(url))throw new Error('Non-Matroska URL');
    const value=await require('./ebml-probe.cjs').probe(ffprobe,url,signal);
    if(!(value.format?.duration>0))throw new Error('Duration absent in EBML');
    if(metadataCache.size>=80)metadataCache.delete(metadataCache.keys().next().value);
    metadataCache.set(url,{value,expires:Date.now()+600_000});return value;
  }catch(error){signal.throwIfAborted();if([401,403,404,410,429].includes(error.httpStatus))throw error;}
  // Start with a bounded network probe; keep the original complete probe for containers
  // whose headers do not contain a usable audio track or duration.
  if(/^https?:\/\//i.test(url)){
    try{
      const value=await inspectNetwork(ffprobe,url,null,signal);
      if(Number(value.format?.duration)>0&&value.streams?.some(track=>track.codec_type==="audio")){
        if(metadataCache.size>=80)metadataCache.delete(metadataCache.keys().next().value);
        metadataCache.set(url,{value,expires:Date.now()+600_000});return value;
      }
    }catch(error){signal.throwIfAborted();if([401,403,404,410,429].includes(error.httpStatus)||error.reason==="timeout")throw error;}
  }
  const result = await run(ffprobe, ["-v","error",...(/^https?:\/\//i.test(url)?networkInput(url):[]),"-rw_timeout","7000000",
    "-show_entries","format=duration:stream=index,codec_type,codec_name,height,duration,channel_layout,avg_frame_rate:stream_tags=language,title:stream_disposition=comment,visual_impaired,forced,hearing_impaired",
    "-of","json",url], AbortSignal.any([signal,AbortSignal.timeout(8500)]));
  const value=JSON.parse(result.toString("utf8"));
  if(metadataCache.size>=80)metadataCache.delete(metadataCache.keys().next().value);
  metadataCache.set(url,{value,expires:Date.now()+600_000});
  return value;
}

exports.rememberMetadata=(url,value)=>{
  if(metadataCache.size>=80)metadataCache.delete(metadataCache.keys().next().value);
  metadataCache.set(url,{value,expires:Date.now()+600_000});
};
exports.inspect=inspect;
exports.inspectNetwork=inspectNetwork;
exports.networkInput=networkInput;
exports.run=run;
exports.tag=tag;
exports.hasLanguage=(metadata,language)=>metadata.streams?.some(track=>track.codec_type==="audio"&&
  trackLanguage(tag(track,"language"),tag(track,"title"))===language);
const rate = 8000;
const frame = 320;
const secondsPerFrame = frame / rate;
const sampleSeconds = 22;

const sampleCache=new Map();
async function sample(ffmpeg, url, index, start, signal, layout, speed=1, timing) {
  signal.throwIfAborted();
  const key=JSON.stringify([url,index,start,layout||"",speed]);
  const cached=sampleCache.get(key);
  if(cached&&cached.expires>Date.now())return cached.value;
  const stereo = /^(?:stereo|[357]\.\d)(?:\(side\))?$/.test(layout || "");
  const filters=[...(stereo?['pan=mono|c0=0.5*FL-0.5*FR']:[]),...(speed!==1?[`atempo=${speed}`]:[])];
  const deadline=AbortSignal.timeout(11000);
  const value=await run(ffmpeg, ["-hide_banner","-loglevel","error","-nostdin","-ss",String(start*speed),
    ...networkInput(url),"-rw_timeout","7000000","-i",url,"-map",`0:${index}`,"-vn","-sn","-dn","-t",String(sampleSeconds),
    ...(filters.length?["-af",filters.join(',')]:[]), "-ac","1","-ar",String(rate),"-c:a","pcm_s16le","-f","s16le","pipe:1"],
    AbortSignal.any([signal,deadline]),2_000_000,timing).catch(error=>{
      signal.throwIfAborted();
      if(deadline.aborted)throw problem("timeout");
      throw error;
    });
  if(sampleCache.size>=48)sampleCache.delete(sampleCache.keys().next().value);
  sampleCache.set(key,{value,expires:Date.now()+600_000});
  return value;
}

// Compare changes in several frequency bands. This preserves shared music and effects
// even when dubbed dialogue and the overall level differ.
function fingerprint(buffer) {
  const bands = Array.from({length:3}, () => []);
  let low=0, middle=0, previous=[0,0,0];
  for (let offset=0; offset+frame*2<=buffer.length; offset+=frame*2) {
    const sum = [0,0,0];
    for (let position=offset; position<offset+frame*2; position+=2) {
      const x=buffer.readInt16LE(position)/32768;
      low+=.13*(x-low);
      middle+=.52*(x-middle);
      sum[0]+=low*low;
      sum[1]+=(middle-low)**2;
      sum[2]+=(x-middle)**2;
    }
    const levels=sum.map(value=>Math.log(1e-5+value/frame));
    for (let band=0; band<bands.length; band++) {
      bands[band].push(offset ? Math.max(-2,Math.min(2,levels[band]-previous[band])) : 0);
    }
    previous=levels;
  }
  return bands;
}

function estimate(a, b, radius = 150, center = 0) {
  const length=Math.min(a[0].length,b[0].length);
  const overlap=Math.floor(length*.46);
  if(overlap<130)return null;
  const scores=[];
  for (let lag=center-radius; lag<=center+radius; lag++) {
    if(length-Math.abs(lag)<overlap)continue;
    const margin=radius+Math.abs(center);
    const start=length-2*margin>=130?margin:Math.floor((length-overlap-lag)/2);
    const end=length-2*margin>=130?length-margin:start+overlap;
    let sum=0, left=0, right=0;
    for (let i=start; i<end; i++) {
      for (let band=0; band<a.length; band++) {
        const x=a[band][i], y=b[band][i+lag];
        sum+=x*y; left+=x*x; right+=y*y;
      }
    }
    if (left>4 && right>4) scores.push({lag,score:sum/Math.sqrt(left*right)});
  }
  let best,second;
  for(const item of scores)if(!best||item.score>best.score)best=item;
  for(const item of scores)if(Math.abs(item.lag-best.lag)>5&&(!second||item.score>second.score))second=item;
  if(!best||!second||best.score<.19||best.score-second.score<.035||Math.abs(best.lag-center)===radius)return null;
  return {lag:best.lag,strength:best.score,margin:best.score-second.score};
}

// A temporarily unreadable or quiet window is not evidence against the edition.
async function verifyAnchors({anchors,last,duration,speed,read,compare}){
  const first=await read(anchors[0]);
  const narrow=first&&compare(first);
  const wide=first&&compare(first,275);
  const lag=wide||narrow;
  const checkWide=!lag||wide&&wide.lag!==narrow?.lag;
  const measure=async point=>{
    const data=await read(point);
    if(!data)return null;
    const result=checkWide?compare(data,275):compare(data,17,lag.lag)||compare(data,275);
    return result&&{...result,at:point};
  };
  const checks=anchors.slice(1).filter((point,index)=>point-anchors[index]>=12);
  if(!checks.length)return null;
  const offsets=(await Promise.all(checks.map(measure))).filter(Boolean);
  if(lag)offsets.unshift({...lag,at:anchors[0]});
  const consistent=()=>Math.max(...offsets.map(item=>item.lag))-Math.min(...offsets.map(item=>item.lag))<=5;
  if(offsets.length<2||!consistent())return null;
  const needed=checks.length===2||speed!==1?3:2;
  if(offsets.length<needed){
    const distance=point=>Math.min(...anchors.map(at=>Math.abs(at-point)));
    const final=anchors.at(-1);
    const previous=anchors.at(-2);
    const hasFinal=offsets.some(item=>item.at===final);
    const reserve=[.28,.64,.94].map(part=>Math.round(Math.min(last,duration*part)*10)/10)
      .filter(point=>distance(point)>=12&&(hasFinal||point>previous+12))
      .sort((a,b)=>distance(b)-distance(a))[0];
    if(reserve===undefined)return null;
    const extra=await measure(reserve);
    if(!extra)return null;
    offsets.push(extra);
  }
  return offsets.length>=needed&&consistent()?offsets:null;
}
exports.verifyAnchors=verifyAnchors;

const verifiedMatches=new Map();
const {adaptiveBudget,createPool,trackRace}=require("./racing.cjs");
const audioBudget=adaptiveBudget(28000,()=>12000);
const audioReadPool=createPool(2,lane=>lane==="p2p"?1:2);

exports.find = async function find({ffmpeg,ffprobe,reference,duration,candidates,language,resolve,signal,onStatus,exactLanguage=false,budget=60000,onDiagnostic=()=>{},onTrace=()=>{},alignmentHint,memory,referenceIdentity,additionalCandidates,preferredDonor}) {
  // Distributed anchors reject cuts that only match in one section.
  const last=Math.max(0,duration-sampleSeconds-2);
  const anchors=[Math.min(last,duration*.12),Math.min(last,duration*.46),Math.min(last,duration*.79)];
  const references=new Map();
  const referenceTiming={firstPcmMs:0,decodeMs:0,featureMs:0};
  function features(data,timing){
    const began=performance.now();
    const result=fingerprint(data);
    timing.featureMs+=performance.now()-began;
    return result;
  }
  const order=new Map();
  const waiting=source=>memory?.failure(source);
  const durationDifference=source=>{
    const seconds=memory?.contents(source)?.duration;
    return seconds>0?Math.min(...[1,25/24,24/25,25/(24000/1001),(24000/1001)/25].map(rate=>Math.abs(seconds/rate-duration))):0;
  };
  const isPeer=source=>source?.kind==='torrent'||!!source?.infoHash;
  const excluded=source=>memory?.trackKnown(source,language,exactLanguage)===false;
  const rank=source=>{
    const history=memory?.history(source);
    const advertised=Math.max(0,source.seeders||0);
    return (memory?.trackKnown(source,language,exactLanguage)===true?110:0)+
      (preferredDonor?.hash&&source.infoHash===preferredDonor.hash?70:0)+
      (preferredDonor?.edition&&source.edition===preferredDonor.edition?7:0)+
      (source.audioScore||0)*25+(isPeer(source)?Math.min(24,6*Math.log2(advertised+1)):12)+
      (source.quality>=1080?5:0)+(source.fileIdx>=0?5:0)+
      (!isPeer(source)&&source.http?.access?.range==='limited-seek'?-25:0)+
      (history?.count?Math.max(4,30-history.ms/1000):0)-Math.min(18,(history?.failures||0)*3)-Math.min(30,durationDifference(source)/3)-(waiting(source)?115:0);
  };
  let probed=0, matched=0, rejectedDuration=0, unreadable=0;
  let referenceProbe;
  function referenceSample(start, separated, raceSignal) {
    const key=start+":"+separated;
    if(!references.has(key)){
      const metadataPromise=separated?(referenceProbe??=inspect(ffprobe,reference.url,raceSignal).catch(()=>null)):Promise.resolve(null);
      const pending=metadataPromise.then(metadata=>{
        const layout=separated?metadata?.streams?.find(track=>track.index===reference.index)?.channel_layout:undefined;
        return sample(ffmpeg,reference.url,reference.index,start,raceSignal,layout,1,referenceTiming).then(data=>features(data,referenceTiming));
      }).catch(error=>{references.delete(key);throw error;});
      references.set(key,pending);
    }
    return references.get(key);
  }


  async function verify(source, task, state) {
    let stage="resolve",resolveMs=0,probeMs=0,file;
    const started=performance.now();
    const timing={firstPcmMs:0,decodeMs:0,featureMs:0,compareMs:0,readQueueMs:0};
    const report=(reason,extra={})=>onDiagnostic({candidate:order.get(source),
      infoHash:source.infoHash,edition:source.edition,transport:isPeer(source)?"p2p":"http",reason,ms:Math.round(performance.now()-started),
      resolveMs:Math.round(resolveMs),probeMs:Math.round(probeMs),seeders:source.seeders,
      ...Object.fromEntries(Object.entries(timing).map(([key,ms])=>[key,Math.round(ms)])),...extra});
    const compare=(samples,radius,center)=>{
      task.throwIfAborted();
      const began=performance.now(),result=estimate(...samples,radius,center);
      timing.compareMs+=performance.now()-began;
      return result;
    };
    try{
    if(excluded(source)){probed++;report("cached-language-missing");return null;}
    const url=await resolve(source,task);
    resolveMs=performance.now()-started;
    task.throwIfAborted();
    state.verifying();
    file=memory?.identity(source,url);
    const cacheKey=JSON.stringify([reference.url,reference.index,reference.fps,duration,url,language,exactLanguage]);
    const stable=memory?.alignment(referenceIdentity,file,language,exactLanguage);
    if(stable){
      report("cached-verification",{confidence:stable.confidence,anchors:stable.evidence?.length});
      return {...stable,url,hash:source.infoHash,donor:source};
    }
    const cached=verifiedMatches.get(cacheKey);
    if(cached&&cached.expires>Date.now()){
      report("cached-verification",{confidence:cached.match.confidence,anchors:cached.match.evidence?.length});
      return {...cached.match,hash:source.infoHash,donor:source};
    }
    stage="probe";
    const metadata=await inspect(ffprobe,url,task);
    task.throwIfAborted();
    probeMs=performance.now()-started-resolveMs;
    memory?.remember(source,file,metadata,source.edition);
    const candidateDuration=Number(metadata.format?.duration);
    probed++;
    const rates=require('./sync-rates.cjs').rates({format:{duration},streams:reference.fps?[{codec_type:'video',fps:reference.fps}]:[]},metadata)
      .filter(speed=>!Number.isFinite(candidateDuration)||Math.abs(candidateDuration/speed-duration)<=Math.max(45,duration*.02));
    if(!rates.length){rejectedDuration++;report("duration-mismatch");return null;}
    if(Number.isFinite(candidateDuration)&&Math.abs(candidateDuration/duration-1)>.015){
      rates.sort((a,b)=>Math.abs(candidateDuration/a-duration)-Math.abs(candidateDuration/b-duration));
    }
    const streams=metadata.streams||[];
    const tracks=streams.flatMap(track=>{
      if(track.codec_type!=="audio"||!Number.isInteger(track.index)||track.disposition?.comment||track.disposition?.visual_impaired)return [];
      const code=trackLanguage(tag(track,"language"),tag(track,"title"));
      if(code===language)return [{track,exact:true,code}];
      if(!exactLanguage&&matchesTrackLanguage(language,code))return [{track,exact:false,code}];
      return [];
    }).sort((a,b)=>Number(b.exact)-Number(a.exact));
    if(!tracks.length){report("language-missing");return null;}
    matched++;
    stage="alignment";
    const alignmentStarted=Date.now();
    let sampleFailures=0,sampleSuccesses=0;
    const referenceLanguage=trackLanguage(reference.language,reference.title);
    const common=referenceLanguage&&referenceLanguage!=='und'?streams.find(item=>
      item.codec_type==='audio'&&Number.isInteger(item.index)&&!item.disposition?.comment&&!item.disposition?.visual_impaired&&
      matchesTrackLanguage(referenceLanguage,trackLanguage(tag(item,'language'),tag(item,'title')))):undefined;
    const readDonor=(index,point,layout,speed)=>{
      const queued=performance.now();
      return audioReadPool(transport(source),task,()=>{
        timing.readQueueMs+=performance.now()-queued;
        return sample(ffmpeg,url,index,point,task,layout,speed,timing);
      });
    };
    for(const {track,code} of tracks.slice(0,2)){
      onStatus("Comprobando el desfase…");
      // A donor's original-language track shares its timeline with the dub.
      // Compare like with like first, then retain the dubbed-audio fallback.
      const comparisons=common&&common.index!==track.index?[common,track]:[track];
      const finish=(speed,offsets,learned=false)=>{
        task.throwIfAborted();
        const delay=-offsets.reduce((sum,value)=>sum+value.lag,0)*secondsPerFrame/offsets.length;
        const confidence=Math.min(...offsets.map(item=>item.strength));
        const evidence=offsets.map(item=>({at:item.at,delay:-item.lag*secondsPerFrame,score:item.strength,margin:item.margin}));
        report("verified",{anchors:offsets.length,rate:speed,delay,confidence,learned,duration:candidateDuration,languages:[code],alignmentMs:Date.now()-alignmentStarted});
        const audioTracks=streams.filter(item=>item.codec_type==='audio');
        const match={url,hash:source.infoHash,index:track.index,rate:speed,audioCount:audioTracks.length,
          audioOrdinal:audioTracks.indexOf(track),delay:Math.round(delay*100)/100,language:code,confidence,evidence};
        memory?.aligned(referenceIdentity,file,language,exactLanguage,match);
        memory?.succeeded(source,Math.round(performance.now()-started));
        if(verifiedMatches.size>=64)verifiedMatches.delete(verifiedMatches.keys().next().value);
        verifiedMatches.set(cacheKey,{match,expires:Date.now()+600_000});
        return {...match,donor:source};
      };
      const verifyVideo=async()=>{
        const visual=await require('./visual-sync.cjs').align({ffmpeg,reference:reference.url,url,duration,rates,signal:task,
          readDonor:(signal,read)=>audioReadPool(transport(source),signal,read)});
        if(!visual)return null;
        report("visual-alignment",{anchors:visual.matches.length,rate:visual.speed});
        return finish(visual.speed,visual.matches.map(item=>({...item,lag:-item.delay/secondsPerFrame})));
      };
      const hasVideo=track===tracks[0].track&&streams.some(item=>item.codec_type==='video');
      if(hasVideo&&!common){
        const match=await verifyVideo();
        if(match)return match;
      }
      const hint=alignmentHint?.(source);
      if(hint&&Number.isFinite(hint.delay)&&Math.abs(hint.delay)<=11&&rates.includes(hint.rate)){
        const center=Math.round(-hint.delay/secondsPerFrame);
        const comparison=comparisons[0];
        try{
          const offsets=[];
          for(const point of anchors){
            const [a,b]=await Promise.all([referenceSample(point,false,state.operationSignal),readDonor(comparison.index,point,undefined,hint.rate)]);
            const value=compare([a,features(b,timing)],17,center);
            offsets.push(value&&{...value,at:point});
            if(!value)break;
          }
          if(new Set(anchors).size===3&&offsets.length===3&&offsets.every(value=>value!==null)&&Math.max(...offsets.map(item=>item.lag))-Math.min(...offsets.map(item=>item.lag))<=5)
            return finish(hint.rate,offsets,true);
        }catch{task.throwIfAborted();}
      }
      for(const comparison of comparisons)for(const speed of rates)for(const separated of [false,true]){
        if(separated&&!comparison.channel_layout)continue;
        const read=async start=>{
          try{
            const [a,b]=await Promise.all([referenceSample(start,separated,state.operationSignal),
              readDonor(comparison.index,start,separated?comparison.channel_layout:undefined,speed)]);
            sampleSuccesses++;
            return [a,features(b,timing)];
          }catch(error){
            task.throwIfAborted();
            if(error.reason==="invalid-format"||[401,403,404,410,429].includes(error.httpStatus))throw error;
            sampleFailures++;
            onDiagnostic({candidate:order.get(source),transport:transport(source),reason:error.reason||
              (error.name==="TimeoutError"?"timeout":"sample-read-failed"),stage:"audio-sample"});
            return null;
          }
        };
        const offsets=await verifyAnchors({anchors,last,duration,speed,read,compare});
        if(offsets)return finish(speed,offsets);
      }
      if(hasVideo&&common){
        const match=await verifyVideo();
        if(match)return match;
      }
    }
    if(sampleFailures&&!sampleSuccesses)unreadable++;
    report(sampleFailures&&!sampleSuccesses?"alignment-samples-unavailable":"inconsistent-alignment",{alignmentMs:Date.now()-alignmentStarted});
    return null;
    }catch(error){
      const reason=task.aborted?(task.reason?.name==="TimeoutError"?"timeout":"cancelled"):
        error.httpStatus?"http-"+error.httpStatus:error.reason||stage+"-failed";
      if(stage==="resolve")resolveMs=performance.now()-started;
      if(stage==="probe")probeMs=performance.now()-started-resolveMs;
      if(!signal.aborted&&reason!=="cancelled")memory?.failed(source,reason,Math.round(performance.now()-started));
      report(reason);
      throw error;
    }
  }

  const transport=source=>isPeer(source)?"p2p":"http";
  const race=trackRace(verify,{signal,budget,timeout:source=>isPeer(source)&&(source.seeders??0)<3?28000:audioBudget.timeout(transport(source)),onState:(outcome,source,ms)=>{
    if(outcome==="verified")audioBudget.observe(transport(source),ms);
    if(["starting","verifying","slow","temporary-failure"].includes(outcome))
      onTrace({stage:"race",outcome,candidate:order.get(source),transport:transport(source),ms:Math.round(ms||0)});
  }});
  const attempted=new Set();
  function add(items){
    const batch=[...items].sort((a,b)=>rank(b)-rank(a)).filter(source=>{
      const key=isPeer(source)?JSON.stringify([source.infoHash,source.fileIdx,source.filename]):require('./http-source.cjs').identity(source);
      if(attempted.has(key)||attempted.size>=24)return false;
      attempted.add(key);return true;
    });
    const other=batch.findIndex(source=>transport(source)!==transport(batch[0]));
    if(other>1)batch.splice(1,0,...batch.splice(other,1));
    for(const source of batch)order.set(source,order.size+1);
    race.add(batch);
  }
  if(additionalCandidates){
    const ranked=[...candidates].sort((a,b)=>rank(b)-rank(a));
    const primary=ranked.slice(0,16);
    const alternate=ranked.find(source=>isPeer(source)!==isPeer(primary[0]));
    if(alternate&&!primary.includes(alternate))primary[primary.length-1]=alternate;
    const deferred=ranked.filter(source=>!primary.includes(source));
    add(primary);
    void Promise.resolve(additionalCandidates)
      .then(items=>add([...items,...deferred]),()=>add(deferred))
      .finally(()=>race.seal());
  }else{
    add(candidates);
    race.seal();
  }
  const match=await race.result;
  onTrace({stage:"reference",decodeMs:Math.round(referenceTiming.decodeMs),firstPcmMs:Math.round(referenceTiming.firstPcmMs),
    featureMs:Math.round(referenceTiming.featureMs)});
  signal.throwIfAborted();
  if(match)return match;
  if(probed&&probed===rejectedDuration)throw new Error("Las ediciones disponibles tienen una duración distinta.");
  if(matched&&unreadable===matched)throw new Error("Encontré el idioma, pero las fuentes no entregaron fragmentos suficientes para sincronizarlo.");
  if(matched)throw new Error("Encontré el idioma, pero no pude verificar que el audio corresponda a esta edición.");
  if(probed)throw new Error("Las fuentes que respondieron no tenían una pista identificada de ese idioma.");
  throw new Error("Las fuentes alternativas no entregaron audio a tiempo.");
};
