const fs=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {run,networkInput}=require('./media-process.cjs');

const words=text=>new Set(text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').match(/[\p{L}\p{N}]+/gu)||[]);

function mapSpeech(cues,transcript){
 const pairs=[];
 for(const spoken of transcript){
   const a=words(spoken.text);
   if(a.size<4)continue;
   const ranked=cues.filter(cue=>Math.abs(cue.start-spoken.start)<=12).map(cue=>{
     const b=words(cue.text);
     const hits=[...a].filter(word=>b.has(word)).length;
     return {cue,score:hits>=4?2*hits/(a.size+b.size):0};
   }).sort((a,b)=>b.score-a.score);
   const best=ranked[0];
   if(!best||best.score<.79||best.score-(ranked[1]?.score||0)<.13)continue;
   if(pairs.some(pair=>pair.cue===best.cue))continue;
   pairs.push({cue:best.cue,at:spoken.start,delay:spoken.start-best.cue.start,score:best.score});
 }
 if(pairs.length<3||pairs.at(-1).at-pairs[0].at<9)return null;
 const ordered=pairs.map(pair=>pair.delay).sort((a,b)=>a-b);
 const middle=ordered[Math.floor(ordered.length/2)];
 const agreeing=pairs.filter(pair=>Math.abs(pair.delay-middle)<=.45);
 if(agreeing.length<3||agreeing.length/pairs.length<.8||agreeing.at(-1).at-agreeing[0].at<9)return null;
 const delay=Math.abs(middle)<.25?0:Math.round(middle*10)/10;
 return {status:delay?'verified':'aligned',delay,scale:1,scope:'current-fragment',
   confidence:Math.min(...agreeing.map(pair=>pair.score)),
   evidence:agreeing.map(pair=>({at:pair.at,source:'transcribed-dialogue',delay:pair.delay,score:pair.score,used:true})),
   integrity:cues.length};
}

async function recognize({ffmpeg,url,index,start,length,language,executable,model,signal}){
 return transcribe({start,language,executable,model,signal},audio=>
   run(ffmpeg,['-v','error','-nostdin','-ss',String(start),
     ...(/^https?:\/\//.test(url)?networkInput(url):[]),'-i',url,'-map',`0:${index}`,
     '-vn','-sn','-dn','-t',String(length),'-ar','16000','-ac','1','-c:a','pcm_s16le','-f','wav',audio],signal));
}

function recognizePlayback({pcm,start,language,executable,model,signal}){
 const wav=Buffer.alloc(44+pcm.length*2);
 wav.write('RIFF',0); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(16000,24); wav.writeUInt32LE(32000,28);
 wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36);
 wav.writeUInt32LE(wav.length-44,40);
 for(let i=0;i<pcm.length;i+=2){
   const value=pcm.readInt16LE(i);
   const next=i+2<pcm.length?pcm.readInt16LE(i+2):value;
   wav.writeInt16LE(value,44+i*2);
   wav.writeInt16LE(Math.round((value+next)/2),46+i*2);
 }
 return transcribe({start,language,executable,model,signal},audio=>fs.writeFile(audio,wav,{signal}));
}

async function transcribe({start,language,executable,model,signal},writeAudio){
 const dir=await fs.mkdtemp(path.join(tmpdir(),'prisma-dialogue-'));
 const audio=path.join(dir,'capture.wav'),output=path.join(dir,'segments');
 try{
   signal.throwIfAborted();
   await writeAudio(audio);
   if((await fs.stat(audio)).size<16000)return [];
   // The model is loaded only on this fallback path. Transcripts stay local.
   await run(executable,['-m',model,'-f',audio,'-l',language,'-t','2','-ng','-nf',
     '-ml','62','-sow','-oj','-of',output],signal,256*1024);
   const json=JSON.parse(await fs.readFile(output+'.json','utf-8'));
   return (json.transcription||[]).flatMap(segment=>typeof segment.text==='string'&&
     Number.isFinite(segment.offsets?.from)?[{start:start+segment.offsets.from/1000,text:segment.text}]:[]);
 }finally{
   await Promise.all([audio,output+'.json'].map(file=>fs.unlink(file).catch(()=>{})));
   await fs.rmdir(dir).catch(()=>{});
 }
}

module.exports={recognize,recognizePlayback,mapSpeech};
