const {voice}=require("./subtitle-voice.cjs");
const fs=require('node:fs/promises');
const path=require('node:path');
const {tmpdir}=require('node:os');
const {createHash}=require('node:crypto');
const {run,networkInput}=require('./media-process.cjs');
const {createPool}=require('./racing.cjs');
const {compareDialogue}=require('./subtitle-progress.cjs');

const step=.1, radius=600;
const reads=createPool(2);
const referenceCache=new Map();
const playbackVoiceCache=new WeakMap();
const digitTime=/(\d{1,4}:\d{2}(?::\d{2})?[.,]\d{3})\s*-->\s*(\d{1,4}:\d{2}(?::\d{2})?[.,]\d{3})[^\r\n]*\r?\n([^\r\n]*)/g;
const seconds=value=>value.replace(',','.').split(':').reduce((total,part)=>total*60+Number(part),0);
const speechText=text=>text.replace(/<[^>]*>|\{[^}]*\}|\[[^\]]*\]|\([^)]*\)/g,'').trim();
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

function dialogueCues(text,start=0){
 const intervals=[];
 for(const block of String(text||'').split(/\r?\n[ \t]*\r?\n/)){
   const match=[...block.matchAll(digitTime)][0];
   if(!match)continue;
   const a=seconds(match[1])+start,b=seconds(match[2])+start;
   const words=speechText(match[3]+block.slice(match.index+match[0].length));
   if(Number.isFinite(a)&&Number.isFinite(b)&&b>a&&b-a<=18&&/\p{L}/u.test(words))intervals.push({start:a,end:b,text:words});
 }
 return intervals;
}

function cues(text,start=0){return dialogueCues(text,start).map(cue=>[cue.start,cue.end]);}

function windows(duration){
 if(!(duration>=44&&duration<=18000))return [];
 const length=Math.min(28,duration*.21);
 return [.05,.32,.59,.9].map(point=>({start:Math.round((duration-length)*point*10)/10,length}));
}

function mask(intervals,{start,length}){
 const result=new Uint8Array(Math.floor(length/step));
 for(const [a,b] of intervals){
   const from=Math.max(0,Math.round((a-start)/step)),to=Math.min(result.length,Math.round((b-start)/step));
   if(to>from)result.fill(1,from,to);
 }
 return result;
}

function prepareWindow(window,minimumEdges=8){
 const activity=window.activity;
 if(!activity)return null;
 const length=activity.length, prefix=new Int32Array(length+1);
 let edges=0;
 for(let i=0;i<length;i++){
   prefix[i+1]=prefix[i]+activity[i];
   if(i&&activity[i]!==activity[i-1])edges++;
 }
 const active=prefix[length];
 if(edges<minimumEdges||active<length*.13||active>length*.82)return null;
 return {...window,length,prefix,active};
}

function search(intervals,window,scale,threshold,limit=radius,minimum=4){
 const {start,length:count,prefix,active}=window;
 const spans=[];
 for(const [a,b] of intervals){
   const low=Math.round((a*scale-start)/step),high=Math.round((b*scale-start)/step);
   if(high<=-radius||low>=count+radius)continue;
   const previous=spans.at(-1);
   if(previous&&low<=previous[1])previous[1]=Math.max(previous[1],high);
   else if(high>low)spans.push([low,high]);
 }
 if(spans.length<minimum)return null;
 const scores=new Float32Array(radius*2+1).fill(-1);
 let best=-1,bestLag=0;
 for(let lag=-limit;lag<=limit;lag++){
   let visible=0,overlap=0,visibleSpans=0;
   for(const [low,high] of spans){
     const a=Math.max(0,low+lag),b=Math.min(count,high+lag);
     if(b<=a)continue;
     visible+=b-a;
     overlap+=prefix[b]-prefix[a];
     visibleSpans++;
   }
   if(visibleSpans<minimum||visible<count*.12||visible>count*.86)continue;
   const score=(overlap*count-visible*active)/Math.sqrt(visible*(count-visible)*active*(count-active));
   scores[lag+radius]=score;
   if(score>best){best=score;bestLag=lag;}
 }
 let second=-1;
 for(let i=0;i<scores.length;i++)if(Math.abs(i-radius-bestLag)>=9)second=Math.max(second,scores[i]);
 return {delay:bestLag*step,score:best,margin:best-second,
   strong:best>=threshold&&best-second>=.075&&Math.abs(bestLag)<limit,
   scores};
}

const pal=25/(24000/1001);
function speeds(audioRate,videoFps,subtitleFps){
 const candidates=[['identity',1]];
 if(videoFps>=20&&videoFps<=60&&subtitleFps>=20&&subtitleFps<=60)candidates.push(['edition-fps',subtitleFps/videoFps]);
 if(audioRate>=.94&&audioRate<=1.06)candidates.push(['audio-edition',1/audioRate],['inverse-audio-edition',audioRate]);
 candidates.push(['pal-to-film',pal],['film-to-pal',1/pal],['24-to-25',24/25],['25-to-24',25/24],
   ['24-to-ntsc',1001/1000],['ntsc-to-24',1000/1001]);
 return candidates.filter(([,scale],i)=>scale>=.94&&scale<=1.06&&
   candidates.findIndex(([,other])=>Math.abs(scale-other)<.00003)===i);
}

function evaluate(intervals,reference,{audioRate,videoFps,subtitleFps,duration}={}){
 const blocks=reference.map(prepareWindow);
 const hypotheses=[];
 const sorted=intervals.slice().sort((a,b)=>a[0]-b[0]);
 for(const [kind,scale] of speeds(audioRate,videoFps,subtitleFps)){
   const observed=blocks.map((block,index)=>block?search(sorted,block,scale,block.type==='edition-cues'?.52:.43):null);
   const strong=observed.map((item,index)=>item?.strong?index:-1).filter(index=>index!==-1);
   const tail=strong.filter(index=>index!==0);
   const distance=values=>Math.max(...values)-Math.min(...values);
   const leadingMismatch=tail.length===3&&distance(tail.map(index=>observed[index].delay))<=.55&&
     !observed[0]?.strong;
   const chosen=leadingMismatch?tail:strong;
   const shifts=chosen.map(index=>observed[index].delay);
   const delay=shifts.length?median(shifts):0;
   const span=chosen.length>1?blocks[chosen.at(-1)].start-blocks[chosen[0]].start:0;
   const residual=shifts.length?Math.max(...shifts.map(value=>Math.abs(value-delay))):null;
   const evidence=observed.map((value,index)=>value?{
     at:blocks[index].start,source:blocks[index].type,delay:value.delay,score:Math.round(value.score*1000)/1000,
     margin:Math.round(value.margin*1000)/1000,used:chosen.includes(index),
   }:null).filter(Boolean);
   const consistency=chosen.length>=3&&span>=Math.max(18,duration*.43)&&distance(shifts)<=.55;
   const confidence=chosen.length?chosen.reduce((sum,index)=>sum+observed[index].scores[Math.round(delay/step)+radius],0)/chosen.length:0;
   hypotheses.push({kind,scale,delay,confidence,evidence,residual,consistent:consistency,
     reason:leadingMismatch?'alternate-intro':consistency?null:strong.length>=3?'inconsistent-tracks':'insufficient-evidence'});
 }
 const ranked=hypotheses.filter(item=>item.consistent).sort((a,b)=>b.confidence-a.confidence||
   Number(b.kind==='edition-fps')-Number(a.kind==='edition-fps'));
 const strongest=ranked[0];
 const separates=(a,b)=>Math.max(Math.abs(a.delay-b.delay),Math.abs(a.delay-b.delay+(a.scale-b.scale)*duration))>.45;
 const identity=strongest&&ranked.find(item=>item.scale===1&&!separates(item,strongest)&&strongest.confidence-item.confidence<.055);
 const best=identity||strongest;
 const challenger=best&&ranked.find(item=>separates(item,best));
 if(!best||challenger&&best.confidence-challenger.confidence<.075){
   return {status:'uncertain',delay:0,scale:1,confidence:best?.confidence||0,evidence:best?.evidence||[],
     reason:challenger?'ambiguous':hypotheses.some(item=>item.reason==='inconsistent-tracks')?'edition-cuts':'insufficient-evidence',
     hypotheses};
 }
 const totalChange=Math.max(Math.abs(best.delay),Math.abs(best.delay+(best.scale-1)*duration));
 if(totalChange<.34)return {...best,status:'aligned',delay:0,scale:1,hypotheses};
 return {...best,status:'verified',hypotheses};
}

const timestamp=buffer=>buffer.toString('utf8');
function extract(options,index,start,length,kind,signal){
 const {ffmpeg,url}=options;
 const filters=kind==='voice'?['-vn','-sn','-dn','-ac','1','-ar','8000','-af','highpass=f=95,lowpass=f=3000','-f','s16le']:
   ['-vn','-an','-dn','-c:s','webvtt','-avoid_negative_ts','disabled','-f','webvtt'];
 return reads('subtitles',signal,()=>run(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-ss',String(start),
   ...(kind==='voice'?[]:['-copyts']),...(/^https?:\/\//i.test(url)?networkInput(url):[]),'-rw_timeout','5000000','-i',url,
   ...(kind==='voice'?['-t',String(length)]:['-to',String(start+length)]),'-map',`0:${index}`,...filters,'pipe:1'],signal,1_400_000));
}

async function readBlock(options,window,signal){
 if(Number.isInteger(options.referenceSubtitleIndex)){
   try{
     const result=await extract(options,options.referenceSubtitleIndex,window.start,window.length,'cues',signal);
     const activity=mask(cues(timestamp(result)),window);
     if(prepareWindow({...window,activity}))return {...window,activity,type:'edition-cues'};
   }catch{signal.throwIfAborted();}
 }
 if(!Number.isInteger(options.audioIndex)&&options.audioIndex!=='a:0')return window;
 const pcm=await extract(options,options.audioIndex,window.start,window.length,'voice',signal);
 return {...window,activity:voice(pcm,window),type:'voice-proxy'};
}

function localAlignment(intervals,window,minimumPerHalf=3){
 if(!window.activity)return null;
 const split=Math.floor(window.activity.length/2);
 const blocks=[window.activity.slice(0,split),window.activity.slice(split)].map((activity,index)=>
   prepareWindow({...window,activity,start:window.start+index*split*step}));
 const sorted=intervals.slice().sort((a,b)=>a[0]-b[0]);
 const whole=prepareWindow(window);
 const combined=whole&&search(sorted,whole,1,.55,120,minimumPerHalf*2);
 const matches=blocks.map(block=>block&&search(sorted,block,1,.53,120,minimumPerHalf));
 if(!combined?.strong||combined.margin<.10||!matches.every(match=>match?.strong&&match.margin>=.09)||
    matches.some(match=>Math.abs(match.delay-combined.delay)>.55)||
    Math.abs(matches[0].delay-matches[1].delay)>.55)return null;
 const delay=Math.round((matches[0].delay+matches[1].delay)*5)/10;
 return {status:Math.abs(delay)<.25?'aligned':'verified',delay:Math.abs(delay)<.25?0:delay,scale:1,
   confidence:Math.min(...matches.map(match=>match.score)),scope:'current-fragment',
   evidence:matches.map((match,index)=>({at:blocks[index].start,source:'voice-proxy',delay:match.delay,
     score:match.score,margin:match.margin,used:true})),integrity:intervals.length};
}

// Like the onset refinement in SubResync, use speech starts when translated
// captions have different lengths from the original phrases.
function alignSpeechStarts(intervals,{start,length,activity}){
 if(!activity)return null;
 const spoken=[];
 for(let i=1;i<activity.length-3;i++){
   if(activity[i]&&!activity[i-1]&&!activity[i-2]&&activity[i+1]&&activity[i+2])spoken.push(start+i*step);
 }
 if(spoken.length<4||spoken.length>length*1.1)return null;
 const starts=intervals.filter(([begin],i)=>!i||begin-intervals[i-1][1]>=.25)
   .map(([begin])=>begin).filter(begin=>begin>=start-12&&begin<=start+length+12);
 const evaluateDelay=delay=>{
   const expected=starts.map(begin=>begin+delay).filter(begin=>begin>start+.45&&begin<start+length-.45);
   if(expected.length<4||expected.length>spoken.length*2)return null;
   const matches=[];
   let cursor=0;
   for(const time of expected){
     while(cursor<spoken.length&&spoken[cursor]<time-.35)cursor++;
     if(cursor>=spoken.length)break;
     if(cursor+1<spoken.length&&Math.abs(spoken[cursor+1]-time)<Math.abs(spoken[cursor]-time))cursor++;
     const error=Math.abs(spoken[cursor]-time);
     if(error>.35)continue;
     matches.push({time:spoken[cursor++],error});
   }
   const front=matches.filter(match=>match.time<start+length/2).length;
   if(front<2||matches.length-front<2)return null;
   const sparse=matches.length===4;
   // Four distinct starts can suffice when every caption matches, the starts
   // cover both ends of the sample, and errors stay below two analysis frames.
   if(sparse&&(expected.length!==4||spoken.length>5||
      matches.at(-1).time-matches[0].time<length*.58||
      matches.some(match=>match.error>.2)))return null;
   const score=2*matches.reduce((total,t)=>total+1-t.error*.8,0)/(expected.length+spoken.length);
   return {delay,score,sparse};
 };
 const offsets=new Set();
 for(const time of spoken)for(const begin of starts){
   if(Math.abs(time-begin)<=12)offsets.add(Math.round((time-begin)/step));
 }
 const scores=[...offsets].map(offset=>evaluateDelay(offset*step)).filter(Boolean).sort((a,b)=>b.score-a.score);
 const best=scores[0],rival=best&&scores.find(candidate=>Math.abs(best.delay-candidate.delay)>=.65);
 if(!best||best.score<(best.sparse ? .80 : .65)||best.score-(rival?.score||0)<(best.sparse ? .22 : .15))return null;
 const delay=Math.abs(best.delay)<.25?0:best.delay;
 return {status:delay?'verified':'aligned',delay,scale:1,scope:'current-fragment',confidence:best.score,
   integrity:intervals.length,evidence:[{at:start,source:'speech-onsets',delay,score:best.score,used:true}]};
}

function matchGuideStarts(reference,candidates){
 const scores=[];
 for(let n=-300;n<=300;n++){
   const delay=n/10;
   let index=0;
   const matches=[];
   for(const [start,end] of reference){
     while(candidates[index]?.[0]+delay<start-.32)index++;
     let best;
     for(let i=index;i<candidates.length&&candidates[i][0]+delay<=start+.32;i++){
       const startError=Math.abs(candidates[i][0]+delay-start);
       const endError=Math.abs(candidates[i][1]+delay-end);
       if(endError>1.65)continue;
       const score=1-startError*.8-endError*.14;
       if(!best||score>best.score)best={index:i,start,score};
     }
     if(best){index=best.index+1;matches.push(best);}
   }
   const score=matches.reduce((sum,match)=>sum+match.score,0);
   scores.push({delay,score,matches});
 }
 scores.sort((a,b)=>b.score-a.score);
 const best=scores[0],rival=scores.find(item=>Math.abs(item.delay-best.delay)>=.7);
 const matches=best.matches;
 if(matches.length<5||matches.at(-1).start-matches[0].start<11||
    matches.length/reference.length<.58||best.score-(rival?.score||0)<1.15)return null;
 const halves=[matches.slice(0,Math.floor(matches.length/2)),matches.slice(Math.floor(matches.length/2))];
 return {delay:best.delay,confidence:best.score/matches.length,evidence:halves.map(items=>({
   at:items[0].start,delay:best.delay,score:items.reduce((sum,item)=>sum+item.score,0)/items.length,
   source:'embedded-guide',used:true}))};
}

function alignSubtitleGuide(text,guide,position){
 const candidates=cues(text).sort((a,b)=>a[0]-b[0]);
 const reference=guide.filter(cue=>Number.isFinite(cue.start)&&Number.isFinite(cue.end)&&
   cue.end>cue.start&&cue.end-cue.start<=18&&cue.start>=position-110&&cue.start<=position+18&&
   /\p{L}/u.test(speechText(cue.text||'')))
   .map(cue=>[cue.start,cue.end]).sort((a,b)=>a[0]-b[0]);
 if(candidates.length<8||reference.length<5)return null;
 const nearby=candidates.filter(([start,end])=>end>=reference[0][0]-31&&start<=reference.at(-1)[1]+31);
 const lastStart=reference.at(-1)[0];
 const currentLines=reference.filter(([start])=>start>=lastStart-29);
 const landmarks=(currentLines.length>=5?matchGuideStarts(currentLines,nearby):null)||
   (currentLines.length!==reference.length?matchGuideStarts(reference,nearby):null);
 if(landmarks&&landmarks.confidence>=.75){
   const delay=Math.abs(landmarks.delay)<.25?0:landmarks.delay;
   return {...landmarks,delay,status:delay?'verified':'aligned',scale:1,scope:'current-fragment',integrity:candidates.length};
 }
 if(reference.length<8)return null;
 const split=Math.floor(reference.length/2);
 const matches=[reference.slice(0,split),reference.slice(split)].map(lines=>{
   const start=Math.max(0,lines[0][0]-1),length=Math.min(65,lines.at(-1)[1]-start+1);
   const window={start,length,activity:mask(lines,{start,length})};
   const prepared=prepareWindow(window,6);
   const match=prepared&&search(candidates,prepared,1,.56,300,3);
   return match?.strong&&match.margin>=.12?{at:start,delay:match.delay,score:match.score,margin:match.margin,
     source:'embedded-guide',used:true}:null;
 });
 if(matches.some(match=>!match)||Math.abs(matches[0].delay-matches[1].delay)>.45)return null;
 const delay=Math.round(((matches[0].delay+matches[1].delay)/2)*10)/10;
 return {status:Math.abs(delay)<.25?'aligned':'verified',delay:Math.abs(delay)<.25?0:delay,scale:1,
   scope:'current-fragment',confidence:Math.min(...matches.map(match=>match.score)),integrity:candidates.length,evidence:matches};
}

function confirmRecentDelay(intervals,{start,activity},delay){
 if(!activity||!Number.isFinite(delay)||Math.abs(delay)>12)return null;
 const center=Math.round(delay/step);
 const half=Math.floor(activity.length/2);
 const slices=[activity.slice(0,half),activity.slice(half)];
 const matches=slices.map((slice,index)=>{
   const point=start+index*half*step;
   const block=prepareWindow({start:point,activity:slice},5);
   const hypothesis=block&&search(intervals,block,1,.48,120,2);
   const score=hypothesis?.scores[radius+center]??-1;
   return score>=.46&&hypothesis.score-score<=.075&&Math.abs(hypothesis.delay-delay)<=.4
     ?{at:point,delay,score,source:'verified-offset',used:true}:null;
 });
 if(matches.some(match=>!match)||Math.min(...matches.map(match=>match.score))<.49)return null;
 return {status:Math.abs(delay)<.25?'aligned':'verified',delay,scale:1,scope:'current-fragment',
   confidence:Math.min(...matches.map(match=>match.score)),integrity:intervals.length,evidence:matches};
}

async function listenForMatch({capture,analyze,relisten,signal,onPhase,retryAdvance=7}){
 onPhase('listening');
 let sample=await capture();
 signal.throwIfAborted();
 onPhase('matching');
 let result=await analyze(sample);
 if(relisten&&result.status==='uncertain'&&['no-dialogue','insufficient-evidence','sparse-dialogue','missing-local-cues'].includes(result.reason)){
   onPhase('listening');
   const next=await capture(sample.buffered?null:sample.start+sample.length+retryAdvance);
   signal.throwIfAborted();
   if(next){
     sample=next;
     onPhase('matching');
     result=await analyze(sample);
   }
 }
 return {sample,result};
}

async function sampleNearPosition(options){
 const {duration,position,audioIndex,signal}=options;
 if(!Number.isFinite(position)||!(duration>=15)||(!Number.isInteger(audioIndex)&&audioIndex!=='a:0'))return null;
 const length=Math.min(24,duration);
 const start=Math.floor(Math.max(0,Math.min(position-7,duration-length)));
 const task=AbortSignal.any([signal,AbortSignal.timeout(2300)]);
 try{
   const raw=await extract(options,audioIndex,start,length,'voice',task);
   if(raw.length<15*16000)return null;
   const actual=Math.floor(raw.length/1600)/10;
   return {start,length:actual,pcm:raw.subarray(0,Math.round(actual*16000)),buffered:true,decoded:true};
 }catch{signal.throwIfAborted();return null;}
}

function playbackVoice(options,{start,length,pcm}){
 const existing=playbackVoiceCache.get(pcm);
 if(existing?.signal===options.signal&&existing.vendor===options.enginesVendor&&
    existing.start===start&&existing.length===length&&existing.threaded===options.threadedVoice)return existing;
 // WASAPI returns the signal after the player's volume adjustment.
 let peak=0;
 for(let i=0;i+1<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
 const gain=peak>24?Math.min(64,10000/peak):1;
 const normalized=gain>1?Buffer.from(pcm):pcm;
 if(gain>1){
   for(let i=0;i+1<normalized.length;i+=2)normalized.writeInt16LE(Math.round(pcm.readInt16LE(i)*gain),i);
 }
 const activity=options.threadedVoice?
   require('./subtitle-voice-worker.cjs').playedVoice(normalized,{start,length},options.signal).catch(()=>{
     options.signal.throwIfAborted();
     return voice(normalized,{start,length});
   }):voice(normalized,{start,length});
 const detected=Promise.resolve().then(()=>require('./subtitle-engines.cjs')
   .detectPlaybackVoice(normalized,length,options.enginesVendor,options.signal));
 // Capture and caption extraction can finish in either order.
 detected.catch(()=>{});
 Promise.resolve(activity).catch(()=>{});
 const sample={normalized,activity,detected,peak,start,length,signal:options.signal,
   vendor:options.enginesVendor,threaded:options.threadedVoice};
 playbackVoiceCache.set(pcm,sample);
 return sample;
}

async function alignPlayback(options,sample){
 const {start,length}=sample;
 const readCaptions=async()=>{
   if(typeof options.text==='string')return options.text;
   if(Array.isArray(options.embedded)){
     const nearby=options.embedded.filter(line=>Number.isFinite(line.start)&&Number.isFinite(line.end)&&
       line.end>line.start&&line.end-line.start<=18&&line.end>start-12&&line.start<start+length+12)
       .map(line=>({...line,text:speechText(String(line.text||''))})).filter(line=>/\p{L}/u.test(line.text));
     if(nearby.length>=4&&nearby.at(-1).end-nearby[0].start>=length*.55)return nearby;
   }
   const from=Math.max(0,start-12);
   const end=Math.min(options.duration,start+length+12);
   if(end<=from||!Number.isInteger(options.subtitleIndex))return null;
   const signal=AbortSignal.any([options.signal,AbortSignal.timeout(5000)]);
   try{
     return timestamp(await extract(options,options.subtitleIndex,from,end-from,'cues',signal));
   }catch{
     options.signal.throwIfAborted();
     return null;
   }
 };
 // Start the caption read while the voice worker analyzes the audio already captured.
 const {normalized,activity:voiceActivity,detected,peak}=playbackVoice(options,sample);
 const [captions,activity,detector]=await Promise.all([readCaptions(),voiceActivity,detected]);
 const speechActivity=detector?.activity;
 if(!activity&&!speechActivity&&!options.enginesVendor)return {status:'uncertain',reason:'no-dialogue'};
 if(captions===null)return {status:'uncertain',reason:'missing-captions'};
 const dialogue=Array.isArray(captions)?captions:dialogueCues(captions);
 const lines=dialogue.map(({start,end})=>[start,end]).sort((a,b)=>a[0]-b[0]);
 const window={start,length,activity};
 const local=activity&&localAlignment(lines,window,2);
 const nearby=lines.filter(([a,b])=>a<start+length+12&&b>start-12).length;
 const diagnostics={sampleSeconds:length,nearbyCues:nearby};
 const voiceSupport=detector?.support??activity;
 const accumulated=voiceSupport&&options.collectDialogue?.(lines,{start,activity:voiceSupport},typeof options.text==="string");
 const progressive=accumulated?.status?accumulated:detector&&compareDialogue(lines,{...window,activity:detector.support});
 if(progressive?.status&&(!local||Math.abs(local.delay-progressive.delay)<.55)){
   return {...progressive,integrity:lines.length,evidence:progressive.evidence.map(anchor=>({...anchor,source:progressive.strategy==='accumulated-dialogue'?'accumulated-dialogue':'webrtc-dialogue'}))};
 }
 if(progressive?.confidenceState==='ambiguous')return {
   ...progressive,status:'uncertain',reason:'ambiguous',integrity:lines.length,
 };
 if(nearby<3)return {status:'uncertain',reason:'missing-local-cues',...diagnostics,integrity:lines.length};
 if(local&&(!options.transcribePlayback||options.preferFast&&local.confidence>=.62)){
   return {...local,...diagnostics,evidence:local.evidence.map(item=>({...item,source:'playback-loopback'}))};
 }
 const engine=require('./subtitle-engines.cjs');
 const webrtc=speechActivity&&{...window,activity:speechActivity};
 const speech=webrtc&&localAlignment(lines,webrtc,2);
 if(speech&&speech.confidence>=.68&&(!local||Math.abs(local.delay-speech.delay)<.55)){
   return {...speech,...diagnostics,evidence:speech.evidence.map(item=>({...item,source:'webrtc-dialogue'}))};
 }
 const known=webrtc&&confirmRecentDelay(lines,webrtc,options.recentDelay);
 if(known&&(!speech||Math.abs(speech.delay-known.delay)<.55)&&(!local||Math.abs(local.delay-known.delay)<.55))return {...known,...diagnostics};
 const onsets=webrtc&&alignSpeechStarts(lines,webrtc);
 const pitchOnsets=onsets&&activity&&alignSpeechStarts(lines,window);
 if(onsets&&pitchOnsets&&Math.abs(onsets.delay-pitchOnsets.delay)<=.3&&
    (!local||Math.abs(local.delay-onsets.delay)<.55)&&(!speech||Math.abs(speech.delay-onsets.delay)<.55)){
   return {...onsets,...diagnostics};
 }
 if(peak<=24&&!activity&&(!speechActivity||!speechActivity.some(Boolean))){
   return {status:'uncertain',reason:'no-dialogue',confidenceState:'insufficient-evidence',...diagnostics,integrity:lines.length};
 }
 const engines=options.enginesVendor?engine.playbackEvidence({
   pcm:normalized,start,length,lines,vendor:options.enginesVendor,ffmpeg:options.ffmpeg,signal:options.signal,
 }).catch(()=>({suggestions:[]})):Promise.resolve({suggestions:[]});
 const transcription=options.transcribePlayback?.({start,pcm:normalized});
 const [engineEvidence,transcript]=await Promise.all([engines,transcription]);
 options.signal.throwIfAborted();

 const prepared=activity&&prepareWindow(window,6);
 const speechPrepared=webrtc&&prepareWindow(webrtc,6);
 const match=prepared&&search(lines,prepared,1,.62,120,3);
 const speechMatch=speechPrepared&&search(lines,speechPrepared,1,.54,120,3);
 const score=(peak,delay)=>peak?.scores[radius+Math.round(delay/step)]??-1;
 const supports=(peak,delay,minimum,slack)=>score(peak,delay)>=minimum&&score(peak,delay)>=peak.score-slack;
 const {suggestions}=engineEvidence;
 const agreement=suggestions.length===2&&Math.abs(suggestions[0].delay-suggestions[1].delay)<=.45;
 if(transcript){
   const verified=require('./speech-sync.cjs').mapSpeech(dialogue,transcript);
   if(verified&&(supports(match,verified.delay,.5,.15)||supports(speechMatch,verified.delay,.5,.15))&&
      (!agreement||suggestions.every(item=>Math.abs(item.delay-verified.delay)<=.65)))return {...verified,...diagnostics};
 }
 const agreed=suggestions.filter(item=>supports(match,item.delay,.55,.07)||supports(speechMatch,item.delay,.52,.07))
   .sort((a,b)=>Math.max(score(match,b.delay),score(speechMatch,b.delay))-Math.max(score(match,a.delay),score(speechMatch,a.delay)));
 if(agreement&&agreed.length){
   const chosen=agreed[0];
   const delay=Math.abs(chosen.delay)<.25?0:Math.round(chosen.delay*100)/100;
   return {status:delay?'verified':'aligned',delay,scale:1,scope:'current-fragment',...diagnostics,
     confidence:Math.max(score(match,chosen.delay),score(speechMatch,chosen.delay)),integrity:lines.length,
     evidence:suggestions.map(item=>({at:start,...item,used:true}))};
 }
 if(local)return {...local,...diagnostics,evidence:local.evidence.map(item=>({...item,source:'playback-loopback'}))};

 // WebRTC can isolate speech in scenes where music masks the pitch estimator.
 // Require independent confirmation from LAPSE or agreement in both halves.
 const lapse=suggestions.find(item=>item.source==='lapse');
 if(speech&&(!lapse||Math.abs(lapse.delay-speech.delay)<=.65)){
   return {...speech,...diagnostics,evidence:speech.evidence.map(item=>({...item,source:'webrtc-dialogue'}))};
 }
 if(lapse&&speechMatch?.strong&&speechMatch.margin>=.12&&supports(speechMatch,lapse.delay,.54,.07)){
   const delay=Math.abs(lapse.delay)<.25?0:Math.round(lapse.delay*100)/100;
   return {status:delay?'verified':'aligned',delay,scale:1,scope:'current-fragment',...diagnostics,
     confidence:score(speechMatch,lapse.delay),integrity:lines.length,
     evidence:[{at:start,...lapse,used:true},{at:start,source:'webrtc-dialogue',delay:speechMatch.delay,used:true}]};
 }
 if(onsets&&(!lapse||Math.abs(lapse.delay-onsets.delay)<=.65)&&
    (!match?.strong||Math.abs(match.delay-onsets.delay)<=.65))return {...onsets,...diagnostics};
 if(match?.strong&&match.margin>=.13){
   const delay=Math.abs(match.delay)<.25?0:match.delay;
   return {status:delay?'verified':'aligned',delay,scale:1,scope:'current-fragment',...diagnostics,
     confidence:match.score,integrity:lines.length,
     evidence:[{at:start,delay:match.delay,score:match.score,margin:match.margin,source:'playback-loopback',used:true}]};
 }
 return {status:'uncertain',reason:!prepared&&!speechPrepared?'no-dialogue':nearby<=5?'sparse-dialogue':'insufficient-evidence',
   ...diagnostics,integrity:lines.length};
}

async function pairedSample({ffmpeg,url,audioIndex,subtitleIndex},start,length,signal){
 const folder=await fs.mkdtemp(path.join(tmpdir(),'prisma-subtitle-sample-'));
 const captionFile=path.join(folder,'captions.vtt');
 try{
   const end=String(start+length);
   const pcm=await reads('subtitles',signal,()=>run(ffmpeg,['-v','error','-nostdin',
     '-ss',String(start),'-copyts',...(/^https?:\/\//i.test(url)?networkInput(url):[]),'-rw_timeout','5000000','-i',url,
     '-to',end,'-map',`0:${audioIndex}`,'-vn','-sn','-dn','-ac','1','-ar','8000',
     '-af','highpass=f=95,lowpass=f=3000','-f','s16le','pipe:1',
     '-to',end,'-map',`0:${subtitleIndex}`,'-vn','-an','-dn','-c:s','webvtt','-avoid_negative_ts','disabled',captionFile],signal,1_400_000));
   if((await fs.stat(captionFile)).size>1_500_000)return null;
   return {pcm,text:await fs.readFile(captionFile,'utf8')};
 }finally{
   await fs.unlink(captionFile).catch(()=>{});
   await fs.rmdir(folder).catch(()=>{});
 }
}

async function nearPlayback(options){
 const {duration,position,subtitleIndex,text,audioIndex,signal}=options;
 if(!(duration>=30)||!Number.isFinite(position)||
    (!Number.isInteger(audioIndex)&&audioIndex!=='a:0'))return null;
 if(options.subtitleFps>0&&options.videoFps>0&&Math.abs(options.subtitleFps/options.videoFps-1)>.005)return null;
 const length=Math.min(38,duration);
 const start=Math.max(0,Math.min(Math.floor(position)-5,duration-length));
 const task=AbortSignal.any([signal,AbortSignal.timeout(2800)]);
 try{
   if(typeof text!=='string'&&Number.isInteger(subtitleIndex)){
     try{
       const earliest=Math.max(0,start-8);
       const excerpt=await pairedSample(options,earliest,Math.min(duration,start+length+8)-earliest,task);
       if(excerpt){
         const span=Math.floor(excerpt.pcm.length/1600)/10;
         const window={start:earliest,length:span};
         const match=span>=22&&localAlignment(cues(excerpt.text),{...window,activity:voice(excerpt.pcm,window)});
         if(match)return {...match,evidence:match.evidence.map(item=>({...item,source:'paired-demux'}))};
       }
     }catch{task.throwIfAborted();}
   }
   const [pcm,lines]=await Promise.all([
     extract(options,audioIndex,start,length,'voice',task),
     typeof text==='string'?Promise.resolve(cues(text)):Number.isInteger(subtitleIndex)?
       extract(options,subtitleIndex,Math.max(0,start-12),Math.min(duration,start+length+12)-Math.max(0,start-12),'cues',task)
         .then(buffer=>cues(timestamp(buffer))):Promise.resolve([]),
   ]);
   task.throwIfAborted();
   const window={start,length};
   return localAlignment(lines,{...window,activity:voice(pcm,window)});
 }catch{
   signal.throwIfAborted();
   return null;
 }
}

async function reference(options){
 const {signal,duration,url,audioIndex,referenceSubtitleIndex,edition,store}=options;
 const identity=JSON.stringify([edition||url,duration,audioIndex,referenceSubtitleIndex]);
 const stableKey=edition&&store?'subtitle-reference-v1:'+digest(identity):null;
 const key=digest(identity);
 const wanted=windows(duration);
 const known=referenceCache.get(key);
 if(known&&known.expires>Date.now())return known.blocks;
 if(stableKey&&wanted.length){
   const saved=store.get(stableKey);
   if(Array.isArray(saved)&&saved.length===wanted.length){
     const blocks=wanted.map((window,index)=>{
       const item=saved[index];
       const activity=typeof item?.mask==='string'&&item.mask.length<1024?
         Buffer.from(item.mask,'base64'):null;
       return activity?.length===Math.floor(window.length/step)&&
         (item.type==='edition-cues'||item.type==='voice-proxy')?{...window,activity,type:item.type}:null;
     });
     if(blocks.every(Boolean))return blocks;
   }
 }
 const blocks=await Promise.all(wanted.map(window=>readBlock(options,window,signal).catch(()=>{
   signal.throwIfAborted();
   return window;
 })));
 signal.throwIfAborted();
 if(blocks.filter(block=>block.activity).length>=3){
   if(referenceCache.size>=24)referenceCache.delete(referenceCache.keys().next().value);
   referenceCache.set(key,{blocks,expires:Date.now()+300000});
 }
 if(stableKey&&blocks.length&&blocks.every(prepareWindow)){
   store.put(stableKey,blocks.map(block=>({mask:Buffer.from(block.activity).toString('base64'),type:block.type})),
     7*24*60*60*1000);
 }
 return blocks;
}

async function embeddedCues(options){
 const {subtitleIndex,duration,signal}=options;
 const ranges=windows(duration).map(({start,length})=>[
   Math.max(0,start/1.06-60),Math.min(duration,(start+length)/.94+60),
 ]);
 const merged=[];
 for(const [start,end] of ranges){
   const last=merged.at(-1);
   // Keep extraction bounded even when adjacent probes overlap.
   if(last&&last[1]>=start&&end-last[0]<=240)last[1]=end;
   else merged.push([start,end]);
 }
 const groups=await Promise.allSettled(merged.map(async ([start,end])=>
   cues(timestamp(await extract(options,subtitleIndex,start,end-start,'cues',signal)))));
 signal.throwIfAborted();
 const available=groups.flatMap(group=>group.status==='fulfilled'?[group.value]:[]);
 if(!available.length&&groups[0]?.status==='rejected')throw groups[0].reason;
 const unique=new Map(available.flat().map(pair=>[pair.join(':'),pair]));
 return [...unique.values()];
}

const digest=text=>createHash('sha256').update(text).digest('hex');
function playbackHint({edition,audioIndex,subtitleIndex,text,store}){
 const subtitle=typeof text==='string'?digest(text):Number.isInteger(subtitleIndex)?'embedded:'+subtitleIndex:null;
 if(!edition||!Number.isInteger(audioIndex)||!subtitle||!store)return;
 const key='subtitle-playback-hint:'+digest(JSON.stringify([edition,audioIndex,subtitle]));
 return {
   get delay(){
     const value=store.get(key)?.delay;
     return Number.isFinite(value)&&Math.abs(value)<=12?value:undefined;
   },
   remember(result){
     if(['aligned','verified'].includes(result?.status)&&result.scale===1&&result.confidence>=.62&&
        !['provisional','edition-mismatch'].includes(result.confidenceState)&&
        Number.isFinite(result.delay)&&Math.abs(result.delay)<=12)
       store.put(key,{delay:result.delay},14*24*60*60*1000);
   },
 };
}
async function analyze(options){
 const {signal,text,store,edition,subtitleIndex,audioIndex,referenceSubtitleIndex}=options;
 signal.throwIfAborted();
 const fingerprint=typeof text==='string'?digest(text):Number.isInteger(subtitleIndex)?'embedded:'+subtitleIndex:null;
 const key=edition&&fingerprint?'subs6:'+digest(JSON.stringify([edition,fingerprint,audioIndex,referenceSubtitleIndex,options.subtitleFps??null])):null;
 const cached=key&&store?.get(key);
 if(cached)return {...cached,cached:true};
 const started=performance.now();
 const local=options.near?await nearPlayback(options):null;
 if(local)return {...local,ms:Math.round(performance.now()-started)};
 const distributed=AbortSignal.any([signal,AbortSignal.timeout(options.near?12000:22000)]);
 let intervals=[],blocks=[],missing=false;
 try{
   intervals=typeof text==='string'?cues(text):await embeddedCues({...options,signal:distributed});
   if(intervals.length>=8)blocks=await reference({...options,signal:distributed});
 }catch{signal.throwIfAborted();missing=true;}
 const result=evaluate(intervals,blocks,options);
 if(result.status==='uncertain'&&(missing||intervals.length>=8&&!blocks.some(block=>block.activity)))result.reason='missing-samples';
 signal.throwIfAborted();
 if(result.status==='uncertain'&&options.speech&&(typeof text==='string'||Number.isInteger(subtitleIndex))&&Number.isFinite(options.position)&&options.duration>=30){
   const task=AbortSignal.any([signal,AbortSignal.timeout(9000)]);
   const length=Math.min(32,options.duration),start=Math.max(0,Math.min(options.position-6,options.duration-length));
   try{
     const speech=require('./speech-sync.cjs');
     const cueStart=Math.max(0,start-12);
     const [spoken,captionText]=await Promise.all([
       speech.recognize({...options.speech,ffmpeg:options.ffmpeg,url:options.url,
         index:options.audioIndex,start,length,signal:task}),
       typeof text==='string'?text:extract(options,subtitleIndex,cueStart,
         Math.min(options.duration,start+length+12)-cueStart,'cues',task).then(timestamp),
     ]);
     const correction=speech.mapSpeech(dialogueCues(captionText),spoken);
     if(correction)return {...correction,ms:Math.round(performance.now()-started)};
   }catch{signal.throwIfAborted();}
 }

 result.ms=Math.round(performance.now()-started);
 result.integrity=intervals.length;
 if(key&&result.status!=='uncertain'){
   const {hypotheses,...verified}=result;
   store?.put(key,verified,14*24*60*60*1000);
 }
 return result;
}

module.exports={analyze,playbackHint,alignSubtitleGuide,alignPlayback,alignSpeechStarts,confirmRecentDelay,listenForMatch,sampleNearPosition,cues,evaluate,localAlignment,mask,voice,windows};
