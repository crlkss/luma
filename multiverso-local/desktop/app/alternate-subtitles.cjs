const {inspect,inspectNetwork,run,tag,networkInput}=require('./alternate-audio.cjs');
const {trackLanguage,trackLanguagePriority,matchesTrackLanguage}=require('./track-language.cjs');

const textCodecs=/^(?:ass|ssa|subrip|srt|webvtt|mov_text|text)$/i;
const cache=new Map();
exports.hasLanguage=(metadata,language)=>metadata.streams?.some(track=>track.codec_type==='subtitle'&&!track.disposition?.forced&&
  matchesTrackLanguage(language,trackLanguage(tag(track,'language'),tag(track,'title'))));

exports.collect=async function collect({ffprobe,ffmpeg,url,languages,duration,signal,limit=2,metadata}){
 metadata??=await inspect(ffprobe,url,signal);
 const remote=/^https?:\/\//i.test(url);
 if(remote&&metadata.streams?.some(track=>track.codec_type==='subtitle'&&!track.codec_name))
   metadata=await inspectNetwork(ffprobe,url,undefined,signal);
 const length=Number(metadata.format?.duration);
 // Credits can differ between releases. Duration alone is only a filter.
 if(Number.isFinite(duration)&&Number.isFinite(length)&&Math.abs(length-duration)>Math.max(45,duration*.02))return [];
 const matches=new Map();
 for(const track of metadata.streams||[]){
   if(track.codec_type!=='subtitle'||!Number.isInteger(track.index)||!textCodecs.test(track.codec_name)||
     track.disposition?.forced||track.disposition?.comment)continue;
   const language=trackLanguage(tag(track,'language'),tag(track,'title'));
   const requested=languages.some(code=>matchesTrackLanguage(code,language));
   if(!requested||matches.get(language)&&(!matches.get(language).disposition?.hearing_impaired||track.disposition?.hearing_impaired))continue;
   matches.set(language,track);
 }
 const priority=language=>Math.max(...languages.map(code=>trackLanguagePriority(code,language)));
 const ordered=[...matches].sort(([a],[b])=>priority(b)-priority(a));
 const result=[];
 for(const [language,track] of ordered.slice(0,limit)){
   signal.throwIfAborted();
   const key=url+':'+track.index;
   let text=cache.get(key);
   if(!text){
     try{
       const output=await run(ffmpeg,['-hide_banner','-loglevel','error','-nostdin',...(remote?networkInput(url):[]),
         '-rw_timeout','5000000','-i',url,'-map',`0:${track.index}`,'-vn','-an','-dn','-c:s','webvtt','-f','webvtt','pipe:1'],
         AbortSignal.any([signal,AbortSignal.timeout(13_000)]),1_000_000);
       text=output.toString('utf8');
       if(!text.startsWith('WEBVTT')||(text.match(/-->/g)||[]).length<5)continue;
       if(cache.size>=24)cache.delete(cache.keys().next().value);
       cache.set(key,text);
     }catch{signal.throwIfAborted();continue;}
   }
   result.push({language,text});
 }
 return result;
};

function stamp(value){
 const seconds=value.split(':').reduce((total,part)=>total*60+Number(part),0);
 return Math.round(seconds*1000);
}
exports.collectAligned=async function collectAligned(donor,reference){
 const tracks=await exports.collect(donor);
 for(const track of tracks){
   const alignment=await require('./subtitle-sync.cjs').analyze({...reference,text:track.text});
   if(alignment.status!=='uncertain')return {...track,alignment,
     text:exports.transform(track.text,alignment.scale,alignment.delay)};
 }
 return null;
};
function format(ms){
 return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':')+
   '.'+String(ms%1000).padStart(3,'0');
}
exports.transform=(text,scale,offset)=>text.replace(/^((?:\d{2,}:)?\d{2}:\d{2}\.\d{3})([ \t]+-->[ \t]+)((?:\d{2,}:)?\d{2}:\d{2}\.\d{3})/gm,
 (_,start,arrow,end)=>{
   const from=Math.max(0,Math.round(stamp(start)*scale+offset*1000));
   return format(from)+arrow+format(Math.max(from+1,Math.round(stamp(end)*scale+offset*1000)));
 });
