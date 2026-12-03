import path from "node:path";
import {open,readdir,realpath} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {arrRequest} from "./servarr";
import {secret} from "./runtime-env";
import {subtitleVtt} from "./subtitles";
import {trackLanguage} from "./track-language.cjs";

const textExtensions=/\.(vtt|srt|ass|ssa)$/i;
const slots=new Map<string,{file:string;root:string;expires:number}>();
const tv={type:"tv"} as const;
const maxSize=3_000_000;

function within(root:string,target:string){
  const relative=path.relative(root,target);
  return !!relative&&!relative.startsWith(".."+path.sep)&&relative!==".."&&!path.isAbsolute(relative);
}

function mappedPath(file:string,root:string,prefix:string){
  if(!prefix)return path.isAbsolute(file)&&within(root,file)?file:null;
  // Sonarr may run on a different OS. Match a complete server-side path
  // prefix, then validate the resolved path on the machine running Prisma.
  const slash=(value:string)=>value.replace(/\\/g,"/").replace(/\/+$/,"");
  const serverPrefix=slash(prefix),remote=slash(file);
  const fold=(value:string)=>/^[a-z]:/i.test(serverPrefix)?value.toLowerCase():value;
  if(!serverPrefix||!fold(remote).startsWith(fold(serverPrefix)+"/"))return null;
  const parts=remote.slice(serverPrefix.length+1).split("/");
  if(parts.some(part=>!part||part==="."||part===".."||part.includes(":")))return null;
  const local=path.join(root,...parts);
  return within(root,local)?local:null;
}

export async function sonarrSubtitles(imdb:string,season:number,episode:number,signal:AbortSignal){
  const localRoot=secret("SONARR_SUBTITLE_ROOT").trim();
  if(!localRoot||!path.isAbsolute(localRoot)||!secret("SONARR_URL")||!secret("SONARR_API_KEY"))return [];
  const root=await realpath(localRoot).catch(()=>null);
  if(!root)return [];
  const series=await arrRequest(tv,"series",{},signal);
  const matches=Array.isArray(series)?series.filter(row=>row.imdbId===imdb&&Number.isSafeInteger(row.id)):[];
  if(matches.length!==1)return [];
  const episodes=await arrRequest(tv,"episode",{seriesId:String(matches[0].id)},signal);
  const found=Array.isArray(episodes)?episodes.find(row=>row.seasonNumber===season&&row.episodeNumber===episode):null;
  if(!Number.isSafeInteger(found?.episodeFileId)||found.episodeFileId<=0)return [];
  const entry=await arrRequest(tv,"episodefile/"+found.episodeFileId,{},signal);
  if(typeof entry?.path!=="string"||entry.seriesId!==undefined&&entry.seriesId!==matches[0].id)return [];
  signal.throwIfAborted();
  const mapped=mappedPath(entry.path,localRoot,secret("SONARR_SUBTITLE_PATH_PREFIX").trim());
  if(!mapped)return [];
  const video=await realpath(mapped).catch(()=>null);
  if(!video||!within(root,video))return [];
  const stem=path.basename(video,path.extname(video));
  const folder=path.dirname(video);
  const files=await readdir(folder,{withFileTypes:true}).catch(()=>[]);
  const items=[];
  for(const file of files){
    if(items.length>=40)break;
    if(!file.isFile()||!textExtensions.test(file.name))continue;
    const name=file.name.slice(0,-path.extname(file.name).length);
    if(name!==stem&&!name.startsWith(stem+"."))continue;
    const parts=name.slice(stem.length+1).split(".");
    const code=parts.find(part=>/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})?$/i.test(part)&&!/^(hi|sdh|cc)$/i.test(part));
    const language=trackLanguage(code,parts.join(" "));
    const forced=parts.some(part=>/^forced$/i.test(part));
    const hearingImpaired=parts.some(part=>/^(hi|sdh|cc)$/i.test(part));
    if(slots.size>=240)slots.delete(slots.keys().next().value!);
    const id=randomUUID();
    slots.set(id,{file:path.join(folder,file.name),root,expires:Date.now()+15*60_000});
    items.push({id,language,source:"sonarr",release:stem,forced,hearingImpaired});
  }
  return items;
}

export async function readSonarrSubtitle(id:string){
  const slot=slots.get(id);
  if(!slot||slot.expires<Date.now())return;
  const file=await realpath(slot.file).catch(()=>null);
  if(!file||!within(slot.root,file)||!textExtensions.test(file))return;
  const handle=await open(file,"r");
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>maxSize)return;
    const bytes=Buffer.alloc(stat.size+1);
    const {bytesRead}=await handle.read(bytes,0,bytes.length,0);
    if(bytesRead>stat.size)return;
    const content=bytes.subarray(0,bytesRead);
    let text;
    try{text=new TextDecoder("utf-8",{fatal:true}).decode(content);}
    catch{text=new TextDecoder("windows-1252").decode(content);}
    return subtitleVtt(text);
  }finally{await handle.close();}
}
