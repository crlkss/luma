"use strict";
const {DatabaseSync}=require("node:sqlite");
const {createHash}=require("node:crypto");
const {mkdirSync}=require("node:fs");
const {dirname}=require("node:path");
const {identity}=require("./http-source.cjs");

const day=86400000;
const codes=new Set(["search","found","attempt","verified","played","won","audio"]);
const validId=id=>typeof id==="string"&&/^[\w.:-]{1,100}$/.test(id);
const validKey=key=>typeof key==="string"&&/^(?:tv|movie|local):[\w-]+(?::\d+){0,2}$/.test(key);
const formats=new Set(["mkv","webm","mp4","hls","dash","unknown"]);
const ranges=new Set(["random-access","segments","limited-seek","unknown"]);
const safeMs=ms=>Number.isFinite(ms)?Math.max(0,Math.min(120000,Math.round(ms))):0;
exports.resource=function resource(source){
 const provider=source?.http?.providerId;
 if(!validId(provider))return;
 const key=source.http.resourceId||identity(source);
 return typeof key==="string"?createHash("sha256").update(JSON.stringify([provider,key])).digest("hex"):undefined;
};
exports.open=function open(file,{now=Date.now}={}){
 mkdirSync(dirname(file),{recursive:true});
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=0;
 CREATE TABLE IF NOT EXISTS http_resources (
   media TEXT, provider TEXT, resource TEXT, verified_at INTEGER, expires_at INTEGER,
   format TEXT, capability TEXT, state TEXT, PRIMARY KEY(media,provider,resource));
 CREATE TABLE IF NOT EXISTS http_metrics (
   provider TEXT, event TEXT, format TEXT, count INTEGER, total_ms INTEGER,
   PRIMARY KEY(provider,event,format));
 CREATE TABLE IF NOT EXISTS http_health (
   provider TEXT, stage TEXT, successes INTEGER, failures INTEGER, consecutive INTEGER, wait_until INTEGER,
   PRIMARY KEY(provider,stage));
 CREATE TABLE IF NOT EXISTS http_playback_sample (
   provider TEXT, session TEXT, at INTEGER, stable INTEGER, margin REAL, PRIMARY KEY(provider,session));
 CREATE INDEX IF NOT EXISTS http_playback_recent ON http_playback_sample(provider,at DESC);
 CREATE TABLE IF NOT EXISTS http_first_frame (
   media TEXT,provider TEXT,resource TEXT,at INTEGER,ms INTEGER,PRIMARY KEY(media,provider,resource));
 CREATE INDEX IF NOT EXISTS http_first_frame_recent ON http_first_frame(at DESC);`);
 function metric(provider,event,{format="",count=1,ms=0}={}){
   if(!validId(provider)||!codes.has(event)||!Number.isSafeInteger(count)||count<1||count>500)return;
   try{
     db.prepare(`INSERT INTO http_metrics VALUES(?,?,?,?,?) ON CONFLICT(provider,event,format)
     DO UPDATE SET count=count+excluded.count,total_ms=total_ms+excluded.total_ms`)
       .run(provider,event,formats.has(format)?format:"",count,safeMs(ms));
   }catch{}
 }
 function state(provider,stage){
   if(!validId(provider))return;
   try{return db.prepare("SELECT * FROM http_health WHERE provider=? AND stage=?").get(provider,stage);}catch{}
 }
 function observe(provider,stage,outcome,{retryMs=0}={}){
   if(!validId(provider)||!["search","verify"].includes(stage)||!["ok","temporary","access","hard","rate"].includes(outcome))return;
   const success=Number(outcome==="ok");
   const fail=1-success;
   // Content incompatibility and dead links inform availability, without penalizing the whole provider.
   const consecutive=Number(outcome==="temporary"||outcome==="rate");
   const time=now();
   const retry=outcome==="rate"?time+Math.min(Number.MAX_SAFE_INTEGER-time,Math.max(15000,Number(retryMs)||0)):0;
   try{
     db.prepare(`INSERT INTO http_health VALUES(?,?,?,?,?,?) ON CONFLICT(provider,stage)
      DO UPDATE SET successes=successes+excluded.successes,failures=failures+excluded.failures,
      consecutive=CASE WHEN excluded.successes=1 THEN 0 WHEN excluded.consecutive=1 THEN consecutive+1 ELSE consecutive END,
      wait_until=CASE WHEN excluded.successes=1 THEN CASE WHEN wait_until>? THEN wait_until ELSE 0 END
       WHEN excluded.consecutive=1 AND consecutive>=2 THEN MAX(wait_until,excluded.wait_until,?+MIN(120000,15000*(consecutive-1)))
       ELSE MAX(wait_until,excluded.wait_until) END`).run(provider,stage,success,fail,consecutive,retry,time,time);
   }catch{}
 }
 function record(media,source,{format,range,state:availability}){
   const provider=source?.http?.providerId,resource=exports.resource(source);
   if(!validKey(media)||!validId(provider)||!resource||!["available","gone","restricted","incompatible","temporary"].includes(availability))return;
   const time=now();
   const verified=availability==="available"?time:null;
   const cap=verified?7*day:5*60000;
   const expires=source.http.expiresAt?Math.min(time+cap,source.http.expiresAt):time+cap;
   try{
     db.prepare("DELETE FROM http_resources WHERE media=? AND expires_at<=?").run(media,time);
     db.prepare(`INSERT INTO http_resources VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(media,provider,resource)
      DO UPDATE SET verified_at=COALESCE(excluded.verified_at,verified_at),expires_at=excluded.expires_at,
        format=excluded.format,capability=excluded.capability,state=excluded.state`)
       .run(media,provider,resource,verified,expires,formats.has(format)?format:"unknown",ranges.has(range)?range:"unknown",availability);
     db.prepare("DELETE FROM http_resources WHERE rowid IN (SELECT rowid FROM http_resources ORDER BY expires_at DESC LIMIT -1 OFFSET 4096)").run();
   }catch{}
 }
 function known(media,source){
   const resource=exports.resource(source);
   if(!resource||!validKey(media))return;
   try{return db.prepare("SELECT verified_at,expires_at,format,capability,state FROM http_resources WHERE media=? AND provider=? AND resource=? AND expires_at>?")
     .get(media,source.http.providerId,resource,now());}catch{}
 }
 function recordFrame(media,source,ms){
   const provider=source?.http?.providerId,resource=exports.resource(source);
   if(!validKey(media)||!resource||!Number.isFinite(ms))return;
   try{
     db.prepare(`INSERT INTO http_first_frame VALUES(?,?,?,?,?) ON CONFLICT(media,provider,resource)
       DO UPDATE SET at=excluded.at,ms=ROUND((ms+excluded.ms)*.5)`).run(media,provider,resource,now(),safeMs(ms));
     db.prepare(`DELETE FROM http_first_frame WHERE at<=? OR rowid IN
       (SELECT rowid FROM http_first_frame ORDER BY at DESC LIMIT -1 OFFSET 4096)`).run(now()-7*day);
   }catch{}
 }
 function firstFrame(media,source){
   const resource=exports.resource(source);
   if(!resource||!validKey(media))return;
   try{return db.prepare(`SELECT ms FROM http_first_frame WHERE media=? AND provider=? AND resource=? AND at>?`)
     .get(media,source.http.providerId,resource,now()-7*day)?.ms;}catch{}
 }
 function searchTimes(){
   try{return new Map(db.prepare(`SELECT provider,ROUND(SUM(total_ms)*1.0/SUM(count)) AS ms
     FROM http_metrics WHERE event='search' GROUP BY provider HAVING SUM(count)>=3`).all().map(row=>[row.provider,row.ms]));}
   catch{return new Map();}
 }
 function snapshot(){
   try{
     return {
       health:db.prepare(`SELECT *, ROUND(100.0*successes/MAX(1,successes+failures),2) AS success_percent,
         CASE WHEN wait_until>? THEN 'cooldown' ELSE 'eligible' END AS availability FROM http_health`).all(now()),
       metrics:db.prepare(`SELECT *, ROUND(total_ms*1.0/MAX(1,count),2) AS mean_ms FROM http_metrics`).all(),
     };
   }catch{return {health:[],metrics:[]};}
 }
 function samplePlayback(provider,session,grade,margin){
   if(!validId(provider)||!validId(session)||!['stable','thin'].includes(grade))return;
   try{
     const capacity=Number.isFinite(margin)&&margin>0?Math.min(margin,12):null;
     db.prepare(`INSERT INTO http_playback_sample VALUES(?,?,?,?,?) ON CONFLICT(provider,session)
       DO UPDATE SET at=excluded.at,stable=excluded.stable,margin=COALESCE(excluded.margin,margin)`)
       .run(provider,session,now(),Number(grade==='stable'),capacity);
     db.prepare(`DELETE FROM http_playback_sample WHERE provider=? AND session IN
       (SELECT session FROM http_playback_sample WHERE provider=? ORDER BY at DESC,session DESC LIMIT -1 OFFSET 24)`).run(provider,provider);
   }catch{}
 }
 function playbackProfile(provider){
   if(!validId(provider))return;
   try{
     const rows=db.prepare(`SELECT stable,margin FROM http_playback_sample WHERE provider=? AND at>?
       ORDER BY at DESC,session DESC LIMIT 12`).all(provider,now()-7*day);
     if(!rows.length)return;
     const margins=rows.flatMap(row=>row.margin===null?[]:[row.margin]).sort((a,b)=>a-b);
     return {samples:rows.length,success:rows.reduce((sum,row)=>sum+row.stable,0)/rows.length,
       margin:margins.length>=2?margins[Math.floor((margins.length-1)*.25)]:undefined};
   }catch{}
 }
 return {metric,observe,state,record,known,recordFrame,firstFrame,searchTimes,snapshot,samplePlayback,playbackProfile,close:()=>db.close()};
};
