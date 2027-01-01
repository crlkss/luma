function audioCandidates(sources,exclude,limit){
 const seen=new Set();
 const candidates=[];
 for(const source of sources.slice(0,64)){
   const hints={quality:Number.isFinite(source?.quality)?source.quality:undefined,
     seeders:Number.isFinite(source?.seeders)?Math.max(0,source.seeders):undefined,
     audioScore:Number.isFinite(source?.audioScore)?Math.max(0,Math.min(3,source.audioScore)):0,
     edition:typeof source?.edition==='string'&&/^[a-z0-9_.-]{1,40}$/i.test(source.edition)?source.edition:undefined};
   if(['http','hls','dash'].includes(source?.kind)){
     try{
       const url=new URL(source.url);
       if(!['http:','https:'].includes(url.protocol)||url.username||url.password||source.url.length>8000||seen.has(donorFileKey(source)))continue;
       seen.add(donorFileKey(source));candidates.push({id:source.id,kind:source.kind,url:source.url,http:source.http,filename:source.filename,...hints});
       if(candidates.length===limit)break;
     }catch{}
     continue;
   }
   const hash=String(source?.infoHash||'').toLowerCase();
   const key=donorFileKey(source);
   if(source?.kind!=='torrent'||!/^[a-f0-9]{40}$/.test(hash)||hash===String(exclude||'').toLowerCase()||seen.has(key))continue;
   seen.add(key);
   candidates.push({kind:'torrent',infoHash:hash,...hints,
     episodePack:source.episodePack===true,
     episodeNumbering:source.episodeNumbering,
     fileIdx:Number.isInteger(source.fileIdx)&&source.fileIdx>=0?source.fileIdx:undefined,
     filename:typeof source.filename==='string'?source.filename.slice(0,500):undefined,
     ...(typeof source.name==='string'?{name:source.name.slice(0,500)}:{}),
     trackers:(Array.isArray(source.trackers)?source.trackers:[]).slice(0,20).filter(tracker=>
       typeof tracker==='string'&&tracker.length<500&&/^(?:tracker:)?(?:https?|udp|wss?):\/\//i.test(tracker))});
   if(candidates.length===limit)break;
 }
 return candidates;
}

const validAudioLanguage=language=>typeof language==='string'&&language!=='und'&&/^(?:[a-z]{2,3}|es-ES|es-419)$/.test(language);
function donorFileKey(source){
 if(source?.kind!=='torrent')return require('./http-source.cjs').identity(source)||'';
 return JSON.stringify([String(source?.infoHash||'').toLowerCase(),
   Number.isInteger(source?.fileIdx)?source.fileIdx:null,
   typeof source?.filename==='string'?source.filename.replace(/\\/g,'/').toLowerCase():null]);
}

module.exports={audioCandidates,donorFileKey};
