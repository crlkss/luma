const {createHash}=require('node:crypto');
const {trackLanguage,matchesTrackLanguage}=require('./track-language.cjs');
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const hour=3600000;
const compatible=(wanted,detected,exact)=>wanted===detected||!exact&&matchesTrackLanguage(wanted,detected);
const validHash=hash=>typeof hash==='string'&&/^[a-f0-9]{40}$/i.test(hash);

function open(store,scope,verifiedHttp=()=>null){
 const key=(type,...parts)=>'audio:'+type+':'+digest(parts);
 const scopeId=[scope.mediaId,scope.season,scope.episode];
 const candidate=source=>source.kind==='torrent'||validHash(source.infoHash)?
   [source.infoHash,source.fileIdx,source.filename,...scopeId]:
   [require('./http-source.cjs').identity(source),...scopeId];
 const identity=(source,url)=>{
   if(!validHash(source.infoHash)){
     const key=verifiedHttp(url);
     return /^[a-f0-9]{64}$/i.test(key||"")?["http-verified",key]:null;
   }
   try{
     const index=new URL(url).searchParams.get('index');
     if(!/^[1-9]\d*$/.test(index||''))return null;
     return [source.infoHash.toLowerCase(),Number(index)-1];
   }catch{return null;}
 };
 const contents=source=>{
   const file=store.get(key('candidate',...candidate(source)))?.file;
   return file&&store.get(key('file',...file));
 };
 const failure=source=>store.get(key('failure',...candidate(source)));
 const history=source=>store.get(key('history',...candidate(source)));
 return {
   contents,failure,history,identity,
   trackKnown(source,language,exact){
     const entry=contents(source);
     return entry&&entry.languages.some(code=>compatible(language,code,exact));
   },
   remember(source,file,metadata,edition){
     if(!file||file[0]==="http-verified")return;
     const audio=metadata.streams.filter(track=>track.codec_type==='audio'&&Number.isInteger(track.index)&&!track.disposition?.comment&&!track.disposition?.visual_impaired);
     if(!audio.length)return;
     const languages=[...new Set(audio.map(track=>{
       const tags=Object.fromEntries(Object.entries(track.tags||{}).map(([key,value])=>[key.toLowerCase(),value]));
       return trackLanguage(tags.language,tags.title);
     }))];
     // An unclassified track is insufficient evidence for a negative cache hit.
     if(languages.includes('und'))return;
     store.put(key('file',...file),{languages,duration:Number(metadata.format?.duration)||null,edition},24*hour*14);
     store.put(key('candidate',...candidate(source)),{file},24*hour*14);
   },
   failed(source,reason,ms){
     if(!['no-peers','resolve-failed','probe-failed','connection-failed','timeout','incomplete-response'].includes(reason))return;
     const old=failure(source);
     store.put(key('failure',...candidate(source)),{reason,count:(old?.count||0)+1,ms},reason==='no-peers'?15000:30000);
     const previous=history(source);
     store.put(key('history',...candidate(source)),{...previous,failures:(previous?.failures||0)+1},7*24*hour);
   },
   succeeded(source,ms){
     const old=history(source);
     store.put(key('history',...candidate(source)),{...old,ms:old?.ms>0?Math.round((old.ms+ms)/2):ms,count:(old?.count||0)+1},7*24*hour);
     store.put(key('failure',...candidate(source)),null,1);
   },
   alignment(reference,file,language,exact){
     if(!reference||!file)return null;
     return store.get(key('v3-alignment',reference,file,language,exact));
   },
   aligned(reference,file,language,exact,match){
     if(!reference||!file)return;
     const {index,rate,audioCount,audioOrdinal,delay,language:code,confidence,evidence}=match;
     store.put(key('v3-alignment',reference,file,language,exact),{index,rate,audioCount,audioOrdinal,delay,language:code,confidence,evidence},14*24*hour);
   },
 };
}
module.exports={open};
