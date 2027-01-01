import type {Media,Profile,Progress,WatchNote} from "@/lib/types";
import {progressTimestamp} from "@/lib/watch-progress";

const array=<T>(value:unknown):T[]=>Array.isArray(value)?value:[];
export function normalizeProfiles(value:unknown):Profile[]{
 const profiles=array<Profile>(value).filter(item=>item&&typeof item.id==="string"&&/^[\w-]{1,80}$/.test(item.id)&&typeof item.name==="string"&&item.name.trim().length>0);
 return [...new Map(profiles.map(item=>[item.id,item])).values()];
}
export function normalizeMedia(value:unknown):Media[]{return array<Media>(value).filter(item=>item&&typeof item==="object"&&Number.isFinite(item.id)&&["movie","tv"].includes(item.type)&&typeof item.title==="string");}
export function normalizeNotes(value:unknown):WatchNote[]{return array<WatchNote>(value).filter(item=>item&&typeof item.key==="string"&&item.key.length>0&&typeof item.note==="string"&&(item.rating===null||typeof item.rating==="number"&&Number.isFinite(item.rating)&&item.rating>=0&&item.rating<=10));}
export function normalizeProgress(value:unknown):Progress[]{return array<Progress>(value).filter(item=>item&&typeof item.key==="string"&&item.key.length>0&&item.media&&Number.isFinite(item.media.id)&&["movie","tv"].includes(item.media.type)&&typeof item.media.title==="string"&&Number.isFinite(item.seconds)&&item.seconds>=0&&Number.isFinite(item.duration)&&item.duration>=0).sort((a,b)=>progressTimestamp(a)-progressTimestamp(b));}
export function retainEqual<T>(previous:T,next:T):T{return JSON.stringify(previous)===JSON.stringify(next)?previous:next;}
export function mergeProfileProgress(previous:Progress[],saved:Progress[],startedAt:number){
 const records=new Map(saved.map(item=>[item.key,item]));
 for(const record of previous){const stored=records.get(record.key);if(progressTimestamp(record)>=startedAt&&progressTimestamp(record)>(stored?progressTimestamp(stored):0))records.set(record.key,record);}
 return retainEqual(previous,[...records.values()].sort((a,b)=>progressTimestamp(b)-progressTimestamp(a)));
}
