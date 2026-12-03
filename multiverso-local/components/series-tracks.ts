import { trackLanguage, matchesTrackLanguage } from "@/lib/track-language.cjs";

type TrackInfo={
 lang?:string; language?:string; Language?:string;
 title?:string; label?:string; Title?:string;
 codec?:string; Codec?:string; forced?:boolean;
 "hearing-impaired"?:boolean;
};

export type TrackPreference={
 language:string;
 label:string;
 codec:string;
 forced:boolean;
 hearingImpaired:boolean;
};

type SubtitlePreference=
 | {kind:"off"}
 | {kind:"track"; track:TrackPreference}
 | {kind:"opensubtitles"; language:string; id?:number; episodeKey:string};

type Preferences={audio?:TrackPreference; audioLanguage?:string; externalAudio?:boolean; subtitle?:SubtitlePreference};

function seriesKey(profile:string,playKey:string){
 const [type,id]=playKey.split(":");
 const scope=`multiverso:series-tracks:${encodeURIComponent(profile)}:`;
 return id&&type==="tv"?scope+id:id&&type==="movie"?scope+"movie:"+id:null;
}

export function readSeriesTracks(profile:string,playKey:string):Preferences{
 const key=seriesKey(profile,playKey);
 if(!key)return {};
 try{return JSON.parse(localStorage.getItem(key)||"{}")||{};}catch{return {};}
}

export function saveSeriesTracks(profile:string,playKey:string,patch:Partial<Preferences>){
 const key=seriesKey(profile,playKey);
 if(!key)return;
 try{localStorage.setItem(key,JSON.stringify({...readSeriesTracks(profile,playKey),...patch}));}catch{}
}

const clean=(value:string|undefined)=>value?.trim().toLowerCase()||"";

export function trackPreference(track:TrackInfo):TrackPreference{
 const code=trackLanguage(track.lang||track.language||track.Language,track.title||track.label||track.Title);
 const language=code==="und"?"":code.toLowerCase();
 return {language,label:clean(track.title||track.label||track.Title),codec:clean(track.codec||track.Codec),
   forced:!!track.forced,hearingImpaired:!!track["hearing-impaired"]};
}

export function preferredTrack<T extends TrackInfo>(tracks:T[],preference:TrackPreference){
 const matches=tracks.flatMap(track=>{
   const info=trackPreference(track);
   if(info.forced!==preference.forced||info.hearingImpaired!==preference.hearingImpaired)return [];
   const exactLabel=!!preference.label&&info.label===preference.label;
   const savedLanguage=preference.language?.toLowerCase()||"";
   const sameLanguage=!!savedLanguage&&info.language===savedLanguage;
   const sameBase=!!preference.language&&info.language.split("-")[0]===preference.language.split("-")[0];
   if((savedLanguage&&info.language&&!sameBase)||(!exactLabel&&!sameBase))return [];
   if(["es-es","es-419"].includes(savedLanguage)&&!matchesTrackLanguage(trackLanguage(savedLanguage),trackLanguage(info.language)))return [];
   return [{track,score:(exactLabel?8:0)+(sameLanguage?4:0)+(sameBase?2:0)+
     Number(!!preference.codec&&info.codec===preference.codec)}];
 });
 return matches.sort((a,b)=>b.score-a.score)[0]?.track;
}
