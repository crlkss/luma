import {mediaKey,type Progress} from "./types";

export function isFinished(record:Pick<Progress,"duration"|"seconds">,type:"movie"|"tv"){
 const {duration,seconds}=record;
 if(!(duration>0))return false;
 const tolerance=type==="tv"?Math.min(60,duration*.05):2;
 return duration-seconds<=tolerance;
}

export const progressTimestamp=(record:Progress)=>Date.parse(record.updatedAt||"")||0;

export function latestByTitle(records:Progress[]){
 const latest=new Map<string,Progress>();
 for(const record of records){
   const key=mediaKey(record.media);
   const prior=latest.get(key);
   if(!prior||progressTimestamp(record)>progressTimestamp(prior))latest.set(key,record);
 }
 return [...latest.values()].sort((a,b)=>progressTimestamp(b)-progressTimestamp(a));
}
