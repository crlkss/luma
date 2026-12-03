"use strict";

const formats=new Set(["mkv","webm","mp4","hls","dash","unknown"]);
const headerNames=new Set(["referer","user-agent","origin","authorization","cookie","accept","accept-language","x-emby-token","x-plex-token","x-api-key"]);
function headers(input){
 const safe={};
 for(const [raw,value] of Object.entries(input||{}).slice(0,24)){
   const name=raw.toLowerCase();
   const custom=/^x-[a-z0-9-]{1,40}$/.test(name)&&!/^x-(?:forwarded|original|rewrite|real-ip|http-method|host)/.test(name);
   if((headerNames.has(name)||custom)&&typeof value==="string"&&value.length<=8192&&/^[\t\x20-\x7e]+$/.test(value))safe[name]=value;
 }
 return safe;
}
function expiry(value){
 if(typeof value==="string"&&!/^\d+$/.test(value)){
   if(!/^\d{4}-\d\d-\d\dT/.test(value))return null;
   value=Date.parse(value);
 }else if(/^[0-9]+$/.test(String(value)))value=Number(value);
 if(!Number.isSafeInteger(value)||value<=0)return null;
 return value<1e12?value*1000:value;
}
function signedExpiry(url){
 const q=url.searchParams;
 if(q.has("Signature")&&q.has("Key-Pair-Id"))return expiry(q.get("Expires"));
 for(const prefix of ["X-Amz","X-Goog"]){
   if(!q.has(prefix+"-Signature"))continue;
   const match=/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(q.get(prefix+"-Date")||"");
   const lifetime=Number(q.get(prefix+"-Expires"));
   if(match&&Number.isSafeInteger(lifetime)&&lifetime>0&&lifetime<=604800){
     const [,y,m,d,h,min,sec]=match;
     const start=Date.parse(`${y}-${m}-${d}T${h}:${min}:${sec}Z`);
     if(Number.isFinite(start))return start+lifetime*1000;
   }
 }
 return null;
}
function contract(url,provider,entry={}){
 const target=new URL(url);
 if(!["http:","https:"].includes(target.protocol)||target.username||target.password)throw new Error("URL HTTP inválida");
 const pathname=target.pathname.toLowerCase();
 const fallback=({m3u8:"hls",mpd:"dash",mkv:"mkv",webm:"webm",mp4:"mp4",m4v:"mp4",mov:"mp4"})[pathname.split(".").at(-1)]||"unknown";
 return {
   providerId:typeof provider==="string"&&/^[a-z0-9_.:-]{1,90}$/i.test(provider)?provider:"direct",
   resourceId:typeof entry.resourceId==="string"&&entry.resourceId.length<=200&&!/[\r\n]/.test(entry.resourceId)?entry.resourceId:undefined,
   url:target.href,format:formats.has(entry.format)&&entry.format!=="unknown"?entry.format:fallback,
   requestHeaders:headers(entry.requestHeaders),
   expiresAt:expiry(entry.expiresAt)??signedExpiry(target),
   access:{requestOrigin:target.origin,allowPrivate:entry.allowPrivate===true,range:"unknown"},
   renewal:entry.renewal==="catalog-resolve-v1"?"catalog-resolve-v1":null,
 };
}
function identity(source){
 const context=source?.http;
 const contextHeaders=Object.entries(context?.requestHeaders||{}).sort(([a],[b])=>a.localeCompare(b));
 return contextHeaders.length?JSON.stringify([source.url,context.providerId,contextHeaders]):source?.url;
}
exports.contract=contract;
exports.signedExpiry=signedExpiry;
exports.identity=identity;
