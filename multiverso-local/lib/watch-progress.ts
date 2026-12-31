import {mediaKey,type Media,type Progress} from "./types";

type TitleIdentity=Pick<Media,"id"|"type">&Partial<Pick<Media,"imdb"|"tmdbId">>;
export function libraryTitleAliases(media:TitleIdentity){
 const keys=[mediaKey(media)];
 if(media.imdb)keys.push(`${media.type}:imdb:${media.imdb.toLowerCase()}`);
 if(media.tmdbId)keys.push(`${media.type}:${media.tmdbId}`);
 return keys;
}
export function sameLibraryTitle(a:TitleIdentity,b:TitleIdentity){
 const keys=new Set(libraryTitleAliases(a));
 return libraryTitleAliases(b).some(key=>keys.has(key));
}

// Preserve the first item in each group, including aliases introduced by later records.
export function uniqueLibraryTitles<T>(items:readonly T[],getMedia:(item:T)=>TitleIdentity):T[]{
 const parent=items.map((_,index)=>index),seen=new Map<string,number>();
 function root(index:number){while(parent[index]!==index){parent[index]=parent[parent[index]];index=parent[index];}return index;}
 for(let index=0;index<items.length;index++){
  for(const key of libraryTitleAliases(getMedia(items[index]))){
   const earlier=seen.get(key);
   if(earlier===undefined)seen.set(key,index);
   else{const a=root(earlier),b=root(index);parent[Math.max(a,b)]=Math.min(a,b);}
  }
 }
 return items.filter((_,index)=>root(index)===index);
}

export function isFinished(record:Pick<Progress,"duration"|"seconds">,type:"movie"|"tv"){
 const {duration,seconds}=record;
 if(!(duration>0))return false;
 const tolerance=type==="tv"?Math.min(60,duration*.05):2;
 return duration-seconds<=tolerance;
}
export const progressTimestamp=(record:Progress)=>Date.parse(record.updatedAt||"")||0;

export function episodePosition(record:Progress){
 if(record.media.type!=="tv")return undefined;
 const [, ,keySeason,keyEpisode]=record.key.split(":");
 const season=record.season??record.media.playbackEpisode?.season_number??Number(keySeason);
 const episode=record.episode??record.media.playbackEpisode?.episode_number??Number(keyEpisode);
 return Number.isInteger(season)&&season>=0&&Number.isInteger(episode)&&episode>0?{season,episode}:undefined;
}

export function latestByTitle(records:Progress[]){
 const sorted=[...records].sort((a,b)=>progressTimestamp(b)-progressTimestamp(a));
 return uniqueLibraryTitles(sorted,record=>record.media);
}

export function latestPositionFor(media:TitleIdentity,records:readonly Progress[]){
 return records.find(record=>sameLibraryTitle(media,record.media));
}
