"use strict";

const fs=require("node:fs/promises");
const path=require("node:path");
const {randomUUID}=require("node:crypto");

const MiB=1024**2;
const ENGINE_BUDGET=768*MiB;
const EPISODE_PREFIX=48*MiB;
exports.ENGINE_BUDGET=ENGINE_BUDGET;
exports.EPISODE_PREFIX=EPISODE_PREFIX;

async function guardedFolder(root,segments){
 let directory=root;
 for(const name of segments){
   directory=path.join(directory,name);
   const stat=await fs.lstat(directory).catch(error=>{if(error.code!=="ENOENT")throw error;});
   if(!stat?.isDirectory()||stat.isSymbolicLink())return null;
 }
 const canonical=await fs.realpath(directory);
 if(path.relative(root,canonical)!==path.join(...segments))return null;
 return canonical;
}

exports.engineSettings=async function engineSettings(home){
 const canonical=await fs.realpath(home);
 const folder=await guardedFolder(canonical,["config"]);
 if(!folder)return false;
 const file=path.join(folder,"settings.json");
 const stat=await fs.lstat(file).catch(error=>{if(error.code!=="ENOENT")throw error;});
 if(!stat?.isFile()||stat.isSymbolicLink())return false;
 const current=JSON.parse(await fs.readFile(file,"utf8"));
 if(!current||typeof current!=="object"||Array.isArray(current))return false;
 if(Number.isFinite(current.cacheSize)&&current.cacheSize>=0&&current.cacheSize<=ENGINE_BUDGET)return true;
 const temp=path.join(folder,`prisma-cache-${randomUUID()}.tmp`);
 try{
   await fs.writeFile(temp,JSON.stringify({...current,cacheSize:ENGINE_BUDGET},null,2),{flag:"wx"});
   await fs.rename(temp,file);
 }finally{await fs.unlink(temp).catch(()=>{});}
 return true;
};

exports.trimEngine=async function trimEngine(data,{budget=ENGINE_BUDGET,signal}={}){
 const canonical=await fs.realpath(data);
 const root=await guardedFolder(canonical,["engine","cache","torrent-cache"]);
 if(!root)return {removed:0,freedBytes:0};
 const files=[];
 async function scan(folder){
   signal?.throwIfAborted();
   for(const entry of await fs.readdir(folder,{withFileTypes:true})){
     if(entry.isSymbolicLink()||entry.name===".torrents")continue;
     const candidate=path.join(folder,entry.name);
     const stat=await fs.lstat(candidate).catch(()=>null);
     if(!stat||stat.isSymbolicLink())continue;
     if(stat.isDirectory())await scan(candidate);
     else if(stat.isFile()&&/\.(mkv|mp4|m4v|mov|avi|ts|webm|wmv|mpg|mpeg|parts)$/i.test(entry.name))
       files.push({candidate,size:stat.size,modified:stat.mtimeMs});
   }
 }
 await scan(root);
 let remaining=files.reduce((total,item)=>total+item.size,0),freedBytes=0,removed=0;
 for(const item of files.sort((a,b)=>a.modified-b.modified)){
   if(remaining<=budget)break;
   signal?.throwIfAborted();
   const stat=await fs.lstat(item.candidate).catch(()=>null);
   if(!stat?.isFile()||stat.isSymbolicLink()||stat.mtimeMs!==item.modified)continue;
   const relative=path.relative(root,await fs.realpath(item.candidate));
   if(relative.startsWith(".."+path.sep)||path.isAbsolute(relative))continue;
   try{await fs.unlink(item.candidate);}catch{continue;}
   remaining-=item.size;freedBytes+=item.size;removed++;
 }
 return {removed,freedBytes,remaining};
};
