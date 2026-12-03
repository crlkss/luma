const {trackLanguage,trackLanguagePriority}=require('./track-language.cjs');

function alternatives(text){
 const entries=[];
 for(const line of text.split(/\r?\n/)){
   if(!line.startsWith('#EXT-X-MEDIA:'))continue;
   const attributes=Object.fromEntries(Array.from(line.slice(13).matchAll(/(?:^|,)([A-Z0-9-]+)=("[^"]*"|[^,]*)/g),
     ([,name,value])=>[name,value.replace(/^"|"$/g,'')]));
   if(attributes.TYPE!=='AUDIO'||!attributes.URI||!attributes.LANGUAGE)continue;
   const language=trackLanguage(attributes.LANGUAGE,attributes.NAME);
   if(language!=='und')entries.push({url:attributes.URI,language});
 }
 return entries.slice(0,20);
}

function segmentAt(text,position){
 if(!text.includes('#EXT-X-ENDLIST')||/^#EXT-X-(?:KEY|MAP|BYTERANGE|DISCONTINUITY)(?::|\r?$)/m.test(text))return null;
 let start=0,length=0;
 for(const line of text.split(/\r?\n/)){
   if(line.startsWith('#EXTINF:'))length=Number(line.slice(8).split(',')[0]);
   else if(line&&!line.startsWith('#')&&Number.isFinite(length)&&length>0){
     if(position>=start&&position<start+length)return line;
     start+=length;length=0;
   }
 }
 return null;
}

function choose(entries,language){
 return entries.map(entry=>({entry,score:trackLanguagePriority(language,entry.language)}))
   .filter(item=>item.score>0).sort((a,b)=>b.score-a.score)[0]?.entry;
}

module.exports={alternatives,choose,segmentAt};
