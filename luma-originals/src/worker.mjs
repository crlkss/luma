const KEY_PATTERN=/^media\/[a-f0-9]{64}\.(?:mp4|m4v|mkv|webm|mov|vtt|srt)$/;
const ID_PATTERN=/^(?:tmdb:[1-9]\d{0,11}|tt\d{7,12})(?::\d{1,4}:[1-9]\d{0,5})?$/;
const TOKEN_PATTERN=/^[a-f0-9]{64}$/;
const MAX_CACHE_RANGE=8*1024*1024;
const LEASE_SECONDS=12*60*60;
const encoder=new TextEncoder();
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, HEAD, OPTIONS","Access-Control-Allow-Headers":"Range, If-Range, If-None-Match, If-Modified-Since","Access-Control-Expose-Headers":"Accept-Ranges, Content-Range, Content-Length, ETag, Last-Modified"};
const common={...cors,"X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cache-Control":"private, no-store"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...common,"Content-Type":"application/json; charset=utf-8"}});
const empty=(status,headers={})=>new Response(null,{status,headers:{...common,...headers}});
const hex=buffer=>Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,"0")).join("");
function equal(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
function permittedToken(value,env){return TOKEN_PATTERN.test(value)&&TOKEN_PATTERN.test(env.ADDON_TOKEN??"")&&equal(value,env.ADDON_TOKEN);}
async function signature(key,expires,env){
  const secret=await crypto.subtle.importKey("raw",encoder.encode(env.MEDIA_SIGNING_KEY),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return hex(await crypto.subtle.sign("HMAC",secret,encoder.encode(`${key}\n${expires}`)));
}
async function signedUrl(origin,key,env){
  if(!KEY_PATTERN.test(key))throw Error("Invalid object key");
  const expires=Math.floor(Date.now()/1000)+LEASE_SECONDS;
  const token=await signature(key,expires,env);
  return `${origin}/media/${key.slice(6)}?expires=${expires}&signature=${token}`;
}
export function parseRange(value,size){
  if(!value)return null;
  const match=/^bytes=(\d{1,16})?-(\d{1,16})?$/.exec(value.trim());
  if(!match||(!match[1]&&!match[2])||size<=0)return false;
  const start=match[1]===undefined?Math.max(0,size-Number(match[2])):Number(match[1]);
  const end=match[1]!==undefined&&match[2]!==undefined?Math.min(size-1,Number(match[2])):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return false;
  return {start,end,length:end-start+1};
}
function metadata(object){
  const headers=new Headers(common);
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control","private, no-store");
  headers.set("Accept-Ranges","bytes");
  headers.set("Content-Type",object.httpMetadata?.contentType||"application/octet-stream");
  headers.set("Content-Length",String(object.size));
  headers.set("ETag",object.httpEtag);
  headers.set("Last-Modified",object.uploaded.toUTCString());
  return headers;
}
function matchesEtag(value,tag){return value?.split(",").some(part=>part.trim()==="*"||part.trim().replace(/^W\//,"")===tag)??false;}
function allowRange(value,object){
  if(!value)return true;
  if(value.startsWith('"'))return value===object.httpEtag;
  const date=Date.parse(value);return !value.startsWith('W/')&&Number.isFinite(date)&&Math.floor(object.uploaded.getTime()/1000)*1000<=date;
}
async function media(request,url,key,env,ctx){
  const expiry=url.searchParams.get("expires"),token=url.searchParams.get("signature");
  if(!KEY_PATTERN.test(key)||!/^\d{10,12}$/.test(expiry??"")||!TOKEN_PATTERN.test(token??"")||Number(expiry)<Math.floor(Date.now()/1000)||Number(expiry)>Math.floor(Date.now()/1000)+LEASE_SECONDS+60||!equal(token,await signature(key,expiry,env)))return empty(403);
  const object=await env.LIBRARY.head(key);
  if(!object)return empty(404);
  const headers=metadata(object);
  if(matchesEtag(request.headers.get("If-None-Match"),object.httpEtag))return empty(304,{ETag:object.httpEtag,"Last-Modified":headers.get("Last-Modified")});
  if(!request.headers.has("If-None-Match")&&request.headers.has("If-Modified-Since")&&Date.parse(request.headers.get("If-Modified-Since"))>=Math.floor(object.uploaded.getTime()/1000)*1000)return empty(304,{ETag:object.httpEtag});
  if(request.method==="HEAD")return new Response(null,{status:200,headers});
  const range=allowRange(request.headers.get("If-Range"),object)?parseRange(request.headers.get("Range"),object.size):null;
  if(range===false)return empty(416,{"Content-Range":`bytes */${object.size}`,"Accept-Ranges":"bytes"});
  if(range){headers.set("Content-Range",`bytes ${range.start}-${range.end}/${object.size}`);headers.set("Content-Length",String(range.length));}
  const cache=globalThis.caches?.default;
  // Cloudflare Cache cannot store 206 responses. Cache only bounded private chunks
  // as internal 200 responses, after checking the lease and the current R2 object.
  const cacheable=range&&range.length<=MAX_CACHE_RANGE&&cache;
  const cacheKey=cacheable?new Request(`${url.origin}/__luma_chunk/${key.slice(6)}/${encodeURIComponent(object.etag)}/${range.start}-${range.end}`):null;
  if(cacheKey){
    const cached=await cache.match(cacheKey).catch(()=>undefined);
    if(cached?.body&&Number(cached.headers.get("Content-Length"))===range.length){headers.set("X-Luma-Cache","HIT");return new Response(cached.body,{status:206,headers});}
  }
  const result=await env.LIBRARY.get(key,{onlyIf:{etagMatches:object.etag},...(range?{range:{offset:range.start,length:range.length}}:{})});
  if(!result?.body)return empty(409);
  if(cacheKey){
    const internal=new Response(result.body,{headers:{"Content-Length":String(range.length),"Cache-Control":"public, max-age=3600"}});
    ctx.waitUntil(cache.put(cacheKey,internal.clone()).catch(()=>{}));
    headers.set("X-Luma-Cache","MISS");return new Response(internal.body,{status:206,headers});
  }
  return new Response(result.body,{status:range?206:200,headers});
}
async function streams(url,type,id,env){
  if(!ID_PATTERN.test(id)||!['movie','series'].includes(type)||(type==='series')!==(/:\d{1,4}:[1-9]\d{0,5}$/.test(id)))return json({streams:[]});
  const index=await env.LIBRARY.get(`catalog/${type}/${id}.json`);
  if(!index)return json({streams:[]});
  if(index.size>32768)return json({streams:[]});
  const item=await index.json();
  if(item.authorized!==true||!Array.isArray(item.editions))return json({streams:[]});
  const streams=[];
  for(const edition of item.editions.slice(0,12)){
    if(!KEY_PATTERN.test(edition.key))continue;
    const metadata=await env.LIBRARY.head(edition.key);
    if(!metadata)continue;
    const subtitles=[];
    for(const track of (edition.subtitles??[]).slice(0,12))if(KEY_PATTERN.test(track.key)&&/^[a-zA-Z-]{2,12}$/.test(track.lang))subtitles.push({id:track.key.slice(6,18),lang:track.lang,url:await signedUrl(url.origin,track.key,env)});
    streams.push({name:"Luma Originals",title:[edition.quality,edition.languages?.join(" · ")].filter(Boolean).join(" · "),url:await signedUrl(url.origin,edition.key,env),behaviorHints:{filename:edition.filename,videoSize:metadata.size},...(subtitles.length?{subtitles}:{})});
  }
  return json({streams});
}
export default {async fetch(request,env,ctx){
  try{
    const url=new URL(request.url);
    if(request.method==="OPTIONS")return empty(204);
    if(!["GET","HEAD"].includes(request.method))return empty(405,{Allow:"GET, HEAD, OPTIONS"});
    if(url.pathname==="/health")return json({ready:!!env.LIBRARY&&TOKEN_PATTERN.test(env.ADDON_TOKEN??"")&&TOKEN_PATTERN.test(env.MEDIA_SIGNING_KEY??"")});
    if(!env.LIBRARY||!TOKEN_PATTERN.test(env.ADDON_TOKEN??"")||!TOKEN_PATTERN.test(env.MEDIA_SIGNING_KEY??""))return empty(503);
    const parts=url.pathname.split("/").filter(Boolean);
    if(parts.length===2&&parts[0]==="media")return await media(request,url,`media/${parts[1]}`,env,ctx);
    if(parts[0]!=="addon"||!permittedToken(parts[1],env))return empty(404);
    if(parts.length===3&&parts[2]==="manifest.json")return json({id:"local.luma.originals",version:"1.0.0",name:"Luma Originals",description:"Biblioteca privada de Luma",types:["movie","series"],resources:[{name:"stream",types:["movie","series"],idPrefixes:["tmdb:","tt"]}],idPrefixes:["tmdb:","tt"],catalogs:[]});
    if(parts.length===5&&parts[2]==="stream"&&parts[4].endsWith(".json"))return await streams(url,parts[3],decodeURIComponent(parts[4].slice(0,-5)),env);
    return empty(404);
  }catch{return empty(502);}
}};
